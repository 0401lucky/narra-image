import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { currentAdmin, overview, job, redirect } = vi.hoisted(() => ({
  currentAdmin: vi.fn(),
  overview: vi.fn(),
  job: vi.fn(),
  redirect: vi.fn(() => { throw new Error("redirect"); }),
}));

vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/lib/server/current-user", () => ({ requireAdminRecord: currentAdmin }));
vi.mock("@/lib/storage/image-management", () => ({
  getStorageCleanupOverview: overview,
  getStorageCleanupJob: job,
}));

import StorageCleanupPage from "@/app/admin/storage-cleanup/page";
import { cleanupJob, cleanupPreview, storageFixtureIds, storageOverview, storagePolicy } from "./helpers/storage-management-fixtures";

const cleaner = { id: "cleaner", isSuperAdmin: false, adminPermissions: ["storage.cleanup"] };
const fetcher = vi.fn<typeof fetch>();
const openPage = (id?: string) => StorageCleanupPage({ searchParams: Promise.resolve({ job: id }) });

beforeEach(() => {
  vi.resetAllMocks();
  currentAdmin.mockResolvedValue(cleaner);
  overview.mockResolvedValue(storageOverview());
  vi.stubGlobal("fetch", fetcher);
  window.history.replaceState({}, "", "/admin/storage-cleanup");
});
afterEach(() => vi.unstubAllGlobals());

describe("独立图片清理页", () => {
  it("未获授权时先跳转，不读取用量或任务", async () => {
    currentAdmin.mockResolvedValue({ ...cleaner, adminPermissions: ["works.review"] });
    await expect(openPage(storageFixtureIds.job)).rejects.toThrow("redirect");
    expect(redirect).toHaveBeenCalledWith("/admin/works");
    expect(overview).not.toHaveBeenCalled();
    expect(job).not.toHaveBeenCalled();
  });

  it("使用当前管理员的范围加载用量、恢复任务，不渲染系统设置或策略入口", async () => {
    job.mockResolvedValue(cleanupJob());
    render(await openPage(storageFixtureIds.job));
    expect(overview).toHaveBeenCalledWith(cleaner);
    expect(job).toHaveBeenCalledWith(cleaner, { jobId: storageFixtureIds.job, limit: 20 });
    expect(screen.getByRole("heading", { level: 1, name: "图片清理" })).toBeInTheDocument();
    expect(screen.getByTestId("storage-cleanable")).toHaveTextContent("200.00 MB");
    expect(screen.getByTestId("storage-job")).toHaveAttribute("data-state", "QUEUED");
    expect(screen.getByRole("button", { name: "停止后续清理" })).toBeEnabled();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByText(/清理策略|清理间隔|图片清单|图片存储位置/)).not.toBeInTheDocument();
  });

  it("按全站范围手动清理必须先预览，再明确确认，任务地址保留在独立页面", async () => {
    const user = userEvent.setup();
    fetcher.mockResolvedValueOnce(Response.json({ data: cleanupPreview() }))
      .mockResolvedValueOnce(Response.json({ data: cleanupJob() }));
    render(await openPage());
    expect(screen.getByLabelText("本次保留天数")).toHaveValue(30);
    await user.selectOptions(screen.getByLabelText("清理范围"), "MANUAL_ALL");
    expect(screen.getByText(/仅清理全站可回收的受管理文件，不限保留天数/)).toHaveTextContent("不会删除图床原图、待补传副本");
    expect(screen.queryByRole("button", { name: "确认清理" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "预览清理" }));
    expect(await screen.findByRole("region", { name: "清理预览" })).toHaveTextContent("文件删除后无法恢复");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith("/api/admin/storage/cleanup/preview", expect.objectContaining({
      method: "POST", body: expect.stringContaining('"mode":"MANUAL_ALL"'),
    }));
    await user.click(screen.getByRole("button", { name: "确认清理" }));
    expect(await screen.findByTestId("storage-job")).toHaveAttribute("data-state", "QUEUED");
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenLastCalledWith("/api/admin/storage/cleanup", expect.objectContaining({
      method: "POST", body: expect.stringContaining(storageFixtureIds.job),
    }));
    expect(window.location.pathname).toBe("/admin/storage-cleanup");
    expect(window.location.search).toBe(`?job=${storageFixtureIds.job}`);
  });

  it("策略关闭时提示由最高管理员启用，不开放策略修改或自动任务中止", async () => {
    overview.mockResolvedValue(storageOverview({
      policy: storagePolicy({ enabled: false }),
      recentJobs: [cleanupJob({ mode: "SCHEDULE" })],
    }));
    render(await openPage("invalid"));
    expect(job).not.toHaveBeenCalled();
    expect(screen.getByText(/仅最高管理员可启用/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "预览清理" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /保存清理策略|停止后续清理/ })).not.toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
