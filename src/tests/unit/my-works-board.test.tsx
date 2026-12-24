import { act, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MyWorksBoard } from "@/components/works/my-works-board";
import type { SerializedWork } from "@/lib/prisma-mappers";

const mocks = vi.hoisted(() => ({ download: vi.fn() }));
vi.mock("@/components/works/download-image", () => ({ downloadImage: mocks.download }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: vi.fn(),
  }),
}));

vi.mock("motion/react", () => ({
  useReducedMotion: () => true,
  AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
  motion: {
    article: ({
      animate: _animate,
      children,
      initial: _initial,
      transition: _transition,
      ...props
    }: {
      animate?: unknown;
      children?: ReactNode;
      initial?: unknown;
      transition?: unknown;
      [key: string]: unknown;
    }) => <article {...props}>{children}</article>,
    div: ({
      animate: _animate,
      children,
      initial: _initial,
      transition: _transition,
      ...props
    }: {
      animate?: unknown;
      children?: ReactNode;
      initial?: unknown;
      transition?: unknown;
      [key: string]: unknown;
    }) => <div {...props}>{children}</div>,
  },
}));

afterEach(() => { vi.unstubAllGlobals(); });

function createWork(input: Partial<SerializedWork> = {}): SerializedWork {
  return {
    authorNickname: "作者",
    createdAt: "2026-05-12T10:00:00.000Z",
    featuredAt: "2026-05-12T11:00:00.000Z",
    generationCreatedAt: "2026-05-12T10:00:00.000Z",
    generationStatus: "succeeded",
    id: "work_1",
    jobId: "job_1",
    model: "gpt-image-2",
    negativePrompt: null,
    ownerId: "user_1",
    prompt: "作者自己的完整提示词",
    reviewNote: null,
    reviewedAt: null,
    reviewedById: null,
    reviewer: null,
    showcaseStatus: "FEATURED",
    showPromptPublic: false,
    size: "1024x1024",
    submittedAt: "2026-05-12T10:30:00.000Z",
    url: "http://image.example.com/work.png",
    ...input,
  };
}

