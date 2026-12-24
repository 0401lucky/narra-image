import "server-only";

import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";

import { calculateGifCreditCost } from "@/lib/credits";
import { channelSupportsModel } from "@/lib/generation/contracts";
import type { parseGenerateRequest } from "@/lib/generation/parse-generate-request";
import type { ResolvedChannel } from "@/lib/providers/built-in-provider";
import { imageAvailabilityInclude } from "@/lib/storage/image-availability";
import { projectGenerationSourceUrls } from "@/lib/storage/image-source-presentation";

type StudioBody = Awaited<ReturnType<typeof parseGenerateRequest>>;
type GifQuote = NonNullable<StudioBody["gifQuote"]>;
type GifChannel = Pick<ResolvedChannel,
  "id" | "defaultModel" | "models" | "creditCost" | "gifModels" | "gifFrameCount" | "gifFrameCreditCost"
>;
export type GifIntent = GifQuote & { userId: string; gifRequestHash: string; model: string };

export class GifAdmissionError extends Error {
  readonly status = 409;
  constructor(readonly code: "GIF_QUOTE_CHANGED" | "GIF_REQUEST_CONFLICT" = "GIF_QUOTE_CHANGED") {
    super(code === "GIF_REQUEST_CONFLICT"
      ? "此 GIF 请求已使用，请检查生成历史后重新提交"
      : "GIF 渠道或报价已变更，请刷新并确认后再生成");
  }
}

// Bind a retry to the normalized generation intent, not to rotating Turnstile
// tokens, random file upload destinations, or the order of incoming JSON keys.
export async function getGifIntent(userId: string, body: StudioBody): Promise<GifIntent | null> {
  if (body.outputFormat !== "gif") return null;
  if (!body.gifQuote || body.canvasRun || body.providerMode !== "built_in" || body.count !== 1) {
    throw new GifAdmissionError();
  }
  const files: string[] = [];
  for (const file of body.images) {
    files.push(createHash("sha256").update(new Uint8Array(await file.arrayBuffer())).digest("hex"));
  }
  const gifRequestHash = createHash("sha256").update(JSON.stringify([
    body.gifQuote.channelId, body.gifQuote.gifQuotedCredits, body.gifQuote.gifQuotedFrameCount,
    body.conversationId, body.replaceGenerationId, body.generationType, body.model,
    body.prompt, body.negativePrompt, body.size, body.quality, body.moderation,
    body.seed, body.aspectRatio, body.durationSeconds, body.imageUrls, files,
    // Preserve the hash of retries from clients predating the duration option.
    ...(body.gifQuote.gifFrameDurationMs === undefined ? [] : [body.gifQuote.gifFrameDurationMs]),
    // Absent for legacy/equivalent files-first requests, preserving replay.
    ...(body.referenceOrder ? [body.referenceOrder] : []),
  ])).digest("hex");
  return { ...body.gifQuote, userId, model: body.model, gifRequestHash };
}

export async function readGifReplay(
  reader: Pick<Prisma.TransactionClient, "generationJob" | "imageUrlAlias">,
  intent: GifIntent,
) {
  const { userId, gifRequestId } = intent;
  const job = await reader.generationJob.findUnique({
    where: { userId_gifRequestId: { userId, gifRequestId } },
    include: { images: { include: imageAvailabilityInclude }, videos: true },
  });
  if (!job) return null;
  if (job.clientSource !== "WEB" || job.gifRequestHash !== intent.gifRequestHash || job.studioHiddenAt) {
    throw new GifAdmissionError("GIF_REQUEST_CONFLICT");
  }
  return (await projectGenerationSourceUrls([job], reader))[0];
}

export function getGifTariff(intent: GifIntent, channel: GifChannel | null) {
  if (!channel || channel.id !== intent.channelId || !channel.gifModels.includes(intent.model)
    || !channelSupportsModel({ ...channel, model: intent.model })) {
    throw new GifAdmissionError();
  }
  // The client total is a precondition, never the debit amount.
  const gifFrameCount = intent.gifQuotedFrameCount;
  const credits = calculateGifCreditCost({ ...channel, gifFrameCount });
  if (credits !== intent.gifQuotedCredits) throw new GifAdmissionError();
  return {
    credits,
    snapshot: {
      gifFrameCount,
      gifFrameDurationMs: intent.gifFrameDurationMs ?? null,
      gifFrameCreditCost: channel.gifFrameCreditCost,
      gifBaseCreditCost: channel.creditCost,
      gifRequestId: intent.gifRequestId,
      gifRequestHash: intent.gifRequestHash,
    },
  };
}

/** Under the existing epoch lock, hold the tariff row until the debit commits.
 * No external calls while holding this lock. A concurrent edit either wins
 * first (stale quote) or takes effect for the next job. */
export async function lockGifTariff(tx: Prisma.TransactionClient, intent: GifIntent, requireDefaultFrames = false) {
  const [channel] = await tx.$queryRaw<GifChannel[]>`
    SELECT id, "defaultModel", models, "creditCost", "gifModels", "gifFrameCount", "gifFrameCreditCost"
    FROM "ProviderChannel" WHERE id = ${intent.channelId} AND "isActive" FOR SHARE
  `;
  if (requireDefaultFrames && channel?.gifFrameCount !== intent.gifQuotedFrameCount) throw new GifAdmissionError();
  return getGifTariff(intent, channel ?? null);
}
