import {
  GenerationClientSource,
  GenerationStatus,
  GenerationType,
  ProviderMode,
  Role,
} from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAggregate,
  mockChannelFindMany,
  mockCount,
  mockFailStalePendingGenerationJobs,
  mockFindMany,
  mockRequireAdminRecord,
} = vi.hoisted(() => ({
  mockAggregate: vi.fn(),
  mockChannelFindMany: vi.fn(),
  mockCount: vi.fn(),
  mockFailStalePendingGenerationJobs: vi.fn(),
  mockFindMany: vi.fn(),
  mockRequireAdminRecord: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    generationJob: {
      aggregate: mockAggregate,
      count: mockCount,
      findMany: mockFindMany,
    },
    providerChannel: {
      findMany: mockChannelFindMany,
    },
  },
}));

vi.mock("@/lib/server/current-user", () => ({
  requireAdminRecord: mockRequireAdminRecord,
}));

vi.mock("@/lib/generation/job-refund", () => ({
  failStalePendingGenerationJobs: mockFailStalePendingGenerationJobs,
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
}));

import AdminGenerationsPage from "@/app/admin/generations/page";
import {
  parseGenerationsSearchParams,
  resolveTimeRangeBounds,
} from "@/components/admin/generations/filter-url";

describe("后台生成使用日志页面", () => {
  beforeEach(() => {
    mockAggregate.mockReset();
    mockChannelFindMany.mockReset();
    mockCount.mockReset();
    mockFailStalePendingGenerationJobs.mockReset();
    mockFindMany.mockReset();
    mockRequireAdminRecord.mockReset();

    mockAggregate.mockResolvedValue({ _sum: { creditsSpent: 0 } });
    mockChannelFindMany.mockResolvedValue([]);
    mockCount.mockResolvedValue(0);
    mockFindMany.mockResolvedValue([]);
    mockRequireAdminRecord.mockResolvedValue({
      avatarUrl: null,
      credits: 100,
      email: "admin@example.com",
      id: "admin_1",
      nickname: null,
      role: Role.ADMIN,
      adminPermissions: ["generations.manage"],
      isSuperAdmin: false,
    });
  });

  it("按关键词过滤用户昵称、邮箱和生成任务字段，并保持默认视图查询契约", async () => {
    await AdminGenerationsPage({
      searchParams: Promise.resolve({
        page: "2",
        q: " Alice ",
        view: "list",
      }),
    });

    expect(mockFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          apiKey: {
            select: {
              id: true,
              keyPrefix: true,
              name: true,
            },
          },
          user: {
            select: {
              email: true,
              nickname: true,
            },
          },
        }),
        skip: 20,
        take: 20,
        where: {
          AND: [
            {
              OR: [
                { id: { contains: "Alice", mode: "insensitive" } },
                { model: { contains: "Alice", mode: "insensitive" } },
                { prompt: { contains: "Alice", mode: "insensitive" } },
                { userId: { contains: "Alice", mode: "insensitive" } },
                {
                  user: {
                    is: {
                      OR: [
                        { email: { contains: "Alice", mode: "insensitive" } },
                        { nickname: { contains: "Alice", mode: "insensitive" } },
                      ],
                    },
                  },
                },
              ],
            },
            {
              OR: [
                {
                  status: {
                    in: [
                      GenerationStatus.SUCCEEDED,
                      GenerationStatus.PENDING,
                      GenerationStatus.PROCESSING,
                    ],
                  },
                },
                {
                  contractVersion: { gte: 1 },
                  handoffState: "UNKNOWN",
                  status: GenerationStatus.FAILED,
                },
              ],
            },
          ],
        },
      }),
    );

    const jobSelect = mockFindMany.mock.calls[0]?.[0]?.select;
    expect(jobSelect.providerApiKeyEncrypted).toBeUndefined();
    expect(jobSelect.providerBaseUrl).toBeUndefined();

    // 渠道选项查询严格脱敏，绝不拉取 apiKeyEncrypted
    const channelSelect = mockChannelFindMany.mock.calls[0]?.[0]?.select;
    expect(channelSelect.apiKeyEncrypted).toBeUndefined();
  });

  it("支持渠道、模型、用户、令牌、时间区间、排序与分页条数多维组合筛选", async () => {
    await AdminGenerationsPage({
      searchParams: Promise.resolve({
        channelId: "ch_main",
        from: "2026-12-01",
        mode: "BUILT_IN",
        model: "gpt-image-2.6",
        page: "2",
        pageSize: "50",
        range: "custom",
        sort: "credits_desc",
        source: "API",
        status: "ALL",
        to: "2026-12-09",
        token: "prod-bot",
        type: "IMAGE_TO_IMAGE",
        user: "lucky@example.com",
      }),
    });

    expect(mockFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ creditsSpent: "desc" }, { createdAt: "desc" }],
        skip: 50,
        take: 50,
        where: {
          AND: [
            { generationType: GenerationType.IMAGE_TO_IMAGE },
            { clientSource: GenerationClientSource.API },
            { providerMode: ProviderMode.BUILT_IN },
            { providerChannelId: "ch_main" },
            { model: { contains: "gpt-image-2.6", mode: "insensitive" } },
            {
              OR: [
                { userId: { contains: "lucky@example.com", mode: "insensitive" } },
                {
                  user: {
                    is: {
                      OR: [
                        {
                          email: {
                            contains: "lucky@example.com",
                            mode: "insensitive",
                          },
                        },
                        {
                          nickname: {
                            contains: "lucky@example.com",
                            mode: "insensitive",
                          },
                        },
                      ],
                    },
                  },
                },
              ],
            },
            {
              apiKey: {
                is: {
                  OR: [
                    { name: { contains: "prod-bot", mode: "insensitive" } },
                    { keyPrefix: { contains: "prod-bot", mode: "insensitive" } },
                  ],
                },
              },
            },
            {
              createdAt: {
                gte: expect.any(Date),
                lte: expect.any(Date),
              },
            },
          ],
        },
      }),
    );
  });

  it("筛选参数解析与时间范围边界兜底正确处理非法值与倒置区间", () => {
    const parsed = parseGenerationsSearchParams({
      from: "2026-12-09",
      page: "-5",
      pageSize: "999",
      sort: "unknown",
      to: "2026-12-01",
      view: "card",
    });

    expect(parsed.page).toBe(1);
    expect(parsed.pageSize).toBe(20);
    expect(parsed.sort).toBe("newest");
    expect(parsed.range).toBe("custom");

    const reversedBounds = resolveTimeRangeBounds({
      from: "2026-12-09",
      range: "custom",
      to: "2026-12-01",
    });
    expect(reversedBounds?.gte).toBeInstanceOf(Date);
    expect(reversedBounds?.lte).toBeInstanceOf(Date);
    expect(reversedBounds!.gte!.getTime()).toBeLessThanOrEqual(
      reversedBounds!.lte!.getTime(),
    );

    const fixedNow = new Date("2026-12-09T12:00:00.000Z");
    const last24h = resolveTimeRangeBounds(
      { from: "", range: "24h", to: "" },
      fixedNow,
    );
    expect(last24h?.gte?.toISOString()).toBe("2026-12-08T12:00:00.000Z");

    const invalid = resolveTimeRangeBounds({
      from: "not-a-date",
      range: "custom",
      to: "",
    });
    expect(invalid).toBeNull();
  });
});
