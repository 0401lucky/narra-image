import "server-only";
import { lockImageReferenceEpoch } from "@/lib/storage/image-reference-lock";

import { randomUUID } from "node:crypto";
import { GenerationClientSource, GenerationStatus } from "@prisma/client";

import { calculateGenerationCost } from "@/lib/credits";
import { db } from "@/lib/db";
import { imageAvailabilityInclude } from "@/lib/storage/image-availability";
import { getEnv } from "@/lib/env";
import { assertApiRateLimit } from "@/lib/api-config";
import { lockApiGif, logApiGifUncertain, prepareApiGif, resolveExternalImageProvider } from "@/lib/generation/api-gif";
import { GifAdmissionError } from "@/lib/generation/studio-gif";
import { ApiAuthError, ApiTimeoutError } from "@/lib/api-errors";
import { persistGeneratedImage } from "@/lib/storage/persist-generated-image";
import { failGenerationJobAndRefund } from "@/lib/generation/job-refund";
import type { ImageReservation } from "@/lib/storage/image-contract";
import { bindManagedImageOutputs, closeManagedImageReservation, reserveManagedImageOutputs } from "@/lib/storage/managed-image-storage";
import {
  generationChannelModelSnapshot,
} from "@/lib/providers/built-in-provider";
import {
  GenerationContractError,
  type GenerationErrorCode,
  generationContractWriteFields,
  getGenerationErrorDefinition,
  isGenerationErrorCode,
} from "@/lib/generation/contracts";
import type {
  GenerationModeration,
  ImagesOutputFormat,
  GenerationQuality,
  GenerationSizeToken,
  GenerationType,
} from "@/lib/types";

export type ExternalGenerationRequest = {
  count: number;
  generationType: GenerationType;
  model?: string | null;
  moderation: GenerationModeration;
  negativePrompt?: string | null;
  outputCompression?: number | null;
  outputFormat: ImagesOutputFormat;
  gifFrameCount?: number;
  gifFrameDurationMs?: number;
  prompt: string;
  quality: GenerationQuality;
  seed?: number | null;
  size: GenerationSizeToken;
  sourceImages?: Array<{
    data: Buffer;
    fileName: string;
    mimeType: string;
  }>;
};

type ExternalGenerationUser = {
  credits: number;
  id: string;
};

type RunExternalGenerationInput = {
  apiKeyId: string;
  input: ExternalGenerationRequest;
  signal?: AbortSignal;
  user: ExternalGenerationUser;
};

type WaitForExternalGenerationInput = {
  apiKeyId: string;
  jobId: string;
  signal?: AbortSignal;
};

class ExternalGenerationInsufficientCredits extends Error {}

class ExternalGenerationTimeoutError extends ApiTimeoutError {
  constructor(jobId: string, reason = "等待超时") {
    super(
      `生成任务 ${jobId} ${reason}，请稍后通过 /v1/generations/${jobId} 查询结果`,
      { code: "GENERATION_WAIT_TIMEOUT", jobId },
    );
    this.name = "ExternalGenerationTimeoutError";
  }
}

class ExternalGenerationContractError extends GenerationContractError {
  readonly jobId: string;

  constructor(code: GenerationErrorCode, jobId: string) {
    const definition = getGenerationErrorDefinition(code);
    super(code, {
      status: definition.category === "coordination_required" ? 409 : 400,
    });
    this.jobId = jobId;
  }
}

function externalGenerationWaitConfig() {
  const env = getEnv();
  return {
    pollIntervalMs: env.EXTERNAL_GENERATION_POLL_INTERVAL_MS,
    timeoutMs: env.EXTERNAL_GENERATION_WAIT_TIMEOUT_SECONDS * 1000,
  };
}

function wait(ms: number, jobId: string, signal?: AbortSignal) {
  if (signal?.aborted) {
    return Promise.reject(new ExternalGenerationTimeoutError(jobId, "等待已取消"));
  }

  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      reject(new ExternalGenerationTimeoutError(jobId, "等待已取消"));
    };

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function waitForExternalGeneration({
  apiKeyId,
  jobId,
  signal,
}: WaitForExternalGenerationInput) {
  const { pollIntervalMs, timeoutMs } = externalGenerationWaitConfig();
  const deadline = Date.now() + timeoutMs;

  while (true) {
    if (signal?.aborted) {
      throw new ExternalGenerationTimeoutError(jobId, "等待已取消");
    }

    const job = await db.generationJob.findFirst({
      where: {
        apiKeyId,
        clientSource: GenerationClientSource.API,
        id: jobId,
      },
      include: {
        images: { include: imageAvailabilityInclude, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        },
      },
    });

    if (!job) {
      throw new Error("生成任务不存在");
    }
    if (job.status === GenerationStatus.SUCCEEDED) {
      return job;
    }
    if (job.status === GenerationStatus.FAILED) {
      if (job.errorCode && isGenerationErrorCode(job.errorCode)) {
        throw new ExternalGenerationContractError(job.errorCode, jobId);
      }
      throw new Error(job.errorMessage || "生成失败");
    }
    if (Date.now() >= deadline) {
      throw new ExternalGenerationTimeoutError(jobId);
    }

    await wait(
      Math.min(pollIntervalMs, Math.max(1, deadline - Date.now())),
      jobId,
      signal,
    );
  }
}

