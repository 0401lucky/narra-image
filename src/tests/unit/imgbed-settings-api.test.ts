// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(), managed: vi.fn(), findUnique: vi.fn(), createMany: vi.fn(), updateMany: vi.fn(),
  secret: "synthetic-imgbed-config-test-secret",
}));
vi.mock("@/lib/db", () => ({ db: { imgBedConfig: mocks } }));
vi.mock("@/lib/env", () => ({
  getEnv: () => ({ AUTH_SECRET: mocks.secret }),
  isManagedImageStorageConfigured: mocks.managed,
}));
vi.mock("@/lib/server/current-user", () => ({ requireAdminRecord: mocks.admin }));

import { GET, PUT } from "@/app/api/admin/storage/imgbed/route";
import { AdminAccessError } from "@/lib/admin-permissions";
import { decryptProviderSecret } from "@/lib/providers/provider-secret";

const origin = "https://img.example.com";
const token = "synthetic-upload-only-token";
const now = new Date("2026-12-14T07:10:00.000Z");
const previous = { baseUrl: origin, isEnabled: true, updatedAt: now, uploadTokenEncrypted: "synthetic:encrypted" };
const first = { baseUrl: "IMG.Example.com:443/", uploadToken: token, isEnabled: true, expectedUpdatedAt: null };
const edit = { baseUrl: origin, uploadToken: "", isEnabled: false, expectedUpdatedAt: now.toISOString() };
const put = (body: unknown) => PUT(new Request("https://narra.invalid/api/admin/storage/imgbed", {
  method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", vi.fn());
  mocks.admin.mockResolvedValue({ isSuperAdmin: true, id: "owner" });
  mocks.managed.mockReturnValue(true);
  mocks.findUnique.mockResolvedValue(null);
  mocks.createMany.mockResolvedValue({ count: 1 });
  mocks.updateMany.mockResolvedValue({ count: 1 });
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("最高管理员图床设置", () => {
  it.each([401, 403])("先鉴权再解析或访问数据库（%s）", async (status) => {
    mocks.admin.mockRejectedValue(new AdminAccessError(status === 401 ? "请先登录" : "没有该操作的管理员权限", status));
    expect((await GET()).status).toBe(status);
    expect((await put({})).status).toBe(status);
    expect(mocks.admin.mock.calls).toEqual([["owner"], ["owner"]]);
    expect(mocks.findUnique).not.toHaveBeenCalled();
    expect(mocks.createMany).not.toHaveBeenCalled();
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it("仅查看时不创建记录，不覆盖 Worker 环境配置；只返回安全字段", async () => {
    const initial = await GET();
    expect(initial.headers.get("cache-control")).toBe("no-store");
    expect((await initial.json()).data).toEqual({
      configured: false, isEnabled: false, managedEnabled: true, baseUrl: "", hasToken: false, updatedAt: null,
    });
    mocks.findUnique.mockResolvedValue(previous);
    expect((await (await GET()).json()).data).toEqual({
      configured: true, isEnabled: true, managedEnabled: true, baseUrl: origin, hasToken: true, updatedAt: now.toISOString(),
    });
    expect(mocks.createMany).not.toHaveBeenCalled();
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it("首次保存时规范化 HTTPS 地址，令牌按域名独立加密且不回显", async () => {
    const result = await put(first);
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("no-store");
    const [write] = mocks.createMany.mock.calls[0];
    const encrypted = write.data[0].uploadTokenEncrypted;
    expect(write).toMatchObject({ data: [{ scope: "default", baseUrl: origin, isEnabled: true }], skipDuplicates: true });
    expect(JSON.stringify(write)).not.toContain(token);
    expect(await decryptProviderSecret(encrypted, mocks.secret + "\0narra:imgbed:v1\0" + origin)).toBe(token);
    await expect(decryptProviderSecret(encrypted, mocks.secret + "\0narra:imgbed:v1\0https://other.example.com")).rejects.toThrow();
    expect((await result.json()).data).toEqual({
      isEnabled: true, managedEnabled: true, configured: true, hasToken: true,
      baseUrl: origin, updatedAt: write.data[0].updatedAt.toISOString(),
    });
  });

  it("相同域名留空保留令牌；更换域名须设置新令牌或明确清除", async () => {
    mocks.findUnique.mockResolvedValue(previous);
    expect((await put({ ...edit, baseUrl: origin + "/" })).status).toBe(200);
    const [write] = mocks.updateMany.mock.calls[0];
    expect(write.where).toEqual({ scope: "default", updatedAt: now, baseUrl: origin });
    expect(write.data).not.toHaveProperty("uploadTokenEncrypted");
    expect(write.data.updatedAt.getTime()).toBeGreaterThan(now.getTime());
    const move = { ...edit, baseUrl: "https://new.example.com" };
    expect((await put(move)).status).toBe(400);
    expect((await put({ ...move, isEnabled: true })).status).toBe(400);
    expect(mocks.updateMany).toHaveBeenCalledTimes(1);
    const rotated = await put({ ...move, isEnabled: true, uploadToken: "changed-token" });
    expect(rotated.status).toBe(200);
    const encrypted = mocks.updateMany.mock.calls[1][0].data.uploadTokenEncrypted;
    expect(await decryptProviderSecret(encrypted, mocks.secret + "\0narra:imgbed:v1\0" + move.baseUrl)).toBe("changed-token");
    expect((await put({ ...move, clearToken: true, isEnabled: true })).status).toBe(400);
    const cleared = await put({ ...move, clearToken: true });
    expect((await cleared.json()).data.hasToken).toBe(false);
    expect(mocks.updateMany.mock.calls[2][0].data.uploadTokenEncrypted).toBeNull();
  });

  it("未开启纳管时禁止启用，允许显式关闭及预先保存令牌", async () => {
    mocks.managed.mockReturnValue(false);
    expect((await put(first)).status).toBe(400);
    expect((await put({ ...first, isEnabled: false })).status).toBe(200);
    const disabled = await put({ ...first, baseUrl: "", isEnabled: false, uploadToken: "" });
    expect((await disabled.json()).data).toMatchObject({ isEnabled: false, configured: true, hasToken: false, managedEnabled: false });
    expect(mocks.createMany.mock.calls[1][0].data[0]).toMatchObject({ baseUrl: null, uploadTokenEncrypted: null });
  });

  it("过期的页面、并发创建和写入竞争均不能覆盖已保存设置", async () => {
    mocks.createMany.mockResolvedValue({ count: 0 });
    expect((await put(first)).status).toBe(409);
    mocks.findUnique.mockResolvedValue(previous);
    expect((await put(first)).status).toBe(409);
    expect(mocks.updateMany).not.toHaveBeenCalled();
    mocks.updateMany.mockResolvedValue({ count: 0 });
    expect((await put(edit)).status).toBe(409);
  });

  it.each([
    { baseUrl: "" }, { baseUrl: "http://example.com" }, { baseUrl: "https://127.0.0.1" },
    { baseUrl: "localhost" }, { baseUrl: "private.local" }, { baseUrl: "https://[::1]" },
    { baseUrl: "https://example.com:443/upload" }, { baseUrl: "https://example.com:80" },
    { baseUrl: "https://secret@example.com" }, { baseUrl: "https://example.com/?token=sensitive" },
    { baseUrl: "example.com/#fragment" }, { uploadToken: "" }, { uploadToken: "x\ny" },
    { uploadToken: "x " }, { uploadToken: "a".repeat(4097) }, { clearToken: true }, { extra: "field" },
  ])("拒绝非公开域名、夹带凭据或不合法的令牌 %#", async (change) => {
    expect((await put({ ...first, ...change })).status).toBe(400);
    expect(mocks.createMany).not.toHaveBeenCalled();
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it("存储错误不暴露凭据和数据库异常详情", async () => {
    mocks.createMany.mockRejectedValue(new Error("SELECT private-credentials " + token));
    const response = await put(first);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ code: "IMAGE_STORAGE_UNAVAILABLE", error: "存储管理暂不可用，请稍后重试" });
  });
});
