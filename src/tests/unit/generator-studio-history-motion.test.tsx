import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { GeneratorStudio } from "@/components/create/generator-studio";
import type { GenerationItem } from "@/components/create/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

const original = Object.getOwnPropertyDescriptor(Element.prototype, "animate");

afterEach(() => {
  cleanup();
  if (original) Object.defineProperty(Element.prototype, "animate", original);
  else Reflect.deleteProperty(Element.prototype, "animate");
  vi.unstubAllGlobals();
});

type Entrance = {
  target: Element;
  frames: Keyframe[];
  duration: number;
  onfinish?: () => void;
  cancel: () => void;
};

function renderHistory(mobile = false) {
  const preference = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", (query: string) =>
    query === "(prefers-reduced-motion: reduce)"
      ? preference
      : Object.assign(new EventTarget(), { matches: mobile && query === "(width < 64rem)" }));
  const active = new Set<Entrance>();
  Object.defineProperty(Element.prototype, "animate", {
    configurable: true,
    value(this: Element, frames: Keyframe[], { duration }: { duration: number }) {
      const entrance: Entrance = { target: this, frames, duration, cancel: () => active.delete(entrance) };
      active.add(entrance);
      return entrance;
    },
  });
  const records = ["春", "夏", "秋"].map((prompt, i): GenerationItem => ({
    id: `group_${i}`, prompt, model: "gpt-image-2", size: "1024x1024",
    status: "succeeded", createdAt: `2026-11-20T09:0${3 - i}:00.000Z`,
    count: 1, creditsSpent: 5, generationType: "text_to_image", providerMode: "built_in",
    images: [{ id: `image_${i}`, url: `https://cdn.example/${i}.png`, availability: "available" }],
  }));
  const view = () => (
    <GeneratorStudio
      ownerId="history-owner"
      checkInSummary={{ checkInReward: 50, checkedInToday: false }}
      currentUser={{ credits: 100, role: "user" }}
      initialGenerations={[...records]}
      initialPrompt="我的草稿"
    />
  );
  const { rerender } = render(view());
  const rail = screen.getByRole("complementary", { name: "生成记录" });
  const stage = screen.getByRole("region", { name: "生成结果" });
  const row = (title: string) => within(rail).getByRole("button", { name: new RegExp(`^${title}`) });
  const image = () => within(stage).getByAltText("生成结果 1");
  const gallery = () => Array.from(active).find(({ target }) => target.contains(image()));
  return { rail, stage, row, active, preference, gallery, image, refresh: () => rerender(view()) };
}

