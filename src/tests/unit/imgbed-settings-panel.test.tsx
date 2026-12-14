import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(), overview: vi.fn(), settings: vi.fn(),
  redirect: vi.fn(() => { throw new Error("redirect"); }),
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/server/current-user", () => ({ requireAdminRecord: mocks.admin }));
vi.mock("@/lib/storage/image-management", () => ({ getStorageManagementOverview: mocks.overview }));
vi.mock("@/lib/storage/imgbed-config", () => ({ getImgBedSettings: mocks.settings }));

import ImageStorageSettingsPage from "@/app/admin/settings/storage/page";
import { ImgBedSettingsPanel } from "@/components/admin/storage/imgbed-settings-panel";
import type { ImgBedSettings } from "@/lib/storage/imgbed-settings";
import { storageOverview } from "./helpers/storage-management-fixtures";

const blank: ImgBedSettings = {
  source: "ENV", effectiveStatus: "UNCONFIRMED", reportedAt: null, page: 1, hasMore: false, jobs: [], probe: null,
  counts: { stored: 0, pending: 0, failed: 0, uncertain: 0 }, managedEnabled: true, isEnabled: false, hasToken: false, baseUrl: "", updatedAt: null,
};
const saved: ImgBedSettings = {
  ...blank, source: "DATABASE", effectiveStatus: "ACTIVE", isEnabled: true, hasToken: true,
  baseUrl: "https://img.example.com", updatedAt: "2026-12-14T00:00:00.000Z",
};
const fetcher = vi.fn<typeof fetch>();
const open = () => ImageStorageSettingsPage({ searchParams: Promise.resolve({}) });
const address = () => screen.getByLabelText("图床地址");
const token = () => screen.getByLabelText("上传令牌");
const toggle = () => screen.getByRole("switch", { name: "启用原图直传" });
const submit = () => screen.getByRole("button", { name: "保存图床设置" });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.admin.mockResolvedValue({ isSuperAdmin: true, adminPermissions: [], id: "owner" });
  mocks.settings.mockResolvedValue(blank);
  mocks.overview.mockResolvedValue(storageOverview());
  vi.stubGlobal("fetch", fetcher);
  window.history.replaceState({}, "", "/admin/settings/storage");
});
afterEach(() => vi.unstubAllGlobals());

