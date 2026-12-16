import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { GenerationItem } from "@/components/create/types";
import { VideoStudio } from "@/components/video/video-studio";
import { restoreVideoDraft } from "@/components/video/video-draft";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const channels = [
  { id: "main", defaultModel: "model-a", models: [], name: "主渠道", videoCreditCost: 10 },
  { id: "other", defaultModel: "model-b", models: ["model-c"], name: "备用", videoCreditCost: 25 },
];

const failed: GenerationItem = {
  id: "failed", count: 1, status: "failed", images: [], generationType: "text_to_video",
  providerMode: "built_in", createdAt: "2026-12-16T00:00:00Z", creditsSpent: 0,
  prompt: "雪山日出", model: "model-c", providerChannelId: "other",
  size: "1088x1920", aspectRatio: "9:16", durationSeconds: 12,
};

const success: GenerationItem = {
  ...failed, id: "success", prompt: "晨雾", status: "succeeded",
  videos: [{ id: "v", url: "https://media.invalid/v.mp4" }],
};

function setup(generations: GenerationItem[] = [failed]) {
  const user = userEvent.setup();
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("matchMedia", () => ({
    matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  const { container } = render(
    <VideoStudio currentUser={{ role: "user", credits: 100 }} initialGenerations={generations} channels={channels} />,
  );
  return {
    user, request, container,
    prompt: screen.getByLabelText("提示词"),
    button: (name: string | RegExp) => screen.getByRole("button", { name }),
  };
}

function response() {
  return Response.json({ data: { generation: { ...success, id: "new-success" } } });
}

describe("视频工作台", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    refresh.mockReset();
  });

  it("历史选择显示结果，返回参数保留草稿；可取消或确认替换，载入不提交", async () => {
    const { user, request, prompt, button } = setup([success, failed]);
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    await user.type(prompt, "另一份草稿");
    await user.click(button("查看视频：雪山日出"));
    expect(button("结果")).toHaveAttribute("aria-pressed", "true");
    await user.click(button("载入失败参数"));
    expect(prompt).toHaveValue("另一份草稿");
    await user.click(button("参数"));
    expect(prompt).toHaveValue("另一份草稿");
    await user.click(button("结果"));
    await user.click(button("载入失败参数"));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(button("参数")).toHaveAttribute("aria-pressed", "true");
    expect(prompt).toHaveValue(failed.prompt);
    expect(screen.getByLabelText("分辨率")).toHaveValue("1080p");
    expect(screen.getByLabelText("画面比例")).toHaveValue("9:16");
    expect(screen.getByLabelText("时长")).toHaveValue("12");
    expect(screen.getByLabelText("模型")).toHaveValue("model-c");
    expect(screen.getByLabelText("渠道")).toHaveValue("other");
    expect(request).not.toHaveBeenCalled();

    request.mockResolvedValueOnce(response());
    await user.click(button(/生成视频.*25/));
    expect(button("结果")).toHaveAttribute("aria-pressed", "true");
    expect(button("下载")).toBeEnabled();
    expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({
      prompt: failed.prompt, model: failed.model, channelId: "other",
      size: "1080x1920", aspectRatio: "9:16", durationSeconds: 12,
    });
  });

  it("图生视频载入要求重新选首帧，上传保持原始文件，迟到响应不清除新草稿", async () => {
    const { user, request, prompt, container, button } = setup([{ ...failed, generationType: "image_to_video" }]);
    const create = vi.fn().mockReturnValueOnce("blob:old").mockReturnValueOnce("blob:new");
    const revoke = vi.fn();
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL = create;
      static revokeObjectURL = revoke;
    });
    await user.click(button("结果"));
    await user.click(button("载入失败参数"));
    expect(screen.getByRole("status")).toHaveTextContent("请重新上传首帧");
    expect(button(/生成视频/)).toBeDisabled();
    expect(request).not.toHaveBeenCalled();
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(["one"], "a.png", { type: "image/png" });
    await user.upload(input, file);
    const queued = Promise.withResolvers<Response>();
    request.mockReturnValueOnce(queued.promise);
    await user.click(button(/生成视频/));
    expect(button(/生成视频/)).toBeDisabled();
    await user.click(button(/生成视频/));
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][1].body.get("image")).toBe(file);
    await user.upload(input, new File(["two"], "b.png", { type: "image/png" }));
    await user.clear(prompt);
    await user.type(prompt, "新镜头");
    queued.resolve(response());
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(prompt).toHaveValue("新镜头");
    expect(button("参数")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByAltText("首帧")).toHaveAttribute("src", "blob:new");
    expect(revoke).toHaveBeenCalledWith("blob:old");
    expect(revoke).not.toHaveBeenCalledWith("blob:new");
  });

  it("失效渠道不自动切换、不覆盖草稿；断网保留文本，等待显式重试", async () => {
    const { user, request, prompt, button } = setup([{ ...failed, providerChannelId: "removed" }]);
    await user.type(prompt, "留住我的草稿");
    await user.click(button("结果"));
    await user.click(button("载入失败参数"));
    expect(screen.getByRole("status")).toHaveTextContent("未更改当前草稿");
    expect(prompt).toHaveValue("留住我的草稿");
    expect(request).not.toHaveBeenCalled();
    request.mockRejectedValueOnce(new Error("网络断开"));
    await user.click(button(/生成视频/));
    expect(screen.getByRole("alert")).toHaveTextContent("网络断开");
    expect(prompt).toHaveValue("留住我的草稿");
    expect(button(/生成视频/)).toBeEnabled();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("入队中选择另一条历史，迟到回执只加入历史，不抢回结果或擦除草稿", async () => {
    const { user, request, prompt, button } = setup();
    const queued = Promise.withResolvers<Response>();
    request.mockReturnValueOnce(queued.promise);
    await user.type(prompt, "积雪");
    await user.click(button(/生成视频/));
    await user.click(button("查看视频：雪山日出"));
    queued.resolve(response());
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(button("查看视频：晨雾")).toHaveAttribute("aria-pressed", "false");
    expect(button("查看视频：雪山日出")).toHaveAttribute("aria-pressed", "true");
    await user.click(button("参数"));
    expect(prompt).toHaveValue("积雪");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("不猜测历史渠道、不降级无效尺寸、不复用非失败或自填渠道记录", () => {
    const ambiguous = [...channels, { ...channels[1], id: "third" }];
    expect(restoreVideoDraft({ ...failed, providerChannelId: null }, ambiguous)).toBeNull();
    expect(restoreVideoDraft({ ...failed, size: "512x512" }, channels)).toBeNull();
    expect(restoreVideoDraft({ ...failed, providerMode: "custom" }, channels)).toBeNull();
    expect(restoreVideoDraft(success, channels)).toBeNull();
  });

  it.each([
    ["720x720", "1:1", "720p"], ["816x816", "1:1", "720p"],
    ["1920x1088", "16:9", "1080p"], ["1080x1920", "9:16", "1080p"],
  ])("能还原历史分辨率 %s", (size, aspectRatio, resolution) => {
    expect(restoreVideoDraft({ ...failed, size, aspectRatio }, channels)).toMatchObject({ aspectRatio, resolution });
  });
});
