import { randomUUID } from "node:crypto";
import { GenerationStatus, type Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import { imageAvailabilityInclude } from "@/lib/storage/image-availability";
import { getEnv } from "@/lib/env";
import { CANVAS_RUN_OPT_IN_HEADER, CanvasContractError, type CanvasRunSubmissionDtoV1 } from "@/lib/canvas/contracts";
import { canvasErrorResponse, canvasJson, requireCanvasOwner } from "@/lib/canvas/http";
import { isCanvasCanonicalDataUrl, readCanvasRunInputs, type CanvasResolvedRunInputs } from "@/lib/canvas/inputs";
import {
  canvasRunResponse, commitCanvasRun, createCanvasRunAttempt, prepareCanvasRunCommit, recoverCanvasRunResponse, rejectCanvasRun, reserveCanvasRun,
  type CanvasRunAttempt, type CanvasRunPreparation,
} from "@/lib/canvas/run-submission";
import { serializeCanvasGeneration } from "@/lib/canvas/runs";
import { canvasTransaction, isCanvasTransactionRetryable } from "@/lib/canvas/transactions";
import { lockImageReferenceEpoch } from "@/lib/storage/image-reference-lock";
import { bindManagedImageInputAliases } from "@/lib/storage/image-input-aliases";
import { projectGenerationSourceUrls } from "@/lib/storage/image-source-presentation";
import {
  GenerationContractError,
  channelSupportsModel,
  generationContractWriteFields,
  getGenerationErrorDefinition,
  normalizeProviderModels,
} from "@/lib/generation/contracts";
import { orderedReferenceUrls, parseGenerateRequest } from "@/lib/generation/parse-generate-request";
import { calculateGenerationCost, hasEnoughCredits, resolveCreditCost } from "@/lib/credits";
import {
  getGifIntent, getGifTariff, GifAdmissionError, lockGifTariff, readGifReplay, type GifIntent,
} from "@/lib/generation/studio-gif";
import {
  serializeGeneration,
  toPrismaGenerationType,
  toPrismaProviderMode,
} from "@/lib/prisma-mappers";
import {
  generationChannelModelSnapshot,
  getGenerationChannelById,
  getGenerationChannelForModel,
} from "@/lib/providers/built-in-provider";
import { decryptProviderSecret, encryptProviderSecret } from "@/lib/providers/provider-secret";
import { requireTurnstile } from "@/lib/auth/turnstile";
import { getCurrentUserRecord, requireCurrentUserRecord } from "@/lib/server/current-user";
import { checkGenerationInput } from "@/lib/moderation/check";
import { getErrorMessage, jsonError, jsonOk } from "@/lib/server/http";
import { assertPublicHttpUrl } from "@/lib/server/safe-remote-url";
import { persistGeneratedImage } from "@/lib/storage/persist-generated-image";
import { failGenerationJobAndRefund } from "@/lib/generation/job-refund";
import { ImageStorageError, type ImageReservation } from "@/lib/storage/image-contract";
import { bindManagedImageOutputs, closeManagedImageReservation, reserveManagedImageOutputs, resolveManagedImageUrl } from "@/lib/storage/managed-image-storage";

async function assertGenerationPublicHttpUrl(url: string, fieldName: string) {
  try {
    await assertPublicHttpUrl(url);
  } catch {
    throw new Error(`${fieldName}仅支持公网 HTTP(S) 地址`);
  }
}

class GenerationCreditError extends Error {}

async function assertGenerationImageUrl(url: string) {
  const managed = await resolveManagedImageUrl(url);
  if (managed) {
    if (managed.asset.state !== "AVAILABLE" || managed.object?.state !== "READY") throw new ImageStorageError("IMAGE_UNAVAILABLE");
    return;
  }
  await assertGenerationPublicHttpUrl(url, "参考图 URL");
}

export async function POST(request: Request) {
  let jobId: string | null = null;
  let gifIntent: GifIntent | null = null;
  let gifCommitAttempted = false;
  const canvasTransport = request.headers.has(CANVAS_RUN_OPT_IN_HEADER);
  let canvasAttempt: CanvasRunAttempt | null = null;
  let canvasPreparation: CanvasRunPreparation | null = null;
  let canvasCommitAttempted = false;
  let canvasCommitted = false;
  let outputReservation: ImageReservation | null = null;
  const reservedJobId = randomUUID();

  async function rejectPreparationResponse(response: Response): Promise<Response> {
    if (canvasPreparation) {
      const rejected = await rejectCanvasRun(canvasPreparation, "CANVAS_RUN_REJECTED");
      if (!rejected) return recoverCanvasRunResponse(canvasPreparation);
      response.headers.set("Cache-Control", "private, no-store");
    }
    return response;
  }

  try {
    const user = canvasTransport ? await getCurrentUserRecord() : await requireCurrentUserRecord();
    if (canvasTransport) await requireCanvasOwner({ getUser: async () => user });
    if (!user) throw new CanvasContractError("CANVAS_UNAUTHENTICATED");
    const body = await parseGenerateRequest(request);
    const intent = await getGifIntent(user.id, body);
    gifIntent = intent;
    if (intent) {
      // Read-only authenticated replay consumes neither another challenge nor
      // another upload/reservation, even after the original debit or a change in price.
      const replay = await readGifReplay(db, intent);
      if (replay) return jsonOk({ generation: serializeGeneration(replay) });
      if (!getEnv().WORKER_CONTRACTS_V1_ENABLED) throw new GifAdmissionError();
    }
    if (body.canvasRun) {
      canvasAttempt = createCanvasRunAttempt(user.id, body.canvasRun, body.customProvider);
      const reservation = await reserveCanvasRun(canvasAttempt);
      if (reservation.kind === "replay") return canvasRunResponse(reservation.lookup);
      canvasPreparation = reservation.preparation;
    }
    await requireTurnstile("generate", body.turnstileToken);

    // 内容审核：敏感词 / AI 命中则阻断本次生成（不扣积分、不建 job）
    const moderation = await checkGenerationInput({
      userId: user.id,
      prompt: body.prompt,
      negativePrompt: body.negativePrompt,
    });
    if (!moderation.allowed) {
      return rejectPreparationResponse(jsonError(moderation.message, 400));
    }
    const env = getEnv();

    const channelId = body.channelId as string | undefined;
    const builtInProvider = body.providerMode === "built_in"
      ? channelId
        ? await getGenerationChannelById(channelId, body.model)
        : await getGenerationChannelForModel(body.model)
      : null;

    const builtInCreditCost = intent ? getGifTariff(intent, builtInProvider).credits : resolveCreditCost({
      generationType: body.generationType,
      imageCreditCost:
        builtInProvider?.creditCost ?? env.BUILTIN_PROVIDER_CREDIT_COST,
      videoCreditCost:
        builtInProvider?.videoCreditCost ?? env.BUILTIN_PROVIDER_VIDEO_CREDIT_COST,
    });

    const isVideo = body.generationType === "text_to_video" || body.generationType === "image_to_video";
    const billableCount = isVideo ? 1 : body.count;
    const generationCost = calculateGenerationCost({
      builtInCreditCost,
      count: billableCount,
      providerMode: body.providerMode,
    });

    if (
      body.providerMode === "built_in" &&
      !hasEnoughCredits({
        builtInCreditCost,
        count: billableCount,
        credits: user.credits,
        providerMode: body.providerMode,
      })
    ) {
      return rejectPreparationResponse(jsonError("积分不足，请联系管理员补充", 402));
    }

    let customProvider = body.customProvider ?? null;
    let customProviderRemember = body.customProvider?.remember ?? false;
    let customProviderModels = body.customProvider?.models ?? [];
    if (body.providerMode === "custom" && !customProvider) {
      const saved = await db.savedProviderConfig.findUnique({
        where: { userId: user.id },
      });

      if (!saved) {
        return rejectPreparationResponse(jsonError("请先填写自填渠道配置", 400));
      }

      customProvider = {
        apiKey: await decryptProviderSecret(
          saved.apiKeyEncrypted,
          env.AUTH_SECRET,
        ),
        baseUrl: saved.baseUrl,
        label: saved.label,
        model: body.model || saved.model,
        models: saved.models,
        remember: true,
      };
      customProviderRemember = true;
      customProviderModels = saved.models;
    }

    if (body.providerMode === "custom" && customProvider && !channelSupportsModel({
      defaultModel: customProvider.model,
      model: body.model,
      models: customProviderModels,
    })) {
      throw new GenerationContractError("MODEL_NOT_SUPPORTED_BY_CHANNEL");
    }

    // 此处做入队前校验；Worker 仍需对实际请求和重定向目标重复校验。
    const canvasInputs = canvasPreparation ? await readCanvasRunInputs(user.id, canvasPreparation.run) : null;
    const referenceUrls = canvasInputs?.sourceImageUrls ?? body.imageUrls;
    const urlChecks = referenceUrls.filter((url) => !canvasInputs || !isCanvasCanonicalDataUrl(url)).map(assertGenerationImageUrl);
    if (body.providerMode === "custom" && customProvider) {
      urlChecks.push(
        assertGenerationPublicHttpUrl(customProvider.baseUrl, "自填渠道 Base URL"),
      );
    }
    await Promise.all(urlChecks);

    const inputConversationId = body.conversationId as string | undefined;
    let conversationToBind: string | null = null;
    if (inputConversationId) {
      const owned = await db.conversation.findFirst({
        where: { id: inputConversationId, userId: user.id },
        select: { id: true },
      });
      if (!owned) {
        return jsonError("会话不存在或不属于当前用户", 400);
      }
      conversationToBind = owned.id;
    }

    const customProviderApiKeyEncrypted = customProvider
      ? await encryptProviderSecret(customProvider.apiKey, env.AUTH_SECRET)
      : null;

    if (body.generationType === "text_to_image" || body.generationType === "image_to_image") {
      outputReservation = await reserveManagedImageOutputs({
        ownerId: user.id,
        intentKey: canvasPreparation ? `canvas-output:${canvasPreparation.run.runId}:${canvasPreparation.intentHash}` : `output:${reservedJobId}`,
        count: body.count,
      });
    }

    const fileSourceImages = await Promise.all(
      body.images.map(async (image: File) => ({
        data: Buffer.from(await image.arrayBuffer()),
        fileName: image.name || "source.png",
        mimeType: image.type || "image/png",
      })),
    );
    const uploadedUrls = await Promise.all(
      fileSourceImages.map((sourceImage) =>
        persistGeneratedImage({
          buffer: sourceImage.data,
          fileExtension: sourceImage.fileName.split(".").pop() || "png",
          mimeType: sourceImage.mimeType,
          userId: user.id,
        }),
      ),
    );
    const sourceImageUrls = canvasInputs?.sourceImageUrls ?? orderedReferenceUrls(uploadedUrls, body.imageUrls, body.referenceOrder);
    const contractFields = generationContractWriteFields(
      env.WORKER_CONTRACTS_V1_ENABLED,
    );

    // 创建 PENDING 任务并预扣积分。模型调用转交给 Go Worker，
    // 让请求链路保持短平快，也避免 Next 进程重启导致后台生成丢失。
    const preparation = canvasPreparation;
    let replayed = false;
    const createJob = async (tx: Prisma.TransactionClient) => {
      if (!preparation) await lockImageReferenceEpoch(tx);
      // The epoch serializes generation inserts. Check again after waiting for
      // another submission, before doing any business writes or debit.
      if (intent) {
        const existing = await readGifReplay(tx, intent);
        if (existing) {
          replayed = true;
          return existing;
        }
      }
      const tariff = intent ? await lockGifTariff(tx, intent) : null;
      const cost = tariff?.credits ?? generationCost;
      let currentInputs: CanvasResolvedRunInputs | null = null;
      if (preparation && canvasInputs) currentInputs = await prepareCanvasRunCommit(tx, preparation, canvasInputs);
      const committedSourceUrls = currentInputs?.sourceImageUrls ?? sourceImageUrls;
      await bindManagedImageInputAliases(tx, committedSourceUrls, env.APP_URL);
      const created = await tx.generationJob.create({
        data: {
          ...(outputReservation ? { id: reservedJobId } : {}),
          ...(conversationToBind ? { conversationId: conversationToBind } : {}),
          ...tariff?.snapshot,
          count: body.count,
          contractVersion: contractFields.contractVersion,
          creditsSpent: body.providerMode === "built_in" ? cost : 0,
          generationType: toPrismaGenerationType(body.generationType),
          durationSeconds: body.durationSeconds ?? null,
          aspectRatio: body.aspectRatio ?? null,
          model: body.model,
          negativePrompt: body.negativePrompt,
          outputCompression: body.outputCompression,
          outputFormat: body.outputFormat,
          prompt: body.prompt,
          providerApiKeyEncrypted:
            body.providerMode === "custom" ? customProviderApiKeyEncrypted : null,
          providerBaseUrl:
            body.providerMode === "custom" ? customProvider?.baseUrl ?? null : null,
          providerChannelId:
            body.providerMode === "built_in" ? builtInProvider?.id ?? null : null,
          providerLabel:
            body.providerMode === "custom" ? customProvider?.label ?? null : null,
          providerModels:
            body.providerMode === "custom"
              ? normalizeProviderModels(customProvider?.model ?? body.model, customProviderModels)
              : generationChannelModelSnapshot(builtInProvider!),
          providerMode: toPrismaProviderMode(body.providerMode),
          providerRemember:
            body.providerMode === "custom" ? customProviderRemember : false,
          quality: body.quality,
          moderation: body.moderation,
          seed: body.seed,
          size: body.size,
          sourceImageUrls: committedSourceUrls,
          status: GenerationStatus.PENDING,
          handoffState: contractFields.handoffState,
          userId: user.id,
          workerManaged: true,
        },
        include: {
          images: { include: imageAvailabilityInclude },
          videos: true,
        },
      });

      await bindManagedImageOutputs(tx, outputReservation, user.id, created.id);

      if (body.replaceGenerationId && conversationToBind) {
        await tx.generationJob.updateMany({
          where: {
            conversationId: conversationToBind,
            id: body.replaceGenerationId,
            status: GenerationStatus.FAILED,
            userId: user.id,
          },
          data: {
            conversationId: null,
          },
        });
      }

      if (conversationToBind) {
        // 触发 updatedAt 刷新；若是会话内首条 generation，把 prompt 截前 30 字符作为 title 默认。
        const existingCount = await tx.generationJob.count({
          where: { conversationId: conversationToBind, NOT: { id: created.id } },
        });
        const updateData: { updatedAt: Date; title?: string } = { updatedAt: new Date() };
        if (existingCount === 0 && body.prompt) {
          updateData.title = body.prompt.slice(0, 30);
        }
        await tx.conversation.update({
          where: { id: conversationToBind },
          data: updateData,
        });
      }

      if (body.providerMode === "built_in" && cost > 0) {
        const charged = await tx.user.updateMany({
          where: { id: user.id, credits: { gte: cost } },
          data: { credits: { decrement: cost } },
        });
        if (charged.count === 0) {
          if (preparation || intent) throw new GenerationCreditError("积分不足，请联系管理员补充");
          throw new Error("积分不足，请联系管理员补充");
        }
      }

      if (preparation) await commitCanvasRun(tx, preparation, created.id);
      // Project browser references before committing. A failed read must not
      // enter the post-commit error/refund path for an already-created job.
      return (await projectGenerationSourceUrls([created], tx))[0];
    };
    if (preparation) canvasCommitAttempted = true;
    if (intent) gifCommitAttempted = true;
    const job = preparation ? await canvasTransaction(createJob) : await db.$transaction(createJob);
    if (preparation) {
      canvasCommitted = true;
      return canvasJson({
        generation: serializeCanvasGeneration(job),
        canvasRun: { canvasId: preparation.run.canvasId, nodeId: preparation.run.nodeId, runId: preparation.run.runId, jobId: job.id },
      } satisfies CanvasRunSubmissionDtoV1);
    }
    if (replayed) await closeManagedImageReservation(outputReservation).catch(() => undefined);
    // A committed GIF job remains retrievable by request id even if sending
    // this response fails. Never cancel or refund it because a response was lost.
    if (!intent) jobId = job.id;

    return jsonOk({
      generation: serializeGeneration(job),
    });
  } catch (error) {
    if (gifIntent && gifCommitAttempted && !(error instanceof GifAdmissionError)
      && !(error instanceof GenerationCreditError) && !(error instanceof ImageStorageError)) {
      // A lost COMMIT acknowledgement may mean the reservation is bound and
      // the provider is already running. Do not release or resubmit blindly.
      const existing = await readGifReplay(db, gifIntent).catch(() => null);
      if (existing) return jsonOk({ generation: serializeGeneration(existing) });
      return jsonError("暂时无法确认 GIF 提交结果，请先查看生成历史", 503, "GIF_SUBMISSION_UNKNOWN");
    }
    await closeManagedImageReservation(outputReservation).catch(() => undefined);
    if (error instanceof GifAdmissionError) return jsonError(error.message, 409, error.code);
    if (gifIntent && error instanceof GenerationCreditError) return jsonError(error.message, 402);
    if (gifIntent && error instanceof GenerationContractError && (
      error.code === "CHANNEL_NOT_FOUND" || error.code === "CHANNEL_INACTIVE" || error.code === "MODEL_NOT_SUPPORTED_BY_CHANNEL"
    )) {
      const stale = new GifAdmissionError();
      return jsonError(stale.message, 409, stale.code);
    }
    if (canvasAttempt) {
      const knownRollback = error instanceof CanvasContractError || error instanceof GenerationCreditError || error instanceof ImageStorageError || isCanvasTransactionRetryable(error);
      if (canvasCommitted || (canvasCommitAttempted && !knownRollback)
        || (!canvasPreparation && !(error instanceof CanvasContractError))) {
        return recoverCanvasRunResponse(canvasAttempt);
      }
      if (canvasPreparation) {
        const rejected = await rejectCanvasRun(canvasPreparation, error instanceof CanvasContractError ? error.code : "CANVAS_RUN_REJECTED");
        if (!rejected) return recoverCanvasRunResponse(canvasAttempt);
      }
      if (error instanceof GenerationCreditError) {
        const response = jsonError(error.message, 402);
        response.headers.set("Cache-Control", "private, no-store");
        return response;
      }
      if (error instanceof GenerationContractError) {
        const response = jsonError(getGenerationErrorDefinition(error.code).userMessage, error.status, error.code);
        response.headers.set("Cache-Control", "private, no-store");
        return response;
      }
      if (error instanceof ImageStorageError) {
        const response = jsonError(error.message, error.status, error.code);
        response.headers.set("Cache-Control", "private, no-store");
        return response;
      }
      return canvasErrorResponse(error instanceof CanvasContractError ? error : new CanvasContractError("CANVAS_RUN_REJECTED"));
    }
    if (canvasTransport || error instanceof CanvasContractError) return canvasErrorResponse(error);
    if (jobId) {
      await failGenerationJobAndRefund({
        errorMessage: getErrorMessage(error),
        jobId,
      });
    }

    if (error instanceof GenerationContractError) {
      return jsonError(error.message, error.status, error.code);
    }
    if (error instanceof ImageStorageError) return jsonError(error.message, error.status, error.code);
    return jsonError(getErrorMessage(error), 400);
  }
}
