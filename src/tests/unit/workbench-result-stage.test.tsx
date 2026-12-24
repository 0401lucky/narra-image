import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";

import { WorkbenchResultStage } from "@/components/create/parts/workbench-result-stage";
import mediaStyles from "@/components/create/parts/workbench-result-media.module.css";
import type { GenerationItem } from "@/components/create/types";

const pending: GenerationItem = {
  id: "demo",
  count: 2,
  createdAt: "2026-12-12T07:45:00Z",
  creditsSpent: 10,
  generationType: "text_to_image",
  images: [],
  model: "gpt-image-2",
  prompt: "绘本",
  providerMode: "built_in",
  size: "2048x1152",
  status: "pending",
};
const completed: GenerationItem = {
  ...pending,
  durationMs: 35_000,
  status: "succeeded",
  images: [
    { id: "a", url: "/a.jpg", actualWidth: 2048, actualHeight: 1152 },
    { id: "b", url: "/b.jpg", actualWidth: 1024, actualHeight: 576 },
  ],
};

function renderStage(job: GenerationItem) {
  const actions = {
    onZoom: vi.fn(), onDownload: vi.fn(), onAddToReference: vi.fn(),
    onReuseConfig: vi.fn(), onRetry: vi.fn(), onCancel: vi.fn(),
  };
  function view(record: GenerationItem, cancelling = false, cancelError?: string) {
    return (
      <StrictMode>
        <WorkbenchResultStage {...actions} record={record} retryQuote={{ total: 14, channelName: "本地渠道" }} cancelling={cancelling} cancelError={cancelError} />
      </StrictMode>
    );
  }
  const { rerender, unmount } = render(view(job));
  return {
    actions, unmount,
    show: (record: GenerationItem, cancelling?: boolean, error?: string) => rerender(view(record, cancelling, error)),
  };
}

