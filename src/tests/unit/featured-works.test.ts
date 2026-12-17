import { GenerationStatus, ShowcaseStatus } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockFindMany, mockMedia, mockVideo } = vi.hoisted(() => ({
  mockFindMany: vi.fn(),
  mockMedia: vi.fn(),
  mockVideo: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    $queryRaw: mockMedia,
    generatedVideo: { findMany: mockVideo },
    generationImage: {
      findMany: mockFindMany,
    },
  },
}));

import { listFeaturedVideosPage, listFeaturedWorksPage } from "@/lib/server/works";

function createFeaturedRecord(id: string, featuredAt: string) {
  return {
    createdAt: new Date("2026-04-23T08:00:00.000Z"),
    featuredAt: new Date(featuredAt),
    id,
    job: {
      createdAt: new Date("2026-04-23T07:00:00.000Z"),
      id: `job_${id}`,
      model: "gpt-image-1",
      negativePrompt: null,
      prompt: `prompt-${id}`,
      size: "1024x1024",
      status: GenerationStatus.SUCCEEDED,
      user: {
        avatarUrl: null,
        id: `user_${id}`,
        nickname: `作者-${id}`,
      },
      userId: `user_${id}`,
    },
    jobId: `job_${id}`,
    reviewNote: null,
    reviewedAt: null,
    reviewedBy: null,
    reviewedById: null,
    showcaseStatus: ShowcaseStatus.FEATURED,
    showPromptPublic: true,
    submittedAt: new Date("2026-04-23T08:30:00.000Z"),
    url: `https://example.com/${id}.png`,
  };
}

describe("首页精选分页查询", () => {
  beforeEach(() => {
    mockFindMany.mockReset();
    mockVideo.mockReset();
    mockMedia.mockReset().mockImplementation(({ values }: { values: string[] }) =>
      values.filter((id) => id.startsWith("work_"))
        .map((id) => ({ kind: "image", id, media: { url: `https://example.com/${id}.png` } })));
  });

  it("首屏查询按页大小下推 SQL，take 为 limit+1", async () => {
    mockFindMany.mockResolvedValueOnce(
      Array.from({ length: 24 }, (_, index) =>
        createFeaturedRecord(
          `work_${String(index + 1).padStart(3, "0")}`,
          `2026-04-${String(24 - Math.floor(index / 4)).padStart(2, "0")}T12:00:00.000Z`,
        ),
      ),
    );

    await listFeaturedWorksPage();

    expect(mockFindMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        orderBy: [{ featuredAt: "desc" }, { id: "desc" }],
        take: 25,
        where: {
          featuredAt: {
            not: null,
          },
          showcaseStatus: ShowcaseStatus.FEATURED,
        },
      }),
    );
  });

  it("带 cursor 时把 (featuredAt, id) 条件下推到 where", async () => {
    mockFindMany.mockResolvedValueOnce([
      createFeaturedRecord("work_108", "2026-04-24T10:00:00.000Z"),
    ]);

    const cursorFeaturedAt = "2026-04-25T10:00:00.000Z";
    const result = await listFeaturedWorksPage({
      cursor: Buffer.from(
        JSON.stringify({
          featuredAt: cursorFeaturedAt,
          id: "work_109",
        }),
      ).toString("base64url"),
      limit: 24,
    });

    expect(mockFindMany).toHaveBeenCalledTimes(1);
    const call = mockFindMany.mock.calls[0][0];
    expect(call.take).toBe(25);
    expect(call.where).toMatchObject({
      showcaseStatus: ShowcaseStatus.FEATURED,
      featuredAt: { not: null },
      OR: [
        { featuredAt: { lt: new Date(cursorFeaturedAt) } },
        { featuredAt: new Date(cursorFeaturedAt), id: { lt: "work_109" } },
      ],
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.id).toBe("work_108");
    expect(result.hasMore).toBe(false);
  });

  it("hasMore 为 true 时返回 nextCursor", async () => {
    mockFindMany.mockResolvedValueOnce(
      Array.from({ length: 25 }, (_, index) =>
        createFeaturedRecord(
          `work_${String(index + 1).padStart(3, "0")}`,
          `2026-04-${String(25 - index).padStart(2, "0")}T12:00:00.000Z`,
        ),
      ),
    );

    const result = await listFeaturedWorksPage({ limit: 24 });

    expect(result.items).toHaveLength(24);
    expect(result.hasMore).toBe(true);
    expect(result.nextCursor).toBeTruthy();
  });
});

