import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ currentUser: vi.fn(), findMany: vi.fn(), queryRaw: vi.fn() }));
vi.mock("next/cache", () => ({
  unstable_cache: <T extends (...args: never[]) => unknown>(callback: T) => callback,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/db", () => ({ db: { $queryRaw: mocks.queryRaw, generationImage: { findMany: mocks.findMany } } }));
vi.mock("@/lib/server/featured-viewer", () => ({ getFeaturedViewer: mocks.currentUser }));
vi.mock("@/components/marketing/site-header", () => ({ SiteHeader: () => null }));

import FeaturedPage, { dynamic } from "@/app/featured/page";
import { GALLERY_MESSAGES } from "@/components/marketing/homepage/gallery-constants";

import { galleryCursor, galleryPage, galleryWorks, jsonResponse } from "./helpers/gallery-fixtures";
import { createPrivacyUser, createPrivacyWork, workPrivacySentinels } from "./helpers/work-privacy-fixtures";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
  mocks.currentUser.mockResolvedValue(null);
  mocks.findMany.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function load(cursor?: string | string[]) {
  return FeaturedPage({ searchParams: Promise.resolve({ cursor }) });
}

it("serves every public page after row 72 without accumulating DOM, duplicates, or hidden fields", async () => {
  expect(dynamic).toBe("force-dynamic");
  // All rows have the same timestamp; the ID tie-breaker is required at every boundary.
  const works = Array.from({ length: 83 }, (_, index) => createPrivacyWork({
    id: `work-${String(83 - index).padStart(3, "0")}`, showPromptPublic: false,
  }));
  mocks.queryRaw.mockResolvedValue(works.map(({ id, url }) => ({ id, kind: "image", media: { url } })));
  mocks.findMany.mockImplementation(({ where, take }) => {
    const after = where.OR?.[1]?.id.lt;
    return works.filter((work) => !after || work.id < after).slice(0, take);
  });
  const rendered = render(await load());
  const seen: string[] = [];
  for (let page = 0; page < 6; page++) {
    const query = mocks.findMany.mock.calls[page][0];
    expect(query.take).toBe(17);
    expect(query.where.showcaseStatus).toBe("FEATURED");
    expect(query.select.likes).toBeUndefined();
    expect(query.orderBy).toEqual([{ featuredAt: "desc" }, { id: "desc" }]);
    const cards = screen.getAllByRole("article");
    expect(cards).toHaveLength(page === 5 ? 3 : 16);
    seen.push(...cards.map((card) => card.dataset.workId ?? ""));
    expect(rendered.container.innerHTML).not.toContain(workPrivacySentinels.authorEmail);
    expect(rendered.container.innerHTML).not.toContain(workPrivacySentinels.prompt.split("\n")[0]);
    const next = screen.queryByRole("link", { name: "下一页" });
    if (page === 5) {
      expect(next).not.toBeInTheDocument();
      expect(screen.getByText(/本次精选已浏览完/)).toBeInTheDocument();
      break;
    }
    const url = new URL(next!.getAttribute("href")!, "https://unit.invalid");
    expect(url.pathname).toBe("/featured");
    expect(url.searchParams.get("cursor")).toBeTruthy();
    rendered.rerender(await load(url.searchParams.get("cursor")!));
    expect(screen.getByRole("link", { name: "返回第一页" })).toHaveAttribute("href", "/featured");
  }
  expect(seen).toEqual(works.map((item) => item.id));
  expect(fetch).not.toHaveBeenCalled();
});

it("does not treat an expired, empty page as a globally empty gallery", async () => {
  mocks.currentUser.mockResolvedValue(createPrivacyUser("viewer"));
  const rendered = render(await load());
  expect(screen.getByText(/精选作品还在筹备中/)).toBeInTheDocument();
  rendered.rerender(await load(galleryCursor(1)));
  expect(mocks.findMany.mock.calls[1][0].select.likes.where).toEqual({ userId: "viewer" });
  expect(screen.getByRole("status")).toHaveTextContent(GALLERY_MESSAGES.expiredPage);
  expect(screen.getByRole("link", { name: "返回第一页" })).toHaveAttribute("href", "/featured");
  expect(screen.queryByRole("link", { name: "下一页" })).not.toBeInTheDocument();
});

it.each([
  { cursor: "" },
  { cursor: "not a cursor" },
  { cursor: "wrong" },
  { cursor: [galleryCursor(1), galleryCursor(2)] },
  { cursor: Buffer.from(JSON.stringify({ featuredAt: "bad", id: "x" })).toString("base64url") },
  { cursor: Buffer.from(JSON.stringify({ featuredAt: new Date().toISOString(), id: "" })).toString("base64url") },
])("rejects malformed cursor $cursor without querying page one", async ({ cursor }) => {
  render(await load(cursor));
  expect(mocks.findMany).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent("这个精选分页链接无效");
  expect(screen.getByRole("link", { name: "返回第一页" })).toHaveAttribute("href", "/featured");
  expect(screen.queryByRole("button", { name: "重新加载" })).not.toBeInTheDocument();
});

it("reports an initial database failure and retries only the requested page", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.findMany.mockRejectedValueOnce(new Error("synthetic unavailable"));
  vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(galleryPage(galleryWorks(17), galleryCursor(2))));
  render(await load(galleryCursor(1)));
  expect(screen.getByRole("alert")).toHaveTextContent(GALLERY_MESSAGES.bootstrapError);
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
  await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(16));
  expect(vi.mocked(fetch).mock.calls[0][0]).toBe(`/api/works/featured?cursor=${galleryCursor(1)}&limit=16`);
  expect(screen.getByRole("link", { name: "下一页" })).toHaveAttribute("href", `/featured?cursor=${galleryCursor(2)}`);
});
