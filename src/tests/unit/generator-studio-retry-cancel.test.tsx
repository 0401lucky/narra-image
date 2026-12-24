import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { POLL_DELAYS_MS } from "@/components/create/constants";
import { GeneratorStudio } from "@/components/create/generator-studio";
import type { GenerationItem } from "@/components/create/types";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const baseUser = { credits: 500, role: "user" as const };
const baseCheckIn = { checkInReward: 50, checkedInToday: false };
const testChannel = { id: "local", name: "本地测试", defaultModel: "gpt-image-2", models: ["gpt-image-2"], creditCost: 5 };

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
  it("手机重试时仅原记录显示正在提交，禁用重复请求且失败提示不藏在工作台", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(width < 64rem)", addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    const response = Promise.withResolvers<Response>();
    const send = vi.fn(() => response.promise);
    vi.stubGlobal("fetch", send);
    const failed = makeJob({ status: "failed", errorMessage: "渠道无响应" });
    render(
      <GeneratorStudio
        ownerId="owner_test"
        checkInSummary={baseCheckIn}
        currentUser={baseUser}
        channels={[testChannel]}
        initialPrompt="未发送的新草稿"
        initialGenerations={[failed, { ...failed, id: "job_second", prompt: "另一张画" }]}
      />,
    );
    const resultTab = screen.getByRole("tab", { name: "结果" });
    fireEvent.click(resultTab);
    const stage = within(screen.getByRole("region", { name: "生成结果" }));
    const first = stage.getByRole("button", { name: /重新生成.*10 积分/ });
    fireEvent.click(first);
    expect(first).toBeDisabled();
    expect(first).toHaveAttribute("aria-busy", "true");
    fireEvent.click(first);
    expect(send).toHaveBeenCalledTimes(1);
    const history = screen.getByRole("complementary", { name: "生成记录" });
    expect(history).toHaveAttribute("inert");
    fireEvent.click(screen.getByRole("button", { name: "打开生成记录" }));
    expect(history).not.toHaveAttribute("inert");
    fireEvent.click(within(history).getByText("另一张画"));
    const otherRetry = stage.getByRole("button", { name: /重新生成.*10 积分/ });
    expect(otherRetry).toBeDisabled();
    expect(otherRetry).not.toHaveAttribute("aria-busy", "true");
    fireEvent.click(screen.getByRole("button", { name: "打开生成记录" }));
    fireEvent.click(within(history).getByText(failed.prompt));
    await act(async () => {
      response.resolve(Response.json({ error: "余额不足" }, { status: 400 }));
    });
    const composer = screen.getByRole("region", { name: "生图工作台" });
    expect(within(composer).queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("余额不足");
    expect(resultTab).toHaveAttribute("aria-selected", "true");
    expect(stage.getByRole("button", { name: /重新生成.*10 积分/ })).toBeEnabled();
    fireEvent.click(screen.getByRole("tab", { name: "工作台" }));
    expect(within(composer).getByRole("alert")).toHaveTextContent("余额不足");
    expect(screen.getByLabelText("提示词")).toHaveValue("未发送的新草稿");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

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
        channels={[testChannel]}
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

    const retryButton = within(stage).getByRole("button", { name: /重新生成.*10 积分/ });
    await user.click(retryButton);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/generate");
    expect(await screen.findByRole("status", { name: "图片生成中" })).toBeInTheDocument();
  });

  it.each([
    { format: "png", urls: [] as string[], missing: undefined },
    { format: "webp", urls: ["/media/kept"], missing: 1 },
    { format: "gif", urls: ["/media/kept"], missing: 1 },
  ])("图生图参考图缺失：不改草稿、不提交；可主动复用（$format）", ({ format, urls, missing }) => {
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    const record = makeJob({ status: "failed", generationType: "image_to_image",
      sourceImageUrls: urls, unavailableSourceCount: missing, outputFormat: format, providerChannelId: "local" });
    render(<GeneratorStudio ownerId="owner_test" currentUser={baseUser} checkInSummary={baseCheckIn}
      channels={[{ id: "local", name: "本地测试", defaultModel: record.model, models: [record.model],
        gifModels: [record.model], creditCost: 5, gifFrameCount: 4, gifFrameCreditCost: 1 }]}
      initialPrompt="保留我自己的草稿" initialGenerations={[record]} />);
    const stage = within(screen.getByRole("region", { name: "生成结果" }));
    expect(stage.getByRole("button", { name: /重新生成/ })).toBeDisabled();
    expect(screen.getByText(missing ? /未重新生成。点「复用参数」后补齐参考图。/ : /未重新生成。点「复用参数」后添加参考图。/)).toBeInTheDocument();
    fireEvent.click(stage.getByRole("button", { name: /重新生成/ }));
    expect(screen.getByLabelText("提示词")).toHaveValue("保留我自己的草稿");
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(stage.getByRole("button", { name: /^复用参数$/ }));
    expect(screen.getByLabelText("提示词")).toHaveValue("保留我自己的草稿");
    fireEvent.click(screen.getByRole("button", {name: "确认替换"}));
    expect(screen.getByLabelText("提示词")).toHaveValue(record.prompt);
    expect(screen.getByRole("button", {name: /开始生成/})).toBeDisabled();
    fireEvent.keyDown(screen.getByLabelText("提示词"), {key: "Enter", ctrlKey: true});
    expect(screen.getByText(missing ? /还有 1 张参考图不可用/ : /原记录的参考图已清理或不可用/)).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
  });

  it("参考图齐全：仍按原顺序（含重复项）原样重试图生图", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ error: "测试请求未提交" }, { status: 400 }));
    vi.stubGlobal("fetch", send);
    const urls = ["/media/original-b", "/media/original-a", "/media/original-b"];
    render(<GeneratorStudio ownerId="owner_test" currentUser={baseUser} checkInSummary={baseCheckIn}
      channels={[testChannel]} initialGenerations={[makeJob({ status: "failed", generationType: "image_to_image", sourceImageUrls: urls })]} />);
    const stage = within(screen.getByRole("region", { name: "生成结果" }));
    fireEvent.click(stage.getByRole("button", { name: /重新生成.*10 积分/ }));
    await screen.findByText("测试请求未提交");
    expect(send).toHaveBeenCalledTimes(1);
    const [path, init] = send.mock.calls[0];
    expect(path).toBe("/api/generate");
    expect(init?.method).toBe("POST");
    expect((init?.body as FormData).get("generationType")).toBe("image_to_image");
    expect((init?.body as FormData).getAll("referenceImageUrls")).toEqual(urls);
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

  it("不接受其他任务的取消响应；换账户后同 ID 的新任务不受旧请求影响", async () => {
    vi.useFakeTimers();
    const first = makeJob({ id: "first", prompt: "星鲸" });
    const second = makeJob({ id: "second", prompt: "纸鹤" });
    const delayed = Promise.withResolvers<Response>();
    const cancel = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({
        data: { generation: { ...second, status: "failed", errorCode: "GENERATION_CANCELLED" } },
      }))
      .mockReturnValueOnce(delayed.promise);
    vi.stubGlobal("fetch", cancel);
    const props = { checkInSummary: baseCheckIn, currentUser: baseUser, initialGenerations: [first, second] };
    const { rerender } = render(<GeneratorStudio ownerId="owner_a" {...props} />);
    const stage = within(screen.getByRole("region", { name: "生成结果" }));
    const button = stage.getByRole("button", { name: "取消生成" });
    await act(async () => { fireEvent.click(button); });
    expect(stage.getByRole("alert")).toHaveTextContent("服务端返回的任务状态不正确");
    expect(button).toBeEnabled();
    const rail = within(screen.getByRole("complementary", { name: "生成记录" }));
    expect(rail.getAllByText("生成中")).toHaveLength(2);
    fireEvent.click(button);
    expect(stage.queryByRole("alert")).not.toBeInTheDocument();
    expect(button).toBeDisabled();
    rerender(<GeneratorStudio ownerId="owner_b" {...props} />);
    expect(cancel.mock.calls[1][1]?.signal?.aborted).toBe(true);
    await act(async () => {
      delayed.resolve(Response.json({
        data: { generation: { ...first, status: "failed", errorCode: "GENERATION_CANCELLED" } },
      }));
    });
    expect(screen.getByRole("button", { name: "取消生成" })).toBeEnabled();
    expect(screen.getByRole("status", { name: "图片生成中" })).toBeInTheDocument();
    expect(screen.queryByText("已取消")).not.toBeInTheDocument();
    expect(router.refresh).not.toHaveBeenCalled();
  });
});
