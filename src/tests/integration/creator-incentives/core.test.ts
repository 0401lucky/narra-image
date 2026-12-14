import { randomUUID } from "node:crypto";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { getCreatorConfig, saveCreatorConfig } from "@/lib/benefits/creator-config";
import { getCreatorDay, getCreatorHistory, getCreatorProgress } from "@/lib/benefits/creator-progress";
import {
  DEFAULT_CREATOR_CONFIG,
  MAX_CREATOR_INT,
  type CreatorConfig,
  type CreatorRuleId,
} from "@/lib/benefits/creator-rules";
import { lockAuthor, lockIncentiveImage, settleImageLike, settleImagePublication } from "@/lib/benefits/creator-settlement";
import { lockImageReferenceEpoch } from "@/lib/storage/image-reference-lock";

// verify-disposable-db.ts authenticates the runner-owned database before import.
// Never use a fallback URL or stubs: two clients have independent connection pools.
const connectionString = process.env.CREATOR_INCENTIVES_TEST_DATABASE_URL;
if (!connectionString) throw new Error("Disposable creator database required");
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
const second = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

afterEach(() => { vi.useRealTimers(); });
afterAll(async () => { await Promise.all([db.$disconnect(), second.$disconnect()]); });

async function account(credits = 0) {
  const id = randomUUID();
  await db.user.create({ data: { id, email: `${id}@example.test`, credits } });
  return id;
}

async function balance(id: string) {
  return (await db.user.findUniqueOrThrow({ where: { id }, select: { credits: true } })).credits;
}

async function configure(ids: CreatorRuleId[], edit?: (config: CreatorConfig) => void) {
  const config = structuredClone(DEFAULT_CREATOR_CONFIG);
  config.version = (await getCreatorConfig(db)).version;
  for (const id of ids) config.rules[id].enabled = true;
  edit?.(config);
  const saved = await db.$transaction((tx) => saveCreatorConfig(tx, config, "core-admin"));
  if (!saved) throw new Error("Fixture configuration conflict");
  return saved;
}

// Exercise settlement itself with trusted event facts (including deliberate
// replays); publish.test and likes.test exercise their real route transitions.
function publish(authorId: string, workId: string, promptShared = false, client = db) {
  return client.$transaction((tx) => settleImagePublication(tx, { authorId, workId, promptShared }));
}

function like(authorId: string, workId: string, actorId: string, client = second) {
  return client.$transaction((tx) => settleImageLike(tx, { authorId, workId, actorId }));
}

