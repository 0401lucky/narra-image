// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(), managed: vi.fn(), findUnique: vi.fn(), createMany: vi.fn(), updateMany: vi.fn(),
  setZone: vi.fn(), runtime: vi.fn(), count: vi.fn(), retry: vi.fn(), totals: vi.fn(), jobs: vi.fn(),
  probe: vi.fn(), enqueue: vi.fn(), existing: vi.fn(),
  secret: "synthetic-imgbed-config-test-secret",
}));
vi.mock("@/lib/db", () => {
  const client = {
    $executeRaw: mocks.setZone,
    imgBedConfig: mocks, imgBedRuntime: { findUnique: mocks.runtime },
    generationImage: { count: mocks.count },
    imgBedRetry: { updateMany: mocks.retry, groupBy: mocks.totals, findMany: mocks.jobs },
    imgBedProbe: { createMany: mocks.enqueue, findUnique: mocks.existing, findFirst: mocks.probe },
  };
  return { db: { $transaction: (action: (db: typeof client) => unknown) => action(client) } };
});
vi.mock("@/lib/env", () => ({
  getEnv: () => ({ AUTH_SECRET: mocks.secret }),
  isManagedImageStorageConfigured: mocks.managed,
}));
vi.mock("@/lib/server/current-user", () => ({ requireAdminRecord: mocks.admin }));

import { GET, POST, PUT } from "@/app/api/admin/storage/imgbed/route";
import { AdminAccessError } from "@/lib/admin-permissions";
import { decryptProviderSecret } from "@/lib/providers/provider-secret";

const origin = "https://img.example.com";
const token = "synthetic-upload-only-token";
const now = new Date("2026-12-14T07:10:00.000Z");
const previous = { baseUrl: origin, directEnabled: true, updatedAt: now, uploadTokenEncrypted: "synthetic:encrypted" };
const first = { mode: "DIRECT", baseUrl: "IMG.Example.com:443/", uploadToken: token, isEnabled: true, expectedUpdatedAt: null };
const edit = { mode: "DIRECT", baseUrl: origin, uploadToken: "", isEnabled: false, expectedUpdatedAt: now.toISOString() };
const get = () => GET(new Request("https://narra.invalid/api/admin/storage/imgbed"));
const put = (body: unknown) => PUT(new Request("https://narra.invalid/api/admin/storage/imgbed", {
  method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
}));