describe("生成记录：仅手选不同组时联动当前画廊", () => {
  it("键盘选择保留草稿和焦点；上下方向相反，同组、刷新和移出回退不重播", async () => {
    const user = userEvent.setup();
    const { rail, row, active, gallery, image, refresh } = renderHistory();
    expect(active.size).toBe(0);
    row("夏").focus();
    await user.keyboard("{Enter}");
    expect(row("夏")).toHaveFocus();
    expect(row("夏")).toHaveAttribute("aria-current", "true");
    expect(screen.getByLabelText("提示词")).toHaveValue("我的草稿");
    expect(Array.from(active).some(({ target }) => row("夏").closest("li")?.contains(target))).toBe(true);
    const first = gallery();
    expect(first?.duration).toBe(220);
    expect(first?.frames[0].transform).toBe("translateY(-8px)");
    first?.onfinish?.();
    expect(active.size).toBe(0);
    await user.keyboard("{Enter}");
    refresh();
    expect(active.size).toBe(0);
    fireEvent.click(row("春"));
    expect(gallery()?.frames[0].transform).toBe("translateY(8px)");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      data: { hiddenIds: ["group_0"], skippedPendingIds: [] },
    })));
    await user.click(within(rail).getByRole("button", { name: "移出记录 春" }));
    expect(row("夏")).toHaveAttribute("aria-current", "true");
    expect(image()).toHaveAttribute("src", expect.stringContaining("1.png"));
    expect(active.size).toBe(0);
  });

  it("快速换组后没有旧图命中区；迟到的图片加载不覆盖当前失败兜底，下载仍指向新图", () => {
    const { stage, row, active, image } = renderHistory();
    fireEvent.click(row("夏"));
    const slow = image();
    fireEvent.click(row("秋"));
    expect(slow).not.toBeInTheDocument();
    for (const { target } of active) expect(target).toBeInTheDocument();
    expect(within(stage).getAllByRole("article")).toHaveLength(1);
    expect(image()).toHaveAttribute("src", expect.stringContaining("2.png"));
    expect(image().style.animationDelay).toBe("");
    fireEvent.error(image());
    fireEvent.load(slow);
    expect(within(stage).getByText("图片加载失败")).toBeInTheDocument();
    const fetchFile = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetchFile);
    fireEvent.click(within(stage).getByRole("button", { name: "下载保存" }));
    expect(fetchFile).toHaveBeenCalledWith(
      "/api/proxy-image?url=https%3A%2F%2Fcdn.example%2F2.png", expect.anything(),
    );
  });

  it("手机记录抽屉隔离背景，保留勾选与列表，只有非输入法 Esc 关闭并回焦", async () => {
    const user = userEvent.setup();
    const { rail, refresh } = renderHistory(true);
    const open = screen.getByRole("button", { name: "打开生成记录" });
    expect(open).toHaveAttribute("aria-haspopup", "dialog");
    await user.click(open);
    expect(screen.getByRole("dialog", { name: "生成记录" })).toBe(rail);
    expect(rail).toHaveAttribute("aria-modal", "true");
    expect(rail.closest("[inert]")).toBeNull();
    expect(open.closest("[inert]")).not.toBeNull();
    expect(document.body.style.overflow).toBe("hidden");
    const close = within(rail).getByRole("button", { name: "关闭生成记录" });
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(within(rail).getByRole("button", { name: "移出记录 秋" })).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
    const checkbox = within(rail).getByRole("checkbox", { name: "选择记录 夏" });
    await user.click(checkbox);
    refresh();
    expect(checkbox).toHaveFocus();
    fireEvent.keyDown(checkbox, { key: "Escape", isComposing: true });
    expect(rail).toHaveAttribute("aria-modal", "true");
    await user.keyboard("{Escape}");
    expect(open).toHaveFocus();
    expect(open.closest("[inert]")).toBeNull();
    expect(rail).toHaveAttribute("inert");
    expect(rail).not.toHaveAttribute("aria-modal");
    expect(document.body.style.overflow).not.toBe("hidden");
    await user.click(open);
    expect(checkbox).toBeChecked();
    await user.click(close);
    expect(open).toHaveFocus();
  });

  it("手机同步收起记录抽屉并聚焦结果；减少动效即时结束、关掉不补播", () => {
    const { rail, row, preference, active, gallery, image } = renderHistory(true);
    const open = screen.getByRole("button", { name: "打开生成记录" });
    fireEvent.click(open);
    fireEvent.click(row("夏"));
    expect(rail).toHaveAttribute("inert");
    const result = screen.getByRole("tab", { name: "结果" });
    expect(result).toHaveAttribute("aria-selected", "true");
    expect(result).toHaveFocus();
    expect(gallery()?.duration).toBe(160);
    expect(active.size).toBe(1);
    preference.matches = true;
    preference.dispatchEvent(new Event("change"));
    expect(active.size).toBe(0);
    fireEvent.click(open);
    fireEvent.click(row("秋"));
    expect(image()).toHaveAttribute("src", expect.stringContaining("2.png"));
    expect(active.size).toBe(0);
    preference.matches = false;
    preference.dispatchEvent(new Event("change"));
    fireEvent.click(screen.getByRole("tab", { name: "工作台" }));
    fireEvent.click(result);
    expect(active.size).toBe(0);
  });
});
