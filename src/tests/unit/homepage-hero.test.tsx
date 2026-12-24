import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import { HERO_SCENES, HOME_MOTION } from "@/components/marketing/homepage/constants";
import { HeroScene } from "@/components/marketing/homepage/hero-scene";
import { HomeHero } from "@/components/marketing/homepage/home-hero";
import { HomeMotionProvider } from "@/components/marketing/homepage/home-motion-provider";

import { installHomeMotionEnvironment } from "./helpers/homepage-motion-fixtures";

let environment: ReturnType<typeof installHomeMotionEnvironment>;


beforeEach(() => {
  vi.useFakeTimers();
  environment = installHomeMotionEnvironment();

});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type SceneId = typeof HERO_SCENES[number]["id"];
function picture(id: SceneId) {
  const element = document.querySelector<HTMLImageElement>(`img[data-home-sheet="${id}"]`);
  if (!element) throw new Error(`missing sheet: ${id}`);
  return element;
}
function startDecode(id: SceneId) {
  const image = picture(id);
  let resolve!: () => void;
  const decoded = new Promise<void>((done) => { resolve = done; });
  Object.defineProperty(image, "naturalWidth", { configurable: true, value: 1448 });
  Object.defineProperty(image, "decode", { configurable: true, value: vi.fn(() => decoded) });
  fireEvent.load(image);
  return resolve;
}
async function resolveImage(id: SceneId) {
  await act(async () => startDecode(id)());
}

function renderScene() {
  return render(<HomeMotionProvider><HeroScene /></HomeMotionProvider>);
}

