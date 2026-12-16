import type { GenerationItem } from "@/components/create/types";
import { normalizeGenerationSize } from "@/lib/generation/sizes";

import { resolveVideoSize, VIDEO_ASPECT_OPTIONS, VIDEO_DURATION_OPTIONS, VIDEO_RESOLUTION_OPTIONS } from "./constants";
import type { VideoAspectRatio, VideoChannelInfo, VideoReferenceImage, VideoResolution } from "./types";

export type VideoDraft = {
  generationType: "text_to_video" | "image_to_video";
  prompt: string;
  referenceImage: VideoReferenceImage | null;
  selectedChannelId: string | null;
  model: string;
  durationSeconds: number;
  aspectRatio: VideoAspectRatio;
  resolution: VideoResolution;
};

export function initialVideoDraft(channel?: VideoChannelInfo): VideoDraft {
  return {
    generationType: "text_to_video",
    prompt: "",
    referenceImage: null,
    selectedChannelId: channel?.id ?? null,
    model: channel?.defaultModel || "sora-2",
    durationSeconds: 8,
    aspectRatio: "16:9",
    resolution: "720p",
  };
}

// 旧记录可能保留原始 video size，也可能已被通用尺寸校验按 16 对齐。
export function restoreVideoDraft(job: GenerationItem, channels: VideoChannelInfo[]): VideoDraft | null {
  if (
    job.status !== "failed" || job.providerMode !== "built_in" ||
    (job.generationType !== "text_to_video" && job.generationType !== "image_to_video")
  ) return null;
  const matchingChannels = channels.filter((channel) =>
    (!job.providerChannelId || job.providerChannelId === channel.id) &&
    (channel.defaultModel === job.model || channel.models.includes(job.model)),
  );
  if (matchingChannels.length !== 1) return null;

  const duration = VIDEO_DURATION_OPTIONS.find(({ value }) => value === job.durationSeconds);
  if (!duration) return null;
  for (const { value: aspectRatio } of VIDEO_ASPECT_OPTIONS) {
    if (job.aspectRatio && job.aspectRatio !== aspectRatio) continue;
    const resolution = VIDEO_RESOLUTION_OPTIONS.find(({ value }) => {
      const size = resolveVideoSize(aspectRatio, value);
      return size === job.size || normalizeGenerationSize(size) === job.size;
    });
    if (resolution) {
      return {
        generationType: job.generationType,
        prompt: job.prompt,
        referenceImage: null,
        selectedChannelId: matchingChannels[0].id,
        model: job.model,
        durationSeconds: duration.value,
        aspectRatio,
        resolution: resolution.value,
      };
    }
  }
  return null;
}
