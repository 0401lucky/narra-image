import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { POLL_DELAYS_MS } from "@/components/create/constants";
import { GeneratorStudio } from "@/components/create/generator-studio";
import type { GenerationItem } from "@/components/create/types";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const baseUser = { credits: 500, role: "user" as const };
const baseCheckIn = { checkInReward: 50, checkedInToday: false };

function makeJob(overrides: Partial<GenerationItem>): GenerationItem {
  return {
    id: "job_base",
    prompt: "重试与取消用例",
    model: "gpt-image-2",
    size: "1024x1024",
    quality: "auto",
    outputFormat: "png",
    outputCompression: null,
    moderation: "auto",
    count: 2,
    creditsSpent: 10,
    generationType: "text_to_image",
    providerMode: "built_in",
    status: "pending",
    createdAt: "2026-11-20T09:00:00.000Z",
    updatedAt: "2026-11-20T09:00:00.000Z",
    images: [],
    sourceImageUrls: [],
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  router.refresh.mockClear();
});

describe("生图工作台：失败重新生成与取消生成", () => {
  it("失败记录显示重新生成按钮，点击后发起新独立任务并置顶选中", async () => {
    const user = userEvent.setup();
    const retryCreated = makeJob({
      id: "job_retry_new",
      prompt: "重试用例",
      status: "pending",
      count: 2,
    });
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: { generation: retryCreated } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <GeneratorStudio
        ownerId="owner_test"
        checkInSummary={baseCheckIn}
        currentUser={baseUser}
        initialGenerations={[
          makeJob({
            id: "job_failed",
            prompt: "重试用例",
            status: "failed",
            errorMessage: "渠道暂时不可用",
            creditsSpent: 0,
          }),
        ]}
      />,
    );

    const stage = screen.getByRole("region", { name: "生成结果" });
    expect(within(stage).getByText("渠道暂时不可用")).toBeInTheDocument();

    const retryButtons = within(stage).getAllByRole("button", { name: "重新生成" });
    await user.click(retryButtons[0]);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/generate");
    expect(await screen.findByRole("status", { name: "图片生成中" })).toBeInTheDocument();
  });

  it("生成中任务支持取消生成并回写终态", async () => {
    const user = userEvent.setup();
    const cancelled = makeJob({
      id: "job_pending",
      status: "failed",
      errorMessage: "用户取消生成。",
      creditsSpent: 0,
    });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: { generation: cancelled } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <GeneratorStudio
        ownerId="owner_test"
        checkInSummary={baseCheckIn}
        currentUser={baseUser}
        initialGenerations={[makeJob({ id: "job_pending", status: "pending", count: 3 })]}
      />,
    );

    const stage = screen.getByRole("region", { name: "生成结果" });
    expect(within(stage).getByText(/第 3 \/ 3 张/)).toBeInTheDocument();

    await user.click(within(stage).getByRole("button", { name: "取消生成" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/me/generations/job_pending",
      expect.objectContaining({ method: "DELETE" }),
    ));
    expect(await within(stage).findByText("用户取消生成。")).toBeInTheDocument();
  });

  it("按记录隔离并发取消，拒绝后只在对应结果区显示原因，受理后等待轮询确认", async () => {
    vi.useFakeTimers();
    const a = makeJob({ id: "a", prompt: "星鲸" });
    const b = makeJob({ id: "b", prompt: "纸鹤" });
    const responseA = Promise.withResolvers<Response>();
    const responseB = Promise.withResolvers<Response>();
    const remove = vi.fn((url: string) => url.endsWith("/a") ? responseA.promise : responseB.promise);
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") return remove(url);
      const generation = url.endsWith("/a") ? a : {
        ...b, status: "failed", errorCode: "GENERATION_CANCELLED", errorMessage: "用户取消生成。",
      };
      return Promise.resolve(Response.json({ data: { generation } }));
    });
    render(
      <GeneratorStudio
        ownerId="owner_test"
        checkInSummary={baseCheckIn}
        currentUser={baseUser}
        initialGenerations={[a, b]}
      />,
    );
    const rail = within(screen.getByRole("complementary", { name: "生成记录" }));
    const stage = within(screen.getByRole("region", { name: "生成结果" }));
    const cancel = stage.getByRole("button", { name: "取消生成" });
    fireEvent.click(cancel);
    expect(cancel).toBeDisabled();
    fireEvent.click(cancel);
    expect(remove).toHaveBeenCalledTimes(1);
    fireEvent.click(rail.getByText("纸鹤"));
    fireEvent.click(stage.getByRole("button", { name: "取消生成" }));
    expect(rail.getAllByText("正在取消")).toHaveLength(2);
    expect(remove).toHaveBeenCalledTimes(2);

    await act(async () => {
      responseA.resolve(Response.json({ error: "已提交渠道，请等待结果" }, { status: 409 }));
      responseB.resolve(Response.json({ data: { generation: { ...b, cancelRequestedAt: b.createdAt } } }));
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(stage.getByRole("status")).toHaveTextContent("正在取消");
    expect(rail.getAllByText("正在取消")).toHaveLength(1);
    fireEvent.click(rail.getByText("星鲸"));
    expect(stage.getByRole("alert")).toHaveTextContent("已提交渠道，请等待结果");
    expect(stage.getByRole("button", { name: "取消生成" })).toBeEnabled();
    fireEvent.click(rail.getByText("纸鹤"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await act(async () => vi.advanceTimersByTimeAsync(POLL_DELAYS_MS[0]));
    expect(stage.getByRole("status")).toHaveTextContent("已取消");
    expect(rail.getByText("已取消")).toBeInTheDocument();
    expect(rail.getByText("生成中")).toBeInTheDocument();
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("轮询先得到成功终态时，迟到的取消拒绝不覆盖图片或展示无效报错", async () => {
    vi.useFakeTimers();
    const record = makeJob({ count: 1 });
    const response = Promise.withResolvers<Response>();
    const generation = { ...record, status: "succeeded", images: [{ id: "image", url: "/result.png" }] };
    vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => init?.method === "DELETE"
      ? response.promise
      : Promise.resolve(Response.json({ data: { generation } })));
    render(
      <GeneratorStudio
        ownerId="owner_test"
        checkInSummary={baseCheckIn}
        currentUser={baseUser}
        initialGenerations={[record]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "取消生成" }));
    await act(async () => vi.advanceTimersByTimeAsync(POLL_DELAYS_MS[0]));
    expect(screen.getByAltText("生成结果 1")).toBeInTheDocument();
    await act(async () => {
      response.resolve(Response.json({ error: "无法取消" }, { status: 409 }));
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByAltText("生成结果 1")).toBeInTheDocument();
    expect(screen.queryByText("正在取消")).not.toBeInTheDocument();
  });
});