const post = (body: unknown) => POST(new Request("https://narra.invalid/api/admin/storage/imgbed", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
}));
const heartbeat = () => ({
  source: "DATABASE", isEnabled: true, baseUrl: origin, hasToken: true, errorCode: null,
  configUpdatedAt: now, updatedAt: new Date(),
});
const target = { expectedBaseUrl: origin, expectedUpdatedAt: now.toISOString() };
const probe = { ...target, action: "probe", requestId: "9c8ee519-fab8-490d-aa10-af71b74656a5" };
const retry = { ...target, action: "retry", imageId: "image-id", expectedJobUpdatedAt: now.toISOString() };
const empty = {
  effectiveStatus: "UNCONFIRMED", reportedAt: null, page: 1, hasMore: false, probe: null, jobs: [],
  counts: { stored: 0, pending: 0, failed: 0, uncertain: 0 },
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", vi.fn());
  mocks.admin.mockResolvedValue({ isSuperAdmin: true, id: "owner" });
  mocks.managed.mockReturnValue(true);
  mocks.findUnique.mockResolvedValue(null);
  mocks.runtime.mockResolvedValue(null);
  mocks.count.mockResolvedValue(0);
  mocks.jobs.mockResolvedValue([]);
  mocks.totals.mockResolvedValue([]);
  mocks.probe.mockResolvedValue(null);
  mocks.existing.mockResolvedValue(null);
  mocks.enqueue.mockResolvedValue({ count: 1 });
  mocks.retry.mockResolvedValue({ count: 1 });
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
    expect((await get()).status).toBe(status);
    expect((await put({})).status).toBe(status);
    expect((await post(probe)).status).toBe(status);
    expect((await post(retry)).status).toBe(status);
    expect(mocks.admin.mock.calls).toEqual([["owner"], ["owner"], ["owner"], ["owner"]]);
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(mocks.runtime).not.toHaveBeenCalled();
    expect(mocks.retry).not.toHaveBeenCalled();
    expect(mocks.findUnique).not.toHaveBeenCalled();
    expect(mocks.createMany).not.toHaveBeenCalled();
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it("仅查看时不创建记录，不覆盖 Worker 环境配置；只返回安全字段", async () => {
    const initial = await get();
    expect(initial.headers.get("cache-control")).toBe("no-store");
    expect(mocks.setZone.mock.calls[0][0][0]).toContain("SET LOCAL TIME ZONE 'UTC'");
    expect((await initial.json()).data).toEqual({
      ...empty, source: "ENV", isEnabled: false, managedEnabled: true, baseUrl: "", hasToken: false, updatedAt: null,
    });
    mocks.findUnique.mockResolvedValue(previous);
    expect((await (await get()).json()).data).toEqual({
      ...empty, source: "DATABASE", isEnabled: true, managedEnabled: true, baseUrl: origin, hasToken: true, updatedAt: now.toISOString(),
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
    expect(write).toMatchObject({ data: [{ scope: "default", baseUrl: origin, directEnabled: true }], skipDuplicates: true });
    expect(JSON.stringify(write)).not.toContain(token);
    expect(write.data[0]).not.toHaveProperty("isEnabled");
    expect(await decryptProviderSecret(encrypted, mocks.secret + "\0narra:imgbed:v1\0" + origin)).toBe(token);
    await expect(decryptProviderSecret(encrypted, mocks.secret + "\0narra:imgbed:v1\0https://other.example.com")).rejects.toThrow();
    expect((await result.json()).data).toEqual({
      ...empty, isEnabled: true, managedEnabled: true, source: "DATABASE", hasToken: true,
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
    expect((await disabled.json()).data).toMatchObject({ isEnabled: false, source: "DATABASE", hasToken: false, managedEnabled: false });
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
    { mode: undefined }, { mode: "ARCHIVE" }, { baseUrl: "home.arpa" }, { baseUrl: "localhost" }, { baseUrl: "private.local" }, { baseUrl: "https://[::1]" },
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

  it("后台保存之前只信任新的 Worker 环境状态，不导入环境令牌", async () => {
    mocks.runtime.mockResolvedValue({ ...heartbeat(), source: "ENV", configUpdatedAt: null });
    expect((await (await get()).json()).data).toMatchObject({
      source: "ENV", effectiveStatus: "ACTIVE", isEnabled: true, hasToken: false, baseUrl: origin,
    });
    expect((await post({ ...probe, expectedUpdatedAt: null })).status).toBe(200);
    expect((await put({ ...first, uploadToken: "" })).status).toBe(400);

    mocks.findUnique.mockResolvedValue({ ...previous, directEnabled: false, isEnabled: true });
    expect((await (await get()).json()).data).toMatchObject({
      source: "DATABASE", effectiveStatus: "UNCONFIRMED", isEnabled: false, hasToken: true,
    });
    expect((await post(probe)).status).toBe(400);
    expect((await post(retry)).status).toBe(400);
    expect(mocks.retry).not.toHaveBeenCalled();
  });

  it("设置保存后依据同版本心跳区分已生效、过期、异常和待确认，不回显底层错误", async () => {
    mocks.findUnique.mockResolvedValue(previous);
    mocks.runtime.mockResolvedValueOnce(heartbeat())
      .mockResolvedValueOnce({ ...heartbeat(), updatedAt: new Date(Date.now() - 91_000) })
      .mockResolvedValueOnce({ ...heartbeat(), configUpdatedAt: new Date(0) })
      .mockResolvedValueOnce({ ...heartbeat(), baseUrl: "https://other.example.com" })
      .mockResolvedValueOnce({ ...heartbeat(), errorCode: token });
    for (const expected of ["ACTIVE", "UNCONFIRMED", "UNCONFIRMED", "UNCONFIRMED", "INVALID"]) {
      const { data } = await (await get()).json();
      expect(data.effectiveStatus).toBe(expected);
      expect(JSON.stringify(data)).not.toContain(token);
      expect(JSON.stringify(data)).not.toContain(previous.uploadTokenEncrypted);
    }
  });

  it("已保存、关闭的令牌可显式试传，同请求重放复用任务，冲突或版本不匹配时拒绝", async () => {
    mocks.findUnique.mockResolvedValue({ ...previous, directEnabled: false });
    mocks.runtime.mockResolvedValue({ ...heartbeat(), isEnabled: false });
    mocks.probe.mockResolvedValue({ state: "PENDING", updatedAt: now, errorCode: null });
    const response = await post(probe);
    expect((await response.json()).data.probe).toEqual({ state: "PENDING", updatedAt: now.toISOString(), reason: null });
    expect(mocks.enqueue.mock.calls[0][0]).toEqual({
      data: [{ id: probe.requestId, baseUrl: origin, configUpdatedAt: now.toISOString() }], skipDuplicates: true,
    });
    mocks.enqueue.mockResolvedValue({ count: 0 });
    mocks.existing.mockResolvedValueOnce({ baseUrl: origin, configUpdatedAt: now });
    expect((await post(probe)).status).toBe(200);
    expect((await post(probe)).status).toBe(409);
    expect((await post({ ...probe, expectedBaseUrl: "https://other.example.com" })).status).toBe(409);
    expect((await post({ ...probe, expectedUpdatedAt: null })).status).toBe(409);
    expect((await post({ ...probe, uploadToken: token })).status).toBe(400);
    expect(mocks.enqueue).toHaveBeenCalledTimes(3);
    expect((await post(retry)).status).toBe(400);
    expect(mocks.retry).not.toHaveBeenCalled();
  });

  it("统计图床与补传结果，未知错误脱敏、返回有界任务，不传原文件信息", async () => {
    mocks.findUnique.mockResolvedValue(previous);
    mocks.runtime.mockResolvedValue(heartbeat());
    mocks.count.mockResolvedValue(81);
    mocks.totals.mockResolvedValue([
      { state: "PENDING", _count: 3 }, { state: "RUNNING", _count: 1 },
      { state: "UNCERTAIN", _count: 4 }, { state: "FAILED", _count: 13 },
    ]);
    const failed = {
      imageId: "image", attempts: 5, state: "FAILED", lastErrorCode: "UPLOAD_REJECTED",
      updatedAt: now, reconcileOnly: false, origin: token, fileId: token,
    };
    mocks.jobs.mockResolvedValue([
      failed,
      { ...failed, state: "UNCERTAIN", reconcileOnly: true, lastErrorCode: "READBACK_FAILED" },
      { ...failed, state: "UNCERTAIN", reconcileOnly: true, attempts: 1, lastErrorCode: token },
      { ...failed, state: "FAILED", reconcileOnly: true, lastErrorCode: "INVALID_RESPONSE" },
      ...Array(7).fill({ ...failed, state: "RUNNING" }),
    ]);
    mocks.probe.mockResolvedValue({ state: "UNCERTAIN", updatedAt: now, errorCode: token, fileId: token });
    const { data } = await (await GET(new Request("https://narra.invalid/api/admin/storage/imgbed?page=2"))).json();
    expect(data.counts).toEqual({ stored: 81, pending: 4, uncertain: 4, failed: 13 });
    expect(mocks.count).toHaveBeenCalledWith({ where: { mediaStorage: "IMGBED" } });
    expect(data.hasMore).toBe(true);
    expect(data.page).toBe(2);
    expect(data.jobs).toHaveLength(10);
    expect(data.jobs[0].action).toBe("retry");
    expect(data.jobs[1]).toMatchObject({ action: "reconcile", reason: expect.stringContaining("回读") });
    expect(data.jobs.slice(2).every((job: { action: unknown }) => job.action === null)).toBe(true);
    expect(JSON.stringify(data)).not.toContain(token);
    expect((await GET(new Request("https://narra.invalid/api/admin/storage/imgbed?page=-1"))).status).toBe(400);
  });

  it("补传只重置已结束且版本匹配的失败；不确定的写入只能重新回读，不能重发", async () => {
    mocks.findUnique.mockResolvedValue(previous);
    mocks.runtime.mockResolvedValue(heartbeat());
    expect((await post(retry)).status).toBe(200);
    expect(mocks.retry).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        state: "FAILED", reconcileOnly: false, leaseUntil: null, leaseToken: null, imageId: retry.imageId,
        updatedAt: retry.expectedJobUpdatedAt, origin: null, fileId: null,
      }),
      data: expect.objectContaining({ state: "PENDING", attempts: 0 }),
    }));
    expect((await post({ ...retry, action: "reconcile" })).status).toBe(200);
    const [readOnly] = mocks.retry.mock.calls[1];
    expect(readOnly.where).toMatchObject({
      state: "UNCERTAIN", reconcileOnly: true, attempts: 5, leaseUntil: null, leaseToken: null,
      origin: { not: null }, fileId: { not: null },
    });
    expect(readOnly.data).toEqual({ attempts: 0, state: "UNCERTAIN", readyAt: expect.any(Date), updatedAt: expect.any(Date) });
    mocks.retry.mockResolvedValue({ count: 0 });
    expect((await post(retry)).status).toBe(409);
    expect((await post({ ...retry, expectedJobUpdatedAt: null })).status).toBe(400);
    expect((await post({ ...retry, action: "force" })).status).toBe(400);
    expect((await post({ ...retry, expectedBaseUrl: "https://new.example.com" })).status).toBe(409);
    expect(mocks.retry).toHaveBeenCalledTimes(3);
  });
});
