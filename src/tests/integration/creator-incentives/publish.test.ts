import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { PATCH as submit } from "@/app/api/me/works/[id]/showcase/route";
import { PATCH as featureJob } from "@/app/api/admin/generations/[id]/feature/route";
import { PATCH as review } from "@/app/api/admin/works/[id]/review/route";
import { POST as batch } from "@/app/api/admin/works/batch-review/route";
import { PUT as like } from "@/app/api/works/[id]/like/route";
import { updateBenefitConfig } from "@/lib/benefits/config";
import { getCreatorConfig, saveCreatorConfig } from "@/lib/benefits/creator-config";
import { DEFAULT_CREATOR_CONFIG, PUBLICATION_IDS, type CreatorRuleId } from "@/lib/benefits/creator-rules";
import { db } from "@/lib/db";

// The suite setup verifies the isolated PostgreSQL server and owner sentinel.
// Only session identity and Next's cache context are fixtures.
const refresh = vi.hoisted(() => {
  vi.stubEnv("AUTH_SECRET", "synthetic-creator-publication-tests-only");
  return vi.fn();
});
const viewer = new AsyncLocalStorage<string>();
vi.mock("next/cache", () => ({ revalidateTag: refresh }));
vi.mock("@/lib/auth/session", () => ({
  readSession: async () => ({ userId: viewer.getStore(), role: "user" }),
}));

const reviewer = randomUUID();
let author: string;
beforeAll(async () => {
  await db.user.create({ data: {
    id: reviewer, email: reviewer + "@example.test", role: "ADMIN", adminPermissions: ["works.review"], credits: 0,
  } });
});
beforeEach(async () => {
  author = randomUUID();
  await db.user.create({ data: { id: author, email: author + "@example.test", credits: 0 } });
  refresh.mockClear();
});
afterEach(() => vi.useRealTimers());
afterAll(async () => {
  await db.$disconnect();
  vi.unstubAllEnvs();
});

async function configure(autoApproveShowcase: boolean, rules: readonly CreatorRuleId[] = PUBLICATION_IDS) {
  await updateBenefitConfig({ autoApproveShowcase });
  const config = structuredClone(DEFAULT_CREATOR_CONFIG);
  config.version = (await getCreatorConfig(db)).version;
  for (const rule of rules) config.rules[rule].enabled = true;
  expect(await db.$transaction((tx) => saveCreatorConfig(tx, config, "fixture-config-admin"))).not.toBeNull();
}

async function job(prompt = "private prompt sentinel") {
  return db.generationJob.create({ data: {
    userId: author, providerMode: "BUILT_IN", model: "fixture", prompt,
    negativePrompt: "negative sentinel", size: "auto", count: 1, status: "SUCCEEDED",
  } });
}

async function image(prompt?: string) {
  const created = await db.generationImage.create({
    data: { jobId: (await job(prompt)).id, url: "https://example.test/synthetic.png" },
  });
  return created.id;
}

function request(body: object, method = "PATCH") {
  return new Request("https://studio.invalid", { method, body: JSON.stringify(body) });
}
function owner(id: string, action = "submit", showPromptPublic?: boolean) {
  return viewer.run(author, () => submit(request({ action, showPromptPublic }), { params: Promise.resolve({ id }) }));
}
function moderate(id: string, action = "approve_feature", actor: string = reviewer) {
  return viewer.run(actor, () => review(request({ action, showPromptPublic: true }), { params: Promise.resolve({ id }) }));
}
function approve(items: { id: string; mediaType?: "video" }[]) {
  return viewer.run(reviewer, () => batch(request({ action: "approve_feature", items }, "POST")));
}
async function checkCredits(credits: number, entries: number) {
  expect(await db.user.findUniqueOrThrow({ where: { id: author }, select: { credits: true } })).toEqual({ credits });
  const rows = await db.creatorLedger.findMany({ where: { authorId: author } });
  expect(rows).toHaveLength(entries);
  expect(rows.reduce((total, row) => total + row.credits, 0)).toBe(credits);
  expect(JSON.stringify(rows)).not.toContain("private prompt sentinel");
  expect(JSON.stringify(rows)).not.toContain("negative sentinel");
}

