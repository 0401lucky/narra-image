import { beforeEach, describe, expect, it, vi } from "vitest";

const { env, existingAdmin, create, audit, claim } = vi.hoisted(() => ({
  env: { BOOTSTRAP_ADMIN_EMAIL: "owner@example.org", BOOTSTRAP_INVITE_CODE: "first-invite" },
  existingAdmin: vi.fn(),
  create: vi.fn(),
  audit: vi.fn(),
  claim: vi.fn(),
}));

vi.mock("@/lib/env", () => ({ getEnv: () => env }));
vi.mock("@/lib/auth/password", () => ({ hashPassword: async () => "synthetic-hash" }));
vi.mock("@/lib/auth/turnstile", () => ({ requireTurnstile: async () => undefined }));
vi.mock("@/lib/auth/session", () => ({ attachSessionCookie: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    inviteCode: { upsert: vi.fn() },
    $transaction: vi.fn((fn) => fn({
      user: { findUnique: async () => null, findFirst: existingAdmin, create },
      inviteCode: {
        findUnique: async () => ({ id: "invite", code: "issued", usedAt: null }),
        updateMany: claim,
      },
      adminAccessLog: { create: audit },
    })),
  },
}));

import { POST } from "@/app/api/auth/register/route";

function register(email: string, inviteCode: string) {
  return POST(new Request("http://localhost/api/auth/register", {
    method: "POST",
    body: JSON.stringify({ email, inviteCode, password: "synthetic-password" }),
  }));
}

describe("最高管理员首次注册", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    env.BOOTSTRAP_ADMIN_EMAIL = "owner@example.org";
    env.BOOTSTRAP_INVITE_CODE = "first-invite";
    existingAdmin.mockResolvedValue(null);
    create.mockImplementation(async ({ data }) => ({ ...data, id: "new", adminAccessVersion: 0 }));
    claim.mockResolvedValue({ count: 1 });
  });

  it("首次初始化同时验证邮箱和指定邀请码，写入初始化审计", async () => {
    const response = await register("Owner@example.org", "first-invite");
    expect(response.status).toBe(200);
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({ role: "ADMIN", isSuperAdmin: true }),
    });
    expect(audit).toHaveBeenCalledWith({
      data: { action: "INITIALIZE_OWNER", targetId: "new", newRole: "ADMIN", accessVersion: 0 },
    });
    expect(claim).toHaveBeenCalledOnce();
    expect(await response.json()).toMatchObject({ data: { user: { role: "admin" } } });
  });

  it.each([
    ["owner@example.org", "other-invite"],
    ["other@example.org", "first-invite"],
  ])("初次授权只满足单一条件时不创建账号或占用邀请码：%s", async (email, code) => {
    expect((await register(email, code)).status).toBe(400);
    expect(create).not.toHaveBeenCalled();
    expect(claim).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("已有管理员时不依据引导邮箱重新提权", async () => {
    existingAdmin.mockResolvedValue({ id: "existing-admin" });
    expect((await register("owner@example.org", "first-invite")).status).toBe(200);
    expect(existingAdmin).toHaveBeenCalledWith({
      where: { role: "ADMIN" }, select: { id: true },
    });
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({ role: "USER", isSuperAdmin: false }),
    });
    expect(audit).not.toHaveBeenCalled();
  });

  it("未配置引导邮箱时初始邀请码仍支持普通注册", async () => {
    env.BOOTSTRAP_ADMIN_EMAIL = "";
    expect((await register("person@example.org", "first-invite")).status).toBe(200);
    expect(existingAdmin).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({ role: "USER", isSuperAdmin: false }),
    });
  });
});