describe("多连接 PostgreSQL 创作者结算核心", () => {
  it("无配置全关；并发初始化、改版各只有一位胜出并各写一条可核对的审计", async () => {
    const original = await getCreatorConfig(db);
    expect(original).toEqual(DEFAULT_CREATOR_CONFIG);
    const actorId = randomUUID();
    async function race(before: CreatorConfig) {
      const submissions = [db, second].map((client, i) => {
        const config = structuredClone(before);
        config.rules.PROMPT_SHARED.credits = 5 + i;
        return client.$transaction((tx) => saveCreatorConfig(tx, config, actorId));
      });
      const results = await Promise.all(submissions);
      expect(results.filter(Boolean)).toHaveLength(1);
      const persisted = await getCreatorConfig(second);
      expect(results).toContainEqual(persisted);
      expect(persisted.version).toBe(before.version + 1);
      expect(Object.values(persisted.rules).every((rule) => !rule.enabled)).toBe(true);
      return persisted;
    }
    const v1 = await race(original);
    const v2 = await race(v1);
    expect(await db.$transaction((tx) => saveCreatorConfig(tx, original, actorId))).toBeNull();
    const logs = await db.creatorAudit.findMany({
      where: { actorId, action: "CONFIG" }, select: { before: true, after: true },
    });
    expect(logs).toHaveLength(2);
    expect(logs).toContainEqual({ before: original, after: v1 });
    expect(logs).toContainEqual({ before: v1, after: v2 });
  });

  it("旧配置缺项保持全新项目关闭，已存其他项目不被读操作覆盖，损坏配置不发奖", async () => {
    const saved = await configure(["PROMPT_SHARED"]);
    const rules: Partial<CreatorConfig["rules"]> = { ...saved.rules };
    delete rules.IMAGE_PUBLIC;
    const settings = { rules, dailyCreditLimit: saved.dailyCreditLimit, dailyContributionLimit: saved.dailyContributionLimit };
    await db.creatorConfig.update({ where: { scope: "default" }, data: { settings } });
    expect(await getCreatorConfig(second)).toEqual(saved);
    expect((await db.creatorConfig.findUniqueOrThrow({ where: { scope: "default" } })).settings).toEqual(settings);
    await db.creatorConfig.update({ where: { scope: "default" }, data: { settings: { rules: { IMAGE_PUBLIC: { enabled: true } } } } });
    const authorId = await account(4);
    expect(await publish(authorId, randomUUID(), true)).toBe(0);
    expect(await balance(authorId)).toBe(4);
    expect((await getCreatorConfig(second)).version).toBe(saved.version);
  });

  it("同一首次事实多连接争抢，发放与余额原子一致，关停改价和跨日不重放", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T15:59:59.999Z"));
    const ruleIds: CreatorRuleId[] = ["IMAGE_PUBLIC", "PROMPT_SHARED", "AUTHOR_FIRST_IMAGE"];
    const cfg = await configure(ruleIds);
    const authorId = await account(11);
    const workId = randomUUID();
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) =>
      publish(authorId, workId, true, i % 2 ? second : db)));
    expect(results.sort((a, b) => b - a)).toEqual([27, 0, 0, 0, 0, 0, 0, 0]);
    expect(await balance(authorId)).toBe(38);
    expect(await getCreatorDay(second, authorId, "2026-12-14")).toEqual({
      credits: 27, counts: { IMAGE_PUBLIC: 1, PROMPT_SHARED: 1, AUTHOR_FIRST_IMAGE: 1 },
    });
    await configure([]);
    const closed = randomUUID();
    expect(await publish(authorId, closed, true)).toBe(0);
    vi.setSystemTime(new Date("2026-12-14T16:00:00.000Z"));
    await configure(ruleIds, ({ rules }) => { rules.IMAGE_PUBLIC.credits = 9; });
    expect(await publish(authorId, workId, true)).toBe(0);
    expect(await publish(authorId, closed, true)).toBe(0);
    expect(await publish(authorId, randomUUID())).toBe(9);
    const progress = await getCreatorProgress(db, authorId);
    expect(progress).toMatchObject({ firstPublished: true, paused: false, dateKey: "2026-12-15", day: { credits: 9 } });
    const receipts = await getCreatorHistory(db, authorId);
    expect(receipts.map(({ credits }) => credits).sort((a, b) => a - b)).toEqual([2, 5, 9, 20]);
    expect(receipts[0].credits).toBe(9);
    expect(Object.keys(receipts[0]).sort()).toEqual(["createdAt", "credits", "id", "ruleId", "workId"]);
    const first = await db.creatorLedger.findFirstOrThrow({ where: { workId, ruleId: "IMAGE_PUBLIC" } });
    expect(first).toMatchObject({ version: cfg.version, credits: 5, snapshot: { rule: { credits: 5 } } });
    expect(await balance(authorId)).toBe(47);
  });

  it("等待作者锁期间跨过北京时间午夜与配置变更，以获锁后的一次快照结算", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T15:59:59.999Z"));
    const authorId = await account();
    const config = await configure(["IMAGE_PUBLIC"]);
    const workId = randomUUID();
    const started = Promise.withResolvers<number>();
    let waiting: Promise<number> | undefined;
    await db.$transaction(async (tx) => {
      await lockAuthor(tx, authorId);
      waiting = second.$transaction(async (other) => {
        const [row] = await other.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
        started.resolve(row.pid);
        return settleImagePublication(other, { authorId, workId, promptShared: false });
      });
      const pid = await started.promise;
      // Prove contention rather than relying on an arbitrary sleep or pool timing.
      await vi.waitFor(async () => {
        const [row] = await tx.$queryRaw<{ blocked: boolean }[]>`
          SELECT pg_backend_pid() = ANY(pg_blocking_pids(${pid}::int)) AS blocked`;
        expect(row.blocked).toBe(true);
      }, { timeout: 2000 });
      vi.setSystemTime(new Date("2026-12-14T16:00:00.000Z"));
      config.rules.IMAGE_PUBLIC.credits = 13;
      config.rules.IMAGE_PUBLIC.startsAt = "2026-12-15T00:00:00+08:00";
      expect(await saveCreatorConfig(tx, config, "core-admin")).not.toBeNull();
    });
    expect(await waiting).toBe(13);
    const receipt = await db.creatorLedger.findFirstOrThrow({ where: { authorId } });
    expect(receipt).toMatchObject({
      version: config.version + 1, dateKey: "2026-12-15", credits: 13,
      createdAt: new Date("2026-12-14T16:00:00.000Z"),
    });
    expect(await balance(authorId)).toBe(13);
  });

  it("同作者发布、获赞及生成预扣竞争最后 1 分，消费不被余额覆盖", async () => {
    await configure(["IMAGE_PUBLIC", "IMAGE_LIKED"], (config) => {
      config.dailyCreditLimit = 6;
    });
    const authorId = await account(10);
    const actors = await Promise.all(Array.from({ length: 6 }, () => account()));
    expect(await publish(authorId, randomUUID())).toBe(5);
    await configure(["IMAGE_PUBLIC", "IMAGE_LIKED"], (config) => {
      config.dailyCreditLimit = 6;
      config.rules.IMAGE_PUBLIC.credits = 1;
    });
    const [charged, ...rewards] = await Promise.all([
      // Same conditional atomic decrement used in the generation transaction.
      second.user.updateMany({ where: { id: authorId, credits: { gte: 15 } }, data: { credits: { decrement: 15 } } }),
      publish(authorId, randomUUID()),
      publish(authorId, randomUUID(), false, second),
      ...actors.map((actorId, i) => like(authorId, randomUUID(), actorId, i % 2 ? db : second)),
    ] as const);
    expect(charged.count).toBe(1);
    expect(rewards.filter(Boolean)).toEqual([1]);
    expect(await balance(authorId)).toBe(1);
    expect((await db.creatorLedger.aggregate({
      where: { authorId }, _sum: { credits: true }, _count: { _all: true },
    }))).toEqual({ _sum: { credits: 6 }, _count: { _all: 2 } });
    expect(await db.creatorLike.count({ where: { authorId, valid: true } })).toBe(6);
  });

  it("余额写入失败回滚作品、首次事实、流水；修复后原操作可安全重试", async () => {
    await configure(["IMAGE_PUBLIC"]);
    const authorId = await account(12);
    const job = await db.generationJob.create({
      data: { userId: authorId, providerMode: "BUILT_IN", model: "fixture", prompt: "ignored", size: "auto", count: 1 },
    });
    const { id: workId } = await db.generationImage.create({
      data: { jobId: job.id, url: "https://example.test/image.png" },
    });
    function attempt(injectFault: boolean) {
      return db.$transaction(async (tx) => {
        await lockImageReferenceEpoch(tx);
        // Transaction-local test constraint goes away automatically on rollback.
        if (injectFault) await tx.$executeRaw`ALTER TABLE "User" ADD CONSTRAINT "creator_core_trip" CHECK ("credits" <> 17) NOT VALID`;
        await lockIncentiveImage(tx, workId);
        await tx.generationImage.update({ where: { id: workId }, data: { showcaseStatus: "FEATURED", featuredAt: new Date() } });
        return settleImagePublication(tx, { authorId, workId, promptShared: false });
      });
    }
    await expect(attempt(true)).rejects.toThrow(/creator_core_trip|23514|check constraint/i);
    expect((await db.generationImage.findUniqueOrThrow({ where: { id: workId } })).showcaseStatus).toBe("PRIVATE");
    expect(await db.creatorFirstPublication.count({ where: { authorId } })).toBe(0);
    expect(await db.creatorPublication.count({ where: { workId } })).toBe(0);
    expect(await db.creatorLedger.count({ where: { authorId } })).toBe(0);
    expect(await balance(authorId)).toBe(12);
    expect(await attempt(false)).toBe(5);
    expect(await publish(authorId, workId)).toBe(0);
    await db.generationImage.delete({ where: { id: workId } });
    expect(await db.creatorPublication.count({ where: { workId } })).toBe(1);
    expect(await db.creatorLedger.count({ where: { workId } })).toBe(1);
    expect(await balance(authorId)).toBe(17);
  });

  it("暂停、封禁或余额容量不足时不阻断基础事件，恢复后不补发", async () => {
    await configure(["IMAGE_PUBLIC", "AUTHOR_FIRST_IMAGE", "IMAGE_LIKED", "LIKE_MILESTONE_1"]);
    const authorId = await account();
    const actorId = await account();
    const paused = randomUUID();
    await db.creatorSuspension.create({ data: { authorId, paused: true } });
    expect(await publish(authorId, paused)).toBe(0);
    expect(await like(authorId, paused, actorId)).toBe(0);
    await db.creatorSuspension.update({ where: { authorId }, data: { paused: false } });
    expect(await publish(authorId, paused)).toBe(0);
    expect(await like(authorId, paused, actorId)).toBe(0);
    expect(await db.creatorLike.count({ where: { authorId, valid: true } })).toBe(0);
    const blocked = randomUUID();
    await db.user.update({ where: { id: actorId }, data: { bannedAt: new Date() } });
    expect(await like(authorId, blocked, actorId)).toBe(0);
    await db.user.update({ where: { id: actorId }, data: { bannedAt: null } });
    expect(await like(authorId, blocked, actorId)).toBe(0);
    expect(await publish(authorId, randomUUID())).toBe(5);
    const high = await account(MAX_CREATOR_INT - 1);
    const overflow = randomUUID();
    expect(await publish(high, overflow)).toBe(0);
    expect(await balance(high)).toBe(MAX_CREATOR_INT - 1);
    await db.user.update({ where: { id: high }, data: { credits: { decrement: 100 } } });
    expect(await publish(high, overflow)).toBe(0);
    expect(await db.creatorLedger.count({ where: { authorId: high } })).toBe(0);
  });
});
