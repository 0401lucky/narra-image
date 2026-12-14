import { ShowcaseStatus } from "@prisma/client";
import { describe, expect, it, vi, beforeEach } from "vitest";

const {
  mockCount,
  mockCreate,
  mockDelete,
  mockFindUnique,
  mockFindVideo,
  mockFindWork,
  mockGetCurrentUser,
  mockEpoch,
  mockLock,
  mockSettle,
  mockTransaction,
} = vi.hoisted(() => ({
  mockCount: vi.fn(),
  mockCreate: vi.fn(),
  mockDelete: vi.fn(),
  mockFindUnique: vi.fn(),
  mockFindVideo: vi.fn(),
  mockFindWork: vi.fn(),
  mockGetCurrentUser: vi.fn(),
  mockEpoch: vi.fn(),
  mockLock: vi.fn(),
  mockSettle: vi.fn(),
  mockTransaction: vi.fn(async (callback) =>
    callback({
      $executeRaw: mockEpoch,
      generationImage: { findUnique: mockFindWork },
      workLike: {
        count: mockCount,
        create: mockCreate,
        delete: mockDelete,
        findUnique: mockFindUnique,
      },
    }),
  ),
}));

vi.mock("@/lib/db", () => ({
  db: {
    $transaction: mockTransaction,
    generatedVideo: {
      findUnique: mockFindVideo,
    },
  },
}));

vi.mock("@/lib/benefits/creator-settlement", () => ({
  lockIncentiveImage: mockLock,
  settleImageLike: mockSettle,
}));

vi.mock("@/lib/server/current-user", () => ({
  getCurrentUserRecord: mockGetCurrentUser,
}));

import { PUT } from "@/app/api/works/[id]/like/route";

describe("作品点赞接口", () => {
  beforeEach(() => {
    mockCount.mockReset();
    mockCreate.mockReset();
    mockDelete.mockReset();
    mockFindUnique.mockReset();
    mockFindVideo.mockReset();
    mockFindWork.mockReset();
    mockGetCurrentUser.mockReset();
    mockEpoch.mockReset();
    mockLock.mockReset();
    mockSettle.mockReset();
    mockTransaction.mockClear();
  });

  it("未登录时拒绝点赞", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    const response = await PUT(new Request("https://example.com"), {
      params: Promise.resolve({ id: "work_1" }),
    });

    expect(response.status).toBe(401);
    expect(mockTransaction).not.toHaveBeenCalled();
  });

  it.each([null, ShowcaseStatus.PRIVATE, ShowcaseStatus.PENDING, ShowcaseStatus.TAKEDOWN_PENDING])(
    "锁内未找到公开图片（%s）时，不创建点赞或发放奖励",
    async (showcaseStatus) => {
      mockGetCurrentUser.mockResolvedValue({ id: "user_1" });
      mockFindWork.mockResolvedValue(showcaseStatus ? { showcaseStatus } : null);

      const response = await PUT(new Request("https://example.com"), {
        params: Promise.resolve({ id: "work_1" }),
      });

      expect(response.status).toBe(404);
      expect(mockEpoch).toHaveBeenCalledBefore(mockLock);
      expect(mockLock).toHaveBeenCalledBefore(mockFindWork);
      expect(mockCreate).not.toHaveBeenCalled();
      expect(mockSettle).not.toHaveBeenCalled();
    },
  );

  it("公开作品未点赞时创建点赞记录", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "user_1" });
    mockFindWork.mockResolvedValue({
      id: "work_1",
      showcaseStatus: ShowcaseStatus.FEATURED,
      job: { userId: "author_1" },
    });
    mockFindUnique.mockResolvedValue(null);
    mockCount.mockResolvedValue(8);

    mockSettle.mockResolvedValue({ privateMarker: "not for the viewer" });
    const response = await PUT(new Request("https://example.com?authorId=forged", {
      method: "PUT",
      body: JSON.stringify({ actorId: "forged", credits: 999, workId: "forged" }),
    }), {
      params: Promise.resolve({ id: "work_1" }),
    });

    await expect(response.json()).resolves.toEqual({
      data: {
        likeCount: 8,
        liked: true,
      },
    });
    expect(mockCreate).toHaveBeenCalledWith({
      data: {
        userId: "user_1",
        workId: "work_1",
      },
    });
    expect(mockEpoch).toHaveBeenCalledBefore(mockLock);
    expect(mockLock).toHaveBeenCalledBefore(mockFindWork);
    expect(mockCreate).toHaveBeenCalledBefore(mockSettle);
    expect(mockSettle).toHaveBeenCalledWith(mockLock.mock.calls[0][0], {
      actorId: "user_1",
      authorId: "author_1",
      workId: "work_1",
      eligible: true,
    });
  });

  it("已经点赞时再次点击会取消点赞", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "user_1" });
    mockFindWork.mockResolvedValue({
      id: "work_1",
      showcaseStatus: ShowcaseStatus.FEATURED,
      job: { userId: "author_1" },
    });
    mockFindUnique.mockResolvedValue({ id: "like_1" });
    mockCount.mockResolvedValue(7);

    const response = await PUT(new Request("https://example.com"), {
      params: Promise.resolve({ id: "work_1" }),
    });

    await expect(response.json()).resolves.toEqual({
      data: {
        likeCount: 7,
        liked: false,
      },
    });
    expect(mockDelete).toHaveBeenCalled();
    expect(mockSettle).not.toHaveBeenCalled();
  });

  it("已清理的图片只切换展示点赞且记录无效贡献", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "user_1" });
    mockFindWork.mockResolvedValue({
      showcaseStatus: ShowcaseStatus.FEATURED,
      job: { userId: "author_1" },
      mediaAssetId: "asset_1",
      mediaAsset: { state: "DELETED", activeObjectId: null },
    });
    mockCount.mockResolvedValue(1);

    const response = await PUT(new Request("https://example.com"), {
      params: Promise.resolve({ id: "work_1" }),
    });

    await expect(response.json()).resolves.toEqual({ data: { liked: true, likeCount: 1 } });
    expect(mockSettle).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eligible: false }));
  });

  it("结算异常时不返回成功或外泄内部信息", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "user_1" });
    mockFindWork.mockResolvedValue({
      showcaseStatus: ShowcaseStatus.FEATURED,
      job: { userId: "author_1" },
    });
    mockSettle.mockRejectedValue(new Error("CreatorLedger author_1 internal SQL"));

    const response = await PUT(new Request("https://example.com"), {
      params: Promise.resolve({ id: "work_1" }),
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "点赞操作失败，请稍后重试" });
  });

  it.each([false, true])("视频保留原有切换行为（已赞：%s），不进入图片激励", async (existing) => {
    mockGetCurrentUser.mockResolvedValue({ id: "user_1" });
    mockFindVideo.mockResolvedValue({ showcaseStatus: ShowcaseStatus.FEATURED });
    mockFindUnique.mockResolvedValue(existing ? { id: "like_1" } : null);
    mockCount.mockResolvedValue(existing ? 0 : 1);

    const response = await PUT(new Request("https://example.com?mediaType=video"), {
      params: Promise.resolve({ id: "video_1" }),
    });

    await expect(response.json()).resolves.toEqual({ data: { liked: !existing, likeCount: existing ? 0 : 1 } });
    expect(mockEpoch).not.toHaveBeenCalled();
    expect(mockLock).not.toHaveBeenCalled();
    expect(mockSettle).not.toHaveBeenCalled();
  });
});
