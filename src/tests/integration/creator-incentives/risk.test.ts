// @vitest-environment node

import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { POST as reverse } from "@/app/api/admin/benefits/creator/reversal/route";
import { GET as report } from "@/app/api/admin/benefits/creator/risk/route";
import { PATCH as suspend } from "@/app/api/admin/benefits/creator/suspension/route";
import { getCreatorConfig, saveCreatorConfig } from "@/lib/benefits/creator-config";
import { getCreatorDay } from "@/lib/benefits/creator-progress";
import { getCreatorRiskReport } from "@/lib/benefits/creator-report";
import { DEFAULT_CREATOR_CONFIG } from "@/lib/benefits/creator-rules";
import { settleImageLike, settleImagePublication } from "@/lib/benefits/creator-settlement";
import { db } from "@/lib/db";
import { formatAppDateKey } from "@/lib/timezone";
import { creatorRiskQuerySchema } from "@/lib/validators";

// The dedicated runner verifies a unique, disposable PostgreSQL sentinel.
// Only the session origin is simulated: permissions, requests and writes are real.
vi.hoisted(() => vi.stubEnv("AUTH_SECRET", "synthetic-creator-risk-only-no-access"));
const session = new AsyncLocalStorage<string>();
vi.mock("@/lib/auth/session", () => ({
  readSession: async () => session.getStore() ? { userId: session.getStore() } : null,
}));

async function account(credits = 0, permissions?: string[]) {
  const id = randomUUID();
  await db.user.create({
    data: {
      id, credits, email: `${id}@example.test`,
      role: permissions ? "ADMIN" : "USER",
      adminPermissions: permissions ?? [],
    },
  });
  return id;
}

const permissions = ["users.read", "benefits.manage", "users.credits"];
const access = { adminPermissions: permissions, isSuperAdmin: false };
const api = "https://unit.example.test/api/admin/benefits/creator";
const reason = "核实异常发放";
const confirmed = true;

