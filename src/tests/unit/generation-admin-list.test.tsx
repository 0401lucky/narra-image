import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  GenerationStatus,
  GenerationType,
  ProviderMode,
  ShowcaseStatus,
} from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  GenerationAdminList,
  type GenerationAdminJob,
} from "@/components/admin/admin-actions";
import { parseGenerationsSearchParams } from "@/components/admin/generations/filter-url";
import { getThumbUrl } from "@/lib/image-url";

const { mockPush, mockRefresh } = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockRefresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    refresh: mockRefresh,
  }),
}));

function createJob(
  input: Partial<GenerationAdminJob> = {},
): GenerationAdminJob {
  const now = new Date("2026-05-05T12:00:00.000Z");
  const base: GenerationAdminJob = {
    apiKey: null,
    apiKeyId: null,
    aspectRatio: null,
    attemptCount: 0,
    cancelRequestedAt: null,
    channelName: null,
    channelSlug: null,
    clientSource: "WEB",
    completedAt: new Date("2026-05-05T12:00:06.500Z"),
    contractVersion: 0,
    conversationId: null,
    count: 1,
    createdAt: now,
    creditsSpent: 20,
    durationSeconds: null,
    errorCode: null,
    errorMessage: null,
    featuredAt: null,
    featuredById: null,
    generationType: GenerationType.TEXT_TO_IMAGE,
    handoffState: null,
    id: "job_1",
    images: [
      {
        createdAt: now,
        featuredAt: null,
        height: 1024,
        id: "image_1",
        jobId: "job_1",
        mediaAssetId: null,
        mediaStorage: "S3",
        reviewNote: null,
        reviewedAt: null,
        reviewedById: null,
        showcaseStatus: ShowcaseStatus.PRIVATE,
        showPromptPublic: false,
        storageKey: "user_1/image.png",
        submittedAt: null,
        url: "https://example.com/image.png",
        width: 1024,
      },
    ],
    lockedAt: null,
    model: "gpt-image-2",
    moderation: "auto",
    negativePrompt: null,
    nextAttemptAt: null,
    outputCompression: null,
    outputFormat: "png",
    prompt: "测试提示词",
    providerApiKeyEncrypted: null,
    providerBaseUrl: null,
    providerChannelId: null,
    providerLabel: null,
    providerMode: ProviderMode.BUILT_IN,
    providerModels: [],
    providerRemember: false,
    quality: "auto",
    refundAppliedAt: null,
    seed: null,
    size: "1024x1024",
    sourceImageUrls: [],
    startedAt: now,
    status: GenerationStatus.SUCCEEDED,
    studioHiddenAt: null,
    updatedAt: now,
    user: {
      email: "admin-target@example.com",
      nickname: null,
    },
    userId: "user_1",
    workerId: null,
    workerManaged: false,
  };
  return { ...base, ...input } as GenerationAdminJob;
}

