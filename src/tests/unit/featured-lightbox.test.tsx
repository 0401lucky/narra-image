import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { router } = vi.hoisted(() => ({ router: { push: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { FeaturedGallery } from "@/components/marketing/featured-gallery";
import { containDialogFocus } from "@/components/ui/dialog-focus";
import { getThumbUrl } from "@/lib/image-url";

import { createGalleryWork } from "./helpers/gallery-fixtures";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
  vi.stubGlobal("IntersectionObserver", undefined);
  router.push.mockReset();
});

afterEach(() => {
  cleanup();
  document.body.style.overflow = "";
  document.body.style.paddingRight = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(["escape", "button", "backdrop"])("opens a single accessible zoom view and restores focus on %s", async (method) => {
  document.body.style.overflow = "auto";
  document.body.style.paddingRight = "3px";
  const user = userEvent.setup();
  const work = createGalleryWork("photo");
  const { container } = render(<FeaturedGallery variant="preview" works={[work]} />);
  const zoom = screen.getByRole("button", { name: "放大图片 title-photo" });
  const detail = screen.getByRole("link", { name: "查看作品 title-photo" });
  expect(detail).toHaveAttribute("href", "/works/photo");
  expect(detail).toHaveTextContent("详情");
  expect(zoom).toHaveAttribute("aria-haspopup", "dialog");
  await user.tab();
  expect(detail).toHaveFocus();
  await user.tab();
  expect(zoom).toHaveFocus();
  await user.keyboard("{Enter}");
  const dialog = await screen.findByRole("dialog", { name: "作品大图 title-photo" });
  expect(dialog).toHaveAttribute("aria-modal", "true");
  const close = within(dialog).getByRole("button", { name: "关闭大图" });
  await waitFor(() => expect(close).toHaveFocus());
  expect(document.body.style.overflow).toBe("hidden");
  expect(container).toHaveAttribute("inert");
  const image = within(dialog).getByRole("img");
  expect(image).toHaveAttribute("src", getThumbUrl(work.image, 1920, 90));
  await user.click(image);
  expect(dialog).toBeInTheDocument();
  await user.tab();
  expect(close).toHaveFocus();
  await user.tab({ shift: true });
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, { key: "Escape", isComposing: true });
  expect(dialog).toBeInTheDocument();
  if (method === "button") await user.click(close);
  else if (method === "backdrop") await user.click(dialog);
  else await user.keyboard("{Escape}");
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(document.body.style.overflow).toBe("auto");
  expect(document.body.style.paddingRight).toBe("3px");
  expect(container).not.toHaveAttribute("inert");
  expect(zoom).toHaveFocus();
  expect(fetch).not.toHaveBeenCalled();
  expect(router.push).not.toHaveBeenCalled();
});

it.each(["cleaned", "unavailable"] as const)("keeps details available without opening a blank lightbox for %s images", (availability) => {
  render(<FeaturedGallery works={[createGalleryWork("old", { availability, image: "" })]} />);
  expect(screen.getByRole("link", { name: "查看作品 title-old" })).toHaveAttribute("href", "/works/old");
  expect(screen.queryByRole("button", { name: /放大图片/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("updates the current zoom source, then closes on cleanup and moves focus to the gallery", async () => {
  const work = createGalleryWork("mutable");
  const { rerender } = render(<FeaturedGallery works={[work]} />);
  const gallery = screen.getByRole("group", { name: "精选作品" });
  fireEvent.click(screen.getByRole("button", { name: /放大图片/ }));
  const dialog = await screen.findByRole("dialog");
  const newUrl = "https://media.invalid/replaced.png";
  rerender(<FeaturedGallery works={[{ ...work, image: newUrl }]} />);
  expect(within(dialog).getByRole("img")).toHaveAttribute("src", getThumbUrl(newUrl, 1920, 90));
  rerender(<FeaturedGallery works={[{ ...work, availability: "cleaned", image: "" }]} />);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(document.body.style.overflow).not.toBe("hidden");
  expect(gallery).toHaveFocus();
  rerender(<FeaturedGallery works={[work]} />);
  expect(screen.queryByRole("button", { name: /放大图片/ })).not.toBeInTheDocument();
  expect(screen.getByText(/图片已清理/)).toBeInTheDocument();
});

it("never keeps revoked public prompts or removed works in an open gallery", async () => {
  const work = createGalleryWork("revoked", { prompt: "PROMPT_NOT_ALLOWED_ANY_MORE" });
  const { rerender, container } = render(<FeaturedGallery works={[work]} isAuthenticated />);
  fireEvent.click(screen.getByRole("button", { name: /查看提示词/ }));
  expect(screen.getByRole("textbox")).toHaveValue(work.prompt);
  rerender(<FeaturedGallery works={[{ ...work, showPromptPublic: false }]} isAuthenticated />);
  expect(container.innerHTML).not.toContain(work.prompt);
  expect(screen.queryByRole("button", { name: "复制提示词" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "做同款" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /放大图片/ }));
  await screen.findByRole("dialog");
  rerender(<FeaturedGallery works={[]} isAuthenticated />);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /查看作品/ })).not.toBeInTheDocument();
  expect(screen.getByRole("group", { name: "精选作品" })).toHaveFocus();
  expect(container.innerHTML).not.toContain(encodeURIComponent(work.image));
});

it("falls back only once for the enlarged image and does not disable the detail link on failure", async () => {
  const work = createGalleryWork("remote");
  render(<FeaturedGallery works={[work]} />);
  fireEvent.click(screen.getByRole("button", { name: /放大图片/ }));
  const dialog = await screen.findByRole("dialog");
  const image = within(dialog).getByRole("img");
  fireEvent.error(image);
  expect(image).toHaveAttribute("src", work.image);
  fireEvent.error(image);
  expect(within(dialog).queryByRole("img")).not.toBeInTheDocument();
  expect(within(dialog).getByRole("alert")).toHaveTextContent("大图暂时无法加载");
  fireEvent.click(within(dialog).getByRole("button", { name: "关闭大图" }));
  expect(screen.getByRole("link", { name: /查看作品/ })).toHaveAttribute("href", "/works/remote");
});

it.each([true, false])("isolates overlapping direct-body dialogs, including early lower release=%s", (lowerFirst) => {
  document.body.style.overflow = "auto";
  const main = document.createElement("main");
  const lower = document.createElement("div");
  const upper = document.createElement("div");
  lower.append(document.createElement("button"));
  upper.append(document.createElement("button"));
  document.body.append(main, lower, upper);
  const closeLower = vi.fn();
  const closeUpper = vi.fn();
  const releaseLower = containDialogFocus(lower, lower, null, closeLower);
  const releaseUpper = containDialogFocus(upper, upper, null, closeUpper);
  try {
    expect(upper.firstChild).toHaveFocus();
    fireEvent.keyDown(upper, { key: "Escape" });
    expect(closeLower).not.toHaveBeenCalled();
    expect(closeUpper).toHaveBeenCalledTimes(1);
    if (lowerFirst) releaseLower();
    else releaseUpper();
    expect(document.body.style.overflow).toBe("hidden");
    expect(main).toHaveAttribute("inert");
    if (!lowerFirst) {
      expect(lower.firstChild).toHaveFocus();
      fireEvent.keyDown(lower, { key: "Escape" });
      expect(closeLower).toHaveBeenCalledTimes(1);
    }
    releaseLower();
    releaseUpper();
    expect(main).not.toHaveAttribute("inert");
    expect(document.body.style.overflow).toBe("auto");
  } finally {
    releaseLower();
    releaseUpper();
    main.remove();
    lower.remove();
    upper.remove();
  }
});
