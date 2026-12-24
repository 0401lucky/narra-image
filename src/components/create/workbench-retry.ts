import { calculateGenerationCost } from "@/lib/credits";

import type { ChannelInfo, GenerationItem, ProviderSelectionMode } from "./types";
import { getGifHistoryQuote } from "./studio-gif";
import { getGenerationSourceImageUrls, toReusableGenerationConfig } from "./utils";

type RetryPlan = {
  channelId: string;
  model: string;
  quote: { total: number; channelName: string; model: string };
};

/** The same decision supplies both the visible quote and the actual retry target. */
export function getWorkbenchRetryPlan(
  record: GenerationItem,
  channels: ChannelInfo[],
  providerMode: ProviderSelectionMode,
  selectedChannelId: string | null,
): { plan: RetryPlan | null; reason: string | null } {
  const sources = getGenerationSourceImageUrls(record);
  if (record.generationType === "image_to_image" && (!sources.length || (record.unavailableSourceCount ?? 0) > 0)) {
    return { plan: null, reason: sources.length
      ? "部分参考图不可用，未重新生成。点「复用参数」后补齐参考图。"
      : "原参考图不可用，未重新生成。点「复用参数」后添加参考图。" };
  }
  // History does not contain the custom API endpoint/credentials needed to confirm a repeat bill.
  if (record.providerMode === "custom" || providerMode === "custom") {
    return { plan: null, reason: "请先复用参数并核对渠道，再生成。" };
  }
  const channelId = record.providerChannelId ?? selectedChannelId;
  const channel = channels.find((item) => item.id === channelId);
  if (!channel || (!channel.models.includes(record.model) && channel.defaultModel !== record.model)) {
    return { plan: null, reason: "原渠道或模型不可用。请复用参数并核对设置。" };
  }
  const config = toReusableGenerationConfig(record, channels.map((item) => item.id));
  const gif = getGifHistoryQuote(record, channels, providerMode);
  if (config.outputFormat === "gif" && !gif) {
    return { plan: null, reason: "原 GIF 渠道或模型不可用。" };
  }
  return { plan: {
    channelId: channel.id,
    model: record.model,
    quote: {
      total: gif?.total ?? calculateGenerationCost({ providerMode, builtInCreditCost: channel.creditCost, count: config.count }),
      channelName: channel.name,
      model: record.model,
    },
  }, reason: null };
}
