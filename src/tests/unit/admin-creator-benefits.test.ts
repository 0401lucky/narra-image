// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AdminAccessError } from "@/lib/admin-permissions";
import { DEFAULT_CREATOR_CONFIG, type CreatorConfig } from "@/lib/benefits/creator-rules";

const { requireAdminRecord, transaction, tx } = vi.hoisted(() => ({
  requireAdminRecord: vi.fn(),
  transaction: vi.fn(),
  tx: {
    $queryRaw: vi.fn(),
    creatorConfig: { findUnique: vi.fn(), createMany: vi.fn(), updateMany: vi.fn() },
    creatorLedger: { findMany: vi.fn(), count: vi.fn() },
    creatorAudit: { findMany: vi.fn(), create: vi.fn(), count: vi.fn() },
    generationImage: { findMany: vi.fn() },
  },
}));

vi.mock("@/lib/db", () => ({ db: { ...tx, $transaction: transaction } }));
vi.mock("@/lib/server/current-user", () => ({ requireAdminRecord }));

import { GET, PATCH } from "@/app/api/admin/benefits/creator/route";
import { GET as ledger } from "@/app/api/admin/benefits/creator/ledger/route";
import { GET as audit } from "@/app/api/admin/benefits/creator/audit/route";

const url = "https://unit.example.com/api/admin/benefits/creator";
const actor = { id: "operator", adminPermissions: ["benefits.manage"], isSuperAdmin: false };
const defaults = () => structuredClone(DEFAULT_CREATOR_CONFIG);
const patch = (body: unknown) => PATCH(new Request(url, {
  method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
}));

beforeEach(() => {
  vi.resetAllMocks();
  requireAdminRecord.mockResolvedValue(actor);
  transaction.mockImplementation((callback) => callback(tx));
  tx.$queryRaw.mockResolvedValue([actor]);
  tx.creatorConfig.findUnique.mockResolvedValue(null);
  tx.creatorConfig.createMany.mockResolvedValue({ count: 1 });
  tx.creatorConfig.updateMany.mockResolvedValue({ count: 1 });
  tx.generationImage.findMany.mockResolvedValue([]);
});

afterEach(() => vi.restoreAllMocks());

