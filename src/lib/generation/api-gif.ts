import "server-only";

import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";

import { ApiAuthError } from "@/lib/api-errors";
import { stringifyLogRecord } from "@/lib/logging/redact";
import { calculateGifCreditCost } from "@/lib/credits";
import type { ExternalGenerationRequest } from "@/lib/generation/external-api";
import { GifAdmissionError, lockGifTariff } from "@/lib/generation/studio-gif";
import { getGenerationChannelForModel, type ResolvedChannel } from "@/lib/providers/built-in-provider";

export type ApiGifSnapshot = {
  gifFrameCount: number;
  gifFrameDurationMs: number;
  gifBaseCreditCost: number;
  gifFrameCreditCost: number;
  gifRequestId: string;
  gifRequestHash: string;
};

export function resolveExternalImageProvider({
  input, model, contractsV1,
}: { input: ExternalGenerationRequest; model: string; contractsV1: boolean }) {
  if (input.outputFormat !== "gif") return getGenerationChannelForModel(model);
  if (!contractsV1 || input.count !== 1 || input.outputCompression != null ||
      !["text_to_image", "image_to_image"].includes(input.generationType)) {
    throw new Error("GIF 仅支持启用 Worker v1 的 Images 单次生成或编辑");
  }
  return getGenerationChannelForModel(model, { gif: true, useChannelDefault: !input.model });
}

export function prepareApiGif(
  input: ExternalGenerationRequest,
  provider: ResolvedChannel,
  identity: { userId: string; apiKeyId: string; jobId: string; model: string },
) {
  if (input.outputFormat !== "gif") return null;
  if (provider.id === "__env__" || !provider.gifModels.includes(identity.model)) throw new GifAdmissionError();
  const frameCount = input.gifFrameCount ?? provider.gifFrameCount;
  const duration = input.gifFrameDurationMs ?? 150;
  const credits = calculateGifCreditCost({ ...provider, gifFrameCount: frameCount });
  const inputs = (input.sourceImages ?? []).map(({ data, mimeType }) =>
    [mimeType, createHash("sha256").update(data).digest("hex")]);
  const hash = createHash("sha256").update(JSON.stringify([
    "API", identity.userId, identity.apiKeyId, identity.jobId, provider.id, identity.model,
    input.prompt, input.negativePrompt ?? null, input.generationType, input.size,
    input.quality, input.moderation, input.seed ?? null, frameCount, duration,
    provider.creditCost, provider.gifFrameCreditCost, credits, inputs,
  ])).digest("hex");

  return {
    identity,
    frameCount,
    duration,
    usedDefaultFrames: input.gifFrameCount === undefined,
    baseCredits: provider.creditCost,
    frameCredits: provider.gifFrameCreditCost,
    credits,
    intent: {
      userId: identity.userId, model: identity.model, channelId: provider.id,
      gifQuotedCredits: credits, gifQuotedFrameCount: frameCount, gifFrameDurationMs: duration,
      gifRequestId: identity.jobId, gifRequestHash: hash,
    },
  };
}

export async function lockApiGif(tx: Prisma.TransactionClient, gif: NonNullable<ReturnType<typeof prepareApiGif>>) {
  const tariff = await lockGifTariff(tx, gif.intent, gif.usedDefaultFrames);
  if (tariff.snapshot.gifBaseCreditCost !== gif.baseCredits ||
      tariff.snapshot.gifFrameCreditCost !== gif.frameCredits) throw new GifAdmissionError();
  const { apiKeyId, userId } = gif.identity;
  const [key] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "ApiKey"
    WHERE id = ${apiKeyId} AND "userId" = ${userId} AND "revokedAt" IS NULL
    FOR SHARE
  `;
  if (!key) throw new ApiAuthError("API Key 已失效");
  return { ...tariff.snapshot, gifFrameDurationMs: gif.duration } satisfies ApiGifSnapshot;
}


export function logApiGifUncertain(jobId: string, stage: "direct_debit" | "direct_enable_worker" | "gateway_relay" | "gateway_compensation") {
  console.warn(stringifyLogRecord({
    component: "external_images_api",
    event: "api_gif_handoff_unknown",
    code: "GENERATION_WAIT_TIMEOUT",
    jobId,
    stage,
  }));
}
