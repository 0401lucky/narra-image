import { getWorkbenchRetryPlan } from "@/components/create/workbench-retry";
import type { ChannelInfo, GenerationItem } from "@/components/create/types";

const channels: ChannelInfo[] = [
  { id: "a", name: "原渠道", defaultModel: "image-a", models: ["image-a"], creditCost: 7 },
  { id: "b", name: "另一渠道", defaultModel: "image-b", models: ["image-b"], creditCost: 19 },
];
const job: GenerationItem = {
  id: "job", prompt: "A test prompt", size: "auto", model: "image-a",
  providerMode: "built_in", providerChannelId: "a", generationType: "text_to_image",
  status: "failed", images: [], createdAt: "2026-12-24T00:00:00Z", count: 2, creditsSpent: 0,
};

describe("workbench retry quote", () => {
  it("uses the record's live channel, not the draft currently selected", () => {
    expect(getWorkbenchRetryPlan(job, channels, "built_in", "b")).toEqual({
      plan: { channelId: "a", model: "image-a", quote: { total: 14, channelName: "原渠道", model: "image-a" } },
      reason: null,
    });
  });
  it("never silently changes a channel, model, or custom endpoint", () => {
    expect(getWorkbenchRetryPlan(job, channels.slice(1), "built_in", "b").plan).toBeNull();
    expect(getWorkbenchRetryPlan({...job, model: "missing"}, channels, "built_in", "a").plan).toBeNull();
    expect(getWorkbenchRetryPlan({...job, providerMode: "custom"}, channels, "custom", "a").plan).toBeNull();
  });
  it("blocks a missing reference even when all other parameters are available", () => {
    const result = getWorkbenchRetryPlan({...job, generationType: "image_to_image", sourceImageUrls: ["/media/1"], unavailableSourceCount: 1}, channels, "built_in", "a");
    expect(result.plan).toBeNull();
    expect(result.reason).toMatch(/部分参考图不可用/);
  });
});
