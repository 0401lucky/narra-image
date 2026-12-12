// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  find: vi.fn(),
  update: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: { user: { findUnique: mocks.find, updateManyAndReturn: mocks.update } },
}));
vi.mock("@/lib/server/current-user", () => ({ requireAdminRecord: mocks.admin }));

import { PATCH as ban } from "@/app/api/admin/users/[id]/ban/route";
import { PATCH as adjust } from "@/app/api/admin/users/[id]/credits/route";

const context = { params: Promise.resolve({ id: "target" }) };
const patch = (body: object) =>
  new Request("https://example.com", { method: "PATCH", body: JSON.stringify(body) });

describe("用户管理操作按操作者与目标账号范围执行", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.admin.mockResolvedValue({
      id: "operator",
      isSuperAdmin: false,
      adminPermissions: ["users.read", "users.ban", "users.credits"],
    });
    mocks.find.mockResolvedValue({ id: "target", role: "USER" });
  });

  it("普通管理员只能封禁和调整普通用户，写入时保留角色条件", async () => {
    mocks.update.mockResolvedValueOnce([{ id: "target", bannedAt: new Date() }]);
    const result = await ban(patch({ banned: true }), context);
    expect(result.status).toBe(200);
    expect((await result.json()).data.user.banned).toBe(true);
    expect(mocks.update.mock.calls[0][0].where).toEqual({ id: "target", role: "USER" });

    mocks.update.mockResolvedValueOnce([{ id: "target", credits: 16 }]);
    const credit = await adjust(patch({ amount: -4 }), context);
    expect(credit.status).toBe(200);
    expect((await credit.json()).data.user.credits).toBe(16);
    expect(mocks.update.mock.calls[1][0].where).toMatchObject({
      id: "target", role: "USER", credits: { gte: 4 },
    });
  });

  it("普通管理员不能修改其他管理员的积分或封禁状态", async () => {
    mocks.find.mockResolvedValue({ id: "target", role: "ADMIN" });
    expect((await ban(patch({ banned: false }), context)).status).toBe(403);
    expect((await adjust(patch({ amount: 4 }), context)).status).toBe(403);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("最高管理员可管理其他管理员，但不能封禁自己", async () => {
    mocks.admin.mockResolvedValue({ id: "owner", isSuperAdmin: true, adminPermissions: [] });
    mocks.find.mockResolvedValue({ id: "target", role: "ADMIN" });
    mocks.update.mockResolvedValue([{ id: "target", bannedAt: null }]);
    expect((await ban(patch({ banned: false }), context)).status).toBe(200);
    const self = { params: Promise.resolve({ id: "owner" }) };
    expect((await ban(patch({ banned: true }), self)).status).toBe(400);
    expect(mocks.update).toHaveBeenCalledTimes(1);
  });

  it("角色并发变化或余额不足时不会虚报更新成功", async () => {
    mocks.update.mockResolvedValue([]);
    expect((await ban(patch({ banned: true }), context)).status).toBe(409);
    expect((await adjust(patch({ amount: 4 }), context)).status).toBe(409);
    expect((await adjust(patch({ amount: -4 }), context)).status).toBe(400);
  });
});
