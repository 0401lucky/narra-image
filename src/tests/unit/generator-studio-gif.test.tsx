import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";

import { WorkbenchHistoryRail } from "@/components/create/parts/workbench-history-rail";

import { GeneratorStudio } from "@/components/create/generator-studio";
import type { ChannelInfo, GenerationItem } from "@/components/create/types";
import { downloadImage, imageDownloadName } from "@/components/works/download-image";

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const channel: ChannelInfo = {
  id: "ch-gif", name: "动图渠道", defaultModel: "gpt-image-2.6",
  models: ["gpt-image-2.6", "gpt-image-2"], gifModels: ["gpt-image-2.6"],
  creditCost: 10, gifFrameCount: 4, gifFrameCreditCost: 5,
};
const off = { ...channel, id: "off", name: "普通渠道", gifModels: [] };
const gif: GenerationItem = {
  id: "original", size: "auto", prompt: "两颗星星", generationType: "text_to_image", model: channel.defaultModel,
  providerChannelId: channel.id, providerMode: "built_in", outputFormat: "gif", count: 1, creditsSpent: 30,
  status: "succeeded", createdAt: "2026-12-15T02:00:00.000Z", images: [{ id: "i", url: "/media/opaque" }],
};
function studio(channels: ChannelInfo[] = [channel], records: GenerationItem[] = []) {
  return <GeneratorStudio ownerId="test-owner" currentUser={{ role: "user", credits: 100 }} initialPrompt="闪烁的星星"
    checkInSummary={{ checkInReward: 10, checkedInToday: true }} channels={channels} initialGenerations={records} />;
}
function openFormats() {
  fireEvent.click(screen.getByRole("button", { name: /更多设置/ }));
  return within(screen.getByRole("group", { name: "输出格式" }));
}
function submit() {
  return screen.getByRole("button", { name: /开始生成/ });
}
function ok(id: string) {
  return Response.json({ data: { generation: { ...gif, id } } });
}

