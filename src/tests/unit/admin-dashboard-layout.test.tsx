import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { AdminDashboardData } from "@/lib/server/admin-overview";

const { getDashboard, requirePage } = vi.hoisted(() => ({
  getDashboard: vi.fn(),
  requirePage: vi.fn(),
}));
vi.mock("@/lib/server/admin-overview", () => ({ getAdminDashboardData: getDashboard }));
vi.mock("@/app/admin/require-admin-page", () => ({ requireAdminPage: requirePage }));

import AdminPage from "@/app/admin/page";

const dashboard: AdminDashboardData = {
  activeChannelCount: 1,
  activeRedeemCodeCount: 2,
  coordinationCount: 3,
  failedPromptSourcesCount: 4,
  featuredImagesCount: 5,
  featuredVideosCount: 6,
  inviteRemainingCount: 7,
  pendingWorksCount: 8,
  storage: null,
  takedownPendingCount: 9,
  todayFailedGenerations: 25,
  todayGenerations: 1250,
  todayNewUsers: 30,
  totalChannelCount: 2,
  totalGenerations: 123456789,
  totalPromptCount: 123456789,
  userCount: 100,
  trend: Array.from({ length: 7 }, (_, index) => ({
    dateKey: `2026-12-${10 + index}`,
    label: `12/${10 + index}`,
    creditsSpent: 1000000 + index,
    failed: 0,
    succeeded: index,
    total: index,
  })),
};

async function showOverview(isSuperAdmin: boolean, data = dashboard) {
  requirePage.mockResolvedValueOnce({ isSuperAdmin, adminPermissions: ["overview.read", "works.review"] });
  getDashboard.mockResolvedValueOnce(data);
  render(await AdminPage());
}

describe("后台概览的手机布局", () => {
  it("图表和待办都约束在可收缩列内，不截断说明或压缩指标图标", async () => {
    await showOverview(true);
    const chart = screen.getByRole("img", { name: "近 7 日运营趋势折线图" });
    const queue = screen.getByRole("link", { name: /需人工协调生成任务/ });
    // jsdom 不做网格布局；记录两条独立撑宽路径的最小尺寸契约，像素边界另用浏览器检查。
    for (const target of [chart, queue]) {
      let grid = target.closest(".grid");
      expect(grid).not.toBeNull();
      while (grid) {
        expect(grid).toHaveClass("grid-cols-1");
        grid = grid.parentElement?.closest(".grid") ?? null;
      }
    }
    expect(chart.parentElement).toHaveClass("overflow-x-auto");
    expect(screen.getByText("左右滑动查看完整趋势")).toHaveClass("@min-[420px]:hidden");
    expect(screen.getByText(/HANDOFF_UNKNOWN/)).toHaveClass("wrap-anywhere");
    expect(screen.getByText("123,456,789")).toBeVisible();
    expect(document.querySelectorAll(".admin-metric-icon.shrink-0")).toHaveLength(4);
    expect(queue).toHaveAttribute("href", "/admin/generations?status=COORDINATION");
  });

  it("可切换趋势指标，轻触日期无需先悬停", async () => {
    const user = userEvent.setup();
    await showOverview(true);
    await user.click(screen.getByRole("tab", { name: "积分消耗量" }));
    expect(screen.getByText("当日消耗 1,000,006 积分")).toBeVisible();
    const chart = screen.getByRole("img", { name: "近 7 日运营趋势折线图" });
    fireEvent.click(screen.getByText("12/10"));
    fireEvent.mouseLeave(chart);
    expect(screen.getByText("日期 2026-12-10")).toBeVisible();
    expect(screen.getByText("当日消耗 1,000,000 积分")).toBeVisible();
    fireEvent.mouseEnter(screen.getByText("12/11").closest("g")!);
    expect(screen.getByText("日期 2026-12-11")).toBeVisible();
    fireEvent.mouseLeave(chart);
    expect(screen.getByText("日期 2026-12-10")).toBeVisible();
  });

  it("受限管理员保留授权入口，无趋势数据时不提示滑动", async () => {
    await showOverview(false, { ...dashboard, trend: [] });
    expect(screen.getByRole("link", { name: /待审核投稿作品/ })).toHaveAttribute("href", "/admin/works?status=PENDING");
    expect(screen.queryByRole("link", { name: /需人工协调生成任务/ })).not.toBeInTheDocument();
    expect(screen.getByText("需人工协调生成任务")).toBeVisible();
    expect(screen.queryByText("启用生图渠道")).not.toBeInTheDocument();
    expect(screen.queryByText("常用运营直达")).not.toBeInTheDocument();
    expect(screen.queryByText("左右滑动查看完整趋势")).not.toBeInTheDocument();
  });
});
