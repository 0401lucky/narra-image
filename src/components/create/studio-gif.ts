import { calculateGifCreditCost } from "@/lib/credits";
import type { ChannelInfo, GenerationItem, ProviderSelectionMode, StudioGifQuote } from "./types";

// 只有显式选择的内置渠道可以报价；渠道下线后绝不回落到第一个同名模型。
export function getStudioGifQuote(
  mode: ProviderSelectionMode,
  channel: ChannelInfo | null | undefined,
  model: string,
): StudioGifQuote | null {
  if (mode !== "built_in" || !channel?.id || channel.id === "__env__" || !channel.gifModels?.includes(model)) return null;
  if (model !== channel.defaultModel && !channel.models.includes(model)) return null;
  const { creditCost, gifFrameCount, gifFrameCreditCost } = channel;
  if (gifFrameCount == null || gifFrameCreditCost == null) return null;
  return {
    base: creditCost,
    frames: gifFrameCount,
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
  return getStudioGifQuote(mode, channels.find((channel) => channel.id === record.providerChannelId), record.model);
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
export function gifIntentKey(snapshot: GifIntent, retryId?: string) {
  return JSON.stringify([
    retryId, snapshot.selectedChannelId, snapshot.model, snapshot.prompt, snapshot.size,
    snapshot.quality, snapshot.moderation, snapshot.referenceImages.length ? null : snapshot.negativePrompt,
    snapshot.referenceImages.map((image) => image.sourceUrl ?? image.id),
  ]);
}
