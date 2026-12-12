import { getGenerationDisplayStatus } from "@/components/create/generation-display-status";
import type { GenerationItem } from "@/components/create/types";

const pending: GenerationItem = {
  id: "job", createdAt: "2026-12-12T04:00:00.000Z", count: 1, creditsSpent: 3,
  status: "pending", generationType: "text_to_image", providerMode: "built_in",
  prompt: "星鲸巡游", model: "test", size: "auto", images: [],
};

describe("生图工作台的显示状态", () => {
  it("只将进行中的本地请求或服务端已受理的任务显示为正在取消", () => {
    expect(getGenerationDisplayStatus(pending)).toBe("pending");
    expect(getGenerationDisplayStatus({ ...pending, cancelRequestedAt: "invalid" })).toBe("pending");
    expect(getGenerationDisplayStatus(pending, true)).toBe("cancelling");
    expect(getGenerationDisplayStatus({ ...pending, cancelRequestedAt: pending.createdAt })).toBe("cancelling");
  });

  it("终态优先于任何待确认的取消信号，旧记录不从错误文案推断已取消", () => {
    const failed: GenerationItem = {
      ...pending, status: "failed", cancelRequestedAt: pending.createdAt, errorMessage: "用户取消生成。",
    };
    expect(getGenerationDisplayStatus(failed, true)).toBe("failed");
    expect(getGenerationDisplayStatus({ ...failed, errorCode: "GENERATION_CANCELLED" }, true)).toBe("cancelled");
    expect(getGenerationDisplayStatus({ ...failed, status: "succeeded" }, true)).toBe("failed");
    expect(getGenerationDisplayStatus({
      ...failed, status: "succeeded", images: [{ id: "image", url: "", availability: "cleaned" }],
    }, true)).toBe("succeeded");
  });
});