it("looks up only visible rows, reuses avatar references and never expands the server-only author ID", async () => {
  const first = createFeaturedRecord("work_1", "2026-04-25T10:00:00Z");
  const second = { ...first, id: "work_2" };
  const inline = "data:image/png;base64," + "A".repeat(500_000);
  const version = "a".repeat(64);
  mockFindMany.mockResolvedValueOnce([
    { ...first, url: inline, job: { ...first.job, user: { ...first.job.user, avatarUrl: inline } } },
    second,
    createFeaturedRecord("work_3", "2026-04-24T10:00:00Z"),
  ]);
  mockMedia.mockReset().mockResolvedValueOnce([
    { id: first.job.user.id, kind: "avatar", media: { version } },
    { id: first.id, kind: "image", media: { version } },
    { id: second.id, kind: "image", media: { url: "https://origin.unit.invalid/file/img.gif?x=%2F+X" } },
  ]);
  const result = await listFeaturedWorksPage({ limit: 2 });
  expect(mockMedia).toHaveBeenCalledOnce();
  const [query] = mockMedia.mock.calls[0];
  expect(query.values).toEqual([first.job.user.id, first.id, second.id]);
  expect(query.text).toContain("sha256");
  expect(query.text).toContain('"mediaAssetId" IS NULL');
  expect(result.hasMore).toBe(true);
  expect(result.items.map((item) => item.authorAvatar)).toEqual(Array(2).fill(`/api/avatars/work_1?v=${version}`));
  expect(result.items.map((item) => item.image)).toEqual([
    `/api/works/work_1/image?v=${version}`, "https://origin.unit.invalid/file/img.gif?x=%2F+X",
  ]);
  expect(JSON.stringify(result)).not.toContain("data:image");
  expect(JSON.stringify(result)).not.toContain(first.job.user.id);
});

it("does not resurrect a removed legacy row or select the managed replica URL; keeps unavailable cards", async () => {
  const first = createFeaturedRecord("work_1", "2026-04-25T10:00:00Z");
  mockFindMany.mockResolvedValueOnce([
    first,
    { ...first, id: "work_2" },
    { ...first, id: "work_3", mediaAssetId: "asset", mediaAsset: { state: "DELETED", activeObjectId: null } },
  ]);
  mockMedia.mockReset().mockResolvedValueOnce([
    { id: first.job.user.id, kind: "avatar", media: { url: "https://cdn.unit.invalid/avatar.jpg" } },
    { id: "work_2", kind: "image", media: { url: "" } },
  ]);
  const page = await listFeaturedWorksPage();
  expect(mockMedia.mock.calls[0][0].values).not.toContain("work_3");
  expect(page.items).toMatchObject([
    { id: "work_2", availability: "unavailable", image: "", authorAvatar: "https://cdn.unit.invalid/avatar.jpg" },
    { id: "work_3", availability: "cleaned", image: "" },
  ]);
});

it("keeps featured videos, posters and likes intact while projecting video author avatars", async () => {
  const video = createFeaturedRecord("video_1", "2026-04-25T10:00:00Z");
  const version = "c".repeat(64);
  mockVideo.mockResolvedValueOnce([{
    ...video, posterUrl: video.url, url: "https://cdn.unit.invalid/1.mp4",
    durationSeconds: 9, likes: [{ userId: "viewer" }], _count: { likes: 11 },
  }]);
  mockMedia.mockReset().mockResolvedValueOnce([{ id: video.job.user.id, kind: "avatar", media: { version } }]);
  const page = await listFeaturedVideosPage({ viewerId: "viewer" });
  expect(mockMedia.mock.calls[0][0].values).toEqual([video.job.user.id]);
  expect(mockMedia.mock.calls[0][0].text).not.toContain("GenerationImage");
  expect(page.items[0]).toMatchObject({
    authorAvatar: `/api/avatars/video_1?v=${version}&video=1`,
    durationSeconds: 9, likeCount: 11, likedByMe: true, posterUrl: video.url, videoUrl: "https://cdn.unit.invalid/1.mp4",
  });
});
