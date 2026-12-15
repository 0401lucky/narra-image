import "server-only";

import { createHmac, randomUUID } from "node:crypto";

import type { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";

import { calculateGenerationCost } from "@/lib/credits";
import { db } from "@/lib/db";
import { lockApiGif, logApiGifUncertain, prepareApiGif, resolveExternalImageProvider, type ApiGifSnapshot } from "@/lib/generation/api-gif";
import { lockImageReferenceEpoch } from "@/lib/storage/image-reference-lock";
import { ApiTimeoutError } from "@/lib/api-errors";
import { getEnv } from "@/lib/env";
import { assertApiRateLimit } from "@/lib/api-config";
import { persistGeneratedImage } from "@/lib/storage/persist-generated-image";
import {
  generationChannelModelSnapshot,
  type ResolvedChannel,
} from "@/lib/providers/built-in-provider";
import {
  GATEWAY_ENDPOINT_PATHS,
  GATEWAY_SCHEMA_VERSION,
  GATEWAY_SIGNATURE_HEADER,
  GATEWAY_API_KEY_HEADER,
  GATEWAY_GIF_NOT_ENQUEUED_HEADER,
  GATEWAY_GIF_ENQUEUED_HEADER,
  type GatewayEndpoint,
} from "@/lib/generation/gateway-contract";
import type {
  GenerationModeration,
  ImagesOutputFormat,
  GenerationQuality,
  GenerationSizeToken,
} from "@/lib/types";
import type { ExternalGenerationRequest } from "@/lib/generation/external-api";
import type { ImageReservation } from "@/lib/storage/image-contract";
import { closeManagedImageReservation, reserveManagedImageOutputs } from "@/lib/storage/managed-image-storage";

/**
 * Next → Go 内部生成网关的薄代理。
 *
 * Next 保留：API Key 认证、限流、输入/媒体校验、渠道解析、积分预扣、
 * 参考图上传与传输层 keep-alive。Go 保留：envelope 防御校验、任务创建、
 * 等待/超时语义与 OpenAI JSON/SSE 格式化。
 * 契约见 contracts/gateway/v1/envelope.json。
 */

export type { GatewayEndpoint } from "@/lib/generation/gateway-contract";

export function isGatewayEnabled() {
  return getEnv().GATEWAY_ENABLED;
}

function gatewaySignature(secret: string, body: string) {
  return createHmac("sha256", secret).update(body).digest("hex");
}

function gatewayBaseUrl() {
  return getEnv().WORKER_INTERNAL_URL.replace(/\/+$/, "");
}

export function gatewayJobId() {
  return randomUUID();
}

type GatewayPayload = {
  count: number;
  generationType: "TEXT_TO_IMAGE" | "IMAGE_TO_IMAGE";
  model: string;
  prompt: string;
  negativePrompt?: string | null;
  moderation: GenerationModeration;
  outputCompression?: number | null;
  outputFormat: ImagesOutputFormat;
  gif?: ApiGifSnapshot;
  quality: GenerationQuality;
  seed?: number | null;
  size: GenerationSizeToken;
  responseFormat?: string;
  stream?: boolean;
  toolChoice?: unknown;
  tools?: unknown[];
};

type RunThroughGatewayInput = {
  apiKeyId: string;
  userId: string;
  endpoint: GatewayEndpoint;
  jobId: string;
  creditsSpent: number;
  provider: {
    channelId: string;
    channelModels: string[];
    defaultModel: string;
    providerMode: string;
  };
  sourceImageUrls: string[];
  payload: GatewayPayload;
  signal?: AbortSignal;
};

/**
 * 预扣积分（与 legacy runExternalGeneration 的扣费语义一致）。
 * 网关模式下由 Next 完成扣费，Go 只把 creditsSpent 写入 job 记录。
 */
async function prechargeCredits(userId: string, cost: number, writer: Pick<Prisma.TransactionClient, "user"> = db) {
  if (cost <= 0) return;
  const charged = await writer.user.updateMany({
    where: { credits: { gte: cost }, id: userId },
    data: { credits: { decrement: cost } },
  });
  if (charged.count === 0) {
    throw new Error("积分不足，请联系管理员补充");
  }
}

async function refundCredits(userId: string, amount: number) {
  if (amount <= 0) return;
  await db.user.update({
    where: { id: userId },
    data: { credits: { increment: amount } },
  });
}

// A refunded precharge can never be used by a late Go INSERT. If Go has
// consumed it, this DELETE affects nothing and the Worker owns the debit.
async function refundGatewayGif(gif: NonNullable<ReturnType<typeof prepareApiGif>>) {
  return db.$transaction(async (tx) => {
    const { jobId, apiKeyId, userId } = gif.identity;
    const deleted = await tx.gatewayGifPrecharge.deleteMany({
      where: { jobId, apiKeyId, userId, requestHash: gif.intent.gifRequestHash, credits: gif.credits },
    });
    if (deleted.count && gif.credits > 0) {
      await tx.user.update({ where: { id: userId }, data: { credits: { increment: gif.credits } } });
    }
    return deleted.count === 1;
  });
}

/** 查询 job 是否已存在且属于该 API Key；用于补偿退款的不确定状态判定。 */
async function gatewayJobBelongsTo(jobId: string, apiKeyId: string) {
  const job = await db.generationJob.findUnique({
    where: { id: jobId },
    select: { apiKeyId: true },
  });
  return job?.apiKeyId === apiKeyId;
}

function openAiErrorResponse(
  status: number,
  code: string,
  message: string,
  generationId?: string,
) {
  const type =
    status === 504 || status === 502
      ? "server_error"
      : status === 401
        ? "authentication_error"
        : "invalid_request_error";
  const body: Record<string, unknown> = {
    error: { code, message, type },
  };
  if (generationId) {
    body.generation_id = generationId;
  }
  return NextResponse.json(body, { status });
}

async function uploadSourceImages(
  sourceImages: NonNullable<ExternalGenerationRequest["sourceImages"]>,
  userId: string,
) {
  return Promise.all(
    sourceImages.map((sourceImage) =>
      persistGeneratedImage({
        buffer: sourceImage.data,
        fileExtension: sourceImage.fileName.split(".").pop() || "png",
        mimeType: sourceImage.mimeType,
        userId,
      }),
    ),
  );
}

/**
 * 构造版本化 envelope 并转发到 Go 网关。
 * 失败时按不确定状态补偿：job 已存在则不退款（任务在跑，可查询），
 * 否则退款并返回 OpenAI 兼容错误。成功时原样返回 Go 的 Response（JSON 或 SSE）。
 */
export async function runThroughGateway(
  input: RunThroughGatewayInput,
): Promise<Response> {
  const env = getEnv();
  const envelope = {
    schemaVersion: GATEWAY_SCHEMA_VERSION,
    endpoint: input.endpoint,
    jobId: input.jobId,
    issuedAt: new Date().toISOString(),
    auth: { apiKeyId: input.apiKeyId, userId: input.userId },
    billing: { creditsSpent: input.creditsSpent, charged: true },
    provider: input.provider,
    sourceImageUrls: input.sourceImageUrls,
    payload: input.payload,
  };
  const body = JSON.stringify(envelope);
  const signature = gatewaySignature(env.AUTH_SECRET, body);

  let response: Response;
  try {
    response = await fetch(`${gatewayBaseUrl()}${GATEWAY_ENDPOINT_PATHS[input.endpoint]}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [GATEWAY_SIGNATURE_HEADER]: signature,
      },
      body,
      signal: input.signal,
      ...(input.payload.gif ? { redirect: "error" as const } : {}),
      cache: "no-store",
    });
  } catch {
    if (input.payload.gif) {
      return openAiErrorResponse(504, "GENERATION_WAIT_TIMEOUT", "GIF 交接结果未知，请凭任务 ID 查询，勿重复提交", input.jobId);
    }
    // 连接失败、网关不可用或客户端中断统一按 DB 中 job 是否存在判定退款：
    // job 已存在（最常见是长等待中客户端断连）→ 任务继续执行不取消、不退款，返回查询语义；
    // job 未创建 → 退款并返回 502。禁止在不确定状态下无条件退款。
    const belongs = await gatewayJobBelongsTo(input.jobId, input.apiKeyId);
    if (!belongs) {
      await refundCredits(input.userId, input.creditsSpent);
      return openAiErrorResponse(502, "GATEWAY_UNAVAILABLE", "生成网关暂不可用", input.jobId);
    }
    return openAiErrorResponse(
      504,
      "GENERATION_WAIT_TIMEOUT",
      "等待生成结果超时，请稍后通过 /v1/generations/" + input.jobId + " 查询",
      input.jobId,
    );
  }

  if (!response.ok && !input.payload.gif) {
    // Go 明确失败：按不确定状态判定是否退款（504 超时时 job 已创建，不退款）。
    const belongs = await gatewayJobBelongsTo(input.jobId, input.apiKeyId);
    if (!belongs) {
      await refundCredits(input.userId, input.creditsSpent);
    }
  }
  return response;
}

/**
 * 外部生成 API 的网关模式入口：限流 → 渠道解析 → 计价 → 预扣 →
 * 参考图上传 → 转发。返回可直接返回给客户端的 Response。
 */
export async function runExternalGenerationViaGateway(input: {
  apiKeyId: string;
  input: ExternalGenerationRequest;
  signal?: AbortSignal;
  user: { credits: number; id: string };
  endpoint: GatewayEndpoint;
  responseFormat?: string;
  stream?: boolean;
  toolChoice?: unknown;
  tools?: unknown;
}): Promise<Response> {
  await assertApiRateLimit(input.apiKeyId);

  const env = getEnv();
  const requestedModel = input.input.model?.trim() || env.BUILTIN_PROVIDER_MODEL;
  if (input.input.outputFormat === "gif" &&
      !((input.endpoint === "images.generations" && input.input.generationType === "text_to_image") ||
        (input.endpoint === "images.edits" && input.input.generationType === "image_to_image"))) {
    throw new Error("GIF 仅适用于 Images 生成与编辑");
  }
  const provider: ResolvedChannel = await resolveExternalImageProvider({
    input: input.input, model: requestedModel, contractsV1: env.WORKER_CONTRACTS_V1_ENABLED,
  });
  const model = input.input.model || provider.defaultModel;
  const count = input.input.count;
  const jobId = gatewayJobId();
  const gif = prepareApiGif(input.input, provider, { userId: input.user.id, apiKeyId: input.apiKeyId, jobId, model });
  const cost = gif?.credits ?? calculateGenerationCost({
    builtInCreditCost: provider.creditCost,
    count,
    providerMode: "built_in",
  });

  let charged = false;
  let forwarding = false;
  let outputReservation: ImageReservation | null = null;
  try {
    outputReservation = await reserveManagedImageOutputs({ ownerId: input.user.id, intentKey: `output:${jobId}`, count });
    let snapshot: ApiGifSnapshot | undefined;
    if (gif) {
      snapshot = await db.$transaction(async (tx) => {
        await lockImageReferenceEpoch(tx);
        const frozen = await lockApiGif(tx, gif);
        await prechargeCredits(input.user.id, cost, tx);
        await tx.gatewayGifPrecharge.create({ data: {
          jobId, apiKeyId: input.apiKeyId, userId: input.user.id, credits: cost, requestHash: frozen.gifRequestHash, model,
        } });
        return frozen;
      });
    } else {
      await prechargeCredits(input.user.id, cost);
    }
    charged = true;

    const sourceImageUrls = input.input.sourceImages?.length
      ? await uploadSourceImages(input.input.sourceImages, input.user.id)
      : [];

    if (gif && input.signal?.aborted) {
      throw new ApiTimeoutError("GIF 请求在交接前已取消", { code: "GENERATION_WAIT_TIMEOUT", jobId });
    }
    forwarding = true;
    const response = await runThroughGateway({
      apiKeyId: input.apiKeyId,
      userId: input.user.id,
      endpoint: input.endpoint,
      jobId,
      creditsSpent: cost,
      provider: {
        channelId: provider.id,
        channelModels: generationChannelModelSnapshot(provider),
        defaultModel: provider.defaultModel,
        providerMode: "BUILT_IN",
      },
      sourceImageUrls,
      payload: {
        count,
        gif: snapshot,
        generationType:
          input.input.generationType === "image_to_image"
            ? "IMAGE_TO_IMAGE"
            : "TEXT_TO_IMAGE",
        model,
        prompt: input.input.prompt,
        negativePrompt: input.input.negativePrompt ?? null,
        moderation: input.input.moderation,
        outputCompression: input.input.outputCompression ?? null,
        outputFormat: input.input.outputFormat,
        quality: input.input.quality,
        seed: input.input.seed ?? null,
        size: input.input.size,
        responseFormat: input.responseFormat,
        stream: input.stream,
        toolChoice: input.toolChoice ?? "auto",
        tools: Array.isArray(input.tools) ? input.tools : [],
      },
      signal: input.signal,
    });
    if (gif) {
      const notEnqueued = response.headers.get(GATEWAY_GIF_NOT_ENQUEUED_HEADER) === jobId;
      const enqueued = response.headers.get(GATEWAY_GIF_ENQUEUED_HEADER) === jobId;
      if (notEnqueued && !enqueued && !response.ok) {
        if (await refundGatewayGif(gif)) {
          await closeManagedImageReservation(outputReservation).catch(() => undefined);
        }
      } else if (!enqueued) {
        // A proxy error or old gateway's generic status is not proof of
        // success or rejection. Keep the debit and expose the recovery ID.
        void response.body?.cancel().catch(() => undefined);
        logApiGifUncertain(jobId, "gateway_relay");
        return openAiErrorResponse(504, "GENERATION_WAIT_TIMEOUT", "GIF 交接结果未知，请凭任务 ID 查询，勿重复提交", jobId);
      }
      const headers = new Headers(response.headers);
      headers.delete(GATEWAY_GIF_NOT_ENQUEUED_HEADER);
      headers.delete(GATEWAY_GIF_ENQUEUED_HEADER);
      return new Response(response.body, { status: response.status, headers });
    } else if (!response.ok && !(await gatewayJobBelongsTo(jobId, input.apiKeyId))) {
      await closeManagedImageReservation(outputReservation).catch(() => undefined);
    }
    return response;
  } catch (error) {
    // 预扣后、转发前失败（如参考图上传失败）需补偿退款。
    // Once forwarding starts, runThroughGateway owns compensation. A later
    // database/read failure must not refund a response it already compensated.
    if (gif && forwarding) {
      logApiGifUncertain(jobId, "gateway_compensation");
      throw new ApiTimeoutError("GIF 交接结果未知，请凭任务 ID 查询，勿重复提交", {
        code: "GENERATION_WAIT_TIMEOUT", jobId,
      });
    }
    if (gif) {
      // Includes a possibly committed precharge transaction whose reply was lost.
      // No signed envelope has been forwarded yet, so it is safe to consume it.
      try {
        await refundGatewayGif(gif);
      } catch {
        logApiGifUncertain(jobId, "gateway_compensation");
        throw new ApiTimeoutError("GIF 预扣状态待核对，请保留任务 ID", { code: "GENERATION_WAIT_TIMEOUT", jobId });
      }
    } else if (charged && !forwarding) {
      await refundCredits(input.user.id, cost);
    }
    await closeManagedImageReservation(outputReservation).catch(() => undefined);
    throw error;
  }
}

/** generations 查询的网关转发；返回可直接返回给客户端的 Response。 */
export async function forwardGenerationQuery(input: {
  apiKeyId: string;
  jobId: string;
}): Promise<Response> {
  const env = getEnv();
  const jobId = input.jobId;
  const signature = gatewaySignature(env.AUTH_SECRET, jobId);
  try {
    return await fetch(
      `${gatewayBaseUrl()}/internal/gateway/v1/generations/${encodeURIComponent(jobId)}`,
      {
        headers: {
          [GATEWAY_SIGNATURE_HEADER]: signature,
          [GATEWAY_API_KEY_HEADER]: input.apiKeyId,
        },
        cache: "no-store",
      },
    );
  } catch {
    return openAiErrorResponse(502, "GATEWAY_UNAVAILABLE", "生成网关暂不可用", jobId);
  }
}