function finishReveal(image: HTMLElement) {
  // jsdom 缺少 AnimationEvent 时，React 订阅的是带前缀的事件。
  const type = "AnimationEvent" in window ? "animationend" : "webkitAnimationEnd";
  fireEvent(image, new Event(type, { bubbles: true }));
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("工作台生成结果", () => {
  it("按记录创建时间校准一个独立的静默计时器，隐藏、完成和卸载时停止", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(pending.createdAt) + 59_000);
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const { show, unmount } = renderStage(pending);
    const status = screen.getByRole("status", { name: "图片生成中" });
    const timer = screen.getByRole("timer");
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(status).not.toContainElement(timer);
    expect(timer).toHaveAttribute("aria-live", "off");
    expect(timer).toHaveTextContent("已等待 00:59");
    act(() => vi.advanceTimersByTime(1000));
    expect(timer).toHaveTextContent("01:00");
    hidden.mockReturnValue(true);
    fireEvent(document, new Event("visibilitychange"));
    act(() => vi.advanceTimersByTime(3600_000));
    expect(timer).toHaveTextContent("01:00");
    hidden.mockReturnValue(false);
    fireEvent(document, new Event("visibilitychange"));
    expect(timer).toHaveTextContent("01:01:00");
    show({ ...pending, id: "another", createdAt: "2026-12-12T09:00:00Z" });
    expect(screen.getByRole("timer")).toHaveTextContent("00:00");
    show({ ...pending, createdAt: "invalid" });
    expect(screen.queryByRole("timer")).toBeNull();
    show(completed);
    expect(screen.getByText("用时 35秒")).toBeInTheDocument();
    expect(screen.queryByRole("timer")).toBeNull();
    show(pending);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("取消尚未确认时阻止重复操作，拒绝后恢复，确认后可以重试和复用", async () => {
    const user = userEvent.setup();
    const { show, actions } = renderStage(pending);
    const cancel = screen.getByRole("button", { name: "取消生成" });
    await user.click(cancel);
    expect(actions.onCancel).toHaveBeenCalledWith(pending);
    show(pending, true);
    expect(cancel).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("正在取消");
    expect(screen.getByRole("timer")).toBeInTheDocument();
    show(pending, false, "任务暂时不能取消");
    expect(screen.getByRole("alert")).toHaveTextContent("任务暂时不能取消");
    expect(cancel).toBeEnabled();
    show({ ...pending, cancelRequestedAt: pending.createdAt });
    expect(cancel).toBeDisabled();
    const cancelled = { ...pending, status: "failed", errorCode: "GENERATION_CANCELLED", errorMessage: "已终止请求。" } as const;
    show(cancelled);
    expect(screen.getByRole("status")).toHaveTextContent("已取消");
    expect(screen.getByText("已终止请求。")).toBeInTheDocument();
    expect(screen.queryByRole("timer")).toBeNull();
    await user.click(screen.getByRole("button", { name: "复用参数" }));
    await user.click(screen.getByRole("button", { name: "重新生成 · 14 积分" }));
    expect(actions.onReuseConfig).toHaveBeenCalledWith(cancelled);
    expect(actions.onRetry).toHaveBeenCalledWith(cancelled);
    show({ ...cancelled, errorCode: null, errorMessage: "用户取消生成。" });
    expect(screen.getByRole("status")).toHaveTextContent("生成失败");
    show({ ...completed, images: [] });
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("本次未返回图片")).toBeInTheDocument();
    show(completed, true);
    expect(screen.getByRole("status")).toHaveTextContent("已完成");
  });

  it("仅首张可见校样显影，慢图不阻塞其余图，加载失败与任务失败分开显示", async () => {
    const user = userEvent.setup();
    const { show, actions } = renderStage(pending);
    const first = screen.getAllByRole("article")[0];
    expect(first.firstElementChild).toHaveStyle({ aspectRatio: "2048 / 1152" });
    show(completed);
    expect(screen.getAllByRole("article")[0]).toBe(first);
    expect(first.firstElementChild).toHaveStyle({ aspectRatio: "2048 / 1152" });
    const [slow, ready] = screen.getAllByRole("img");
    fireEvent.load(ready);
    expect(ready).not.toHaveClass(mediaStyles.reveal);
    expect(slow).not.toHaveClass(mediaStyles.reveal);
    await user.click(ready);
    expect(actions.onZoom).toHaveBeenCalledWith("/b.jpg", expect.objectContaining({ recordId: "demo", imageId: "b" }));
    finishReveal(ready);
    expect(ready).not.toHaveClass(mediaStyles.reveal);
    fireEvent.error(slow);
    expect(within(first).getByText("图片加载失败")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("已完成");
    expect(screen.queryByText("本次生成未能完成")).not.toBeInTheDocument();
    await user.click(within(first).getByRole("button", { name: "下载保存" }));
    expect(actions.onDownload).toHaveBeenCalledWith("/a.jpg");
  });

  it("缓存命中后只播放一次，切换地址、切回记录和迟到的资源事件都不重播", () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(800);
    const { show } = renderStage(pending);
    show(completed);
    const old = screen.getByAltText("生成结果 1");
    expect(old).toHaveClass(mediaStyles.reveal);
    finishReveal(old);
    const next = { ...completed, images: [{ id: "a", url: "/new.jpg" }] };
    show(next);
    fireEvent.error(old);
    const fresh = screen.getByAltText("生成结果 1");
    expect(fresh).toHaveAttribute("src", expect.stringContaining("new.jpg"));
    expect(fresh).not.toHaveClass(mediaStyles.reveal);
    show({ ...pending, id: "other" });
    show(completed);
    expect(screen.getByAltText("生成结果 1")).not.toHaveClass(mediaStyles.reveal);
    show({ ...completed, images: [{ id: "a", url: "", availability: "cleaned" }] });
    expect(screen.getByText("图片已清理")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "下载保存" })).toBeDisabled();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("自动尺寸先留方形位置，拿到实际比例后只修正一次，显影事件缺失也会释放装饰", () => {
    vi.useFakeTimers();
    const { show } = renderStage({ ...pending, count: 1, size: "auto" });
    const frame = screen.getByRole("article").firstElementChild;
    expect(frame).toHaveStyle({ aspectRatio: "1 / 1" });
    expect(screen.queryByRole("button", { name: "下载保存" })).toBeNull();
    const job = { ...completed, size: "auto", count: 1, images: [completed.images[0]] };
    show(job);
    expect(frame).toHaveStyle({ aspectRatio: "2048 / 1152" });
    const image = screen.getByAltText("生成结果 1");
    fireEvent.load(image);
    expect(image).toHaveClass(mediaStyles.reveal);
    act(() => vi.advanceTimersByTime(1_500));
    expect(image).not.toHaveClass(mediaStyles.reveal);
    expect(frame).toHaveStyle({ aspectRatio: "2048 / 1152" });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("等效结果更新不会延期清理已经开始的显影", () => {
    vi.useFakeTimers();
    const { show } = renderStage(pending);
    show(completed);
    const image = screen.getByAltText("生成结果 1");
    fireEvent.load(image);
    act(() => vi.advanceTimersByTime(300));
    show({ ...completed, images: completed.images.map((item) => ({ ...item })) });
    expect(image).toHaveClass(mediaStyles.reveal);
    act(() => vi.advanceTimersByTime(150));
    expect(image).not.toHaveClass(mediaStyles.reveal);
  });

  it("隐藏状态先于可见性事件变化时，完图不补播显影", () => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const { show } = renderStage(pending);
    hidden.mockReturnValue(true);
    show(completed);
    const image = screen.getByAltText("生成结果 1");
    fireEvent.load(image);
    expect(image).not.toHaveClass(mediaStyles.reveal);
  });

  it("切出页面时取消未就绪图片的显影，返回后保留真实图像", () => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const { show } = renderStage(pending);
    show(completed);
    const image = screen.getByAltText("生成结果 1");
    hidden.mockReturnValue(true);
    fireEvent(document, new Event("visibilitychange"));
    hidden.mockReturnValue(false);
    fireEvent(document, new Event("visibilitychange"));
    fireEvent.load(image);
    expect(image).toBeInTheDocument();
    expect(image).not.toHaveClass(mediaStyles.reveal);
    expect(within(screen.getAllByRole("article")[0]).queryByText("正在加载图片")).toBeNull();
  });

  it("隐藏面板中完成时直接显示图片，任务结束后不再监听", () => {
    let visible!: (active: boolean) => void;
    const disconnect = vi.fn();
    vi.stubGlobal("IntersectionObserver", class {
      private targets: Element[] = [];
      constructor(private callback: IntersectionObserverCallback) {}
      observe(target: Element) {
        this.targets.push(target);
        visible = (isIntersecting) => this.callback(this.targets.map((entry) => ({ target: entry, isIntersecting } as IntersectionObserverEntry)), this as unknown as IntersectionObserver);
      }
      disconnect = disconnect;
    });
    const { show } = renderStage(pending);
    act(() => visible(true));
    act(() => visible(false));
    disconnect.mockClear();
    show(completed);
    expect(disconnect).toHaveBeenCalled();
    const ready = screen.getByAltText("生成结果 1");
    fireEvent.load(ready);
    expect(ready).not.toHaveClass(mediaStyles.reveal);
  });

  it("显影中途切换减少动效时立即释放装饰，关闭后不重播", () => {
    const preference = Object.assign(new EventTarget(), { matches: false });
    vi.stubGlobal("matchMedia", () => preference);
    const { show } = renderStage(pending);
    show(completed);
    const first = screen.getByAltText("生成结果 1");
    fireEvent.load(first);
    expect(first).toHaveClass(mediaStyles.reveal);
    preference.matches = true;
    act(() => { preference.dispatchEvent(new Event("change")); });
    expect(first).not.toHaveClass(mediaStyles.reveal);
    preference.matches = false;
    act(() => { preference.dispatchEvent(new Event("change")); });
    fireEvent.load(screen.getByAltText("生成结果 2"));
    expect(screen.getByAltText("生成结果 2")).not.toHaveClass(mediaStyles.reveal);
  });
  it("为当前可见的一张校样揭样，并在滚出视口时释放；不补播其他图", () => {
    let visible!: (indexes: number[]) => void;
    vi.stubGlobal("IntersectionObserver", class {
      private targets: Element[] = [];
      constructor(private callback: IntersectionObserverCallback) {}
      observe(target: Element) {
        this.targets.push(target);
        visible = (indexes) => this.callback(this.targets.map((target) => ({ target,
          isIntersecting: !(target instanceof HTMLElement) || target.dataset.resultFrame === undefined || indexes.includes(Number(target.dataset.resultFrame)),
        } as IntersectionObserverEntry)), this as unknown as IntersectionObserver);
      }
      disconnect() {}
    });
    const { show } = renderStage(pending);
    act(() => visible([1]));
    show(completed);
    const [first, second] = screen.getAllByRole("img");
    fireEvent.load(second);
    expect(second).toHaveClass(mediaStyles.reveal);
    act(() => visible([0]));
    fireEvent.load(first);
    expect(first).not.toHaveClass(mediaStyles.reveal);
    expect(second).not.toHaveClass(mediaStyles.reveal);
  });

  it("GIF 使用原图 URL，不覆盖或重播动画", () => {
    const { show } = renderStage({ ...pending, outputFormat: "gif", count: 1 });
    const gif = { ...completed, outputFormat: "gif", count: 1, images: [{ id: "gif", url: "/original.gif" }] };
    show(gif);
    const image = screen.getByRole("img");
    fireEvent.load(image);
    expect(image).toHaveAttribute("src", "/original.gif");
    expect(image).not.toHaveClass(mediaStyles.reveal);
    show({ ...gif, images: [{ ...gif.images[0] }] });
    expect(screen.getByRole("img")).toBe(image);
  });

  it("当前报价缺失时单一重试按钮禁用；实际渠道报价变化就更新", () => {
    const job = { ...pending, status: "failed" } as const;
    const actions = { onZoom: vi.fn(), onDownload: vi.fn(), onAddToReference: vi.fn(), onReuseConfig: vi.fn(), onRetry: vi.fn(), onCancel: vi.fn() };
    const { rerender } = render(<WorkbenchResultStage record={job} {...actions} retryQuote={null} />);
    expect(screen.getByRole("button", { name: "重新生成" })).toBeDisabled();
    expect(screen.getByText("暂无当前积分报价。复用参数后再生成。")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "复用参数" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "重新生成" }));
    expect(actions.onRetry).not.toHaveBeenCalled();
    rerender(<WorkbenchResultStage record={job} {...actions} retryQuote={{ total: 22, channelName: "测试渠道", model: "model-1" }} />);
    expect(screen.getByText("测试渠道 · model-1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重新生成 · 22 积分" }));
    expect(actions.onRetry).toHaveBeenCalledTimes(1);
  });

  it("加入参考图在原处按调用结果反馈，去编辑由用户主动点击；放大保留原位锚点", () => {
    const actions = { onZoom: vi.fn(), onDownload: vi.fn(), onAddToReference: vi.fn(() => ({ ok: true as const })),
      onGoToEdit: vi.fn(), onReuseConfig: vi.fn(), onRetry: vi.fn(), onCancel: vi.fn() };
    render(<WorkbenchResultStage record={completed} {...actions} />);
    const zoom = screen.getByRole("button", { name: "放大查看生成结果 1" });
    fireEvent.click(zoom);
    expect(actions.onZoom).toHaveBeenCalledWith("/a.jpg", expect.objectContaining({ trigger: zoom, recordId: "demo", imageId: "a" }));
    fireEvent.click(screen.getAllByRole("button", { name: "加入参考图" })[0]);
    expect(screen.getByText("已加入参考图")).toBeInTheDocument();
    expect(actions.onGoToEdit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "去编辑" }));
    expect(actions.onGoToEdit).toHaveBeenCalledTimes(1);
  });

});