export async function runExternalGeneration({
  apiKeyId,
  input,
  signal,
  user,
}: RunExternalGenerationInput) {
  let jobId: string | null = null;
  let handedToWorker = false;
  let creatingGif = false;
  let activatingGif = false;
  let outputReservation: ImageReservation | null = null;
  const reservedJobId = randomUUID();
  await assertApiRateLimit(apiKeyId);

  const env = getEnv();
  const requestedModel = input.model?.trim() || env.BUILTIN_PROVIDER_MODEL;
  const builtInProvider = await resolveExternalImageProvider({ input, model: requestedModel, contractsV1: env.WORKER_CONTRACTS_V1_ENABLED });
  const sourceImages = input.sourceImages ?? [];
  const model = input.model || builtInProvider.defaultModel;
  const count = input.count;
  const gif = prepareApiGif(input, builtInProvider, { userId: user.id, apiKeyId, jobId: reservedJobId, model });
  const cost = gif?.credits ?? calculateGenerationCost({
    builtInCreditCost: builtInProvider.creditCost,
    count,
    providerMode: "built_in",
  });
  const contractFields = generationContractWriteFields(
    env.WORKER_CONTRACTS_V1_ENABLED,
  );

  try {
    outputReservation = await reserveManagedImageOutputs({ ownerId: user.id, intentKey: `output:${reservedJobId}`, count });
    creatingGif = Boolean(gif);
    const job = await db.$transaction(async (tx) => {
      await lockImageReferenceEpoch(tx);
      const snapshot = gif ? await lockApiGif(tx, gif) : undefined;
      const created = await tx.generationJob.create({
        data: {
          ...(outputReservation || gif ? { id: reservedJobId } : {}),
          ...snapshot,
          apiKeyId,
          clientSource: GenerationClientSource.API,
          count,
          contractVersion: contractFields.contractVersion,
          creditsSpent: cost,
          generationType:
            input.generationType === "image_to_image"
              ? "IMAGE_TO_IMAGE"
              : "TEXT_TO_IMAGE",
          model,
          negativePrompt: input.negativePrompt ?? null,
          outputCompression: input.outputCompression ?? null,
          outputFormat: input.outputFormat,
          prompt: input.prompt,
          providerChannelId: builtInProvider.id,
          providerModels: generationChannelModelSnapshot(builtInProvider),
          providerMode: "BUILT_IN",
          quality: input.quality,
          moderation: input.moderation,
          seed: input.seed ?? null,
          size: input.size,
          sourceImageUrls: [],
          status: GenerationStatus.PENDING,
          handoffState: contractFields.handoffState,
          userId: user.id,
          workerManaged: false,
        },
        include: { images: { include: imageAvailabilityInclude } },
      });

      await bindManagedImageOutputs(tx, outputReservation, user.id, created.id);

      if (cost > 0) {
        const charged = await tx.user.updateMany({
          where: {
            credits: {
              gte: cost,
            },
            id: user.id,
          },
          data: {
            credits: {
              decrement: cost,
            },
          },
        });

        if (charged.count === 0) {
          throw new ExternalGenerationInsufficientCredits("积分不足，请联系管理员补充");
        }
      }

      return created;
    });
    creatingGif = false;
    jobId = job.id;

    const sourceImageUrls = await Promise.all(
      sourceImages.map((sourceImage) =>
        persistGeneratedImage({
          buffer: sourceImage.data,
          fileExtension: sourceImage.fileName.split(".").pop() || "png",
          mimeType: sourceImage.mimeType,
          userId: user.id,
        }),
      ),
    );
    if (gif && signal?.aborted) throw new ExternalGenerationTimeoutError(job.id, "提交前已取消");
    activatingGif = Boolean(gif);
    if (sourceImageUrls.length > 0) {
      await db.generationJob.update({
        where: { id: job.id },
        data: {
          sourceImageUrls,
          workerManaged: true,
        },
      });
    } else {
      await db.generationJob.update({
        where: { id: job.id },
        data: { workerManaged: true },
      });
    }
    handedToWorker = true;

    return await waitForExternalGeneration({
      apiKeyId,
      jobId: job.id,
      signal,
    });
  } catch (error) {
    if (creatingGif && !(error instanceof ExternalGenerationInsufficientCredits ||
        error instanceof GifAdmissionError || error instanceof ApiAuthError)) {
      // A lost COMMIT acknowledgement is not evidence of rollback. The
      // durable ID lets the caller query without a second generation.
      logApiGifUncertain(reservedJobId, "direct_debit");
      throw new ExternalGenerationTimeoutError(reservedJobId, "建单结果未知");
    }
    if (activatingGif && !handedToWorker && jobId) {
      // The update may already have enabled the Worker; never refund or tear down its reservation.
      logApiGifUncertain(jobId, "direct_enable_worker");
      throw new ExternalGenerationTimeoutError(jobId, "交接结果未知");
    }
    if (jobId && !handedToWorker) {
      await failGenerationJobAndRefund({
        errorMessage: error instanceof Error ? error.message : "生成失败",
        jobId,
      });
    }
    if (!gif || !handedToWorker) await closeManagedImageReservation(outputReservation).catch(() => undefined);
    throw error;
  }
}