describe("图片存储中的图床原图设置", () => {
  it("委派清理管理员在数据读取前即被重定向", async () => {
    mocks.admin.mockResolvedValue({ isSuperAdmin: false, adminPermissions: ["storage.cleanup"] });
    await expect(open()).rejects.toThrow("redirect");
    expect(mocks.redirect).toHaveBeenCalledWith("/admin/storage-cleanup");
    expect(mocks.settings).not.toHaveBeenCalled();
    expect(mocks.overview).not.toHaveBeenCalled();
  });

  it("首页状态不误报 Worker 设置；明确保存后只请求本站，清空令牌", async () => {
    const user = userEvent.setup();
    render(await open());
    expect(screen.getByRole("heading", { name: "Telegram 原图存储" })).toBeInTheDocument();
    expect(screen.getByText("环境变量 · 等待服务确认")).toBeInTheDocument();
    expect(token()).toHaveAttribute("type", "password");
    expect(token()).toHaveAttribute("autocomplete", "new-password");
    expect(token()).not.toHaveAttribute("name");
    expect(fetcher).not.toHaveBeenCalled();
    await user.type(address(), "img.example.com");
    await user.type(token(), "synthetic-token");
    await user.click(toggle());
    fetcher.mockResolvedValueOnce(Response.json({ data: saved }));
    await user.click(submit());
    expect(await screen.findByText(/图床设置已保存/)).toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("/api/admin/storage/imgbed");
    expect(init).toMatchObject({ method: "PUT", redirect: "error", cache: "no-store", credentials: "same-origin" });
    expect(JSON.parse(String(init?.body))).toEqual({
      mode: "DIRECT", isEnabled: true, baseUrl: "img.example.com", uploadToken: "synthetic-token", clearToken: false, expectedUpdatedAt: null,
    });
    expect(address()).toHaveValue(saved.baseUrl);
    expect(token()).toHaveValue("");
    expect(token()).toHaveAttribute("placeholder", "已保存，留空不修改");
    expect(document.body.textContent).not.toContain("synthetic-token");
  });

  it("换域名不能误传已有令牌；保存冲突提示刷新并清空输入", async () => {
    const user = userEvent.setup();
    render(<ImgBedSettingsPanel initial={saved} />);
    await user.type(token(), "token-for-old-origin");
    await user.clear(address());
    await user.type(address(), "new.example.com");
    expect(token()).toHaveValue("");
    expect(token()).toBeRequired();
    await user.click(submit());
    expect(fetcher).not.toHaveBeenCalled();
    await user.type(token(), "new-token");
    fetcher.mockResolvedValueOnce(Response.json({ error: "conflict" }, { status: 409 }));
    await user.click(submit());
    expect(await screen.findByRole("alert")).toHaveTextContent("请刷新后核对");
    expect(token()).toHaveValue("");
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({
      baseUrl: "new.example.com", uploadToken: "new-token", expectedUpdatedAt: saved.updatedAt,
    });
  });

  it("未纳管时仍能预先保存配置；已关闭时才提供明确清除令牌的选项", async () => {
    const user = userEvent.setup();
    render(<ImgBedSettingsPanel initial={{ ...saved, managedEnabled: false, isEnabled: false }} />);
    expect(toggle()).toBeDisabled();
    expect(address()).toBeEnabled();
    expect(token()).toBeEnabled();
    await user.click(screen.getByRole("checkbox", { name: "清除已保存的令牌" }));
    expect(token()).toBeDisabled();
    fetcher.mockResolvedValueOnce(Response.json({ data: { ...saved, effectiveStatus: "DISABLED", isEnabled: false, hasToken: false, managedEnabled: false } }));
    await user.click(submit());
    expect(await screen.findByText(/直传已关闭/)).toBeInTheDocument();
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({ clearToken: true, uploadToken: "", isEnabled: false });
  });

  it("图床配置读取失败不影响原有图片清理功能", async () => {
    mocks.settings.mockRejectedValueOnce(new Error("private DB failure"));
    render(await open());
    expect(screen.getByText("图床设置暂不可用")).toBeInTheDocument();
    expect(screen.getByTestId("storage-manager")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("private DB failure");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("试传单独确认且使用保存的配置；不上传用户文件，不包含令牌，服务回执后显示结果", async () => {
    const user = userEvent.setup();
    render(<ImgBedSettingsPanel initial={{ ...saved, isEnabled: false, effectiveStatus: "DISABLED" }} />);
    expect(screen.getByText(/私人作品/)).toHaveTextContent("删除本站作品不会删除图床文件");
    const verify = screen.getByRole("button", { name: "测试连接并验证上传" });
    await user.type(token(), "unsaved-token");
    expect(verify).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "放弃修改" }));
    expect(token()).toHaveValue("");
    await user.click(verify);
    expect(screen.getByRole("dialog")).toHaveTextContent("不会自动删除");
    expect(fetcher).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(fetcher).not.toHaveBeenCalled();
    await user.click(verify);
    const probe = { state: "PENDING", updatedAt: saved.updatedAt, reason: null };
    fetcher.mockResolvedValueOnce(Response.json({ data: { ...saved, probe } }));
    await user.click(screen.getByRole("button", { name: "确认试传" }));
    expect(await screen.findByText(/验证排队中/)).toBeInTheDocument();
    expect(verify).toBeDisabled();
    const [path, init] = fetcher.mock.calls[0];
    expect(path).toBe("/api/admin/storage/imgbed");
    expect(init).toMatchObject({ method: "POST", redirect: "error", credentials: "same-origin" });
    expect(JSON.parse(String(init?.body))).toEqual({
      action: "probe", expectedUpdatedAt: saved.updatedAt, expectedBaseUrl: saved.baseUrl, requestId: expect.any(String),
    });
    fetcher.mockResolvedValueOnce(Response.json({ data: { ...saved, probe: { ...probe, state: "SUCCEEDED" } } }));
    await waitFor(() => expect(screen.getByText(/连接正常，测试原图回读一致/)).toBeInTheDocument(), { timeout: 5000 });
    expect(fetcher.mock.calls[1][1]?.method).toBe("GET");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("重新进入页面时展示任务和原因，失败可补传，未知结果只能发起回读", async () => {
    const user = userEvent.setup();
    const job = {
      imageId: "image-failed", state: "FAILED", attempts: 5, updatedAt: "2026-12-14T13:56:10.000Z",
      reason: "上传被拒绝", action: "retry",
    } as const;
    const unknown = {
      ...job, imageId: "image-unknown", state: "UNCERTAIN", reason: "回读失败", action: "reconcile",
    } as const;
    const initial = { ...saved, counts: { stored: 81, pending: 2, failed: 1, uncertain: 1 }, jobs: [job, unknown] };
    render(<ImgBedSettingsPanel initial={initial} />);
    expect(screen.getByText("81 张")).toBeInTheDocument();
    expect(screen.getByText("上传被拒绝")).toBeInTheDocument();
    expect(screen.getByText("回读失败")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "再次核对" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("不会重新上传");
    fetcher.mockResolvedValueOnce(Response.json({ data: { ...initial, jobs: [job] } }));
    await user.click(screen.getByRole("button", { name: "确认核对" }));
    expect(await screen.findByText(/已请求再次回读核对/)).toBeInTheDocument();
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({
      action: "reconcile", expectedUpdatedAt: saved.updatedAt, expectedBaseUrl: saved.baseUrl,
      imageId: unknown.imageId, expectedJobUpdatedAt: unknown.updatedAt,
    });
    await user.click(screen.getByRole("button", { name: "重新补传" }));
    expect(screen.getByRole("dialog")).toHaveTextContent(saved.baseUrl);
    fetcher.mockResolvedValueOnce(Response.json({ data: saved }));
    await user.click(screen.getByRole("button", { name: "确认补传" }));
    expect(await screen.findByText(/已加入补传队列/)).toBeInTheDocument();
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toMatchObject({
      action: "retry", imageId: job.imageId, expectedJobUpdatedAt: job.updatedAt,
    });
    expect(screen.queryByText("补传任务")).not.toBeInTheDocument();
  });

  it("试传超时后复用申请编号，不从浏览器改向图床", async () => {
    const user = userEvent.setup();
    render(<ImgBedSettingsPanel initial={saved} />);
    fetcher.mockRejectedValueOnce(new Error("network details"));
    fetcher.mockResolvedValueOnce(Response.json({ data: saved }));
    for (let i = 0; i < 2; i++) {
      await user.click(screen.getByRole("button", { name: "测试连接并验证上传" }));
      await user.click(screen.getByRole("button", { name: "确认试传" }));
      if (i === 0) expect(await screen.findByRole("alert")).toHaveTextContent("请刷新后核对");
    }
    expect(fetcher.mock.calls[0][1]?.body).toEqual(fetcher.mock.calls[1][1]?.body);
    expect(document.body.textContent).not.toContain("network details");
  });
});
