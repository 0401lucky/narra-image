// @vitest-environment node

import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PUT } from "@/app/api/works/[id]/like/route";
import { getCreatorConfig, saveCreatorConfig } from "@/lib/benefits/creator-config";
import { DEFAULT_CREATOR_CONFIG, MILESTONE_IDS, type CreatorConfig, type CreatorRuleId } from "@/lib/benefits/creator-rules";
import { db } from "@/lib/db";
import { lockImageReferenceEpoch } from "@/lib/storage/image-reference-lock";

// The runner verifies its database sentinel first. Only the session is a
// fixture; current-user checks, the actual endpoint and every write are real.
vi.hoisted(() => vi.stubEnv("AUTH_SECRET", "synthetic-creator-likes-test-only"));
const viewer = new AsyncLocalStorage<string>();
vi.mock("@/lib/auth/session", () => ({
  readSession: async () => ({ userId: viewer.getStore(), role: "user" }),
}));

async function configure(ids: CreatorRuleId[], edit?: (config: CreatorConfig) => void) {
  const config = structuredClone(DEFAULT_CREATOR_CONFIG);
  config.version = (await getCreatorConfig(db)).version;
  for (const id of ids) config.rules[id].enabled = true;
  edit?.(config);
  expect(await db.$transaction((tx) => saveCreatorConfig(tx, config, "likes-admin"))).not.toBeNull();
}

async function users(count: number) {
  const ids = Array.from({ length: count }, () => randomUUID());
  await db.user.createMany({ data: ids.map((id) => ({ id, email: `${id}@example.test`, credits: 0 })) });
  return ids;
}

async function works(count = 1) {
  const [authorId] = await users(1);
  const job = await db.generationJob.create({
    data: { userId: authorId, providerMode: "BUILT_IN", model: "fixture", prompt: "test", size: "auto", count, status: "SUCCEEDED" },
  });
  const ids = Array.from({ length: count }, () => randomUUID());
  await db.generationImage.createMany({
    data: ids.map((id) => ({
      id, jobId: job.id, url: "https://example.test/fixture.png", showcaseStatus: "FEATURED", featuredAt: new Date(),
    })),
  });
  return { authorId, ids };
}

function request(actorId: string, id: string) {
  return viewer.run(actorId, () => PUT(
    new Request(`https://example.test/api/works/${id}/like`, { method: "PUT" }),
    { params: Promise.resolve({ id }) },
  ));
}

async function waitForLikeBlock(ownerPid: number) {
  // Observe from another connection so the transaction cannot cache a stale view.
  for (let attempt = 0; attempt < 100; attempt++) {
    const [wait] = await db.$queryRaw<{ locktype: string; mode: string }[]>`
      SELECT locktype, mode FROM pg_locks
      WHERE NOT granted AND ${ownerPid}::int = ANY(pg_blocking_pids(pid))
    `;
    if (wait) return wait;
    await delay(15);
  }
  throw new Error("Expected pending like request to block on the concurrent transaction");
}

async function toggle(actorId: string, id: string) {
  const response = await request(actorId, id);
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body).toEqual({ data: { liked: expect.any(Boolean), likeCount: expect.any(Number) } });
  return body.data as { liked: boolean; likeCount: number };
}

async function checkPayout(authorId: string, credits: number, entries: number) {
  expect(await db.user.findUniqueOrThrow({ where: { id: authorId }, select: { credits: true } })).toEqual({ credits });
  const rows = await db.creatorLedger.findMany({ where: { authorId }, select: { credits: true } });
  expect(rows).toHaveLength(entries);
  expect(rows.reduce((sum, row) => sum + row.credits, 0)).toBe(credits);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T15:59:59.000Z"));
});
afterEach(() => { vi.useRealTimers(); });
afterAll(async () => {
  await db.$disconnect();
  vi.unstubAllEnvs();
});

