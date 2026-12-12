import { beforeEach, describe, expect, it, vi } from "vitest";

const { session, current, transaction, find, update, log } = vi.hoisted(() => ({
  session: vi.fn(),
  current: vi.fn(),
  transaction: vi.fn(),
  find: vi.fn(),
  update: vi.fn(),
  log: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({ readSession: session }));
vi.mock("@/lib/db", () => ({
  db: { user: { findUnique: current }, $transaction: transaction },
}));

import { PATCH } from "@/app/api/admin/users/[id]/role/route";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  normalizeAdminPermissions,
} from "@/lib/admin-permissions";
import { requireAdminRecord } from "@/lib/server/current-user";

const owner = {
  id: "owner", role: "ADMIN", bannedAt: null,
  isSuperAdmin: true, adminPermissions: [], adminAccessVersion: 0,
};
const target = {
  id: "target", role: "USER", bannedAt: null,
  isSuperAdmin: false, adminPermissions: [], adminAccessVersion: 2,
};
const grant = { role: "ADMIN", permissions: ["users.credits"], version: 2 };
const updated = {
  id: target.id, email: "test@example.org", role: "ADMIN",
  isSuperAdmin: false, adminPermissions: ["users.read", "users.credits"], adminAccessVersion: 3,
};

function patch(body: unknown, id = "target") {
  return PATCH(
    new Request("http://localhost/api/admin/users/" + id + "/role", {
      method: "PATCH", body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  session.mockResolvedValue({ userId: owner.id, role: "admin" });
  current.mockResolvedValue(owner);
  transaction.mockImplementation((fn) =>
    fn({ user: { findUnique: find, updateManyAndReturn: update }, adminAccessLog: { create: log } }),
  );
  find.mockResolvedValueOnce({ id: owner.id }).mockResolvedValue(target);
  update.mockResolvedValue([updated]);
});

describe("管理员权限白名单和实时身份", () => {
  it("稳定去重、补足用户查看依赖；业务权限全集也不包含最高管理员", () => {
    expect(normalizeAdminPermissions(["users.ban", "users.ban", "owner"])).toEqual([
      "users.read", "users.ban",
    ]);
    const delegate = { isSuperAdmin: false, adminPermissions: ADMIN_PERMISSIONS };
    expect(hasAdminPermission(delegate, "owner")).toBe(false);
    expect(hasAdminPermission(owner, "owner")).toBe(true);
    expect(hasAdminPermission(owner, "users.read")).toBe(true);
  });

  it("不信任旧会话中的角色；下一次请求使用数据库权限", async () => {
    current.mockResolvedValueOnce(updated).mockResolvedValueOnce(target);
    await expect(requireAdminRecord("users.read")).resolves.toEqual(updated);
    await expect(requireAdminRecord("users.read")).rejects.toMatchObject({ status: 403 });
    expect(current).toHaveBeenCalledTimes(2);
  });

  it("未登录或已封禁时不能访问管理接口", async () => {
    session.mockResolvedValueOnce(null);
    expect((await patch(grant)).status).toBe(401);
    current.mockResolvedValue({ ...owner, bannedAt: new Date() });
    expect((await patch(grant)).status).toBe(401);
    expect(transaction).not.toHaveBeenCalled();
  });

  it("未授予的业务操作和管理员任命分别拒绝", async () => {
    current.mockResolvedValue(updated);
    await expect(requireAdminRecord("users.ban")).rejects.toMatchObject({ status: 403 });
    expect((await patch(grant)).status).toBe(403);
    expect(transaction).not.toHaveBeenCalled();
  });
});

describe("管理员权限写入与审计", () => {
  it.each([
    { role: "ADMIN" },
    { role: "ADMIN", version: 2 },
    { ...grant, permissions: [] },
    { ...grant, permissions: ["owner"] },
    { ...grant, permissions: ["unknown"] },
    { ...grant, permissions: ["users.read", "users.read"] },
    { ...grant, isSuperAdmin: true },
    { ...grant, version: -1 },
    { ...grant, version: 2.1 },
    { ...grant, role: "USER" },
  ])("拒绝缺失、不合法或隐式全权的请求 %j", async (payload) => {
    expect((await patch(payload)).status).toBe(400);
    expect(transaction).not.toHaveBeenCalled();
  });

  it("禁止更改自己、最高管理员、或在事务内已失效的授权", async () => {
    expect((await patch(grant, owner.id)).status).toBe(403);
    find.mockResolvedValueOnce(owner);
    expect((await patch(grant)).status).toBe(403);
    find.mockResolvedValueOnce(null);
    expect((await patch(grant)).status).toBe(403);
    expect(update).not.toHaveBeenCalled();
  });

  it("禁止授予封禁用户，且不存在、版本已过期分别返回 404/409", async () => {
    find.mockResolvedValueOnce({ ...target, bannedAt: new Date() });
    expect((await patch(grant)).status).toBe(409);
    find.mockResolvedValueOnce(owner).mockResolvedValueOnce(null);
    expect((await patch(grant)).status).toBe(404);
    find.mockResolvedValueOnce(owner);
    expect((await patch({ ...grant, version: 1 })).status).toBe(409);
    expect(update).not.toHaveBeenCalled();
  });

  it("授予时写入规范化权限、比较版本、同事务留下变更快照", async () => {
    const response = await patch(grant);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { user: updated } });
    expect(find).toHaveBeenNthCalledWith(1, {
      where: { id: owner.id, role: "ADMIN", bannedAt: null, isSuperAdmin: true },
      select: { id: true },
    });
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: target.id, role: "USER", isSuperAdmin: false, bannedAt: null, adminAccessVersion: 2 },
      data: {
        role: "ADMIN", adminPermissions: ["users.read", "users.credits"],
        adminAccessVersion: { increment: 1 },
      },
    }));
    expect(log).toHaveBeenCalledWith({ data: {
      action: "GRANT", actorId: owner.id, targetId: target.id,
      previousRole: "USER", newRole: "ADMIN", previousPermissions: [],
      newPermissions: ["users.read", "users.credits"], accessVersion: 3,
    } });
  });

  it("编辑按整组替换，不保留旧权限", async () => {
    find.mockResolvedValueOnce({ ...target, role: "ADMIN", adminPermissions: ["works.review"] });
    expect((await patch(grant)).status).toBe(200);
    expect(log).toHaveBeenCalledWith({ data: expect.objectContaining({
      action: "EDIT", previousPermissions: ["works.review"], newPermissions: updated.adminPermissions,
    }) });
  });

  it("撤销可用于封禁管理员，清空旧权限", async () => {
    find.mockResolvedValueOnce({ ...updated, bannedAt: new Date() });
    update.mockResolvedValueOnce([{ ...target, adminAccessVersion: 4 }]);
    expect((await patch({ role: "USER", version: 3 })).status).toBe(200);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ role: "USER", adminPermissions: [] }),
    }));
    expect(log).toHaveBeenCalledWith({ data: expect.objectContaining({
      action: "REVOKE", previousPermissions: updated.adminPermissions, newPermissions: [],
    }) });
  });

  it("并发条件更新未命中时返回 409，不写入重复记录", async () => {
    update.mockResolvedValueOnce([]);
    expect((await patch(grant)).status).toBe(409);
    expect(log).not.toHaveBeenCalled();
  });

  it("不吞掉审计失败，也不将数据库错误下发", async () => {
    log.mockRejectedValueOnce(new Error("private raw DB details"));
    const response = await patch(grant);
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("private raw DB details");
  });
});
