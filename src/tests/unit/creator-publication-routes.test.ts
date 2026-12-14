import { beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({
  auto: vi.fn(), finish: vi.fn(), lock: vi.fn(), revalidate: vi.fn(), settle: vi.fn(),
  tx: {
    $executeRaw: vi.fn(),
    generationImage: { findUnique: vi.fn(), update: vi.fn() },
  },
}));

vi.mock("next/cache", () => ({ revalidateTag: f.revalidate }));
vi.mock("@/lib/server/current-user", () => ({
  requireCurrentUserRecord: async () => ({ id: "author" }),
  requireAdminRecord: async () => ({ id: "reviewer" }),
}));
vi.mock("@/lib/db", () => ({
  db: {
    generationImage: f.tx.generationImage,
    $transaction: async (run: (tx: typeof f.tx) => Promise<unknown>) => {
      const result = await run(f.tx);
      f.finish();
      return result;
    },
  },
}));
vi.mock("@/lib/server/works", () => ({
  getWorkMutationTarget: f.tx.generationImage.findUnique,
  getWorkById: async () => ({ id: "image" }),
  getAdminWorkById: async () => ({ id: "image" }),
}));
vi.mock("@/lib/benefits/config", () => ({ isAutoApproveShowcase: f.auto }));
vi.mock("@/lib/benefits/creator-settlement", () => ({
  lockIncentiveImage: f.lock,
  settleImagePublication: f.settle,
}));

import { PATCH as submit } from "@/app/api/me/works/[id]/showcase/route";
import { PATCH as review } from "@/app/api/admin/works/[id]/review/route";
import { POST as batch } from "@/app/api/admin/works/batch-review/route";

const context = { params: Promise.resolve({ id: "image" }) };
function request(body: object) {
  return new Request("https://studio.invalid/", {
    method: "items" in body ? "POST" : "PATCH",
    body: JSON.stringify(body),
  });
}
const image = {
  job: { userId: "author", prompt: "真实提示词不得写进奖励" },
  featuredAt: null, showcaseStatus: "PRIVATE", showPromptPublic: true,
};

beforeEach(() => {
  vi.resetAllMocks();
  f.auto.mockResolvedValue(true);
  f.tx.generationImage.findUnique.mockResolvedValue(image);
});

describe("图片首次正式公开的服务端判定", () => {
  it.each(["PENDING", "FEATURED", "TAKEDOWN_PENDING"])("自动审核也不能从 %s 再投稿", async (showcaseStatus) => {
    f.tx.generationImage.findUnique.mockResolvedValue({ ...image, showcaseStatus });
    const response = await submit(request({ action: "submit", showPromptPublic: true }), context);
    expect(response.status).toBe(409);
    expect(f.tx.generationImage.update).not.toHaveBeenCalled();
    expect(f.settle).not.toHaveBeenCalled();
    expect(f.revalidate).not.toHaveBeenCalled();
  });

  it("未明确同意时清除旧授权；先锁再读、写入并结算，提交后才刷新缓存", async () => {
    const response = await submit(request({ action: "submit", promptShared: true, authorId: "other" }), context);
    expect(await response.json()).toEqual({ data: { mediaType: "image", work: { id: "image" } } });
    expect(f.tx.$executeRaw).toHaveBeenCalledBefore(f.lock);
    expect(f.lock).toHaveBeenCalledWith(f.tx, "image");
    expect(f.lock).toHaveBeenCalledBefore(f.tx.generationImage.findUnique);
    expect(f.auto).toHaveBeenCalledWith(f.tx);
    expect(f.tx.generationImage.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ showcaseStatus: "FEATURED", showPromptPublic: false }),
    }));
    expect(f.tx.generationImage.update).toHaveBeenCalledBefore(f.settle);
    expect(f.settle).toHaveBeenCalledWith(f.tx, { authorId: "author", workId: "image", promptShared: false });
    expect(f.settle).toHaveBeenCalledBefore(f.finish);
    expect(f.finish).toHaveBeenCalledBefore(f.revalidate);
    expect(f.revalidate).toHaveBeenCalledWith("featured-works", "max");
  });

  it.each([
    [true, "  \n\t", false],
    [false, "private", false],
    [true, " actual ", true],
  ] as const)("单审仅采信作者选择 %s 和实际正向提示词 %j", async (showPromptPublic, prompt, promptShared) => {
    f.tx.generationImage.findUnique.mockResolvedValue({
      ...image, showcaseStatus: "PENDING", showPromptPublic, job: { userId: "author", prompt },
    });
    const response = await review(request({ action: "approve_feature", showPromptPublic: !showPromptPublic }), context);
    expect(response.status).toBe(200);
    expect(f.settle).toHaveBeenCalledWith(f.tx, { authorId: "author", workId: "image", promptShared });
  });

  it("拒绝冒名提交和已清理的图片", async () => {
    f.tx.generationImage.findUnique
      .mockResolvedValueOnce({ ...image, job: { ...image.job, userId: "other" } })
      .mockResolvedValueOnce({ ...image, mediaAssetId: "old", mediaAsset: { state: "DELETED", activeObjectId: null } });
    expect((await submit(request({ action: "submit" }), context)).status).toBe(404);
    expect((await submit(request({ action: "submit" }), context)).status).toBe(409);
    expect(f.tx.generationImage.update).not.toHaveBeenCalled();
    expect(f.settle).not.toHaveBeenCalled();
  });

  it("驳回下架不是首次发布，不结算", async () => {
    f.tx.generationImage.findUnique.mockResolvedValue({ ...image, showcaseStatus: "TAKEDOWN_PENDING" });
    expect((await review(request({ action: "reject_unfeature" }), context)).status).toBe(200);
    expect(f.settle).not.toHaveBeenCalled();
  });

  it("批审中结算故障不伪装为跳过，不泄漏内部信息；前面已提交的条目仍刷新", async () => {
    f.tx.generationImage.findUnique.mockResolvedValue({ ...image, showcaseStatus: "PENDING" });
    f.settle.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("CreatorLedger private details"));
    const response = await batch(request({ action: "approve_feature", items: [{ id: "first" }, { id: "second" }] }));
    expect(response.ok).toBe(false);
    expect(await response.text()).not.toContain("CreatorLedger");
    expect(f.finish).toHaveBeenCalledTimes(1);
    expect(f.revalidate).toHaveBeenCalledTimes(1);
    expect(f.finish).toHaveBeenCalledBefore(f.revalidate);
  });
});
