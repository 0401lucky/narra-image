import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToStaticMarkup } from "react-dom/server";

const { router } = vi.hoisted(() => ({ router: { push: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import styles from "@/components/marketing/homepage/gallery.module.css";
import { FeaturedGallery } from "@/components/marketing/featured-gallery";
import { GALLERY_MESSAGES } from "@/components/marketing/homepage/gallery-constants";
import type { SerializedFeaturedWork } from "@/lib/prisma-mappers";

import { createGalleryWork, deferred, galleryCursor, galleryPage, galleryWorks, installGalleryObserver, jsonResponse } from "./helpers/gallery-fixtures";

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
function clipboard(writeText?: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: writeText ? { writeText } : undefined });
}
function card(id = "work_1") { return screen.getByRole("article", { name: `title-${id}` }); }
function disclose(id = "work_1") { fireEvent.click(within(card(id)).getByRole("button", { name: /^查看提示词/ })); }
function detailLinks() { return screen.queryAllByRole("link", { name: /^查看作品 / }); }

beforeEach(() => {
  router.push.mockReset();
  vi.stubGlobal("fetch", vi.fn());
  vi.stubGlobal("IntersectionObserver", undefined);
  clipboard(vi.fn().mockResolvedValue(undefined));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
});

describe("live editorial gallery", () => {
  it.each([0, 2, 4, 5, 8, 9, 75])("previews at most eight works without requesting another page (%s)", (count) => {
    const observer = installGalleryObserver();
    const { container } = render(
      <FeaturedGallery variant="preview" works={galleryWorks(1, Math.min(count, 8))}
        initialHasMore={count > 8} initialNextCursor={count > 8 ? galleryCursor(1) : null} />,
    );
    expect(detailLinks()).toHaveLength(Math.min(8, count));
    expect(observer.sentinel()).toBeUndefined();
    act(() => observer.observers.forEach((entry) => entry.trigger()));
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "加载更多" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "下一页" })).not.toBeInTheDocument();
    if (count) expect(container.querySelector("[data-gallery-grid]")).toHaveAttribute("data-gallery-variant", "preview");
    if (count <= 4) {
      expect(screen.queryByRole("link", { name: "查看全部精选" })).not.toBeInTheDocument();
    } else {
      const all = screen.getByRole("link", { name: "查看全部精选" });
      expect(all).toHaveAttribute("href", "/featured");
      if (count <= 8) expect(all.parentElement).toHaveClass(styles.compactOnly);
      else expect(all.parentElement).not.toHaveClass(styles.compactOnly);
    }
  });

  it("uses a real next-page href, not an automatic request, and deduplicates within a page", () => {
    const observer = installGalleryObserver();
    render(<FeaturedGallery works={[...galleryWorks(1), createGalleryWork("work_16")]} initialHasMore initialNextCursor={galleryCursor(1)} />);
    expect(detailLinks()).toHaveLength(16);
    expect(observer.sentinel()).toBeUndefined();
    act(() => observer.observers.forEach((entry) => entry.trigger()));
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "下一页" })).toHaveAttribute("href", `/featured?cursor=${galleryCursor(1)}`);
    expect(screen.queryByRole("link", { name: "返回第一页" })).not.toBeInTheDocument();
  });

  it("shows an honest empty feed separately from an initial failure and retries the first page", async () => {
    const { rerender } = render(<FeaturedGallery key="empty" works={[]} />);
    expect(screen.getByText(/暂无精选作品/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    rerender(<FeaturedGallery key="failed" works={[]} initialError />);
    expect(screen.queryByText(/暂无精选作品/)).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(GALLERY_MESSAGES.bootstrapError);
    vi.mocked(fetch).mockResolvedValue(jsonResponse(galleryPage([createGalleryWork("recovered")])));
    fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
    await waitFor(() => expect(detailLinks()).toHaveLength(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("/api/works/featured?limit=16");
  });

  it("retries the exact cursor only on request, retaining the last good cards across errors", async () => {
    const pending = deferred<ReturnType<typeof jsonResponse>>();
    const observer = installGalleryObserver();
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(null, 503)).mockReturnValueOnce(pending.promise);
    render(<FeaturedGallery works={galleryWorks(17)} currentCursor={galleryCursor(1)} initialError />);
    fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(GALLERY_MESSAGES.pageError);
    expect(detailLinks()).toHaveLength(16);
    act(() => observer.observers.forEach((entry) => entry.trigger()));
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
    expect(screen.getByRole("button", { name: "加载中..." })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("正在加载精选作品");
    await act(async () => { pending.resolve(jsonResponse(galleryPage(galleryWorks(17)))); });
    expect(detailLinks()).toHaveLength(16);
    expect(vi.mocked(fetch).mock.calls[1][0]).toBe(vi.mocked(fetch).mock.calls[0][0]);
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe(`/api/works/featured?cursor=${galleryCursor(1)}&limit=16`);
    expect(screen.getByText(/本次精选已浏览完/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "返回第一页" })).toHaveAttribute("href", "/featured");
  });

  it("does not truncate the collection at the previous homepage cap", () => {
    render(<FeaturedGallery works={galleryWorks(65)} currentCursor={galleryCursor(4)} initialHasMore initialNextCursor={galleryCursor(5)} />);
    expect(detailLinks()).toHaveLength(16);
    expect(detailLinks().at(-1)).toHaveAttribute("href", "/works/work_80");
    expect(screen.getByText(GALLERY_MESSAGES.guestRemix)).toBeInTheDocument();
    expect(screen.queryByText(/已达首页展示上限/)).not.toBeInTheDocument();
    expect(screen.queryByText(/本次精选已浏览完/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "下一页" })).toHaveAttribute("href", `/featured?cursor=${galleryCursor(5)}`);
    expect(screen.getByRole("link", { name: "返回第一页" })).toHaveAttribute("href", "/featured");
  });

  it.each(["absent", "throwing"])("keeps native next-page navigation with an %s observer", (mode) => {
    if (mode === "throwing") vi.stubGlobal("IntersectionObserver", class { constructor() { throw new Error("unavailable"); } });
    render(<FeaturedGallery works={galleryWorks(1)} initialHasMore initialNextCursor={galleryCursor(1)} />);
    expect(screen.getByRole("link", { name: "下一页" })).toHaveAttribute("href", `/featured?cursor=${galleryCursor(1)}`);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("falls back from optimized preview to original once, then keeps detail navigation on failure", () => {
    render(<FeaturedGallery works={[createGalleryWork("work_1", { size: "1792x1024" })]} />);
    const image = screen.getByAltText("title-work_1");
    expect(image).toHaveAttribute("src", expect.stringContaining("/_next/image"));
    fireEvent.error(image);
    expect(image).toHaveAttribute("src", "https://images.example.invalid/work_1.png");
    expect(image).not.toHaveAttribute("srcset");
    fireEvent.error(image);
    expect(screen.getByText(/图片暂时无法加载/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "查看作品 title-work_1" })).toHaveAttribute("href", "/works/work_1");
  });

  it("shows known cleanup immediately without trying the thumbnail or original URL", () => {
    render(<FeaturedGallery works={[createGalleryWork("work_1", { availability: "cleaned" })]} />);
    expect(screen.getByText("图片已清理", { exact: false })).toBeInTheDocument();
    expect(screen.queryByAltText("title-work_1")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "查看作品 title-work_1" })).toHaveAttribute("href", "/works/work_1");
  });

  it("renders legacy CDN images over HTTPS without an empty srcset, including in server markup", () => {
    const work = createGalleryWork("work_1", {
      image: "http://image.204152.xyz/user/result.png",
      authorAvatar: "http://image.204152.xyz/avatars/user/avatar.png",
    });
    const markup = renderToStaticMarkup(<FeaturedGallery works={[work]} />);
    expect(markup).toContain('src="https://image.204152.xyz/user/result.png"');
    expect(markup).not.toMatch(/\bsrcset=""/i);

    const { container } = render(<FeaturedGallery works={[work]} />);
    const image = screen.getByAltText("title-work_1");
    expect(image).toHaveAttribute("src", "https://image.204152.xyz/user/result.png");
    expect(image).not.toHaveAttribute("srcset");
    expect(container.querySelector('img[alt=""]')).toHaveAttribute(
      "src", "https://image.204152.xyz/avatars/user/avatar.png",
    );
    fireEvent.error(image);
    expect(screen.getByText(/图片暂时无法加载/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "查看作品 title-work_1" })).toHaveAttribute("href", "/works/work_1");
  });

  it("never downgrades a legacy CDN image to HTTP when the optimizer fails", () => {
    vi.stubEnv("NEXT_PUBLIC_IMAGE_OPTIMIZER_BYPASS_HOSTS", "other.invalid");
    render(<FeaturedGallery works={[createGalleryWork("work_1", {
      image: "http://image.204152.xyz/user/result.png",
    })]} />);
    const image = screen.getByAltText("title-work_1");
    expect(image).toHaveAttribute("src", expect.stringContaining("/_next/image?url=https%3A"));
    expect(image).toHaveAttribute("srcset", expect.stringContaining(" 640w"));
    fireEvent.error(image);
    expect(image).toHaveAttribute("src", "https://image.204152.xyz/user/result.png");
    expect(image).not.toHaveAttribute("srcset");
    fireEvent.error(image);
    expect(screen.getByText(/图片暂时无法加载/)).toBeInTheDocument();
  });

  it.each(["data:image/png;base64,dGVzdA==", "blob:https://unit.invalid/preview"])(
    "omits empty srcset for local image previews: %s", (image) => {
      render(<FeaturedGallery works={[createGalleryWork("work_1", { image })]} />);
      expect(screen.getByAltText("title-work_1")).toHaveAttribute("src", image);
      expect(screen.getByAltText("title-work_1")).not.toHaveAttribute("srcset");
    },
  );

  it("separates the entrance, image clipping and explicit caption controls without idle depth effects", () => {
    const { container } = render(<FeaturedGallery works={[createGalleryWork("work_1")]} isAuthenticated />);
    disclose();
    const frame = container.querySelector("[data-gallery-frame]")!;
    expect(frame.closest("[data-home-reveal]")).not.toBe(frame);
    const clipping = frame.querySelector("[data-gallery-image-layer]")!;
    const info = frame.querySelector<HTMLElement>("[data-gallery-info]")!;
    expect(clipping).not.toContainElement(info);
    expect(info).toContainElement(frame.querySelector("[data-gallery-zoom]"));
    expect(info).toContainElement(frame.querySelector("[data-gallery-like]"));
    expect(frame.querySelector("[data-gallery-glare]")).toBeNull();
    expect(container.querySelector("a button, button a")).toBeNull();
    expect(within(card()).getByRole("link", { name: "做同款" })).toBeInTheDocument();
    expect(within(card()).getByRole("button", { name: "复制提示词" })).toBeInTheDocument();
    expect(within(card()).getByRole("button", { name: "点赞 title-work_1" })).toBeInTheDocument();
    expect(within(card()).getByRole("button", { name: "放大图片 title-work_1" })).toBeInTheDocument();
    expect(within(card()).getByRole("link", { name: "查看作品 title-work_1" })).toHaveTextContent("详情");
  });
});

