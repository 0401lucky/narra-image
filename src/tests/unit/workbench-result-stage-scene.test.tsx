import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { WorkbenchGenerationScene } from "@/components/create/parts/workbench-generation-scene";

const defaults = {
  recordId: "0", index: 0, total: 1, active: true, reducedMotion: false, phase: "waiting", delayMs: 0,
} as const;

function view(changes: Partial<ComponentProps<typeof WorkbenchGenerationScene>> = {}) {
  return (
    <StrictMode>
      <section>
        <span tabIndex={-1} role="status">任务状态</span>
        <WorkbenchGenerationScene {...defaults} {...changes} />
      </section>
    </StrictMode>
  );
}

// jsdom 不驱动 Web Animations，显式控制动画完成，用实际渲染节点和存活动画检查生命周期。
class Timeline {
  playState = "running";
  private settle!: () => void;
  finished = new Promise<void>((resolve) => { this.settle = resolve; });
  constructor(readonly target: Element, readonly timing: KeyframeAnimationOptions) {}
  pause() { this.playState = "paused"; }
  play() { this.playState = "running"; }
  cancel() { this.playState = "idle"; this.settle(); }
  finish() { this.playState = "finished"; this.settle(); }
}

const original = Object.getOwnPropertyDescriptor(Element.prototype, "animate");

function installAnimations() {
  const animations: Timeline[] = [];
  Object.defineProperty(Element.prototype, "animate", {
    configurable: true,
    value(this: Element, _frames: Keyframe[], timing: KeyframeAnimationOptions) {
      const animation = new Timeline(this, timing);
      animations.push(animation);
      return animation;
    },
  });
  return () => animations.filter(a => a.playState !== "idle");
}

afterEach(() => {
  cleanup();
  if (original) Object.defineProperty(Element.prototype, "animate", original);
  else Reflect.deleteProperty(Element.prototype, "animate");
});

describe("生图等待插画", () => {
  it.each([["0", "whale"], ["1", "crane"], ["2", "book"]])("任务 %s 跨渲染使用同一张 %s 插画", (recordId, theme) => {
    const asset = `/workbench/${theme}.webp`;
    expect(renderToStaticMarkup(view({ recordId }))).toContain(asset);
    const { container, rerender } = render(view({ recordId }));
    expect(container.querySelectorAll("image")).toHaveLength(1);
    expect(container.querySelector("image")).toHaveAttribute("href", asset);
    rerender(view({ recordId: "other" }));
    rerender(view({ recordId, reducedMotion: true }));
    expect(container.querySelector("image")).toHaveAttribute("href", asset);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("多图只有首张加载插画，多个实例的所有 SVG 引用均指向本实例", () => {
    const { container } = render(
      <>
        {[0, 1, 2, 3].map(index =>
          <WorkbenchGenerationScene key={index} {...defaults} recordId="2" total={4} index={index} />,
        )}
        <WorkbenchGenerationScene {...defaults} recordId="2" />
      </>,
    );
    expect(container.querySelectorAll("image")).toHaveLength(2);
    expect(screen.getByText("03 / 04")).toBeInTheDocument();
    const ids = [...container.querySelectorAll("[id]")].map(node => node.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const art of container.querySelectorAll('[data-part="art"]')) {
      for (const node of art.querySelectorAll("use")) {
        const target = document.getElementById(node.getAttribute("href")!.slice(1));
        expect(art.contains(target)).toBe(true);
      }
    }
  });

  it.each([
    ["0", "轻点星鲸，喷出星光", 11],
    ["1", "轻点纸鹤，放飞鹤群", 6],
    ["2", "轻点绘本，翻飞书页", 8],
  ] as const)("任务 %s 的键盘反馈不叠加，隐藏后原动画继续", async (recordId, name, count) => {
    const user = userEvent.setup();
    const current = installAnimations();
    const { rerender, unmount } = render(view({ recordId }));
    const button = screen.getByRole("button", { name });
    const loops = current();
    expect(loops.length).toBeGreaterThan(0);
    expect(loops.every(loop => loop.timing.iterations === Infinity)).toBe(true);
    const particles = () => current().filter(a => a.target.getAttribute("data-part") === "particle");
    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard("{Enter} ");
    expect(particles()).toHaveLength(count);
    const first = current();
    rerender(view({ recordId, active: false }));
    expect(first.every(a => a.playState === "paused")).toBe(true);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    rerender(view({ recordId }));
    expect(first.every(a => a.playState === "running")).toBe(true);
    await act(async () => first.filter(a => !loops.includes(a)).forEach(a => a.finish()));
    expect(current()).toEqual(loops);
    await user.click(screen.getByRole("button", { name }));
    expect(particles()).toHaveLength(count);
    rerender(view({ recordId, phase: "loading" }));
    expect(screen.getByRole("status")).toHaveFocus();
    expect(particles()).toHaveLength(0);
    expect(current().every(a => a.playState === "paused")).toBe(true);
    unmount();
    expect(current()).toHaveLength(0);
  });

  it("取消请求、减少动效、加载插画失败时保留背景并停止互动", async () => {
    const current = installAnimations();
    const user = userEvent.setup();
    const { container, rerender } = render(view({ active: false }));
    expect(current()).toHaveLength(0);
    rerender(view());
    await user.click(screen.getByRole("button"));
    rerender(view({ phase: "cancelling" }));
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(current().every(a => a.playState === "paused")).toBe(true);
    rerender(view());
    expect(current().every(a => a.playState === "running")).toBe(true);
    rerender(view({ reducedMotion: true }));
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(container.querySelector("image")).toBeInTheDocument();
    expect(current()).toHaveLength(0);
    rerender(view());
    fireEvent.error(container.querySelector("image")!);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(current()).toHaveLength(0);
    expect(screen.getByText("正在生成图片")).toBeInTheDocument();
    expect(container.querySelector("[data-part=hills]")).toBeInTheDocument();
  });
});
