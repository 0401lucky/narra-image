import { calculateGifCreditCost } from "@/lib/credits";
import type { ChannelInfo, GenerationItem, ProviderSelectionMode, StudioGifQuote } from "./types";

export const GIF_FRAME_DURATIONS = [50, 80, 100, 120, 150, 200, 250, 300, 400, 500, 750, 1000];
export const DEFAULT_GIF_FRAME_DURATION = 150;

// 只有显式选择的内置渠道可以报价；渠道下线后绝不回落到第一个同名模型。
export function getStudioGifQuote(
  mode: ProviderSelectionMode,
  channel: ChannelInfo | null | undefined,
  model: string,
  frameCount?: number | null,
  frameDurationMs?: number | null,
): StudioGifQuote | null {
  if (mode !== "built_in" || !channel?.id || channel.id === "__env__" || !channel.gifModels?.includes(model)) return null;
  if (model !== channel.defaultModel && !channel.models.includes(model)) return null;
  const { creditCost, gifFrameCreditCost } = channel;
  const gifFrameCount = frameCount ?? channel.gifFrameCount;
  if (gifFrameCount == null || gifFrameCreditCost == null) return null;
  return {
    base: creditCost,
    frames: gifFrameCount,
    frameDurationMs: frameDurationMs ?? DEFAULT_GIF_FRAME_DURATION,
    perFrame: gifFrameCreditCost,
    total: calculateGifCreditCost({ creditCost, gifFrameCount, gifFrameCreditCost }),
  };
}

export function getGifHistoryQuote(
  record: GenerationItem,
  channels: ChannelInfo[],
  mode: ProviderSelectionMode,
) {
  if (record.providerMode !== "built_in" || record.outputFormat !== "gif") return null;
  return getStudioGifQuote(mode, channels.find((channel) => channel.id === record.providerChannelId),
    record.model, record.gifFrameCount, record.gifFrameDurationMs);
}

type GifIntent = {
  selectedChannelId: string | null;
  model: string;
  prompt: string;
  negativePrompt: string;
  quality: string;
  moderation: string;
  size: string;
  referenceImages: Array<{ id: string; sourceUrl?: string }>;
};

// 仅在当前账户的工作台内存保留未收到明确回执的请求；不保存人机票据、密钥或上传文件。
export function gifIntentKey(snapshot: GifIntent, quote: StudioGifQuote, retryId?: string) {
  return JSON.stringify([
    retryId, snapshot.selectedChannelId, snapshot.model, snapshot.prompt, snapshot.size,
    quote.frames, quote.frameDurationMs,
    snapshot.quality, snapshot.moderation, snapshot.referenceImages.length ? null : snapshot.negativePrompt,
    snapshot.referenceImages.map((image) => image.sourceUrl ?? image.id),
  ]);
}