describe("public prompt controls", () => {
  it.each([false, undefined])("fails closed with public permission %s even if raw text is nonempty", (flag) => {
    const work = createGalleryWork("work_1", { prompt: "HIDDEN_SENTINEL_DO_NOT_RENDER", showPromptPublic: flag as boolean });
    const { container } = render(<FeaturedGallery works={[work]} isAuthenticated />);
    disclose();
    expect(container).not.toHaveTextContent("HIDDEN_SENTINEL_DO_NOT_RENDER");
    expect(container.querySelector("textarea")).toBeNull();
    expect(screen.getByText(GALLERY_MESSAGES.hiddenPrompt)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "复制提示词" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /做同款/ })).not.toBeInTheDocument();
    expect(detailLinks()).toHaveLength(1);
    expect(screen.getByRole("button", { name: "点赞 title-work_1" })).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects blank public text, but accepts genuinely public text equal to the old placeholder", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    clipboard(write);
    const { rerender } = render(<FeaturedGallery key="blank" works={[createGalleryWork("work_1", { prompt: " \n\t " })]} />);
    disclose();
    expect(screen.getByText(GALLERY_MESSAGES.emptyPrompt)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "复制提示词" })).not.toBeInTheDocument();
    rerender(<FeaturedGallery key="public" works={[createGalleryWork("work_1", { prompt: "作者未公开提示词" })]} isAuthenticated />);
    disclose();
    fireEvent.click(screen.getByRole("button", { name: "复制提示词" }));
    await waitFor(() => expect(screen.getByText("完整提示词已复制。")).toBeInTheDocument());
    expect(write).toHaveBeenCalledWith("作者未公开提示词");
    expect(screen.getByRole("link", { name: "做同款" })).toHaveAttribute("href", "/create?remix=work_1");
  });

  it("copies the entire positive prompt verbatim and links via opaque work ID", async () => {
    const full = `  光影 & ? # + %\n${"长提示词".repeat(70)}\n终章 🦊  `;
    const write = vi.fn().mockResolvedValue(undefined);
    clipboard(write);
    render(<FeaturedGallery works={[createGalleryWork("work_1", { prompt: full }), createGalleryWork("work_2")]} isAuthenticated />);
    disclose();
    expect(screen.getByRole("textbox", { name: "完整公开提示词 title-work_1" })).toHaveValue(full);
    const remix = screen.getByRole("link", { name: "做同款" });
    const url = new URL(remix.getAttribute("href")!, "https://unit.invalid");
    expect(url.pathname).toBe("/create");
    expect([...url.searchParams.keys()]).toEqual(["remix"]);
    expect(url.searchParams.get("remix")).toBe("work_1");
    fireEvent.click(screen.getByRole("button", { name: "复制提示词" }));
    await waitFor(() => expect(screen.getByText("完整提示词已复制。")).toBeInTheDocument());
    expect(write).toHaveBeenCalledWith(full);
    expect(fetch).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it.each(["denied", "absent"])("offers selected complete manual text when clipboard is %s", async (mode) => {
    const full = "  完整提示词\n保留换行和空白  ";
    clipboard(mode === "denied" ? vi.fn().mockRejectedValue(new Error("NotAllowed")) : undefined);
    render(<FeaturedGallery works={[createGalleryWork("work_1", { prompt: full })]} />);
    disclose();
    fireEvent.click(screen.getByRole("button", { name: "复制提示词" }));
    await waitFor(() => expect(screen.getByText(GALLERY_MESSAGES.clipboardManual)).toBeInTheDocument());
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(textarea).toHaveValue(full);
    await waitFor(() => {
      expect(textarea).toHaveFocus();
      expect(textarea.selectionStart).toBe(0);
      expect(textarea.selectionEnd).toBe(full.length);
    });
    expect(screen.queryByText("完整提示词已复制。")).not.toBeInTheDocument();
  });

  it("keeps guest copying available and carries only the chosen work ID across login", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    clipboard(write);
    render(<FeaturedGallery variant="preview" works={[createGalleryWork("work_1")]} />);
    expect(screen.getByText(GALLERY_MESSAGES.guestRemix)).toBeInTheDocument();
    disclose();
    expect(screen.getByRole("link", { name: "登录后做同款" })).toHaveAttribute("href", "/login?remix=work_1");
    fireEvent.click(screen.getByRole("button", { name: "复制提示词" }));
    await waitFor(() => expect(write).toHaveBeenCalledWith("public prompt work_1"));
    expect(fetch).not.toHaveBeenCalled();
  });

  it("preserves full ASCII text and warns about the existing 8000-unit prefill boundary", () => {
    const full = "a".repeat(8001);
    render(<FeaturedGallery works={[createGalleryWork("work_1", { prompt: full })]} isAuthenticated />);
    disclose();
    expect(screen.getByText(/创作台仅预填前 8000 个字符/)).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveValue(full);
    expect(new URL(screen.getByRole("link", { name: "做同款" }).getAttribute("href")!, "https://unit.invalid").searchParams.get("remix")).toBe("work_1");
  });

  it("makes public/old-cache retried cards obey the same permission contract", async () => {
    const publicWork = createGalleryWork("appended", { prompt: "追加作品的完整公开原文" });
    const cached = createGalleryWork("old-cache") as Partial<SerializedFeaturedWork>;
    delete cached.showPromptPublic;
    vi.mocked(fetch).mockResolvedValue(jsonResponse(galleryPage([publicWork, cached as SerializedFeaturedWork])));
    render(<FeaturedGallery works={[]} initialError currentCursor={galleryCursor(1)} isAuthenticated />);
    fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
    await waitFor(() => expect(detailLinks()).toHaveLength(2));
    disclose("appended");
    expect(within(card("appended")).getByRole("textbox")).toHaveValue(publicWork.prompt);
    disclose("old-cache");
    expect(within(card("old-cache")).queryByRole("textbox")).not.toBeInTheDocument();
    expect(within(card("old-cache")).getByText(GALLERY_MESSAGES.hiddenPrompt)).toBeInTheDocument();
  });

  it("supports keyboard focus, explicit disclosure, Escape close/focus return, and reopening", async () => {
    const user = userEvent.setup();
    render(<FeaturedGallery works={[createGalleryWork("work_1")]} isAuthenticated />);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    await user.tab();
    expect(screen.getByRole("link", { name: "查看作品 title-work_1" })).toHaveFocus();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    await user.tab(); // zoom
    await user.tab(); // like
    await user.tab(); // disclosure
    const disclosure = screen.getByRole("button", { name: "查看提示词 title-work_1" });
    expect(disclosure).toHaveFocus();
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(disclosure).toHaveFocus();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("does not obscure art on mouse hover; touch explicitly opens without navigating", () => {
    class TestPointerEvent extends MouseEvent {
      pointerType: string;
      constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerType = init.pointerType ?? "mouse"; }
    }
    vi.stubGlobal("PointerEvent", TestPointerEvent);
    render(<FeaturedGallery works={[createGalleryWork("work_1")]} />);
    fireEvent.pointerEnter(card(), { pointerType: "mouse" });
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    fireEvent.pointerLeave(card(), { pointerType: "mouse" });
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    fireEvent.pointerEnter(card(), { pointerType: "touch" });
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    const disclosure = screen.getByRole("button", { name: "查看提示词 title-work_1" });
    act(() => disclosure.focus());
    fireEvent.click(disclosure);
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    expect(router.push).not.toHaveBeenCalled();
  });
});

it("keeps all homepage previews lazy, then requests the original only on zoom", async () => {
  const image = `/api/works/work_1/image?v=${"d".repeat(64)}`;
  const { container } = render(
    <FeaturedGallery variant="preview" works={[createGalleryWork("work_1", { image }), ...galleryWorks(2, 7)]} />,
  );
  const previews = container.querySelectorAll("img[data-gallery-image]");
  expect(previews).toHaveLength(8);
  for (const preview of previews) {
    expect(preview).toHaveAttribute("loading", "lazy");
    expect(preview).not.toHaveAttribute("fetchpriority", "high");
  }
  expect(previews[0]).toHaveAttribute("src", `${image}&thumb=1080`);
  expect(previews[0]).toHaveAttribute("srcset", expect.stringContaining(`${image}&thumb=384 384w`));
  fireEvent.click(screen.getByRole("button", { name: "放大图片 title-work_1" }));
  expect(await screen.findByAltText("作品大图 title-work_1")).toHaveAttribute("src", image);
});