describe("我的作品面板", () => {
  it("作者查看自己的精选作品时仍显示完整提示词", () => {
    render(
      <MyWorksBoard
        counts={{ featured: 1, pending: 0, total: 1 }}
        initialCursor={null}
        initialHasMore={false}
        initialItems={[createWork()]}
      />,
    );

    expect(screen.getAllByText("作者自己的完整提示词").length).toBeGreaterThan(0);
    expect(screen.queryByText("作者未公开提示词")).not.toBeInTheDocument();
  });

  it("保留已清理作品的提示词和详情，但不显示或下载图片", async () => {
    mocks.download.mockClear();
    const user = userEvent.setup();
    const work = createWork({ availability: "cleaned", showcaseStatus: "PRIVATE" });
    render(<MyWorksBoard counts={{ featured: 0, pending: 0, total: 1 }} initialCursor={null} initialHasMore={false} initialItems={[work]} />);

    expect(screen.getByRole("article")).toHaveAttribute("data-availability", "cleaned");
    expect(screen.getByRole("article")).toHaveAttribute("data-work-id", work.id);
    expect(screen.getAllByText("图片已清理").length).toBeGreaterThan(0);
    expect(screen.getAllByText(work.prompt).length).toBeGreaterThan(0);
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    for (const name of ["放大预览", "下载作品", "下载", "投稿首页"]) {
      const button = screen.getByRole("button", { name });
      expect(button).toBeDisabled();
      await user.click(button);
    }
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it("刷新合并清理状态并关闭旧预览，迟到快照不能重新启用图片", async () => {
    mocks.download.mockClear();
    const user = userEvent.setup();
    const work = createWork({ availability: "available", showcaseStatus: "PRIVATE" });
    const props = { counts: { featured: 0, pending: 0, total: 1 }, initialCursor: null, initialHasMore: false };
    const { rerender } = render(<MyWorksBoard {...props} initialItems={[work]} />);
    await user.click(screen.getByRole("button", { name: "放大预览" }));
    expect(await screen.findByRole("button", { name: "下载这张图" })).toBeEnabled();

    rerender(<MyWorksBoard {...props} initialItems={[{ ...work, availability: "cleaned" }]} />);
    expect(screen.getByRole("article")).toHaveAttribute("data-availability", "cleaned");
    expect(screen.queryByRole("button", { name: "下载这张图" })).not.toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();

    rerender(<MyWorksBoard {...props} initialItems={[{ ...work, availability: "available" }]} />);
    expect(screen.getByRole("article")).toHaveAttribute("data-availability", "cleaned");
    expect(screen.getAllByText(work.prompt).length).toBeGreaterThan(0);
    const download = screen.getByRole("button", { name: "下载作品" });
    expect(download).toBeDisabled();
    await user.click(download);
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it("刷新图片可用性时保留已加载分页、搜索和选择，并允许暂时不可用恢复", async () => {
    const user = userEvent.setup();
    const first = createWork({ availability: "unavailable", showcaseStatus: "PRIVATE" });
    const second = createWork({ id: "work_2", jobId: "job_2", prompt: "第二页作品提示词", url: "https://image.example.com/second.png", availability: "available", showcaseStatus: "PRIVATE" });
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => Response.json({ data: { items: [second], hasMore: false, nextCursor: null } })));
    const props = { counts: { featured: 0, pending: 0, total: 2 }, initialCursor: "first-page-cursor", initialHasMore: true };
    const { rerender } = render(<MyWorksBoard {...props} initialItems={[first]} />);
    await user.click(screen.getByRole("button", { name: "加载更多" }));
    const secondCard = screen.getAllByRole("article").find((card) => card.getAttribute("data-work-id") === second.id)!;
    await user.click(secondCard);
    const search = screen.getByPlaceholderText("搜索作品或提示词");
    await user.type(search, "第二页");
    await waitFor(() => expect(screen.getByRole("article")).toHaveAttribute("data-work-id", second.id));

    rerender(<MyWorksBoard {...props} initialItems={[{ ...first, availability: "available" }]} />);
    expect(search).toHaveValue("第二页");
    expect(screen.getByRole("article")).toHaveAttribute("data-work-id", second.id);
    expect(screen.queryByRole("button", { name: "加载更多" })).not.toBeInTheDocument();
    await user.clear(search);
    expect(screen.getAllByRole("article")).toHaveLength(2);
    const firstCard = screen.getAllByRole("article").find((card) => card.getAttribute("data-work-id") === first.id)!;
    expect(firstCard).toHaveAttribute("data-availability", "available");
    expect(within(firstCard).getByRole("button", { name: "下载作品" })).toBeEnabled();
    for (const image of screen.getAllByRole("img", { name: "选中作品预览" })) {
      expect(new URL(image.getAttribute("src")!, "https://works.unit.invalid").searchParams.get("url")).toBe(second.url);
    }
  });

  it("全库查找尚未加载的作品且关键词不进入 URL；清除后恢复已加载列表", async () => {
    const user = userEvent.setup();
    const older = createWork({ id: "old_25", prompt: "唯一私密图像提示" });
    const request = vi.fn().mockResolvedValue(Response.json({ data: { items: [older], hasMore: false, nextCursor: null } }));
    vi.stubGlobal("fetch", request);
    render(<MyWorksBoard counts={{ featured: 0, pending: 0, total: 25 }} initialCursor="previous-cursor" initialHasMore initialItems={[createWork({ id: "recent_1" })]} />);
    const search = screen.getByPlaceholderText("搜索作品或提示词");
    await user.type(search, "唯一私密");
    await waitFor(() => expect(screen.getByRole("article")).toHaveAttribute("data-work-id", older.id));
    expect(request).toHaveBeenLastCalledWith("/api/me/works", expect.objectContaining({ method: "POST", body: JSON.stringify({ keyword: "唯一私密", filter: "all", cursor: null, limit: 24 }) }));
    expect(String(request.mock.lastCall?.[0])).not.toContain("唯一私密");
    await user.clear(search);
    expect(screen.getByRole("article")).toHaveAttribute("data-work-id", "recent_1");
  });

  it("纳管后的同状态刷新更新缩略图、已打开的大图和下载地址", async () => {
    mocks.download.mockClear();
    const user = userEvent.setup();
    const work = createWork({ availability: "available", showcaseStatus: "PRIVATE" });
    const publicUrl = `https://app.history.invalid/media/images/${"a".repeat(64)}`;
    const props = { counts: { featured: 0, pending: 0, total: 1 }, initialCursor: null, initialHasMore: false };
    const { rerender } = render(<MyWorksBoard {...props} initialItems={[work]} />);
    await user.click(screen.getByRole("button", { name: "放大预览" }));
    await screen.findByRole("button", { name: "下载这张图" });

    rerender(<MyWorksBoard {...props} initialItems={[{ ...work, url: publicUrl }]} />);
    expect(screen.getByRole("article")).toHaveAttribute("data-work-id", work.id);
    for (const image of screen.getAllByRole("img")) {
      expect(new URL(image.getAttribute("src")!, "https://works.unit.invalid").searchParams.get("url")).toBe(publicUrl);
    }
    await user.click(screen.getByRole("button", { name: "下载这张图" }));
    expect(mocks.download).toHaveBeenCalledWith(publicUrl);
    expect(work.url).toBe("http://image.example.com/work.png");
  });
  it("在详情里按方向键依顺序翻阅，回到打开详情的卡片，不劫持搜索框", async () => {
    const user = userEvent.setup();
    const first = createWork({ prompt: "第一幅" });
    const second = createWork({ id: "work_2", prompt: "第二幅" });
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    render(<MyWorksBoard counts={{ featured: 2, pending: 0, total: 2 }} initialItems={[first, second]} initialCursor={null} initialHasMore={false} />);
    const origin = screen.getByRole("button", { name: "查看作品：第一幅" });
    const panel = within(screen.getByLabelText("作品校阅"));
    await user.click(origin);
    const next = panel.getByRole("button", { name: "下一张作品" });
    next.focus();
    await user.keyboard("{ArrowRight}");
    expect(panel.getByRole("heading", { name: "第二幅" })).toBeInTheDocument();
    expect(next).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("textbox"));
    await user.keyboard("{ArrowLeft}");
    expect(panel.getByRole("heading", { name: "第二幅" })).toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: "返回作品列表" }));
    expect(origin).toHaveFocus();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("尾页只在明确翻页后读取一次，连续按键不丢失翻页结果", async () => {
    const user = userEvent.setup();
    let resolve!: (value: Response) => void;
    const request = vi.fn().mockImplementation(() => new Promise<Response>((ok) => { resolve = ok; }));
    vi.stubGlobal("fetch", request);
    render(<MyWorksBoard counts={{ featured: 2, pending: 0, total: 2 }} initialItems={[createWork()]} initialCursor="cursor-a" initialHasMore />);
    const panel = within(screen.getByLabelText("作品校阅"));
    const next = panel.getByRole("button", { name: "载入下一页并查看下一张" });
    expect(request).not.toHaveBeenCalled();
    await user.click(next);
    expect(panel.getByRole("button", { name: "正在载入下一页" })).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{ArrowRight}{ArrowRight}");
    await act(() => resolve(Response.json({ data: { nextCursor: null, hasMore: false, items: [createWork({ id: "next-page", prompt: "下一页第一幅" })] } })));
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith("/api/me/works?cursor=cursor-a&limit=24");
    expect(panel.getByRole("heading", { name: "下一页第一幅" })).toBeInTheDocument();
    expect(panel.getByRole("button", { name: "下一张作品" })).toHaveAttribute("aria-disabled", "true");
  });

  it("读取下一页时挑另一张，迟到结果只追加，不抢回选择", async () => {
    const user = userEvent.setup();
    let resolve!: (value: Response) => void;
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => new Promise<Response>((ok) => { resolve = ok; })));
    const first = createWork({ prompt: "展览第一幅" });
    const second = createWork({ id: "work_2", prompt: "展览第二幅" });
    render(<MyWorksBoard counts={{ featured: 3, pending: 0, total: 3 }} initialItems={[first, second]} initialCursor="next" initialHasMore />);
    const panel = within(screen.getByLabelText("作品校阅"));
    await user.click(panel.getByRole("button", { name: "下一张作品" }));
    await user.click(panel.getByRole("button", { name: "载入下一页并查看下一张" }));
    await user.click(panel.getByRole("button", { name: "上一张作品" }));
    await act(() => resolve(Response.json({ data: { nextCursor: null, hasMore: false, items: [createWork({ id: "third", prompt: "展览第三幅" })] } })));
    expect(screen.getAllByRole("article")).toHaveLength(3);
    expect(panel.getByRole("heading", { name: first.prompt })).toBeInTheDocument();
  });

  it("一键清除全库检索及状态条件，焦点留在检索框且不重查", async () => {
    const user = userEvent.setup();
    const found = createWork({ id: "sketch", prompt: "铅笔素描", showcaseStatus: "PRIVATE" });
    const request = vi.fn().mockImplementation(async () => Response.json({ data: { items: [found], hasMore: false, nextCursor: null } }));
    vi.stubGlobal("fetch", request);
    render(<MyWorksBoard counts={{ featured: 1, pending: 0, total: 2 }} initialItems={[createWork()]} initialCursor={null} initialHasMore={false} />);
    await user.click(screen.getByRole("button", { name: /^私有\s*1$/ }));
    await user.type(screen.getByRole("textbox"), "素描");
    expect(await screen.findByText("私有 · 找到 1 张")).toBeInTheDocument();
    const count = request.mock.calls.length;
    await user.click(screen.getByRole("button", { name: "清除条件" }));
    expect(await screen.findByText("已恢复全部作品")).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(screen.getByRole("textbox")).toHaveFocus();
    expect(request).toHaveBeenCalledTimes(count);
    expect(screen.getByRole("article")).toHaveAttribute("data-work-id", "work_1");
  });

  it("拼音组字时不提交中间拼音，结束后才查询", async () => {
    vi.useFakeTimers();
    const request = vi.fn().mockImplementation(async () => Response.json({ data: { items: [], hasMore: false, nextCursor: null } }));
    vi.stubGlobal("fetch", request);
    try {
      render(<MyWorksBoard counts={{ featured: 1, pending: 0, total: 1 }} initialItems={[createWork()]} initialCursor={null} initialHasMore={false} />);
      const input = screen.getByRole("textbox");
      fireEvent.compositionStart(input);
      fireEvent.change(input, { target: { value: "su miao" } });
      await act(() => vi.advanceTimersByTimeAsync(250));
      expect(request).not.toHaveBeenCalled();
      fireEvent.change(input, { target: { value: "素描" } });
      fireEvent.compositionEnd(input);
      await act(() => vi.advanceTimersByTimeAsync(250));
      expect(request).toHaveBeenCalledOnce();
      expect(JSON.parse(request.mock.calls[0][1].body).keyword).toBe("素描");
    } finally { vi.useRealTimers(); }
  });

  it("手机详情内切到另一幅后关闭，仍回到打开时的列表按钮", async () => {
    vi.stubGlobal("matchMedia", vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("max-width"), media: query,
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
    })));
    const user = userEvent.setup();
    render(<MyWorksBoard counts={{ featured: 2, pending: 0, total: 2 }} initialItems={[createWork({ prompt: "书店" }), createWork({ id: "rain", prompt: "雨巷" })]} initialCursor={null} initialHasMore={false} />);
    const source = screen.getByRole("button", { name: "查看作品：书店" });
    await user.click(source);
    const sheet = within(await screen.findByRole("dialog", { name: "作品详情" }));
    await user.click(sheet.getByRole("button", { name: "下一张作品" }));
    expect(sheet.getByRole("heading", { name: "雨巷" })).toBeInTheDocument();
    await user.click(sheet.getByRole("button", { name: "关闭" }));
    expect(source).toHaveFocus();
  });

});
