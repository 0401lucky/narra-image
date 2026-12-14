import { act, cleanup, renderHook } from "@testing-library/react";
import { StrictMode, startTransition } from "react";

import { useFeaturedGallery } from "@/components/marketing/homepage/hooks/use-featured-gallery";
import { GALLERY_MESSAGES, GALLERY_REQUEST_TIMEOUT_MS } from "@/components/marketing/homepage/gallery-constants";

import { createGalleryWork, deferred, galleryCursor, galleryPage, galleryWorks, jsonResponse } from "./helpers/gallery-fixtures";

beforeEach(() => { vi.stubGlobal("fetch", vi.fn()); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function renderGallery() {
  return renderHook(() => useFeaturedGallery({ works: galleryWorks(17), initialError: true, currentCursor: galleryCursor(1) }));
}

describe("featured page command", () => {
  it("coalesces same-tick retries and de-duplicates the current page without appending stale works", async () => {
    const pending = deferred<ReturnType<typeof jsonResponse>>();
    vi.mocked(fetch).mockReturnValue(pending.promise);
    const { result } = renderGallery();
    let first!: Promise<void>;
    act(() => {
      first = result.current.retry();
      void result.current.retry();
      void result.current.retry();
    });
    expect(result.current.isLoading).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve(jsonResponse(galleryPage([createGalleryWork("work_17"), ...galleryWorks(17, 2)])));
      await first;
    });
    expect(result.current.items.map((work) => work.id)).toEqual(["work_17", "work_18"]);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.hasMore).toBe(false);
  });

  it("publishes the new cursor before unlocking even in a deferred transition, with no second request", async () => {
    const first = deferred<ReturnType<typeof jsonResponse>>();
    vi.mocked(fetch).mockReturnValueOnce(first.promise);
    const { result } = renderGallery();
    const retry = result.current.retry;
    await act(async () => {
      let firstCommand!: Promise<void>;
      startTransition(() => { firstCommand = retry(); });
      first.resolve(jsonResponse(galleryPage(galleryWorks(17), galleryCursor(2))));
      await firstCommand;
      await retry();
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result.current.items).toHaveLength(16);
    expect(result.current.nextCursor).toBe(galleryCursor(2));
  });

  it.each([["preview", 8], ["collection", 16]] as const)("bounds the %s bootstrap and retry at %s", async (variant, limit) => {
    const { result } = renderHook(() => useFeaturedGallery({
      works: [createGalleryWork("work_1"), ...galleryWorks(1, 90)], initialError: true, variant,
    }));
    expect(result.current.items).toHaveLength(limit);
    expect(result.current.items.at(-1)?.id).toBe(`work_${limit}`);
    expect(new Set(result.current.items.map((work) => work.id)).size).toBe(limit);
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonResponse(galleryPage(galleryWorks(1, limit + 1), galleryCursor(1))))
      .mockResolvedValueOnce(jsonResponse(galleryPage(galleryWorks(1, limit), galleryCursor(1))));
    await act(async () => result.current.retry());
    expect(result.current.error).toBe(GALLERY_MESSAGES.pageFormatError);
    expect(result.current.items).toHaveLength(limit);
    await act(async () => result.current.retry());
    expect(result.current.items).toHaveLength(limit);
    expect(result.current.error).toBeNull();
    expect(result.current.hasMore).toBe(true);
    expect(result.current.nextCursor).toBe(galleryCursor(1));
    await act(async () => { await result.current.retry(); await result.current.retry(); });
    expect(fetch).toHaveBeenCalledTimes(2);
    for (const [url] of vi.mocked(fetch).mock.calls) expect(url).toBe(`/api/works/featured?limit=${limit}`);
  });

  it("replaces the current public page and its navigation on authoritative refresh", () => {
    const { result, rerender } = renderHook((options) => useFeaturedGallery(options), {
      initialProps: { works: galleryWorks(1), initialHasMore: true, initialNextCursor: galleryCursor(1) },
    });
    rerender({ works: galleryWorks(200), initialHasMore: false, initialNextCursor: galleryCursor(99) });
    expect(result.current.items[0].id).toBe("work_200");
    expect(result.current.items).toHaveLength(16);
    expect(result.current.nextCursor).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refreshes migrated media and prompt permission without resetting on a cloned page", () => {
    const first = createGalleryWork("work_1", { availability: "available" });
    const second = createGalleryWork("work_2", { availability: "available" });
    const publicUrl = `https://app.history.invalid/media/images/${"a".repeat(64)}`;
    const { result, rerender } = renderHook((options) => useFeaturedGallery(options), {
      initialProps: { works: [first, second], initialHasMore: true, initialNextCursor: galleryCursor(2) },
    });
    const incoming = { ...first, image: publicUrl, prompt: "作者未公开提示词", showPromptPublic: false, likeCount: 99 };
    rerender({ works: [incoming], initialHasMore: false, initialNextCursor: galleryCursor(99) });
    expect(result.current.items).toEqual([incoming]);
    expect(result.current.nextCursor).toBeNull();
    expect(result.current.hasMore).toBe(false);
    const settledItems = result.current.items;
    rerender({ works: [{ ...incoming }], initialHasMore: false, initialNextCursor: galleryCursor(99) });
    expect(result.current.items).toBe(settledItems);
  });

  it("keeps refreshed media when an in-flight retry completes and does not revive a cleaned image", async () => {
    const first = createGalleryWork("work_1", { availability: "available" });
    const pending = deferred<ReturnType<typeof jsonResponse>>();
    vi.mocked(fetch).mockReturnValue(pending.promise);
    const { result, rerender } = renderHook((works) => useFeaturedGallery({ works, initialError: true }), {
      initialProps: [first],
    });
    let loading!: Promise<void>;
    act(() => { loading = result.current.retry(); });
    rerender([{ ...first, availability: "cleaned", image: "" }]);
    await act(async () => {
      pending.resolve(jsonResponse(galleryPage([first, createGalleryWork("work_2")])));
      await loading;
    });
    expect(result.current.items[0]).toMatchObject({ id: first.id, availability: "cleaned", image: "" });
    rerender([first]);
    expect(result.current.items[0]).toMatchObject({ availability: "cleaned", image: "" });
    expect(result.current.items).toHaveLength(1);
    expect(vi.mocked(fetch).mock.calls[0][1]?.signal?.aborted).toBe(true);
    rerender([]);
    expect(result.current.items).toHaveLength(0);
    expect(result.current.nextCursor).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("never automatically starts a page when the server supplied a next cursor", async () => {
    const { result } = renderHook(() => useFeaturedGallery({ works: galleryWorks(1), initialHasMore: true, initialNextCursor: galleryCursor(1) }));
    await act(async () => { for (let i = 0; i < 20; i++) await result.current.retry(); });
    expect(result.current.items).toHaveLength(16);
    expect(result.current.nextCursor).toBe(galleryCursor(1));
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["missing envelope", null],
    ["missing items", { hasMore: false, nextCursor: null }],
    ["bad item", galleryPage([{ id: "bad" }] as never[])],
    ["bad boolean", { ...galleryPage(), hasMore: "false" }],
    ["missing cursor", { hasMore: true, items: galleryWorks(17) }],
    ["blank cursor", { hasMore: true, items: galleryWorks(17), nextCursor: "" }],
    ["malformed cursor", galleryPage(galleryWorks(17), "bad cursor/#")],
    ["inconsistent cursor", { ...galleryPage(), nextCursor: galleryCursor(2) }],
    ["oversized page", galleryPage(galleryWorks(17, 17))],
    ["non-advancing cursor", galleryPage(galleryWorks(17), galleryCursor(1))],
  ])("preserves loaded items and the retry cursor for %s", async (_label, payload) => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(payload)).mockResolvedValueOnce(jsonResponse(galleryPage(galleryWorks(17))));
    const { result } = renderGallery();
    await act(async () => result.current.retry());
    expect(result.current.items).toHaveLength(16);
    expect(result.current.error).toBeTruthy();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.nextCursor).toBeNull();
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe(`/api/works/featured?cursor=${galleryCursor(1)}&limit=16`);
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async () => result.current.retry());
    expect(result.current.error).toBeNull();
    expect(result.current.items).toHaveLength(16);
    expect(vi.mocked(fetch).mock.calls[1][0]).toBe(vi.mocked(fetch).mock.calls[0][0]);
  });

  it("rejects a server cursor pointing back to the current page and permits an explicit retry", async () => {
    const { result } = renderHook(() => useFeaturedGallery({ works: galleryWorks(17), initialHasMore: true, initialNextCursor: galleryCursor(1), currentCursor: galleryCursor(1) }));
    expect(result.current.error).toBe(GALLERY_MESSAGES.cursorError);
    expect(result.current.nextCursor).toBeNull();
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(galleryPage(galleryWorks(17), galleryCursor(2))));
    await act(async () => result.current.retry());
    expect(result.current.items).toHaveLength(16);
    expect(result.current.error).toBeNull();
    expect(result.current.nextCursor).toBe(galleryCursor(2));
  });

  it.each(["http", "network", "json"])("releases the lock after %s failure and retries exactly that page", async (kind) => {
    if (kind === "http") vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(null, 503));
    if (kind === "network") vi.mocked(fetch).mockRejectedValueOnce(new TypeError("offline"));
    if (kind === "json") {
      const response = jsonResponse(null);
      response.json.mockRejectedValueOnce(new SyntaxError("bad json"));
      vi.mocked(fetch).mockResolvedValueOnce(response);
    }
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(galleryPage(galleryWorks(17))));
    const { result } = renderGallery();
    await act(async () => result.current.retry());
    expect(result.current.error).toBeTruthy();
    expect(result.current.items).toHaveLength(16);
    await act(async () => result.current.retry());
    expect(result.current.error).toBeNull();
    expect(result.current.items).toHaveLength(16);
  });

  it.each(["fetch", "json"])("bounds stalled %s, ignores late old data, and permits retry", async (stage) => {
    vi.useFakeTimers();
    const late = deferred<unknown>();
    const lateResponse = jsonResponse(galleryPage([createGalleryWork("late")], galleryCursor(9)));
    if (stage === "fetch") vi.mocked(fetch).mockReturnValueOnce(late.promise as Promise<Response>);
    else vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(late.promise));
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(galleryPage(galleryWorks(17))));
    const { result } = renderGallery();
    let command!: Promise<void>;
    await act(async () => { command = result.current.retry(); await Promise.resolve(); });
    const signal = vi.mocked(fetch).mock.calls[0][1]?.signal;
    await act(async () => { await vi.advanceTimersByTimeAsync(GALLERY_REQUEST_TIMEOUT_MS); await command; });
    expect(signal?.aborted).toBe(true);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBe(GALLERY_MESSAGES.pageTimeout);
    await act(async () => result.current.retry());
    expect(result.current.items).toHaveLength(16);
    await act(async () => { late.resolve(stage === "fetch" ? lateResponse : galleryPage([createGalleryWork("late")])); await late.promise; });
    expect(result.current.items.some((work) => work.id === "late")).toBe(false);
    expect(result.current.error).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["fetch", "json"])("unmount settles ignored-abort %s without publishing into a new viewer", async (stage) => {
    vi.useFakeTimers();
    const pending = deferred<unknown>();
    if (stage === "fetch") vi.mocked(fetch).mockReturnValueOnce(pending.promise as Promise<Response>);
    else vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(pending.promise));
    const old = renderGallery();
    let request!: Promise<void>;
    await act(async () => { request = old.result.current.retry(); await Promise.resolve(); });
    const signal = vi.mocked(fetch).mock.calls[0][1]?.signal;
    old.unmount();
    await act(async () => request);
    expect(signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    const fresh = renderHook(() => useFeaturedGallery({ works: [createGalleryWork("new-viewer")] }));
    await act(async () => { pending.resolve(stage === "fetch" ? jsonResponse(galleryPage()) : galleryPage()); await pending.promise; });
    expect(fresh.result.current.items.map((work) => work.id)).toEqual(["new-viewer"]);
  });

  it("supports a fresh first-page retry and an empty successful result in Strict Mode", async () => {
    vi.mocked(fetch).mockResolvedValue(jsonResponse(galleryPage([])));
    const { result } = renderHook(() => useFeaturedGallery({ works: [], initialError: true }), { wrapper: StrictMode });
    expect(fetch).not.toHaveBeenCalled();
    await act(async () => result.current.retry());
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("/api/works/featured?limit=16");
    expect(result.current.items).toEqual([]);
    expect(result.current.error).toBeNull();
    expect(result.current.hasMore).toBe(false);
    expect(result.current.nextCursor).toBeNull();
  });
});
