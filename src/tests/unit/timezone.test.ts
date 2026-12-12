import { GenerationStatus } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockFindManyJobs,
  mockGeneratedVideoCount,
  mockGenerationImageCount,
  mockGenerationJobCount,
  mockGetStorageManagementOverview,
  mockInviteCodeCount,
  mockPromptLibraryCount,
  mockPromptSourceCount,
  mockProviderChannelCount,
  mockRedeemCodeCount,
  mockUserCount,
} = vi.hoisted(() => ({
  mockFindManyJobs: vi.fn(),
  mockGeneratedVideoCount: vi.fn(),
  mockGenerationImageCount: vi.fn(),
  mockGenerationJobCount: vi.fn(),
  mockGetStorageManagementOverview: vi.fn(),
  mockInviteCodeCount: vi.fn(),
  mockPromptLibraryCount: vi.fn(),
  mockPromptSourceCount: vi.fn(),
  mockProviderChannelCount: vi.fn(),
  mockRedeemCodeCount: vi.fn(),
  mockUserCount: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    generatedVideo: { count: mockGeneratedVideoCount },
    generationImage: { count: mockGenerationImageCount },
    generationJob: {
      count: mockGenerationJobCount,
      findMany: mockFindManyJobs,
    },
    inviteCode: { count: mockInviteCodeCount },
    promptLibraryItem: { count: mockPromptLibraryCount },
    promptSource: { count: mockPromptSourceCount },
    providerChannel: { count: mockProviderChannelCount },
    redeemCode: { count: mockRedeemCodeCount },
    user: { count: mockUserCount },
  },
}));

vi.mock("@/lib/storage/image-management", () => ({
  getStorageManagementOverview: mockGetStorageManagementOverview,
}));

import { resolveTimeRangeBounds } from "@/components/admin/generations/filter-url";
import { getAdminDashboardData, getAdminShellSummary } from "@/lib/server/admin-overview";
import {
  formatAppDateKey,
  formatAppDateTime,
  formatAppShortDayLabel,
  getAppDayStart,
  parseAppDateBoundary,
} from "@/lib/timezone";