describe("后台生成使用日志表格", () => {
  beforeEach(() => {
    mockPush.mockReset();
    mockRefresh.mockReset();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        json: async () => ({ data: { deleted: 1, deletedIds: ["job_1"] } }),
        ok: true,
      })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("勾选记录后可以批量删除", async () => {
    const user = userEvent.setup();
    render(<GenerationAdminList jobs={[createJob()]} />);

    await user.click(screen.getAllByLabelText("选择生成记录 job_1")[0]);
    await user.click(screen.getByRole("button", { name: "批量删除" }));
    await user.click(screen.getByRole("button", { name: "确认删除" }));

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith("/api/admin/generations", {
        body: JSON.stringify({ ids: ["job_1"] }),
        headers: { "Content-Type": "application/json" },
        method: "DELETE",
      });
    });
    expect(mockRefresh).toHaveBeenCalled();
    expect(screen.getByText("本页记录已清空。")).toBeInTheDocument();
  });

  it("使用日志表展示并可放大图生图参考图", async () => {
    const user = userEvent.setup();
    render(
      <GenerationAdminList
        jobs={[
          createJob({
            generationType: GenerationType.IMAGE_TO_IMAGE,
            sourceImageUrls: ["https://example.com/source.png"],
          }),
        ]}
      />,
    );

    expect(
      screen.getByRole("columnheader", { name: "产物与日志详情" }),
    ).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "查看参考图 1" })[0]);

    const zoomedImage = screen.getByAltText("参考图大图");
    expect(zoomedImage).toHaveAttribute(
      "src",
      getThumbUrl("https://example.com/source.png", 1920, 90),
    );
    expect(screen.getByText("图生图上传参考图")).toBeInTheDocument();
  });

  it("点击生成图时放大图片而不是打开提示词", async () => {
    const user = userEvent.setup();
    render(<GenerationAdminList jobs={[createJob()]} />);

    await user.click(
      screen.getAllByRole("button", { name: "查看生成图片 job_1" })[0],
    );

    expect(screen.getByAltText("生成图片大图")).toHaveAttribute(
      "src",
      getThumbUrl("https://example.com/image.png", 1920, 90),
    );
    expect(screen.getByText("生成图片")).toBeInTheDocument();
    expect(screen.queryByText("完整提示词")).not.toBeInTheDocument();
  });

  it("清理状态到达后关闭已打开的生成图并保留任务与积分事实", async () => {
    const user = userEvent.setup();
    const job = createJob();
    const { rerender } = render(<GenerationAdminList jobs={[job]} />);
    await user.click(
      screen.getAllByRole("button", { name: "查看生成图片 job_1" })[0],
    );
    expect(screen.getByAltText("生成图片大图")).toBeInTheDocument();
    rerender(
      <GenerationAdminList
        jobs={[
          {
            ...job,
            images: job.images.map((image) => ({
              ...image,
              mediaAsset: { activeObjectId: null, state: "DELETED" },
              mediaAssetId: "cleaned_asset",
            })),
          },
        ]}
      />,
    );

    expect(screen.getAllByText("图片已清理").length).toBeGreaterThan(0);
    expect(screen.queryByAltText("生成图片大图")).not.toBeInTheDocument();
    expect(screen.queryByAltText("生成预览")).not.toBeInTheDocument();
    expect(screen.getAllByText("已完成").length).toBeGreaterThan(0);
    expect(screen.getAllByText("-20").length).toBeGreaterThan(0);
    expect(screen.getAllByText(job.prompt).length).toBeGreaterThan(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("展示渠道、令牌、耗时，支持行内展开详情与点击标签快筛", async () => {
    const user = userEvent.setup();
    const onInspectJob = vi.fn();
    const filters = parseGenerationsSearchParams({});

    render(
      <GenerationAdminList
        failedCount={3}
        filters={filters}
        jobs={[
          createJob({
            apiKey: { id: "ak_1", keyPrefix: "nr_live_88", name: "主力脚本" },
            apiKeyId: "ak_1",
            attemptCount: 2,
            channelName: "极速生图渠道",
            channelSlug: "fast-img",
            clientSource: "API",
            negativePrompt: "lowres, blurry",
            providerChannelId: "ch_fast",
          }),
        ]}
        onInspectJob={onInspectJob}
      />,
    );

    expect(screen.getAllByText("6.5s").length).toBeGreaterThan(0);
    expect(screen.getByText("重试 2 次")).toBeInTheDocument();

    // 点击模型标签一键快筛
    await user.click(screen.getByRole("button", { name: "gpt-image-2" }));
    expect(mockPush).toHaveBeenCalledWith(
      "/admin/generations?model=gpt-image-2",
    );

    // 点击渠道标签一键快筛
    await user.click(screen.getByRole("button", { name: "极速生图渠道" }));
    expect(mockPush).toHaveBeenLastCalledWith(
      "/admin/generations?channelId=ch_fast",
    );

    // 切换每页条数
    await user.selectOptions(screen.getByLabelText("每页显示条数"), "50");
    expect(mockPush).toHaveBeenLastCalledWith("/admin/generations?pageSize=50");

    // 展开行内日志详情并点击打开排障抽屉
    await user.click(screen.getByRole("button", { name: "展开日志详情 job_1" }));
    expect(screen.getByText("完整提示词（Prompt）")).toBeInTheDocument();
    expect(screen.getByText("lowres, blurry")).toBeInTheDocument();
    expect(screen.getByText("主力脚本 (nr_live_88…)")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "打开完整排障与重试轨迹" }),
    );
    expect(onInspectJob).toHaveBeenCalledTimes(1);
  });
});