afterEach(() => {
  router.refresh.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("创作台单张 GIF", () => {
  it("列表跨时区首次渲染稳定，随后显示浏览器本地时间", async () => {
    vi.spyOn(Date.prototype, "getHours").mockReturnValue(17);
    const noop = () => {};
    const card = <WorkbenchHistoryRail records={[gif]} inert={false} cancellingIds={new Set()}
      selectedId={gif.id} markerRef={{ current: null }} checkedIds={new Set()} allChecked={false}
      hasMore={false} loadingMore={false} loadError={null} hiding={false} notice={null} open
      onClose={noop} onNewDraft={noop} onSelectRecord={noop} onToggleCheck={noop} onToggleSelectAll={noop}
      onDeleteSelected={noop} onDeleteSingle={noop} onLoadMore={noop} onDismissNotice={noop} />;
    const container = document.createElement("div");
    document.body.append(container);
    container.innerHTML = renderToString(card);
    expect(container.textContent).toContain("2026/12/15 02:00");
    const recover = vi.fn();
    let hydrated: ReturnType<typeof hydrateRoot> | undefined;
    try {
      await act(async () => { hydrated = hydrateRoot(container, card, { onRecoverableError: recover }); });
      expect(recover).not.toHaveBeenCalled();
      expect(container.textContent).toMatch(/17:00/);
    } finally {
      await act(async () => { hydrated?.unmount(); });
      container.remove();
    }
  });

  it("只按渠道与模型显式报价，GIF 固定一张，无压缩；换回静态格式保留原张数", async () => {
    const user = userEvent.setup();
    const send = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", send);
    render(studio([channel, off]));
    const choices = openFormats();
    const counts = within(screen.getByRole("group", { name: "生成张数" }));
    await user.click(counts.getByRole("button", { name: "3 张" }));
    await user.click(choices.getByRole("button", { name: "JPEG" }));
    expect(screen.getByLabelText("压缩质量")).toBeInTheDocument();
    await user.click(choices.getByRole("button", { name: "GIF" }));
    expect(screen.queryByLabelText("压缩质量")).toBeNull();
    expect(counts.getByRole("button", { name: "1 张" })).toHaveAttribute("aria-pressed", "true");
    for (const n of [2, 3, 4]) expect(counts.getByRole("button", { name: n + " 张" })).toBeDisabled();
    expect(screen.getByText("10 + 4 × 5 = 30 积分")).toBeInTheDocument();
    expect(submit()).toHaveTextContent("30 积分");

    await user.selectOptions(screen.getByLabelText("模型"), "gpt-image-2");
    expect(choices.queryByRole("button", { name: "GIF" })).toBeNull();
    expect(screen.getByText(/当前渠道或模型未启用 GIF/)).toBeInTheDocument();
    expect(submit()).toBeDisabled();
    fireEvent.keyDown(screen.getByLabelText("提示词"), { key: "Enter", ctrlKey: true });
    expect(send).not.toHaveBeenCalled();
    await user.selectOptions(screen.getByLabelText("模型"), channel.defaultModel);
    expect(submit()).toBeEnabled();
    await user.selectOptions(screen.getByLabelText("渠道"), off.id);
    expect(choices.queryByRole("button", { name: "GIF" })).toBeNull();
    expect(submit()).toBeDisabled();
    await user.click(choices.getByRole("button", { name: "PNG" }));
    expect(counts.getByRole("button", { name: "3 张" })).toHaveAttribute("aria-pressed", "true");
    expect(submit()).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "自填 API" }));
    expect(choices.queryByRole("button", { name: "GIF" })).toBeNull();
    expect(submit()).toHaveTextContent("免积分");
  });

  it("按渠道默认帧数展示动画，时长只影响每轮时间，改参数后独立提交", async () => {
    const send = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("offline"));
    vi.stubGlobal("fetch", send);
    render(studio([channel, { ...channel, id: "second", gifFrameCount: 6 }]));
    const formats = openFormats();
    expect(screen.queryByLabelText("GIF 目标帧数")).toBeNull();
    fireEvent.click(formats.getByRole("button", { name: "GIF" }));
    const frames = screen.getByLabelText("GIF 目标帧数");
    const duration = screen.getByLabelText("GIF 每帧时长（毫秒）");
    expect(frames).toHaveValue("4");
    expect(duration).toHaveValue("150");
    expect(screen.getByText("每轮约 0.6 秒")).toBeInTheDocument();
    fireEvent.change(frames, { target: { value: "8" } });
    expect(submit()).toHaveTextContent("50 积分");
    fireEvent.click(submit());
    await screen.findByText(/尚未确认 GIF 提交结果/);
    fireEvent.change(duration, { target: { value: "250" } });
    expect(screen.getByText("每轮约 2 秒")).toBeInTheDocument();
    expect(screen.getByText("10 + 8 × 5 = 50 积分")).toBeInTheDocument();
    fireEvent.click(submit());
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    const [first, next] = send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(next).toMatchObject({ gifFrameDurationMs: 250, gifQuotedFrameCount: 8, gifQuotedCredits: 50 });
    expect(next.gifRequestId).not.toBe(first.gifRequestId);
    fireEvent.change(screen.getByLabelText("渠道"), { target: { value: "second" } });
    expect(frames).toHaveValue("6");
    fireEvent.click(formats.getByRole("button", { name: "PNG" }));
    expect(screen.queryByLabelText("GIF 每帧时长（毫秒）")).toBeNull();
  });

  it("文生图明确传一次请求报价；丢失回执重试沿用原 ID，确认收到后新生成有新 ID", async () => {
    const send = vi.fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(ok("ack"))
      .mockResolvedValueOnce(ok("new"));
    vi.stubGlobal("fetch", send);
    render(studio());
    fireEvent.click(openFormats().getByRole("button", { name: "GIF" }));
    fireEvent.click(submit());
    await screen.findByText(/尚未确认 GIF 提交结果/);
    fireEvent.click(submit());
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
    fireEvent.click(submit());
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(2));
    const bodies = send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(bodies[0]).toMatchObject({
      channelId: "ch-gif", count: 1, outputFormat: "gif", gifQuotedFrameCount: 4, gifQuotedCredits: 30,
      gifRequestId: expect.stringMatching(/^[0-9a-f-]{36}$/), generationType: "text_to_image",
    });
    expect(bodies[0]).not.toHaveProperty("outputCompression");
    expect(bodies[1]).toEqual(bodies[0]);
    expect(bodies[2].gifRequestId).not.toEqual(bodies[1].gifRequestId);
  });

  it("环境兜底渠道可渲染静态工作台，即使误配能力也不开放 GIF", () => {
    render(studio([{ ...channel, id: "__env__", models: [] }]));
    const choices = openFormats();
    expect(choices.queryByRole("button", { name: "GIF" })).toBeNull();
    expect(choices.getByRole("button", { name: "PNG" })).toHaveAttribute("aria-pressed", "true");
    expect(submit()).toBeEnabled();
  });

  it("安全请求标识不可用时不提交 GIF 且不阻塞静态生成", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(ok("static"));
    vi.stubGlobal("fetch", send);
    render(studio());
    const choices = openFormats();
    fireEvent.click(choices.getByRole("button", { name: "GIF" }));
    vi.stubGlobal("crypto", {});
    fireEvent.click(submit());
    expect(screen.getByRole("alert")).toHaveTextContent("无法安全创建 GIF 请求标识");
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(choices.getByRole("button", { name: "PNG" }));
    fireEvent.click(submit());
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(JSON.parse(String(send.mock.calls[0][1]?.body))).not.toHaveProperty("gifRequestId");
  });

  it("冲突提示先核对生成历史，不静默重提；确认新任务时才使用新 ID", async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ code: "GIF_REQUEST_CONFLICT" }, { status: 409 }))
      .mockResolvedValueOnce(ok("new-job"));
    vi.stubGlobal("fetch", send);
    render(studio());
    fireEvent.click(openFormats().getByRole("button", { name: "GIF" }));
    fireEvent.click(submit());
    await screen.findByText(/请先核对生成历史/);
    expect(send).toHaveBeenCalledTimes(1);
    fireEvent.click(submit());
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(2));
    const ids = send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).gifRequestId);
    expect(ids[1]).not.toEqual(ids[0]);
  });

  it("参考图表单保留 GIF 与报价；旧报价要求核对，只在再次主动提交后使用新价格", async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ code: "GIF_QUOTE_CHANGED" }, { status: 409 }))
      .mockResolvedValueOnce(ok("new-price"));
    vi.stubGlobal("fetch", send);
    const source = { ...gif, outputFormat: "png" };
    const page = render(studio([channel], [source]));
    fireEvent.click(screen.getByRole("button", { name: "加入参考图" }));
    fireEvent.click(openFormats().getByRole("button", { name: "GIF" }));
    fireEvent.click(submit());
    await screen.findByText(/请核对更新后的价格/);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    const first = send.mock.calls[0][1]?.body as FormData;
    expect(first).toBeInstanceOf(FormData);
    expect(Object.fromEntries(first.entries())).toMatchObject({
      outputFormat: "gif", generationType: "image_to_image", referenceImageUrls: "/media/opaque",
      count: "1", gifQuotedCredits: "30", gifQuotedFrameCount: "4", gifFrameDurationMs: "150", gifRequestId: expect.any(String),
    });
    expect(first.has("outputCompression")).toBe(false);
    page.rerender(studio([{ ...channel, gifFrameCount: 6 }], [source]));
    expect(send).toHaveBeenCalledTimes(1);
    expect(submit()).toHaveTextContent("40 积分");
    fireEvent.click(submit());
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(2));
    const latest = send.mock.calls[1][1]?.body as FormData;
    expect(latest.get("gifQuotedCredits")).toBe("40");
    expect(latest.get("gifRequestId")).not.toEqual(first.get("gifRequestId"));
  });

  it("复用与重新生成保留 GIF 格式和原渠道，按现价重新报价", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(ok("retry"));
    vi.stubGlobal("fetch", send);
    render(studio([off, { ...channel, gifFrameCreditCost: 8 }], [
      { ...gif, gifFrameCount: 6, gifFrameDurationMs: 200, status: "failed", images: [] },
    ]));
    fireEvent.click(screen.getByRole("button", { name: "复用参数" }));
    fireEvent.click(screen.getByRole("button", {name: "确认替换"}));
    expect(screen.getByLabelText("渠道")).toHaveValue("ch-gif");
    expect(submit()).toHaveTextContent("58 积分");
    expect(screen.getByLabelText("GIF 每帧时长（毫秒）")).toHaveValue("200");
    expect(openFormats().getByRole("button", { name: "GIF" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.change(screen.getByLabelText("GIF 目标帧数"), { target: { value: "10" } });
    fireEvent.click(screen.getAllByRole("button", { name: /重新生成 · 58 积分/ })[0]);
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
    expect(JSON.parse(String(send.mock.calls[0][1]?.body))).toMatchObject({
      channelId: channel.id, model: channel.defaultModel, count: 1, outputFormat: "gif", gifQuotedCredits: 58,
      gifQuotedFrameCount: 6, gifFrameDurationMs: 200,
    });
  });

  it("目录刷新仅剩其他渠道时保留待确认状态，用户可明确改选后重新报价", () => {
    const {rerender} = render(studio([channel]));
    fireEvent.click(openFormats().getByRole("button", { name: "GIF" }));
    expect(submit()).toHaveTextContent("30 积分");
    const replacement = {...channel, id: "new", name: "新渠道", creditCost: 15};
    rerender(studio([replacement]));
    expect(screen.getByLabelText("渠道")).toHaveValue("");
    expect(submit()).toBeDisabled();
    fireEvent.change(screen.getByLabelText("渠道"), {target: {value: "new"}});
    expect(submit()).toHaveTextContent("35 积分");
    expect(submit()).toBeEnabled();
  });

  it("历史渠道失效不会回落到其他同名模型，也不会把 GIF 静默改成 PNG", () => {
    const send = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", send);
    render(studio([{ ...channel, id: "other" }], [{ ...gif, status: "failed", images: [] }]));
    fireEvent.click(screen.getByRole("button", { name: "复用参数" }));
    expect(screen.getByRole("alert")).toHaveTextContent("原 GIF 渠道或模型不可用");
    expect(screen.getByLabelText("提示词")).toHaveValue("闪烁的星星");
    for (const button of screen.getAllByRole("button", { name: "重新生成" })) expect(button).toBeDisabled();
    expect(send).not.toHaveBeenCalled();
  });

  it("单次请求返回两组动图与静态图时展示所有原图，按实际数量显示，复用仍按一次计价", () => {
    const images = ["one.gif", "one.png", "two.gif", "two.png"].map((id) => ({ id, url: "/media/" + id }));
    render(studio([channel], [{ ...gif, images }]));
    expect(screen.getByText("已完成 · 4 张")).toBeInTheDocument();
    expect(screen.getByText("GIF · 4 张")).toBeInTheDocument();
    images.forEach(({ url }, index) => {
      expect(screen.getByAltText(`生成结果 ${index + 1}`)).toHaveAttribute("src", url);
    });
    expect(screen.getAllByRole("button", { name: "下载保存" })).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "复用参数" }));
    fireEvent.click(screen.getByRole("button", {name: "确认替换"}));
    expect(submit()).toHaveTextContent("30 积分");
  });

  it("结果和历史直接加载原动图，创作台与作品下载保留响应字节和 .gif 后缀", async () => {
    const bytes = Uint8Array.from(atob("R0lGODlhAQABAIAAAAAAAP///yH5BAAKAAAALAAAAAABAAEAAAICRAEAIfkEAAoAAAAsAAAAAAEAAQAAAgJMAQA7"), c => c.charCodeAt(0));
    const blobs: Blob[] = [];
    const names: string[] = [];
    const send = vi.fn<typeof fetch>(async () => new Response(bytes, { headers: { "Content-Type": "image/gif" } }));
    vi.stubGlobal("fetch", send);
    const makeUrl = (blob: Blob) => { blobs.push(blob); return "blob:download"; };
    class TestURL extends URL {
      static createObjectURL = makeUrl;
      static revokeObjectURL = vi.fn();
    }
    vi.stubGlobal("URL", TestURL);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    render(studio([channel], [gif]));
    expect(screen.getByAltText("生成结果 1")).toHaveAttribute("src", "/media/opaque");
    expect(screen.getByRole("complementary", { name: "生成记录" }).querySelector("img")).toHaveAttribute("src", "/media/opaque");
    fireEvent.click(screen.getByRole("button", { name: "下载保存" }));
    await waitFor(() => expect(names).toEqual(["narra-image.gif"]));
    send.mockRejectedValueOnce(new TypeError("CORS"));
    await downloadImage("https://images.example/old.png");
    expect(send).toHaveBeenLastCalledWith("/api/proxy-image?url=https%3A%2F%2Fimages.example%2Fold.png");
    expect(names[1]).toBe("old.gif");
    for (const blob of blobs) expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
    expect(TestURL.revokeObjectURL).toHaveBeenCalledTimes(2);
    expect(imageDownloadName("/media/opaque", "image/jpeg", "work")).toBe("work.jpg");
    expect(imageDownloadName("/image.jpeg", "image/jpeg", "work")).toBe("image.jpeg");
  });
});