describe("后台创作者激励规则", () => {
  it("无配置和只改金额均不启用；显式开启提示词，保存版本与前后快照一致", async () => {
    const initial = await GET();
    expect(await initial.json()).toEqual({ data: { config: defaults() } });
    const config = defaults();
    config.rules.PROMPT_SHARED.credits = 6;
    const first = await patch(config);
    const saved = { ...config, version: 1 };
    expect(await first.json()).toEqual({ data: { config: saved } });
    expect(Object.values(saved.rules).every((rule) => !rule.enabled)).toBe(true);
    tx.creatorConfig.findUnique.mockResolvedValue({ settings: saved, version: 1 });
    const next = structuredClone(saved);
    next.rules.PROMPT_SHARED.enabled = true;
    const second = await patch(next);
    const after = { ...next, version: 2 };
    expect(await second.json()).toEqual({ data: { config: after } });
    expect(tx.creatorAudit.create).toHaveBeenLastCalledWith({
      data: { actorId: actor.id, action: "CONFIG", before: saved, after },
    });
    expect(Object.values(after.rules).filter((rule) => rule.enabled)).toEqual([after.rules.PROMPT_SHARED]);
  });

  it.each([
    (config: CreatorConfig) => { config.dailyCreditLimit = -2; },
    (config: CreatorConfig) => { config.dailyContributionLimit = 0; },
    (config: CreatorConfig) => { config.rules.IMAGE_PUBLIC.credits = 1.25; },
    (config: CreatorConfig) => { config.rules.IMAGE_LIKED.workLimit = 2 ** 31; },
    (config: CreatorConfig) => { config.rules.LIKE_MILESTONE_2.threshold = 10; },
    (config: CreatorConfig) => {
      config.rules.PROMPT_SHARED.startsAt = "2026-06-08T08:00:00+08:00";
      config.rules.PROMPT_SHARED.endsAt = "2026-06-08T00:00:00Z";
    },
    (config: CreatorConfig) => { Object.assign(config, { autoApproveShowcase: true }); },
    (config: CreatorConfig) => { Object.assign(config.rules.PROMPT_SHARED, { checkInReward: 800 }); },
    (config: CreatorConfig) => { Reflect.deleteProperty(config.rules, "IMAGE_PUBLIC"); },
  ])("拒绝非法、不完整或越界的配置 %#，不写入部分配置", async (change) => {
    const config = defaults();
    change(config);
    expect((await patch(config)).status).toBe(400);
    expect(transaction).not.toHaveBeenCalled();
    expect(tx.creatorAudit.create).not.toHaveBeenCalled();
  });

  it("保存中已被撤权，或并发保存落败，均不新增审计", async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ ...actor, adminPermissions: [] }]);
    expect((await patch(defaults())).status).toBe(403);
    expect(tx.creatorConfig.createMany).not.toHaveBeenCalled();
    tx.creatorConfig.createMany.mockResolvedValueOnce({ count: 0 });
    expect((await patch(defaults())).status).toBe(409);
    tx.creatorConfig.findUnique.mockResolvedValue({ settings: defaults(), version: 7 });
    expect((await patch(defaults())).status).toBe(409);
    expect(tx.creatorAudit.create).not.toHaveBeenCalled();
  });

  it.each([401, 403])("鉴权失败 %i，所有读写入口均拒绝且不提前获取数据", async (code) => {
    requireAdminRecord.mockRejectedValue(new AdminAccessError("拒绝访问", code));
    expect((await GET()).status).toBe(code);
    expect((await patch({})).status).toBe(code);
    expect((await ledger(new Request(url))).status).toBe(code);
    expect((await audit(new Request(url))).status).toBe(code);
    expect(transaction).not.toHaveBeenCalled();
    expect(tx.creatorConfig.findUnique).not.toHaveBeenCalled();
    expect(tx.creatorLedger.findMany).not.toHaveBeenCalled();
    expect(tx.creatorAudit.findMany).not.toHaveBeenCalled();
  });

  it("拒绝未知参数、重复条件、无效日期和越界分页，不扩大查询", async () => {
    for (const query of ["authorId=a&authorId=b", "includeUsers=true", "from=2026-02-30", "from=2026-03-01&to=2026-02-26", "page=1.5", "ruleId=unknown"]) {
      expect((await ledger(new Request(`${url}?${query}`))).status).toBe(400);
    }
    expect((await audit(new Request(`${url}?action=PAUSE`))).status).toBe(400);
    expect(tx.creatorLedger.findMany).not.toHaveBeenCalled();
    expect(tx.creatorAudit.findMany).not.toHaveBeenCalled();
  });

  it("按作者、作品、类型与站点日期分页，保留已删除作品与冲正关系，不泄露点赞者", async () => {
    const at = new Date("2026-06-01T16:00:00Z");
    tx.creatorLedger.findMany.mockResolvedValue([{
      id: "rev", authorId: "alice", workId: "gone", ruleId: "IMAGE_LIKED", credits: -1, version: 2,
      reversalOfId: "original", createdAt: at, eventKey: "liker-secret", snapshot: { actor: "liker-secret" },
    }]);
    tx.creatorLedger.count.mockResolvedValue(21);
    const response = await ledger(new Request(`${url}?page=2&authorId=alice&workId=gone&ruleId=IMAGE_LIKED&from=2026-06-02&to=2026-06-02`));
    expect(tx.creatorLedger.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { authorId: "alice", workId: "gone", ruleId: "IMAGE_LIKED", dateKey: { gte: "2026-06-02", lte: "2026-06-02" } },
      skip: 20, take: 20,
    }));
    expect(response.headers.get("cache-control")).toContain("no-store");
    const body = await response.json();
    expect(body.data).toMatchObject({ total: 21, page: 2, rows: [{ workDeleted: true, credits: -1, reversalOfId: "original" }] });
    expect(JSON.stringify(body)).not.toContain("liker-secret");
  });

  it("配置审计只查询 CONFIG，日期含北京当日，拒绝透传未识别的 JSON", async () => {
    const at = new Date("2026-06-01T16:00:00Z");
    tx.creatorAudit.findMany.mockResolvedValue([{
      id: "change", actorId: actor.id, createdAt: at, before: defaults(), after: { ...defaults(), secret: "never" },
    }]);
    tx.creatorAudit.count.mockResolvedValue(1);
    const response = await audit(new Request(`${url}?actorId=operator&from=2026-06-02&to=2026-06-02`));
    expect(tx.creatorAudit.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { action: "CONFIG", actorId: actor.id, createdAt: { gte: at, lte: new Date("2026-06-02T15:59:59.999Z") } },
    }));
    const body = await response.json();
    expect(body.data.rows[0]).toMatchObject({ before: defaults(), after: null });
    expect(JSON.stringify(body)).not.toContain("never");
  });

  it("不透出数据库内部错误", async () => {
    tx.creatorConfig.findUnique.mockRejectedValue(new Error("private-query"));
    const response = await GET();
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("private-query");
  });
});