describe("统一中国时区工具 (Asia/Shanghai)", () => {
  beforeEach(() => {
    mockFindManyJobs.mockReset();
    mockGeneratedVideoCount.mockReset();
    mockGenerationImageCount.mockReset();
    mockGenerationJobCount.mockReset();
    mockGetStorageManagementOverview.mockReset();
    mockInviteCodeCount.mockReset();
    mockPromptLibraryCount.mockReset();
    mockPromptSourceCount.mockReset();
    mockProviderChannelCount.mockReset();
    mockRedeemCodeCount.mockReset();
    mockUserCount.mockReset();

    mockGeneratedVideoCount.mockResolvedValue(0);
    mockGenerationImageCount.mockResolvedValue(0);
    mockGenerationJobCount.mockResolvedValue(0);
    mockGetStorageManagementOverview.mockResolvedValue(null);
    mockInviteCodeCount.mockResolvedValue(0);
    mockPromptLibraryCount.mockResolvedValue(0);
    mockPromptSourceCount.mockResolvedValue(0);
    mockProviderChannelCount.mockResolvedValue(0);
    mockRedeemCodeCount.mockResolvedValue(0);
    mockUserCount.mockResolvedValue(0);
    mockFindManyJobs.mockResolvedValue([]);
  });

  it("在北京时间凌晨 00:00~07:59（UTC 前一日 16:00~23:59）仍按北京时间零点切天", () => {
    // 北京时间 2026-12-11 02:30:00 = UTC 2026-12-10T18:30:00.000Z
    const beijingEarlyMorning = new Date("2026-12-10T18:30:00.000Z");

    expect(formatAppDateKey(beijingEarlyMorning)).toBe("2026-12-11");
    expect(formatAppShortDayLabel(beijingEarlyMorning)).toBe("12/11");
    // 北京时间 2026-12-11 00:00:00 = UTC 2026-12-10T16:00:00.000Z
    expect(getAppDayStart(beijingEarlyMorning).toISOString()).toBe(
      "2026-12-10T16:00:00.000Z",
    );
    // 7 日起点（含今日，offset = -6）：北京时间 2026-12-05 00:00:00
    expect(getAppDayStart(beijingEarlyMorning, -6).toISOString()).toBe(
      "2026-12-04T16:00:00.000Z",
    );
  });

  it("跨年与跨月日期偏移计算准确", () => {
    // 北京时间 2026-01-02 01:00:00 = UTC 2026-01-01T17:00:00.000Z
    const jan2 = new Date("2026-01-01T17:00:00.000Z");
    const sixDaysAgo = getAppDayStart(jan2, -6);

    expect(sixDaysAgo.toISOString()).toBe("2025-12-26T16:00:00.000Z");
    expect(formatAppDateKey(sixDaysAgo)).toBe("2025-12-27");
    expect(formatAppShortDayLabel(sixDaysAgo)).toBe("12/27");
  });

  it("按北京时间解析自定义日期起止边界并拒绝非法日历日期", () => {
    expect(parseAppDateBoundary("2026-12-11", "start")?.toISOString()).toBe(
      "2026-12-10T16:00:00.000Z",
    );
    expect(parseAppDateBoundary("2026-12-11", "end")?.toISOString()).toBe(
      "2026-12-11T15:59:59.999Z",
    );
    expect(parseAppDateBoundary("2026-02-31", "start")).toBeNull();
    expect(parseAppDateBoundary("2026-13-01", "end")).toBeNull();
  });

  it("服务端展示时间固定按 Asia/Shanghai 输出", () => {
    // UTC 2026-12-10T16:05:00.000Z => 北京时间 2026-12-11 00:05
    const formatted = formatAppDateTime("2026-12-10T16:05:00.000Z", {
      day: "2-digit",
      hour: "2-digit",
      hour12: false,
      minute: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
    expect(formatted).toContain("2026");
    expect(formatted).toContain("12");
    expect(formatted).toContain("11");
    expect(formatted).toContain("00:05");
    expect(formatAppDateTime("invalid-date")).toBe("—");
  });

  it("后台生成流水筛选的「今天」和自定义日期均按北京时间零点起算", () => {
    // 北京时间 2026-12-11 03:00:00
    const now = new Date("2026-12-10T19:00:00.000Z");
    const todayBounds = resolveTimeRangeBounds(
      { from: "", range: "today", to: "" },
      now,
    );
    expect(todayBounds?.gte?.toISOString()).toBe("2026-12-10T16:00:00.000Z");

    const customBounds = resolveTimeRangeBounds(
      { from: "2026-12-10", range: "custom", to: "2026-12-11" },
      now,
    );
    expect(customBounds?.gte?.toISOString()).toBe("2026-12-09T16:00:00.000Z");
    expect(customBounds?.lte?.toISOString()).toBe("2026-12-11T15:59:59.999Z");
  });

  it("后台角标只读取获准模块，不向受限管理员展示系统运行状态", async () => {
    mockGenerationImageCount.mockResolvedValue(2);
    mockGeneratedVideoCount.mockResolvedValue(1);

    const summary = await getAdminShellSummary({
      adminPermissions: ["works.review"], isSuperAdmin: false,
    });
    expect(summary).toMatchObject({
      badges: { pendingWorks: 6, coordination: 0, failedPrompts: 0 },
      statusHref: "/admin",
    });
    expect(mockProviderChannelCount).not.toHaveBeenCalled();
    expect(mockGenerationJobCount).not.toHaveBeenCalled();
    expect(mockPromptSourceCount).not.toHaveBeenCalled();
  });

  it("概览权限允许汇总数据但不读取系统配置或存储", async () => {
    await expect(getAdminDashboardData({ adminPermissions: ["users.read"], isSuperAdmin: false }))
      .rejects.toMatchObject({ status: 403 });
    expect(mockUserCount).not.toHaveBeenCalled();

    mockUserCount.mockResolvedValue(2);
    const data = await getAdminDashboardData({
      adminPermissions: ["overview.read"], isSuperAdmin: false,
    });
    expect(data).toMatchObject({ userCount: 2, storage: null, totalChannelCount: 0 });
    expect(mockProviderChannelCount).not.toHaveBeenCalled();
    expect(mockGetStorageManagementOverview).not.toHaveBeenCalled();
  });

  it("后台运营概览的今日统计与 7 日趋势严格按北京时间零点切桶", async () => {
    // 北京时间 2026-12-11 02:30:00 = UTC 2026-12-10T18:30:00.000Z
    const now = new Date("2026-12-10T18:30:00.000Z");
    mockFindManyJobs.mockResolvedValue([
      // 北京时间 2026-12-10 23:30:00 => 应归入 2026-12-10
      {
        createdAt: new Date("2026-12-10T15:30:00.000Z"),
        creditsSpent: 5,
        status: GenerationStatus.SUCCEEDED,
      },
      // 北京时间 2026-12-11 00:30:00 => 应归入 2026-12-11（今日）
      {
        createdAt: new Date("2026-12-10T16:30:00.000Z"),
        creditsSpent: 10,
        status: GenerationStatus.SUCCEEDED,
      },
      // 北京时间 2026-12-11 01:00:00 失败任务 => 应归入 2026-12-11（今日）
      {
        createdAt: new Date("2026-12-10T17:00:00.000Z"),
        creditsSpent: 0,
        status: GenerationStatus.FAILED,
      },
    ]);

    const data = await getAdminDashboardData({ isSuperAdmin: true, adminPermissions: [] }, now);

    // 今日新增用户查询边界应为北京时间 2026-12-11 00:00:00 (2026-12-10T16:00:00.000Z)
    expect(mockUserCount).toHaveBeenNthCalledWith(2, {
      where: { createdAt: { gte: new Date("2026-12-10T16:00:00.000Z") } },
    });
    // 今日生成任务与失败任务查询边界同样为北京时间零点
    expect(mockGenerationJobCount).toHaveBeenNthCalledWith(2, {
      where: { createdAt: { gte: new Date("2026-12-10T16:00:00.000Z") } },
    });
    expect(mockGenerationJobCount).toHaveBeenNthCalledWith(3, {
      where: {
        createdAt: { gte: new Date("2026-12-10T16:00:00.000Z") },
        status: GenerationStatus.FAILED,
      },
    });
    // 7 日趋势查询起点为北京时间 2026-12-05 00:00:00
    expect(mockFindManyJobs).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { createdAt: { gte: new Date("2026-12-04T16:00:00.000Z") } },
      }),
    );

    expect(data.trend).toHaveLength(7);
    expect(data.trend[0]?.dateKey).toBe("2026-12-05");
    expect(data.trend[6]?.dateKey).toBe("2026-12-11");

    const day10 = data.trend.find((point) => point.dateKey === "2026-12-10");
    const day11 = data.trend.find((point) => point.dateKey === "2026-12-11");
    expect(day10).toMatchObject({
      creditsSpent: 5,
      failed: 0,
      label: "12/10",
      succeeded: 1,
      total: 1,
    });
    expect(day11).toMatchObject({
      creditsSpent: 10,
      failed: 1,
      label: "12/11",
      succeeded: 1,
      total: 2,
    });
  });
});
