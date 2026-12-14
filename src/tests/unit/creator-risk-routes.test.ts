// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

import { AdminAccessError } from "@/lib/admin-permissions";

const { transaction, requireAdminRecord, tx } = vi.hoisted(() => ({
  transaction: vi.fn(), requireAdminRecord: vi.fn(),
  tx: {
    $queryRaw: vi.fn(),
    user: { findUnique: vi.fn(), updateMany: vi.fn() },
    creatorSuspension: { findUnique: vi.fn(), upsert: vi.fn() },
    creatorLedger: { findUnique: vi.fn(), create: vi.fn() },
    creatorAudit: { create: vi.fn() },
  },
}));
vi.mock("@/lib/db", () => ({ db: { $transaction: transaction } }));
vi.mock("@/lib/server/current-user", () => ({ requireAdminRecord }));

import { POST } from "@/app/api/admin/benefits/creator/reversal/route";
import { GET } from "@/app/api/admin/benefits/creator/risk/route";
import { PATCH } from "@/app/api/admin/benefits/creator/suspension/route";

const api = "https://example.test/api/admin/benefits/creator/";
const actor = {
  id: "operator", role: "ADMIN", isSuperAdmin: false, bannedAt: null,
  adminPermissions: ["benefits.manage", "users.credits"],
};
const source = {
  authorId: "creator", credits: 9, ruleId: "IMAGE_PUBLIC", workId: "work",
  version: 14, reversalOfId: null,
};
const request = (body: unknown, method = "POST", contentType = "application/json") => new Request(
  api + (method === "PATCH" ? "suspension" : "reversal"),
  { method, headers: { "content-type": contentType }, body: JSON.stringify(body) },
);
const confirmation = { ledgerId: "original", reason: " 操作原因 ", confirmed: true };
const pause = { authorId: "creator", paused: true, reason: " 二次核查 " };

beforeEach(() => {
  vi.resetAllMocks();
  transaction.mockImplementation((fn) => fn(tx));
  requireAdminRecord.mockResolvedValue(actor);
  tx.$queryRaw.mockResolvedValue([{ id: "creator", role: "USER", credits: 20 }]);
  tx.user.findUnique.mockResolvedValue(actor);
  tx.user.updateMany.mockResolvedValue({ count: 1 });
  tx.creatorLedger.findUnique.mockResolvedValueOnce(source).mockResolvedValue(null);
  tx.creatorLedger.create.mockResolvedValue({ id: "receipt" });
  tx.creatorSuspension.findUnique.mockResolvedValue(null);
});

describe("风控路由鉴权与输入契约", () => {
  it.each([401, 403])("风险数据与两个写入口统一先鉴权 %i", async (code) => {
    requireAdminRecord.mockRejectedValue(new AdminAccessError("拒绝访问", code));
    expect((await GET(new Request(api + "risk"))).status).toBe(code);
    expect((await PATCH(request(pause, "PATCH"))).status).toBe(code);
    expect((await POST(request(confirmation))).status).toBe(code);
    expect(transaction).not.toHaveBeenCalled();
  });

  it("只有福利管理权限不能读取后扣减，撤权时亦不写审计", async () => {
    const reduced = { ...actor, adminPermissions: ["benefits.manage"] };
    requireAdminRecord.mockResolvedValueOnce(reduced);
    expect((await POST(request(confirmation))).status).toBe(403);
    expect(transaction).not.toHaveBeenCalled();
    tx.user.findUnique.mockResolvedValueOnce(reduced);
    expect((await POST(request(confirmation))).status).toBe(403);
    expect(tx.user.updateMany).not.toHaveBeenCalled();
    expect(tx.creatorAudit.create).not.toHaveBeenCalled();
  });

  it.each([
    { ...confirmation, confirmed: false }, { ...confirmation, confirmed: "true" },
    { ...confirmation, credits: 10 }, { ...confirmation, authorId: "tampered" },
    { ...confirmation, reason: "  " }, { ...confirmation, reason: "a".repeat(301) },
  ])("拒绝篡改、缺确认或无说明 %#，不读取流水", async (input) => {
    expect((await POST(request(input))).status).toBe(400);
    expect(tx.creatorLedger.findUnique).not.toHaveBeenCalled();
  });

  it("拒绝非 JSON、未知字段、伪造暂停类型、重复筛选、冲突日期及超大查询", async () => {
    expect((await POST(request(confirmation, "POST", "text/plain"))).status).toBe(400);
    expect((await PATCH(request({ ...pause, paused: "true" }, "PATCH"))).status).toBe(400);
    expect((await PATCH(request({ ...pause, actorId: "test" }, "PATCH"))).status).toBe(400);
    for (const query of ["page=1&page=2", "from=2026-06-32", "from=2026-02-20&to=2026-01-01",
      "from=2025-01-01&to=2026-01-01", "auditPage=-1", "riskPage=1.5", "includeActor=true"]) {
      expect((await GET(new Request(api + "risk?" + query))).status).toBe(400);
    }
    expect(tx.creatorSuspension.upsert).not.toHaveBeenCalled();
    expect(tx.creatorAudit.create).not.toHaveBeenCalled();
  });

  it("用服务器原额及作者全额追回，审计独立于负向流水，不回传余额和原因", async () => {
    const result = await POST(request(confirmation));
    expect(result.status).toBe(200);
    expect(result.headers.get("Cache-Control")).toContain("no-store");
    expect(await result.json()).toEqual({ data: { ledgerId: "original", reversalId: "receipt", credits: -9 } });
    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: "creator", role: "USER", credits: { gte: 9 } },
      data: { credits: { decrement: 9 } },
    });
    expect(tx.creatorLedger.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        credits: -9, authorId: "creator", version: 14, ruleId: "IMAGE_PUBLIC",
        workId: "work", reversalOfId: "original",
      }),
    }));
    expect(tx.creatorAudit.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ actorId: "operator", action: "REVERSE", reason: "操作原因", ledgerId: "original" }),
    });
  });

  it("仅福利权限可以暂停和恢复，不能影响原余额", async () => {
    const reduced = { ...actor, adminPermissions: ["benefits.manage"] };
    requireAdminRecord.mockResolvedValue(reduced);
    tx.user.findUnique.mockResolvedValue(reduced);
    expect(await (await PATCH(request(pause, "PATCH"))).json()).toEqual({ data: { authorId: "creator", paused: true } });
    tx.creatorSuspension.findUnique.mockResolvedValue({ paused: true });
    expect((await PATCH(request(pause, "PATCH"))).status).toBe(409);
    expect((await PATCH(request({ ...pause, paused: false }, "PATCH"))).status).toBe(200);
    expect(tx.creatorAudit.create.mock.calls.map(([arg]) => arg.data.action)).toEqual(["PAUSE", "RESUME"]);
    expect(tx.user.updateMany).not.toHaveBeenCalled();
  });

  it("底层错误不回显查询、凭证或用户信息", async () => {
    tx.creatorAudit.create.mockRejectedValue(new Error("private SQL and account information"));
    const response = await POST(request(confirmation));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("private SQL");
  });
});