describe("fixed editorial hero", () => {
  it("keeps the three exact reference prompts and only approved local illustration paths", () => {
    expect(HERO_SCENES.map((scene) => scene.prompt)).toEqual([
      "黄昏穿过旧书店百叶窗的丁达尔光束，微尘在暖金空气中漂浮，王家卫电影胶片颗粒感，柔和景深，叙事感构图",
      "提着暖黄煤油灯穿过迷雾森林的小狐狸，宫崎骏式温暖手绘水彩质感，星光点缀夜空，细腻纸张纹理",
      "江南雨巷檐角滴落的雨水，远处暖黄灯笼倒映在青石板水面，宋代美学克制留白，电影级冷暖色调对比",
    ]);
    expect(HERO_SCENES.map((scene) => scene.image)).toEqual([
      "/marketing/home/bookshop-light-v1.png", "/marketing/home/lantern-fox-v1.png", "/marketing/home/jiangnan-rain-v2.png",
    ]);
  });

  it("renders real primary actions without synthetic marketing counters or decorative layers", () => {
    const { container } = render(<HomeMotionProvider><HomeHero /></HomeMotionProvider>);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("从灵感到画面");
    expect(screen.getByRole("link", { name: "开始创作" })).toHaveAttribute("href", "/create");
    expect(screen.getByRole("link", { name: "浏览精选" })).toHaveAttribute("href", "#gallery");
    expect(container.querySelectorAll("[data-home-stat], canvas, [data-home-typewriter]")).toHaveLength(0);
    expect(container.textContent).not.toMatch(/150,000|平均生成响应耗时|非实时统计/);
    expect(screen.getByText("内置样作 · 非站内生成记录")).toBeInTheDocument();
  });

  it.each(HERO_SCENES)("immediately displays and copies the complete $id prompt without idle animation", async (scene) => {
    const write = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: { writeText: write }, configurable: true } }));
    const { container } = renderScene();
    await resolveImage("film");
    environment.visibility(true);
    if (scene.id !== "film") {
      fireEvent.click(screen.getByRole("tab", { name: scene.label }));
      await resolveImage(scene.id);
    }
    expect(container.querySelector("[data-home-scene-prompt]")).toHaveTextContent(scene.prompt);
    expect(container.querySelector("[data-home-scene-image]")).toHaveAttribute("src", scene.image);
    expect(vi.getTimerCount()).toBe(0);
    expect(environment.frames.size).toBe(0);
    expect(container.querySelector("canvas")).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "复制提示词" })));
    expect(write).toHaveBeenCalledExactlyOnceWith(scene.prompt);
    expect(screen.getByRole("button", { name: "已复制完整提示词" })).toBeInTheDocument();
    expect(container.querySelector("[data-home-scene-prompt]")).toHaveTextContent(scene.prompt);
  });

  it("turns both decoded sheets and captions in the intended direction and stops immediately on pause", async () => {
    const cancel = vi.fn();
    const animate = vi.fn<(frames: Keyframe[], options: KeyframeAnimationOptions) => { cancel: typeof cancel }>(() => ({ cancel }));
    Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
    try {
      renderScene();
      await resolveImage("film");
      expect(animate).not.toHaveBeenCalled();
      fireEvent.keyDown(screen.getByRole("tab", { name: "胶片光影" }), { key: "ArrowLeft" });
      expect(animate).not.toHaveBeenCalled();
      await resolveImage("oriental");
      expect(animate).toHaveBeenCalledTimes(4);
      expect(animate.mock.calls[1][0][0].transform).toBe("translateX(-8%)");
      expect(animate.mock.calls[3][0][0].transform).toBe("translateX(-16px)");
      expect(picture("film")).toHaveAttribute("aria-hidden", "true");
      expect(picture("oriental")).toHaveAttribute("data-active", "true");
      fireEvent.click(screen.getByRole("button", { name: "暂停装饰动效" }));
      expect(cancel).toHaveBeenCalledTimes(4);
      fireEvent.click(screen.getByRole("button", { name: "恢复装饰动效" }));
      expect(animate).toHaveBeenCalledTimes(4);
      environment.setMedia("(prefers-reduced-motion: reduce)", true);
      fireEvent.click(screen.getByRole("tab", { name: "绘本叙事" }));
      await resolveImage("storybook");
      expect(animate).toHaveBeenCalledTimes(4);
      expect(screen.getByRole("img", { name: HERO_SCENES[1].alt })).toBeVisible();
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, "animate");
    }
  });

  it("reverses a quick turn from its on-screen pose with no queued animation", async () => {
    const cancel = vi.fn();
    const animate = vi.fn<(frames: Keyframe[], options: KeyframeAnimationOptions) => { cancel: typeof cancel; playState: string }>(
      () => ({ cancel, playState: "running" }),
    );
    Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
    try {
      renderScene();
      await resolveImage("film");
      fireEvent.click(screen.getByRole("tab", { name: "绘本叙事" }));
      await resolveImage("storybook");
      // Simulate the presentation value a real compositor reports mid-transition.
      picture("film").style.transform = "translateX(-4px)";
      picture("film").style.opacity = "0.73";
      fireEvent.click(screen.getByRole("tab", { name: "胶片光影" }));
      expect(cancel).toHaveBeenCalledTimes(4);
      expect(animate.mock.calls[5][0][0]).toMatchObject({ transform: "translateX(-4px)", opacity: "0.73" });
      expect(screen.getByRole("tab", { name: "胶片光影" })).toHaveAttribute("aria-selected", "true");
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, "animate");
    }
  });

  it("recovers the first sheet if it finishes after a different requested image fails", async () => {
    const { container } = renderScene();
    const originalDecode = startDecode("film");
    fireEvent.click(screen.getByRole("tab", { name: "绘本叙事" }));
    fireEvent.error(picture("storybook"));
    await act(async () => originalDecode());
    expect(container.querySelector("[data-home-hero-frame]")).toHaveAttribute("data-image-state", "ready");
    expect(screen.getByRole("tab", { name: "胶片光影" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("status")).toHaveTextContent("已保留当前场景");
  });

  it("only mounts visited originals, reuses the exact decoded node on return, and does not preload off-DOM", async () => {
    const preload = vi.fn();
    vi.stubGlobal("Image", preload);
    const {container} = renderScene();
    await resolveImage("film");
    const original = picture("film");
    expect(container.querySelectorAll("img[data-home-sheet]")).toHaveLength(1);
    fireEvent.click(screen.getByRole("tab", { name: "绘本叙事" }));
    await resolveImage("storybook");
    fireEvent.click(screen.getByRole("tab", { name: "胶片光影" }));
    expect(picture("film")).toBe(original);
    expect(original.decode).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("tabpanel")).toHaveAttribute("aria-busy", "false");
    expect(container.querySelectorAll("img[data-home-sheet]")).toHaveLength(2);
    expect(preload).not.toHaveBeenCalled();
  });

  it("accepts a horizontal swipe but leaves vertical, diagonal, interrupted and multi-touch gestures alone", async () => {
    const {container} = renderScene();
    await resolveImage("film");
    const viewport = container.querySelector("[data-home-hero-viewport]")!;
    const start = {identifier: 4, clientX: 120, clientY: 20};
    const swipe = (x: number, y: number) => {
      fireEvent.touchStart(viewport, {touches: [start]});
      fireEvent.touchEnd(viewport, {touches: [], changedTouches: [{...start, clientX: x, clientY: y}]});
    };
    swipe(116, 145); swipe(60, 85); swipe(103, 19);
    fireEvent.touchStart(viewport, {touches: [start, {...start, identifier: 5}]});
    fireEvent.touchEnd(viewport, {touches: [], changedTouches: [{...start, clientX: 1}]});
    fireEvent.touchStart(viewport, {touches: [start]}); fireEvent.touchCancel(viewport);
    fireEvent.touchEnd(viewport, {touches: [], changedTouches: [{...start, clientX: 1}]});
    expect(container.querySelectorAll("img[data-home-sheet]")).toHaveLength(1);
    swipe(23, 30);
    await resolveImage("storybook");
    expect(screen.getByRole("tab", { name: "绘本叙事" })).toHaveAttribute("aria-selected", "true");
    swipe(202, 25);
    expect(screen.getByRole("tab", { name: "胶片光影" })).toHaveAttribute("aria-selected", "true");
  });
  it("commits image, label and prompt only after decode and rejects a late older scene", async () => {
    const { container } = renderScene();
    await resolveImage("film");
    expect(container.querySelector("[data-home-scene-image]")).toHaveAttribute("width", String(HERO_SCENES[0].width));
    expect(container.querySelector("[data-home-scene-image]")).toHaveAttribute("height", String(HERO_SCENES[0].height));
    fireEvent.click(screen.getByRole("tab", { name: "绘本叙事" }));
    const firstDecode = startDecode("storybook");
    expect(container.querySelector("[data-home-hero-frame]")).toHaveAttribute("data-scene-id", "film");
    expect(screen.getByRole("tab", { name: "胶片光影" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByRole("tab", { name: "东方美学" }));
    await resolveImage("oriental");
    expect(container.querySelector("[data-home-scene-image]")).toHaveAttribute("src", HERO_SCENES[2].image);
    expect(container.querySelector("[data-home-scene-image]")).toHaveAttribute("width", String(HERO_SCENES[2].width));
    expect(container.querySelector("[data-home-scene-image]")).toHaveAttribute("height", String(HERO_SCENES[2].height));
    expect(container.querySelector("[data-home-hero-frame]")).toHaveAttribute("data-scene-id", "oriental");
    expect(screen.getByRole("tab", { name: "东方美学" })).toHaveAttribute("aria-selected", "true");
    await act(async () => firstDecode());
    expect(container.querySelector("[data-home-scene-image]")).toHaveAttribute("src", HERO_SCENES[2].image);
    expect(container.querySelector("[data-home-scene-prompt]")?.textContent).toBe(HERO_SCENES[2].prompt);
  });

  it("cancels every pending scene when returning rapidly to the already committed scene", async () => {
    const { container, unmount } = renderScene();
    await resolveImage("film");
    fireEvent.click(screen.getByRole("tab", { name: "绘本叙事" }));
    const firstDecode = startDecode("storybook");
    fireEvent.click(screen.getByRole("tab", { name: "东方美学" }));
    const secondDecode = startDecode("oriental");
    fireEvent.click(screen.getByRole("tab", { name: "胶片光影" }));
    await act(async () => {
      secondDecode();
      firstDecode();
      await Promise.resolve();
    });
    expect(container.querySelector("[data-home-hero-frame]")).toHaveAttribute("data-scene-id", "film");
    expect(container.querySelector("[data-home-scene-image]")).toHaveAttribute("src", HERO_SCENES[0].image);
    expect(screen.getByRole("tab", { name: "胶片光影" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveAttribute("aria-busy", "false");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(container.querySelector("[data-home-scene-prompt]")?.textContent).toBe(HERO_SCENES[0].prompt);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps a coherent previous scene on decode failure, supports keyboard retry, and never reports false readiness", async () => {
    const { container } = renderScene();
    await resolveImage("film");
    fireEvent.keyDown(screen.getByRole("tab", { name: "胶片光影" }), { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "绘本叙事" })).toHaveFocus();
    fireEvent.error(picture("storybook"));
    expect(container.querySelector("[data-home-hero-frame]")).toHaveAttribute("data-scene-id", "film");
    expect(screen.getByRole("status")).toHaveTextContent("绘本叙事示意图加载失败，已保留当前场景");
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await resolveImage("storybook");
    expect(container.querySelector("[data-home-hero-frame]")).toHaveAttribute("data-scene-id", "storybook");
    const image = screen.getByRole("img", { name: HERO_SCENES[1].alt });
    expect(image).toHaveAttribute("width", String(HERO_SCENES[1].width));
    expect(image).toHaveAttribute("height", String(HERO_SCENES[1].height));
  });

  it("times out absent assets honestly and leaves the complete prompt usable", () => {
    const { container } = renderScene();
    act(() => vi.advanceTimersByTime(HOME_MOTION.imageDeadlineMs));
    expect(container.querySelector("[data-home-hero-frame]")).toHaveAttribute("data-image-state", "error");
    expect(screen.getByText("示意图暂时无法加载")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "重试图片" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "复制提示词" })).toBeEnabled();
    expect(screen.getByText(HERO_SCENES[0].prompt)).toBeVisible();
  });

  it("exposes selectable complete text on denied clipboard and resets feedback on scene commit", async () => {
    vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) }, configurable: true } }));
    renderScene();
    await resolveImage("film");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "复制提示词" })));
    const textarea = screen.getByRole("textbox", { name: "完整场景提示词" });
    expect(textarea).toHaveValue(HERO_SCENES[0].prompt);
    fireEvent.focus(textarea);
    expect((textarea as HTMLTextAreaElement).selectionEnd).toBe(HERO_SCENES[0].prompt.length);
    fireEvent.click(screen.getByRole("tab", { name: "东方美学" }));
    await resolveImage("oriental");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("replaces the failed image element when retrying the same local URL", async () => {
    const { container } = renderScene();
    fireEvent.error(picture("film"));
    const failedImage = container.querySelector("[data-home-scene-image]");
    fireEvent.click(screen.getByRole("button", { name: "重试图片" }));
    await resolveImage("film");
    expect(container.querySelector("[data-home-scene-image]")).not.toBe(failedImage);
    expect(container.querySelector("[data-home-scene-image]")).toHaveAttribute("src", HERO_SCENES[0].image);
    expect(container.querySelector("[data-home-hero-frame]")).toHaveAttribute("data-image-state", "ready");
    expect(screen.queryByText("示意图暂时无法加载")).not.toBeInTheDocument();
  });

  it("disposes image deadlines/listeners and ignores late decode across unmount/remount", async () => {
    const first = renderScene();
    const late = startDecode("film");
    first.unmount();
    expect(vi.getTimerCount()).toBe(0);
    const second = renderScene();
    await act(async () => late());
    expect(second.container.querySelector("[data-home-hero-frame]")).toHaveAttribute("data-image-state", "loading");
    await resolveImage("film");
    expect(second.container.querySelector("[data-home-hero-frame]")).toHaveAttribute("data-image-state", "ready");
  });
});
