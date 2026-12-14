import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as getPage } from "@/app/api/me/creator-incentives/route";
import { GET as getHints } from "@/app/api/me/works/[id]/incentives/route";
import { getCreatorConfig, saveCreatorConfig } from "@/lib/benefits/creator-config";
import { DEFAULT_CREATOR_CONFIG, type CreatorConfig, type CreatorRuleId } from "@/lib/benefits/creator-rules";
import { settleImagePublication } from "@/lib/benefits/creator-settlement";
import { db } from "@/lib/db";
import { getUserCenterData } from "@/lib/server/user-center";

const session = vi.hoisted(() => {
  vi.stubEnv("AUTH_SECRET", "synthetic-creator-center-tests-only");
  return { userId: "" };
});
vi.mock("@/lib/auth/session", () => ({
  readSession: async () => session.userId ? { userId: session.userId } : null,
}));

beforeEach(() => {
  session.userId = "";
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T08:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());
afterAll(async () => {
  await db.$disconnect();
  vi.unstubAllEnvs();
});

async function configure(ids: CreatorRuleId[], edit?: (config: CreatorConfig) => void) {
  const config = structuredClone(DEFAULT_CREATOR_CONFIG);
  config.version = (await getCreatorConfig(db)).version;
  for (const id of ids) config.rules[id].enabled = true;
  edit?.(config);
  expect(await db.$transaction((tx) => saveCreatorConfig(tx, config, "center-test-admin"))).not.toBeNull();
}

async function account(role: "USER" | "ADMIN" = "USER") {
  const id = randomUUID();
  await db.user.create({ data: { id, email: `${id}@example.test`, role, credits: 0 } });
  return id;
}

async function image(userId: string, prompt = "PRIVATE_PROMPT_NEVER_RETURN", featured = false) {
  const job = await db.generationJob.create({
    data: { userId, providerMode: "BUILT_IN", model: "fixture", prompt, size: "auto", count: 1, status: "SUCCEEDED" },
  });
  const { id } = await db.generationImage.create({
    data: {
      jobId: job.id, url: "https://example.test/image.png",
      ...(featured ? { showcaseStatus: "FEATURED", featuredAt: new Date() } : {}),
    },
  });
  return id;
}

function preview(id: string) {
  return getHints(new Request(`https://example.test/api/me/works/${id}/incentives`), {
    params: Promise.resolve({ id }),
  });
}

function page(view: "milestones" | "history", cursor: { before: string; id: string }, extra?: string) {
  return getPage(new Request(`https://example.test/api/me/creator-incentives?${new URLSearchParams({ view, ...cursor })}${extra ?? ""}`));
}

describe("作者明细与投稿预览：真实数据库 + 当前会话投影", () => {
  it("只返回本人的当前可用规则；首次隐藏、重投、暂停、旧用户、空白和总额度不足不误导", async () => {
    const authorId = await account();
    const other = await account("ADMIN");
    const workId = await image(authorId);
    const second = await image(authorId);
    const blank = await image(authorId, " \t  ");
    await configure([]);
    expect((await preview(workId)).status).toBe(401);
    session.userId = other;
    expect((await preview(workId)).status).toBe(404);
    session.userId = authorId;
    expect((await getUserCenterData(authorId))?.creator).toBeNull();
    expect(await (await preview(workId)).json()).toEqual({ data: { notice: null } });
    await configure(["IMAGE_PUBLIC", "PROMPT_SHARED", "AUTHOR_FIRST_IMAGE"], (config) => {
      config.dailyCreditLimit = 25;
    });
    const response = await preview(workId);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    const notice = (await response.json()).data.notice;
    const common = { label: "图片首次公开", credits: 5, dailyLimit: 3, requiresPrompt: false };
    expect(notice).toEqual({
      remaining: 25,
      hidden: [common, { label: "首件公开作品", credits: 20, dailyLimit: null, requiresPrompt: false }],
      shared: [common, { label: "完整提示词共享", credits: 2, dailyLimit: 3, requiresPrompt: true }],
    });
    await db.$transaction((tx) => settleImagePublication(tx, { authorId, workId, promptShared: false }));
    expect(await (await preview(workId)).json()).toEqual({ data: { notice: null } });
    expect(await (await preview(second)).json()).toEqual({ data: { notice: null } });
    await configure(["PROMPT_SHARED", "AUTHOR_FIRST_IMAGE"], (config) => {
      config.rules.PROMPT_SHARED.credits = 13;
    });
    expect((await (await preview(second)).json()).data.notice).toEqual({
      hidden: [], shared: [{ label: "完整提示词共享", credits: 13, dailyLimit: 3, requiresPrompt: true }], remaining: 75,
    });
    expect(await (await preview(blank)).json()).toEqual({ data: { notice: null } });
    expect(await (await preview(workId)).json()).toEqual({ data: { notice: null } });
    await db.creatorSuspension.create({ data: { authorId, paused: true } });
    expect(await (await preview(second)).json()).toEqual({ data: { notice: null } });
    expect((await getUserCenterData(authorId))?.creator).toMatchObject({
      paused: true, dailyLimit: null, rules: [], today: { earned: 25, reversed: 0 },
    });
  });

  it("按今日实际净额核算，改价后保留历史；权限隔离、分页、有效赞和档位不暴露原始元数据", async () => {
    const authorId = await account();
    const other = await account();
    const workId = await image(authorId, undefined, true);
    const otherWork = await image(other, undefined, true);
    await configure(["IMAGE_LIKED", "LIKE_MILESTONE_1", "LIKE_MILESTONE_2"], (config) => {
      config.rules.IMAGE_LIKED.credits = 11;
      config.rules.LIKE_MILESTONE_1.threshold = 20;
      config.rules.PROMPT_SHARED.description = "PRIVATE_DISABLED_RULE";
    });
    const actorId = randomUUID();
    await db.creatorLike.createMany({
      data: [actorId, randomUUID(), randomUUID()].map((id, index) => ({
        authorId, actorId: id, workId, valid: index < 2, dateKey: "2026-12-14",
      })),
    });
    await db.creatorMilestone.create({ data: { authorId, workId, ruleId: "LIKE_MILESTONE_1" } });
    const grant = {
      credits: 3, ruleId: "IMAGE_LIKED", version: 1, dateKey: "2026-12-14", snapshot: { hidden: "PRIVATE_CONFIG" },
    };
    const ids = Array.from({ length: 21 }, () => randomUUID());
    await db.creatorLedger.createMany({ data: ids.map((id, index) => ({
      ...grant, authorId, id, workId: index ? workId : "deleted", eventKey: `${actorId}:${index}`,
      createdAt: new Date(Date.now() - 2000 - index * 1000),
    })) });
    await db.creatorLedger.create({ data: {
      ...grant, authorId: other, eventKey: randomUUID(), workId: otherWork, credits: 55,
    } });
    await db.creatorLedger.create({ data: {
      ...grant, authorId, workId, eventKey: randomUUID(), credits: -3, reversalOfId: ids[1], createdAt: new Date(),
    } });
    await db.user.update({ where: { id: authorId }, data: { credits: 60 } });
    const center = await getUserCenterData(authorId);
    expect(center?.user.credits).toBe(60);
    expect(center?.creator).toMatchObject({
      today: { earned: 63, reversed: 3 },
      total: { earned: 63, reversed: 3 },
      milestones: { items: [{ workId, validLikes: 2, next: { threshold: 50, credits: 30 } }] },
    });
    expect(center?.creator?.rules[0]).toMatchObject({ label: "图片获赞", todayCount: 21, credits: 11 });
    expect(center?.creditActivities).toHaveLength(20);
    expect(center?.creditActivities[0]).toMatchObject({ kind: "creator_reversal", delta: -3 });
    expect(center?.creditActivities[1]).toMatchObject({ kind: "creator_reward", delta: 3, detail: "作品已删除", workId: null });
    const serialized = JSON.stringify(center?.creator);
    for (const secret of [actorId, other, otherWork, "PRIVATE_", "eventKey", "snapshot", "version", "reversalOfId"]) {
      expect(serialized).not.toContain(secret);
    }
    const cursor = center!.creator!.history.next!;
    expect((await page("history", cursor)).status).toBe(401);
    session.userId = authorId;
    expect((await page("history", cursor, `&authorId=${other}`)).status).toBe(400);
    const next = (await (await page("history", cursor)).json()).data.page;
    expect(next.items).toHaveLength(2);
    expect(next.next).toBeNull();
    expect(next.items[0].id).toBe(`creator:${ids[19]}`);
    session.userId = other;
    expect((await (await page("history", cursor)).json()).data.page.items).toEqual([]);
    expect((await getUserCenterData(other))?.creator?.today.earned).toBe(55);
    await configure([]);
    const disabled = (await getUserCenterData(authorId))?.creator;
    expect(disabled).toMatchObject({ dailyLimit: null, rules: [], milestones: null });
    expect(disabled?.history.items).toHaveLength(20);
  });

  it("按真实发生时间合并签到、兑换、创作和生成；单一来源也能占满最近 20 条", async () => {
    const authorId = await account();
    const workId = await image(authorId);
    await configure(["IMAGE_PUBLIC"]);
    await db.checkInRecord.createMany({ data: Array.from({ length: 21 }, (_, i) => ({
      userId: authorId, rewardCredits: 10,
      dateKey: `2026-11-${String(28 - i).padStart(2, "0")}`,
      createdAt: new Date(Date.now() - (i + 1) * 86_400_000),
    })) });
    expect((await getUserCenterData(authorId))?.creditActivities).toHaveLength(20);
    await db.$transaction((tx) => settleImagePublication(tx, { authorId, workId, promptShared: false }));
    const base = { userId: authorId, providerMode: "BUILT_IN", model: "fixture", prompt: "private", size: "auto", count: 1, creditsSpent: 2 } as const;
    await db.generationJob.create({ data: { ...base, createdAt: new Date(Date.now() - 20_000) } });
    await db.generationJob.create({ data: {
      ...base, createdAt: new Date("2026-01-01"), refundAppliedAt: new Date(Date.now() - 10_000),
    } });
    await db.redeemCode.create({ data: {
      code: randomUUID(), maxRedemptions: 1, rewardCredits: 15, mode: "SINGLE_USE",
      redemptions: { create: { userId: authorId, rewardCredits: 15, createdAt: new Date(Date.now() - 5000) } },
    } });
    const activities = (await getUserCenterData(authorId))!.creditActivities;
    expect(activities).toHaveLength(20);
    expect(activities.map((row) => row.kind)).toEqual([
      "creator_reward", "redeem", "refund", "generation", ...Array(16).fill("check_in"),
    ]);
    expect(activities.map((row) => row.delta).slice(0, 5)).toEqual([5, 15, 0, -2, 10]);
  });
});