function call(actor: string, operation: typeof reverse | typeof suspend, body: unknown) {
  return session.run(actor, () => operation(new Request(api + (operation === reverse ? "/reversal" : "/suspension"), {
    method: operation === reverse ? "POST" : "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })));
}

async function receipt(authorId: string, credits: number, workId = randomUUID(), createdAt = new Date()) {
  const row = await db.creatorLedger.create({
    data: {
      eventKey: randomUUID(), authorId, workId, ruleId: "IMAGE_PUBLIC", credits, version: 1,
      snapshot: { test: "private-snapshot" }, createdAt, dateKey: formatAppDateKey(createdAt),
    },
  });
  return row.id;
}

async function balance(id: string) {
  return (await db.user.findUniqueOrThrow({ where: { id }, select: { credits: true } })).credits;
}

afterEach(() => { vi.useRealTimers(); });
afterAll(async () => {
  await db.$disconnect();
  vi.unstubAllEnvs();
});

describe("风控与对账：PostgreSQL 入账、追回及权限竞争", () => {
  it("跨北京午夜：同人多笔按一人计算；区间发放、追回、当日和来源集中度均可独立核对", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T16:00:00.010Z"));
    const authorId = await account(10);
    const operator = await account(0, permissions);
    const actorId = await account();
    const workId = randomUUID();
    const first = await receipt(authorId, 5, workId, new Date("2026-12-14T15:59:59.999Z"));
    await receipt(authorId, 5);
    await db.creatorLike.createMany({
      data: [
        { authorId, actorId, workId, dateKey: "2026-12-14", valid: true },
        { authorId, actorId, workId: randomUUID(), dateKey: "2026-12-15", valid: false },
        { authorId: actorId, actorId: authorId, workId: randomUUID(), dateKey: "2026-12-15", valid: true },
      ],
    });
    expect((await call(operator, reverse, { ledgerId: first, confirmed, reason })).status).toBe(200);

    const result = await getCreatorRiskReport(db, creatorRiskQuerySchema.parse({
      authorId, from: "2026-12-14", to: "2026-12-15",
    }), access);
    expect(result.selected).toEqual({ issued: 10, reversed: 5, net: 5, recipients: 1 });
    expect(result.lifetime).toEqual(result.selected);
    expect(result.today).toEqual({ issued: 5, reversed: 5, net: 0, recipients: 1 });
    expect(result.trend).toEqual([
      { dateKey: "2026-12-14", issued: 5, reversed: 0, net: 5, recipients: 1 },
      { dateKey: "2026-12-15", issued: 5, reversed: 5, net: 0, recipients: 1 },
    ]);
    expect(result.types[0]).toMatchObject({ ruleId: "IMAGE_PUBLIC", issued: 10, reversed: 5, share: 100 });
    expect(result.signals.rows).toMatchObject([
      { authorId, awards: 2, attempts: 2, valid: 1, sources: 1, largestSource: 2, reciprocal: 1 },
    ]);
    expect(result.audits.rows).toMatchObject([{ actorId: operator, authorId, action: "REVERSE", ledgerId: first, reason }]);
    expect(await balance(authorId)).toBe(5);
    expect(JSON.stringify(result)).not.toContain(actorId);
    expect(JSON.stringify(result)).not.toContain("private-snapshot");
    const scoped = await session.run(operator, () => report(new Request(`${api}/risk?workId=${workId}`)));
    expect(scoped.status).toBe(200);
    const { data } = await scoped.json();
    expect(data.selected).toEqual({ issued: 5, reversed: 5, net: 0, recipients: 1 });
    expect(data.grants.rows).toHaveLength(1);
    expect(data.grants.rows[0]).toMatchObject({ id: first, reversed: true, canReverse: false });
    expect(data.audits.rows).toHaveLength(1);
    expect(data.signals.rows[0]).toMatchObject({ attempts: 1, reciprocal: 1 });
    const empty = await getCreatorRiskReport(db, creatorRiskQuerySchema.parse({ authorId: randomUUID() }), access);
    expect(empty.types.every((type) => type.share === 0)).toBe(true);
    expect(empty.selected).toEqual({ issued: 0, reversed: 0, net: 0, recipients: 0 });
  });

  it("并发全额追回只会成功一次，失去余额权限、普通用户、无确认和二次冲正均无法再扣", async () => {
    const authorId = await account(12);
    const actor = await account(0, permissions);
    const ledgerId = await receipt(authorId, 5);
    const payload = { ledgerId, confirmed, reason };
    expect((await call(authorId, reverse, payload)).status).toBe(403);
    expect((await call(actor, reverse, { ledgerId, reason })).status).toBe(400);
    expect((await call(actor, reverse, { ...payload, reason: "   " })).status).toBe(400);
    const results = await Promise.all(Array.from({ length: 6 }, () => call(actor, reverse, payload)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409, 409]);
    const reversal = await db.creatorLedger.findUniqueOrThrow({ where: { reversalOfId: ledgerId } });
    expect(reversal).toMatchObject({ credits: -5, eventKey: `reverse:${ledgerId}`, authorId });
    expect(await db.creatorAudit.count({ where: { ledgerId, actorId: actor, action: "REVERSE", reason } })).toBe(1);
    expect((await call(actor, reverse, { ...payload, ledgerId: reversal.id })).status).toBe(400);
    expect(await balance(authorId)).toBe(7);
    expect((await getCreatorDay(db, authorId, reversal.dateKey)).credits).toBe(5);
    const second = await receipt(authorId, 1);
    await db.user.update({ where: { id: actor }, data: { adminPermissions: ["benefits.manage"] } });
    expect((await call(actor, reverse, { ...payload, ledgerId: second })).status).toBe(403);
    expect(await balance(authorId)).toBe(7);
    const protectedTarget = await account(5, ["benefits.manage"]);
    const secondAdmin = await account(0, permissions);
    expect((await call(secondAdmin, reverse, { ...payload, ledgerId: await receipt(protectedTarget, 5) })).status).toBe(403);
    expect(await balance(protectedTarget)).toBe(5);
  });

  it("余额不足、并发消费均不透支；任一审计写入失败则资金和负向流水一起回滚", async () => {
    const authorId = await account(4);
    const actor = await account(0, permissions);
    const ledgerId = await receipt(authorId, 5);
    const payload = { ledgerId, confirmed, reason };
    expect((await call(actor, reverse, payload)).status).toBe(409);
    expect(await balance(authorId)).toBe(4);
    await db.user.update({ where: { id: authorId }, data: { credits: 5 } });
    await db.$executeRawUnsafe(`ALTER TABLE "CreatorAudit" ADD CONSTRAINT "creator_risk_fault" CHECK (action <> 'REVERSE' OR reason <> 'fault-injected')`);
    try {
      const response = await call(actor, reverse, { ...payload, reason: "fault-injected" });
      expect(response.status).toBe(500);
      expect(await response.text()).not.toContain("creator_risk_fault");
      expect(await balance(authorId)).toBe(5);
      expect(await db.creatorLedger.count({ where: { reversalOfId: ledgerId } })).toBe(0);
      expect(await db.creatorAudit.count({ where: { ledgerId } })).toBe(0);
    } finally {
      await db.$executeRawUnsafe('ALTER TABLE "CreatorAudit" DROP CONSTRAINT "creator_risk_fault"');
    }
    const [debit, response] = await Promise.all([
      db.user.updateMany({ where: { id: authorId, credits: { gte: 5 } }, data: { credits: { decrement: 5 } } }),
      call(actor, reverse, payload),
    ]);
    expect([debit.count, response.status]).toEqual(debit.count ? [1, 409] : [0, 200]);
    expect(await balance(authorId)).toBe(0);
    expect(await db.creatorLedger.count({ where: { reversalOfId: ledgerId } })).toBe(1 - debit.count);
    expect(await db.creatorAudit.count({ where: { ledgerId } })).toBe(1 - debit.count);
  });

  it("多个筛选项和三个页码各自独立：按作者、发放、审计逐页核账", async () => {
    const actor = await account(0, permissions);
    const workId = randomUUID();
    const users = await Promise.all(Array.from({ length: 11 }, () => account(1)));
    for (const id of users) {
      const ledgerId = await receipt(id, 1, workId);
      expect((await call(actor, reverse, { ledgerId, reason, confirmed })).status).toBe(200);
    }
    const load = async (params: string) => {
      const result = await session.run(actor, () => report(new Request(`${api}/risk?workId=${workId}${params}`)));
      expect(result.status).toBe(200);
      return (await result.json()).data;
    };
    const first = await load("");
    const ranked = await load("&riskPage=2");
    const second = await load("&riskPage=2&page=2&auditPage=2");
    expect(first.selected).toEqual({ issued: 11, reversed: 11, net: 0, recipients: 11 });
    expect(ranked.grants).toEqual(first.grants);
    expect(ranked.audits).toEqual(first.audits);
    expect(ranked.signals).toEqual(second.signals);
    for (const section of ["signals", "grants", "audits"]) {
      expect(first[section].rows).toHaveLength(10);
      expect(first[section].hasMore).toBe(true);
      expect(second[section].rows).toHaveLength(1);
      expect(second[section].hasMore).toBe(false);
      expect(first[section].rows).not.toContainEqual(second[section].rows[0]);
    }
  });

  it("暂停和恢复的变更留痕，期间首次公开与赞均记录但不发奖，恢复后不补发", async () => {
    const authorId = await account();
    const actor = await account(0, ["benefits.manage"]);
    const actorId = await account();
    const config = structuredClone(DEFAULT_CREATOR_CONFIG);
    config.version = (await getCreatorConfig(db)).version;
    for (const key of Object.keys(config.rules) as (keyof typeof config.rules)[]) config.rules[key].enabled = true;
    await db.$transaction((tx) => saveCreatorConfig(tx, config, actor));
    const pause = { authorId, reason, paused: true };
    expect((await call(actor, suspend, pause)).status).toBe(200);
    expect((await call(actor, suspend, pause)).status).toBe(409);
    const publish = { authorId, workId: randomUUID(), promptShared: true };
    const like = { authorId, actorId, workId: publish.workId };
    expect(await db.$transaction((tx) => settleImagePublication(tx, publish))).toBe(0);
    expect(await db.$transaction((tx) => settleImageLike(tx, like))).toBe(0);
    expect((await call(actor, suspend, { ...pause, paused: false })).status).toBe(200);
    expect(await db.$transaction((tx) => settleImagePublication(tx, publish))).toBe(0);
    expect(await db.$transaction((tx) => settleImageLike(tx, like))).toBe(0);
    expect(await db.$transaction((tx) => settleImagePublication(tx, { ...publish, workId: randomUUID() }))).toBe(7);
    expect(await balance(authorId)).toBe(7);
    const actions = await db.creatorAudit.findMany({ where: { authorId }, select: { action: true } });
    expect(actions.map((row) => row.action).sort()).toEqual(["PAUSE", "RESUME"]);
    const user = await db.user.findUniqueOrThrow({ where: { id: authorId } });
    expect(user.bannedAt).toBeNull();
  });
});