describe("图片点赞：PostgreSQL 多连接 + PUT 真实事务", () => {
  it("10 个不同用户的首次赞为作者发 20 分；重复切换、跨日、改价和提高已获档位不重发", async () => {
    await configure(["IMAGE_LIKED", "LIKE_MILESTONE_1"]);
    const { authorId, ids: [workId] } = await works();
    const actors = await users(11);
    const results = await Promise.all(actors.slice(0, 10).map((id) => toggle(id, workId)));
    expect(results.every((row) => row.liked)).toBe(true);
    expect(results.map((row) => row.likeCount).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    await checkPayout(authorId, 20, 11);
    expect(await db.user.count({ where: { id: { in: actors }, credits: { not: 0 } } })).toBe(0);

    vi.setSystemTime(new Date("2026-12-14T16:00:00.000Z"));
    await configure(["IMAGE_LIKED", "LIKE_MILESTONE_1"], ({ rules }) => {
      rules.IMAGE_LIKED.credits = 7;
      rules.LIKE_MILESTONE_1.threshold = 11;
    });
    const repeated = await Promise.all(Array.from({ length: 6 }, () => toggle(actors[0], workId)));
    expect(repeated.filter((r) => r.liked)).toHaveLength(3);
    expect(await db.creatorLike.count({ where: { workId, valid: true } })).toBe(10);
    await checkPayout(authorId, 20, 11);
    expect(await toggle(actors[10], workId)).toEqual({ liked: true, likeCount: 11 });
    await checkPayout(authorId, 27, 12);
    expect(await db.creatorLedger.count({ where: { authorId, dateKey: "2026-12-15" } })).toBe(1);
  });

  it("单赞关闭时真实并发越过 49→50 和 99→100，每档仍仅发一次", async () => {
    await configure([...MILESTONE_IDS]);
    const { authorId, ids: [workId] } = await works();
    const actors = await users(101);
    async function add(from: number, to: number) {
      for (let i = from; i < to; i += 8) {
        const batch = actors.slice(i, Math.min(i + 8, to));
        const rows = await Promise.all(batch.map((actorId) => toggle(actorId, workId)));
        expect(rows.every((row) => row.liked)).toBe(true);
      }
      expect(await db.creatorLike.count({ where: { workId, valid: true } })).toBe(to);
    }
    await add(0, 49);
    await checkPayout(authorId, 10, 1);
    await add(49, 51);
    await checkPayout(authorId, 40, 2);
    await add(51, 99);
    await add(99, 101);
    await checkPayout(authorId, 90, 3);
    expect(await db.creatorLedger.findMany({ where: { authorId }, select: { ruleId: true }, orderBy: { ruleId: "asc" } }))
      .toEqual(MILESTONE_IDS.map((ruleId) => ({ ruleId })));
  });

  it("同人同作者第 4 张不计，另一作者独立；次日可赞新作，不补旧赞", async () => {
    await configure(["IMAGE_LIKED"]);
    const { authorId, ids } = await works(5);
    const other = await works();
    const [actor] = await users(1);
    await Promise.all(ids.slice(0, 3).map((id) => toggle(actor, id)));
    expect(await toggle(actor, ids[3])).toEqual({ liked: true, likeCount: 1 });
    await toggle(actor, other.ids[0]);
    await checkPayout(authorId, 3, 3);
    await checkPayout(other.authorId, 1, 1);

    vi.setSystemTime(new Date("2026-12-14T16:00:00.000Z"));
    await toggle(actor, ids[3]);
    await toggle(actor, ids[3]);
    await toggle(actor, ids[4]);
    await checkPayout(authorId, 4, 4);
    expect(await db.creatorLike.count({ where: { authorId, valid: false, workId: ids[3] } })).toBe(1);
  });

  it("自赞、全关、封禁、旧图旧赞与下架重投均不增加有效贡献；旧图新赞正常", async () => {
    await configure([]);
    const { authorId, ids: [workId] } = await works();
    const [disabled, legacy, banned, fresh] = await users(4);
    await toggle(disabled, workId);
    await db.workLike.create({ data: { workId, userId: legacy } });
    await db.creatorLike.create({ data: { workId, actorId: legacy, authorId, dateKey: "2026-01-01", legacy: true } });
    await configure(["IMAGE_LIKED", ...MILESTONE_IDS]);
    await db.user.update({ where: { id: banned }, data: { bannedAt: new Date() } });
    expect((await request(banned, workId)).status).toBe(401);
    await toggle(authorId, workId);
    for (const actor of [disabled, legacy]) {
      await toggle(actor, workId);
      await toggle(actor, workId);
    }
    await checkPayout(authorId, 0, 0);
    expect(await toggle(fresh, workId)).toEqual({ liked: true, likeCount: 4 });
    await db.generationImage.update({ where: { id: workId }, data: { showcaseStatus: "PRIVATE", featuredAt: null } });
    expect((await request(fresh, workId)).status).toBe(404);
    await db.generationImage.update({ where: { id: workId }, data: { showcaseStatus: "FEATURED", featuredAt: new Date() } });
    await toggle(fresh, workId);
    await toggle(fresh, workId);
    await checkPayout(authorId, 1, 1);
    expect(await db.creatorLike.count({ where: { workId, valid: true } })).toBe(1);
  });

  it("单赞达到每日或单作品上限，其他档仍可独立结算", async () => {
    await configure(["IMAGE_LIKED", "LIKE_MILESTONE_2"], ({ rules }) => {
      rules.IMAGE_LIKED.dailyLimit = 1;
      rules.LIKE_MILESTONE_1.threshold = 2;
      rules.LIKE_MILESTONE_2.threshold = 4;
    });
    const { authorId, ids: [workId] } = await works();
    const actors = await users(6);
    await Promise.all(actors.slice(0, 4).map((actor) => toggle(actor, workId)));
    await checkPayout(authorId, 31, 2);
    await configure(["IMAGE_LIKED", ...MILESTONE_IDS], ({ rules }) => {
      rules.IMAGE_LIKED.workLimit = 1;
      rules.LIKE_MILESTONE_1.threshold = 3;
      rules.LIKE_MILESTONE_2.threshold = 4;
      rules.LIKE_MILESTONE_3.threshold = 6;
    });
    await toggle(actors[4], workId);
    await checkPayout(authorId, 31, 2);
    await toggle(actors[5], workId);
    await checkPayout(authorId, 81, 3);
  });

  it("调低未达门槛不追溯，关闭时已越过的档位也不能靠调高再领", async () => {
    await configure(["LIKE_MILESTONE_1"]);
    const { authorId, ids: [workId] } = await works();
    const actors = await users(5);
    await Promise.all(actors.slice(0, 2).map((actor) => toggle(actor, workId)));
    await configure(["LIKE_MILESTONE_1"], ({ rules }) => { rules.LIKE_MILESTONE_1.threshold = 1; });
    await toggle(actors[2], workId);
    await configure(["LIKE_MILESTONE_2"], ({ rules }) => { rules.LIKE_MILESTONE_1.threshold = 4; });
    await toggle(actors[3], workId);
    await configure(["LIKE_MILESTONE_1"], ({ rules }) => { rules.LIKE_MILESTONE_1.threshold = 5; });
    await toggle(actors[4], workId);
    expect(await db.creatorLike.count({ where: { workId, valid: true } })).toBe(5);
    await checkPayout(authorId, 0, 0);
  });

  it("不同作品并发竞争最后 1 分，点赞照常生效且不会透支", async () => {
    await configure(["IMAGE_LIKED"], (config) => { config.dailyCreditLimit = 1; });
    const { authorId, ids } = await works(3);
    const actors = await users(3);
    const responses = await Promise.all(actors.map((actor, i) => toggle(actor, ids[i])));
    expect(responses).toEqual(ids.map(() => ({ liked: true, likeCount: 1 })));
    await checkPayout(authorId, 1, 1);
    expect(await db.creatorLike.count({ where: { authorId, valid: true } })).toBe(3);
  });

  it("同一用户同时首次点赞 7 次，展示切换 7 次但只贡献一次", async () => {
    await configure(["IMAGE_LIKED"]);
    const { authorId, ids: [workId] } = await works();
    const [actor] = await users(1);
    const replies = await Promise.all(Array.from({ length: 7 }, () => toggle(actor, workId)));
    expect(replies.filter((r) => r.liked && r.likeCount === 1)).toHaveLength(4);
    expect(replies.filter((r) => !r.liked && r.likeCount === 0)).toHaveLength(3);
    expect(await db.workLike.count({ where: { workId } })).toBe(1);
    expect(await db.creatorLike.count({ where: { workId, valid: true } })).toBe(1);
    await checkPayout(authorId, 1, 1);
  });

  it("两人同时互赞对方的多幅作品，各方向独立受同人日上限约束", async () => {
    await configure(["IMAGE_LIKED"]);
    const left = await works(4);
    const right = await works(4);
    await Promise.all(left.ids.flatMap((workId, i) => [
      toggle(right.authorId, workId),
      toggle(left.authorId, right.ids[i]),
    ]));
    for (const { authorId, ids } of [left, right]) {
      expect(await db.workLike.count({ where: { workId: { in: ids } } })).toBe(4);
      expect(await db.creatorLike.count({ where: { authorId, valid: true } })).toBe(3);
      await checkPayout(authorId, 3, 3);
    }
  });

  it("点赞确实等待并发下架事务；提交后重读状态，返回 404 且不落库", async () => {
    await configure(["IMAGE_LIKED"]);
    const { authorId, ids: [workId] } = await works();
    const [actor] = await users(1);
    const { result } = await db.$transaction(async (tx) => {
      await tx.generationImage.update({ where: { id: workId }, data: { showcaseStatus: "PRIVATE", featuredAt: null } });
      const [owner] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      const result = request(actor, workId);
      await waitForLikeBlock(owner.pid);
      return { result };
    });
    expect((await result).status).toBe(404);
    expect(await db.workLike.count({ where: { workId } })).toBe(0);
    expect(await db.creatorLike.count({ where: { workId } })).toBe(0);
    await checkPayout(authorId, 0, 0);
  });

  it("作者删除已锁用户但尚未级联时，点赞先等共享 epoch，不持图等用户或造成死锁", async () => {
    await configure(["IMAGE_LIKED"]);
    const { authorId, ids: [workId] } = await works();
    const [actor] = await users(1);
    const { result, wait } = await db.$transaction(async (tx) => {
      // Pause at the point between User_image_epoch and the cascade to the image.
      await lockImageReferenceEpoch(tx);
      const [owner] = await tx.$queryRaw<{ pid: number }[]>`
        SELECT pg_backend_pid() AS pid FROM "User" WHERE id = ${authorId} FOR UPDATE
      `;
      const result = request(actor, workId);
      const wait = await waitForLikeBlock(owner.pid);
      expect(await tx.user.deleteMany({ where: { id: authorId, role: "USER" } })).toEqual({ count: 1 });
      return { result, wait };
    });
    expect(wait).toEqual({ locktype: "advisory", mode: "ShareLock" });
    expect((await result).status).toBe(404);
    expect(await db.generationImage.count({ where: { id: workId } })).toBe(0);
    expect(await db.workLike.count({ where: { workId } })).toBe(0);
    expect(await db.creatorLike.count({ where: { workId } })).toBe(0);
    expect(await db.creatorLedger.count({ where: { authorId } })).toBe(0);
  });

  it("余额写入失败回滚点赞、贡献、档位和流水；重试仍能正确结算", async () => {
    await configure(["IMAGE_LIKED", "LIKE_MILESTONE_1"], ({ rules }) => { rules.LIKE_MILESTONE_1.threshold = 1; });
    const { authorId, ids: [workId] } = await works();
    const [actor] = await users(1);
    await db.$executeRaw`ALTER TABLE "User" ADD CONSTRAINT "like_failure_test" CHECK (credits < 11) NOT VALID`;
    try {
      const response = await request(actor, workId);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "点赞操作失败，请稍后重试" });
      expect(await db.workLike.count({ where: { workId } })).toBe(0);
      expect(await db.creatorLike.count({ where: { workId } })).toBe(0);
      expect(await db.creatorMilestone.count({ where: { workId } })).toBe(0);
      await checkPayout(authorId, 0, 0);
    } finally {
      await db.$executeRaw`ALTER TABLE "User" DROP CONSTRAINT "like_failure_test"`;
    }
    expect(await toggle(actor, workId)).toEqual({ liked: true, likeCount: 1 });
    await checkPayout(authorId, 11, 2);
  });
});
