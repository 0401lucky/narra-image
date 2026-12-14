import { render, screen } from "@testing-library/react";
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
import { storageOverview } from "./helpers/storage-management-fixtures";

const blank = {
  configured: false, managedEnabled: true, isEnabled: false, hasToken: false, baseUrl: "", updatedAt: null,
};
const saved = {
  ...blank, configured: true, isEnabled: true, hasToken: true,
  baseUrl: "https://img.example.com", updatedAt: "2026-12-14T00:00:00.000Z",
};
const fetcher = vi.fn<typeof fetch>();
const open = () => ImageStorageSettingsPage({ searchParams: Promise.resolve({}) });
const address = () => screen.getByLabelText("图床地址");
const token = () => screen.getByLabelText("上传令牌");
const toggle = () => screen.getByRole("switch", { name: "启用图床归档" });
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

describe("图片存储中的图床归档设置", () => {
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
    expect(screen.getByRole("heading", { name: "Telegram 图床归档" })).toBeInTheDocument();
    expect(screen.getByText("沿用部署配置")).toBeInTheDocument();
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
      isEnabled: true, baseUrl: "img.example.com", uploadToken: "synthetic-token", clearToken: false, expectedUpdatedAt: null,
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
    fetcher.mockResolvedValueOnce(Response.json({ data: { ...saved, isEnabled: false, hasToken: false, managedEnabled: false } }));
    await user.click(submit());
    expect(await screen.findByText(/归档已关闭/)).toBeInTheDocument();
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
});
