const mocks = vi.hoisted(() => ({
  getCurrentUserRecord: vi.fn(),
  hashPassword: vi.fn(),
  savedProviderDeleteMany: vi.fn(),
  userFindUnique: vi.fn(),
  userUpdate: vi.fn(),
  verifyPassword: vi.fn(),
}));

vi.mock("@/lib/server/current-user", () => ({
  getCurrentUserRecord: mocks.getCurrentUserRecord,
}));

vi.mock("@/lib/auth/password", () => ({
  hashPassword: mocks.hashPassword,
  verifyPassword: mocks.verifyPassword,
}));

vi.mock("@/lib/db", () => ({
  db: {
    savedProviderConfig: {
      deleteMany: mocks.savedProviderDeleteMany,
    },
    user: {
      findUnique: mocks.userFindUnique,
      update: mocks.userUpdate,
    },
  },
}));

import { DELETE as deleteAvatar } from "@/app/api/me/avatar/route";
import { POST as postPassword } from "@/app/api/me/password/route";
import { DELETE as deleteProviderConfig } from "@/app/api/me/provider-config/route";

const authedUser = {
  avatarUrl: "https://cdn.example.com/a.png",
  bannedAt: null,
  credits: 500,
  email: "creator@example.com",
  id: "user-1",
  nickname: "旅人",
  oauthProvider: "linuxdo",
  role: "USER",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCurrentUserRecord.mockResolvedValue(authedUser);
  mocks.hashPassword.mockResolvedValue("hashed-new-password");
  mocks.verifyPassword.mockResolvedValue(true);
});

describe("POST /api/me/password", () => {
  it("returns 401 when unauthenticated", async () => {
    mocks.getCurrentUserRecord.mockResolvedValue(null);
    const req = new Request("http://localhost/api/me/password", {
      body: JSON.stringify({ confirmPassword: "password123", newPassword: "password123" }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });

    const res = await postPassword(req);
    expect(res.status).toBe(401);
  });

  it("allows OAuth-only user without passwordHash to set initial password", async () => {
    mocks.userFindUnique.mockResolvedValue({ id: "user-1", passwordHash: null });
    mocks.userUpdate.mockResolvedValue({ id: "user-1" });

    const req = new Request("http://localhost/api/me/password", {
      body: JSON.stringify({
        confirmPassword: "new-password-123",
        newPassword: "new-password-123",
      }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });

    const res = await postPassword(req);
    const json = (await res.json()) as { data?: { hasPassword: boolean; mode: string } };

    expect(res.status).toBe(200);
    expect(json.data).toEqual({ hasPassword: true, mode: "set" });
    expect(mocks.verifyPassword).not.toHaveBeenCalled();
    expect(mocks.userUpdate).toHaveBeenCalledWith({
      data: { passwordHash: "hashed-new-password" },
      where: { id: "user-1" },
    });
  });

  it("requires and verifies currentPassword when user already has a password", async () => {
    mocks.userFindUnique.mockResolvedValue({ id: "user-1", passwordHash: "existing-hash" });
    mocks.verifyPassword.mockResolvedValue(false);

    const reqMissing = new Request("http://localhost/api/me/password", {
      body: JSON.stringify({
        confirmPassword: "new-password-123",
        newPassword: "new-password-123",
      }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
    expect((await postPassword(reqMissing)).status).toBe(400);

    const reqWrong = new Request("http://localhost/api/me/password", {
      body: JSON.stringify({
        confirmPassword: "new-password-123",
        currentPassword: "wrong-password",
        newPassword: "new-password-123",
      }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
    const resWrong = await postPassword(reqWrong);
    expect(resWrong.status).toBe(400);
    expect(((await resWrong.json()) as { error?: string }).error).toContain("当前密码不正确");

    mocks.verifyPassword.mockResolvedValue(true);
    const reqSame = new Request("http://localhost/api/me/password", {
      body: JSON.stringify({
        confirmPassword: "same-password-1",
        currentPassword: "same-password-1",
        newPassword: "same-password-1",
      }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
    expect((await postPassword(reqSame)).status).toBe(400);

    const reqValid = new Request("http://localhost/api/me/password", {
      body: JSON.stringify({
        confirmPassword: "brand-new-pass1",
        currentPassword: "old-password-1",
        newPassword: "brand-new-pass1",
      }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
    const resValid = await postPassword(reqValid);
    expect(resValid.status).toBe(200);
    expect(((await resValid.json()) as { data?: { mode: string } }).data?.mode).toBe("updated");
  });
});

describe("DELETE /api/me/avatar", () => {
  it("clears avatarUrl and returns serialized user", async () => {
    mocks.userUpdate.mockResolvedValue({
      avatarUrl: null,
      credits: 500,
      email: "creator@example.com",
      id: "user-1",
      nickname: "旅人",
      role: "USER",
    });

    const res = await deleteAvatar();
    const json = (await res.json()) as { data?: { user: { avatarUrl: string | null } } };

    expect(res.status).toBe(200);
    expect(json.data?.user.avatarUrl).toBeNull();
    expect(mocks.userUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { avatarUrl: null }, where: { id: "user-1" } }),
    );
  });
});

describe("DELETE /api/me/provider-config", () => {
  it("deletes saved provider config for current user", async () => {
    mocks.savedProviderDeleteMany.mockResolvedValue({ count: 1 });

    const res = await deleteProviderConfig();
    const json = (await res.json()) as { data?: { cleared: boolean; removed: boolean } };

    expect(res.status).toBe(200);
    expect(json.data).toEqual({ cleared: true, removed: true });
    expect(mocks.savedProviderDeleteMany).toHaveBeenCalledWith({
      where: { userId: "user-1" },
    });
  });
});