describe("三条图片发布路径：真实 PostgreSQL 事务", () => {
  it("失效会话不能投稿；单独标记任务精选不公开图片、不能点赞，也不产生激励事实", async () => {
    await configure(true);
    const id = await image();
    const { jobId } = await db.generationImage.findUniqueOrThrow({ where: { id } });
    const expired = await viewer.run(randomUUID(), () => submit(request({ action: "submit" }), {
      params: Promise.resolve({ id }),
    }));
    expect(expired.status).toBe(401);
    const feature = await viewer.run(reviewer, () => featureJob(request({ featured: true }), {
      params: Promise.resolve({ id: jobId }),
    }));
    expect(feature.status).toBe(200);
    expect(await db.generationImage.findUnique({ where: { id } })).toMatchObject({ showcaseStatus: "PRIVATE" });
    const denied = await viewer.run(reviewer, () => like(request({}, "PUT"), { params: Promise.resolve({ id }) }));
    expect(denied.status).toBe(404);
    expect(await db.creatorLike.count({ where: { authorId: author } })).toBe(0);
    expect(await db.creatorPublication.count({ where: { authorId: author } })).toBe(0);
    await checkCredits(0, 0);
  });

  it("自动公开和另一张图的点赞竞争最后 1 分，均保留合法业务事实但只发一次，跨日不补领", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T15:59:59.000Z"));
    await configure(true, ["IMAGE_PUBLIC", "IMAGE_LIKED"]);
    const [a, b] = await Promise.all([image(), image()]);
    expect((await owner(a)).status).toBe(200);
    await checkCredits(5, 1);
    const config = await getCreatorConfig(db);
    config.rules.IMAGE_PUBLIC.credits = 1;
    config.dailyCreditLimit = 6;
    expect(await db.$transaction((tx) => saveCreatorConfig(tx, config, "fixture-config-admin"))).not.toBeNull();
    const toggle = () => viewer.run(reviewer, () => like(request({}, "PUT"), { params: Promise.resolve({ id: a }) }));
    const [publish, thumbsUp] = await Promise.all([owner(b), toggle()]);
    expect(publish.status).toBe(200);
    expect(await thumbsUp.json()).toEqual({ data: { liked: true, likeCount: 1 } });
    expect(await db.creatorLike.count({ where: { authorId: author, valid: true } })).toBe(1);
    expect(await db.creatorPublication.count({ where: { authorId: author } })).toBe(2);
    await checkCredits(6, 2);
    vi.setSystemTime(new Date("2026-12-14T16:00:00.000Z"));
    expect((await moderate(b, "force_takedown")).status).toBe(200);
    expect((await owner(b)).status).toBe(200);
    expect((await toggle()).status).toBe(200);
    expect((await toggle()).status).toBe(200);
    await checkCredits(6, 2);
  });

  it("自动审核并发重试只结算一次，首图 +27、第二张隐藏 +5；驳回下架及下架重投都不重发", async () => {
    await configure(true);
    const first = await image();
    const second = await image();
    const retries = await Promise.all(Array.from({ length: 4 }, () => owner(first, "submit", true)));
    expect(retries.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    await checkCredits(27, 3);
    expect((await owner(second, "submit", false)).status).toBe(200);
    await checkCredits(32, 4);

    expect((await owner(first, "request_unfeature")).status).toBe(200);
    expect((await moderate(first, "reject_unfeature")).status).toBe(200);
    for (const share of [false, true]) {
      expect((await owner(first, "request_unfeature")).status).toBe(200);
      expect((await moderate(first, "approve_unfeature")).status).toBe(200);
      expect((await owner(first, "submit", share)).status).toBe(200);
    }
    expect((await moderate(second, "force_takedown")).status).toBe(200);
    expect((await owner(second, "submit", true)).status).toBe(200);
    expect(await db.creatorPublication.findUniqueOrThrow({ where: { workId: second } })).toMatchObject({ promptShared: false });
    await checkCredits(32, 4);
  });

  it("仅开提示词：撤回和拒稿不消耗，首次实际通过才判定；管理员不能代为授权", async () => {
    await configure(false, ["PROMPT_SHARED"]);
    const first = await image();
    expect((await owner(first)).status).toBe(200);
    expect((await owner(first, "withdraw")).status).toBe(200);
    expect((await owner(first, "submit", false)).status).toBe(200);
    expect((await moderate(first, "reject_feature")).status).toBe(200);
    expect(await db.creatorPublication.count({ where: { authorId: author } })).toBe(0);
    expect((await owner(first, "submit", true)).status).toBe(200);
    expect((await moderate(first, "approve_feature", author)).status).toBe(403);
    expect((await moderate(first)).status).toBe(200);
    await checkCredits(2, 1);
    for (const [prompt, consent] of [["  \n\t", true], ["hidden", false], ["no consent", undefined]] as const) {
      const id = await image(prompt);
      expect((await owner(id, "submit", consent)).status).toBe(200);
      expect((await moderate(id)).status).toBe(200);
      expect(await db.creatorPublication.findUniqueOrThrow({ where: { workId: id } })).toMatchObject({ promptShared: false });
    }
    await checkCredits(2, 1);
  });

  it("以实际审核时的规则为准；自动审核切换后不能抢先公开待审稿，撤回和审批只能成功一个", async () => {
    await configure(false, []);
    const pending = await image();
    expect((await owner(pending, "submit", true)).status).toBe(200);
    await configure(true, ["PROMPT_SHARED"]);
    expect((await owner(pending, "submit", false)).status).toBe(409);
    expect((await moderate(pending)).status).toBe(200);
    await checkCredits(2, 1);

    await configure(false);
    const competing = await image();
    expect((await owner(competing, "submit", true)).status).toBe(200);
    const [withdraw, approveOne] = await Promise.all([owner(competing, "withdraw"), moderate(competing)]);
    expect([withdraw.status, approveOne.status].sort()).toEqual([200, 409]);
    const approved = approveOne.status === 200;
    expect(await db.generationImage.findUniqueOrThrow({ where: { id: competing } })).toMatchObject({
      showcaseStatus: approved ? "FEATURED" : "PRIVATE",
    });
    expect(await db.creatorPublication.count({ where: { workId: competing } })).toBe(approved ? 1 : 0);
    await checkCredits(approved ? 9 : 2, approved ? 3 : 1);
  });

  it("全关时只记录事实；随后开启、跨日重投不可补领，视频没有图片奖励", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T15:59:59.000Z"));
    await configure(true, []);
    const first = await image();
    expect((await owner(first, "submit", true)).status).toBe(200);
    expect((await moderate(first, "force_takedown")).status).toBe(200);
    await checkCredits(0, 0);
    vi.setSystemTime(new Date("2026-12-14T16:00:00.000Z"));
    await configure(true);
    expect((await owner(first, "submit", true)).status).toBe(200);
    const video = await db.generatedVideo.create({ data: { jobId: (await job()).id, url: "https://example.test/v.mp4" } });
    const response = await viewer.run(author, () => submit(request({ action: "submit", mediaType: "video" }), {
      params: Promise.resolve({ id: video.id }),
    }));
    expect(await response.json()).toEqual({ data: { work: null, mediaType: "video" } });
    expect(await db.creatorPublication.count({ where: { authorId: author } })).toBe(1);
    await checkCredits(0, 0);
    expect((await owner(await image(), "submit", true)).status).toBe(200);
    await checkCredits(7, 2);
  });

  it("单审与批审竞争同一张图，不同图片竞争作者首作，撤权后的请求不可审核", async () => {
    await configure(false);
    const [a, b, c] = await Promise.all([image(), image(), image()]);
    for (const id of [a, b, c]) expect((await owner(id, "submit", true)).status).toBe(200);
    const [one, many, other] = await Promise.all([moderate(a), approve([{ id: a }]), moderate(b)]);
    expect([200, 409]).toContain(one.status);
    expect(other.status).toBe(200);
    expect(await many.json()).toEqual({ data: one.status === 200
      ? { skippedCount: 1, skippedIds: [a], updatedCount: 0, updatedIds: [] }
      : { skippedCount: 0, skippedIds: [], updatedCount: 1, updatedIds: [a] } });
    expect(await db.creatorLedger.count({ where: { authorId: author, ruleId: "AUTHOR_FIRST_IMAGE" } })).toBe(1);
    await checkCredits(34, 5);
    await db.user.update({ where: { id: reviewer }, data: { adminPermissions: [] } });
    try {
      expect((await moderate(c)).status).toBe(403);
      expect((await approve([{ id: c }])).status).toBe(403);
      expect(await db.generationImage.findUnique({ where: { id: c } })).toMatchObject({ showcaseStatus: "PENDING" });
      await checkCredits(34, 5);
    } finally {
      await db.user.update({ where: { id: reviewer }, data: { adminPermissions: ["works.review"] } });
    }
  });

  it("50 件混合批审：44 张合格图片、2 个视频、4 个跳过，日限合计 41 分；超额不跨日补发", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T15:59:59.000Z"));
    await configure(false);
    const jobId = (await job()).id;
    const ids = Array.from({ length: 44 }, () => randomUUID());
    const videos = [randomUUID(), randomUUID()];
    await db.generationImage.createMany({ data: ids.map((id) => ({
      id, jobId, url: "https://example.test/work.png", showcaseStatus: "PENDING", showPromptPublic: true,
    })) });
    await db.generatedVideo.createMany({ data: videos.map((id) => ({
      id, jobId, url: "https://example.test/mock.mp4", showcaseStatus: "PENDING",
    })) });
    const hidden = await image();
    const already = await image();
    await db.generationImage.update({ where: { id: already }, data: { showcaseStatus: "FEATURED", featuredAt: new Date() } });
    const skippedIds = [hidden, already, randomUUID(), ids[0]];
    const result = await approve([
      ...ids.map((id) => ({ id })), ...videos.map((id) => ({ id, mediaType: "video" as const })),
      ...skippedIds.map((id) => ({ id })),
    ]);
    expect(await result.json()).toEqual({
      data: { updatedIds: [...ids, ...videos], updatedCount: 46, skippedCount: 4, skippedIds },
    });
    expect(refresh).toHaveBeenCalledExactlyOnceWith("featured-works", "max");
    expect(await db.creatorPublication.count({ where: { authorId: author } })).toBe(44);
    expect(await db.generatedVideo.count({ where: { id: { in: videos }, showcaseStatus: "FEATURED" } })).toBe(2);
    await checkCredits(41, 7);
    vi.setSystemTime(new Date("2026-12-14T16:00:00.000Z"));
    expect((await moderate(ids[43], "force_takedown")).status).toBe(200);
    expect((await owner(ids[43], "submit", true)).status).toBe(200);
    expect((await moderate(ids[43])).status).toBe(200);
    await checkCredits(41, 7);
  });

  it("余额写入失败回滚公开状态、首作和流水；修复后重试可结算且只刷新一次", async () => {
    await configure(true);
    const id = await image();
    await db.$executeRaw`ALTER TABLE "User" ADD CONSTRAINT "publication_failure_test" CHECK (credits < 27) NOT VALID`;
    try {
      const response = await owner(id, "submit", true);
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: "作品状态更新失败，请稍后重试" });
      expect(refresh).not.toHaveBeenCalled();
      expect(await db.generationImage.findUnique({ where: { id } })).toMatchObject({ showcaseStatus: "PRIVATE" });
      expect(await db.creatorPublication.count({ where: { authorId: author } })).toBe(0);
      expect(await db.creatorFirstPublication.count({ where: { authorId: author } })).toBe(0);
      await checkCredits(0, 0);
    } finally {
      await db.$executeRaw`ALTER TABLE "User" DROP CONSTRAINT "publication_failure_test"`;
    }
    expect((await owner(id, "submit", true)).status).toBe(200);
    expect(refresh).toHaveBeenCalledExactlyOnceWith("featured-works", "max");
    await checkCredits(27, 3);
  });
});
