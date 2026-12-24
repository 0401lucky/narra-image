"use client";

/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import dynamic from "next/dynamic";
import {
  Download,
  Expand,
  ExternalLink,
  FileText,
  Loader2,
  Search,
  Share2,
  Trash2,
  X,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { sequenceDirection, WorkSequenceControls } from "./work-sequence-controls";
import styles from "./work-sequence.module.css";
import { MOTION_SPRING, MOTION_TRANSITION, motionStagger } from "@/lib/motion";

import type { SerializedWork } from "@/lib/prisma-mappers";
import { downloadImage } from "@/components/works/download-image";
import { Alert } from "@/components/ui/alert";
import { containDialogFocus } from "@/components/ui/dialog-focus";
import { getThumbUrl } from "@/lib/image-url";
import { isImageAvailable, mergeImageAvailabilityState } from "@/lib/storage/image-availability";
import { ImageUnavailable } from "@/components/ui/image-unavailable";
import {
  WorkShowcaseControls,
  WorkStatusBadge,
} from "@/components/works/work-showcase-controls";

const ImageLightbox = dynamic(
  () => import("@/components/works/image-lightbox").then((mod) => mod.ImageLightbox),
  { ssr: false },
);
const PromptModal = dynamic(
  () => import("@/components/works/prompt-modal").then((mod) => mod.PromptModal),
  { ssr: false },
);

type MyWorksBoardProps = {
  counts: {
    featured: number;
    pending: number;
    total: number;
  };
  initialItems: SerializedWork[];
  initialHasMore: boolean;
  initialCursor: string | null;
};

type LoadMoreResponse = {
  data?: {
    hasMore: boolean;
    items: SerializedWork[];
    nextCursor: string | null;
  };
  error?: string;
};

type WorkFilter = "all" | "private" | "pending" | "featured";

type SearchPage = NonNullable<LoadMoreResponse["data"]>;
type SearchResult = { key: string; page: SearchPage | null; error: string | null };
const emptySearchPage: SearchPage = { items: [], hasMore: false, nextCursor: null };

async function fetchSearchPage(keyword: string, filter: WorkFilter, cursor: string | null, signal?: AbortSignal): Promise<SearchPage> {
  const response = await fetch("/api/me/works", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ keyword, filter, cursor, limit: 24 }),
    signal,
  });
  const result = (await response.json().catch(() => ({}))) as LoadMoreResponse;
  if (!response.ok || !result.data) throw new Error(result.error || "加载作品失败，请重试");
  return result.data;
}


const filterLabels: Record<WorkFilter, string> = {
  all: "全部",
  featured: "已精选",
  pending: "待审核",
  private: "私有",
};

function formatTime(value: string) {
  return new Intl.DateTimeFormat("zh-CN", {
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    month: "numeric",
  }).format(new Date(value));
}

function getRatioLabel(size: string) {
  const match = size.match(/(\d+)\s*x\s*(\d+)/i);
  if (!match) return size;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!width || !height) return size;
  const divisor = gcd(width, height);
  return `${width / divisor}:${height / divisor}`;
}

function getAspectRatio(size: string) {
  const match = size.match(/(\d+)\s*x\s*(\d+)/i);
  if (!match) return "3 / 4";
  return `${Number(match[1])} / ${Number(match[2])}`;
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

function matchesFilter(work: SerializedWork, filter: WorkFilter) {
  if (filter === "private") return work.showcaseStatus === "PRIVATE" || work.showcaseStatus === "TAKEDOWN_PENDING";
  if (filter === "pending") return work.showcaseStatus === "PENDING";
  if (filter === "featured") return work.showcaseStatus === "FEATURED";
  return true;
}

export function MyWorksBoard({
  counts,
  initialItems,
  initialHasMore,
  initialCursor,
}: MyWorksBoardProps) {
  const router = useRouter();
  const [workList, setWorkList] = useState({ items: initialItems, receivedItems: initialItems });
  const [search, setSearch] = useState("");
  const [draftQuery, setDraftQuery] = useState("");
  const composing = useRef(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const cardButtons = useRef(new Map<string, HTMLButtonElement>());
  const browseEpoch = useRef(0);
  const loadingPage = useRef(false);
  const [clearedFilters, setClearedFilters] = useState(false);
  const [activeFilter, setActiveFilter] = useState<WorkFilter>("all");
  const keyword = search.trim();
  const queryKey = keyword || activeFilter !== "all" ? JSON.stringify([keyword, activeFilter]) : "";
  const [searchResult, setSearchResult] = useState<SearchResult | null>(null);
  const [searchRetry, setSearchRetry] = useState(0);
  const pendingKey = useRef("");
  const deletedIds = useRef(new Set<string>());
  const cleanedIds = useRef(new Set(initialItems.filter((work) => work.availability === "cleaned").map((work) => work.id)));

  useEffect(() => {
    for (const work of initialItems) if (work.availability === "cleaned") cleanedIds.current.add(work.id);
  }, [initialItems]);
  const page = queryKey ? (searchResult?.key === queryKey ? searchResult.page : null) : null;
  const searchPending = !!queryKey && searchResult?.key !== queryKey;
  const searchError = queryKey && searchResult?.key === queryKey ? searchResult.error : null;
  const items = queryKey ? page?.items ?? emptySearchPage.items : workList.items;

  useEffect(() => {
    pendingKey.current = queryKey;
    if (!queryKey) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetchSearchPage(keyword, activeFilter, null, controller.signal).then(
        (next) => {
          if (controller.signal.aborted) return;
          for (const work of next.items) if (work.availability === "cleaned") cleanedIds.current.add(work.id);
          const fresh = next.items.filter((work) => !deletedIds.current.has(work.id)).map((work) => cleanedIds.current.has(work.id) ? { ...work, availability: "cleaned" as const, url: "" } : work);
          const cleaned = new Set(cleanedIds.current);
          setWorkList((current) => ({ ...current, items: current.items.map((work) => cleaned.has(work.id) ? { ...work, availability: "cleaned", url: "" } : work) }));
          setSearchResult({ key: queryKey, page: { ...next, items: fresh }, error: null });
        },
        (error: unknown) => {
          if (!controller.signal.aborted) setSearchResult({ key: queryKey, page: null, error: error instanceof Error ? error.message : "搜索失败，请重试" });
        },
      );
    }, 200);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [queryKey, keyword, activeFilter, searchRetry]);

  if (workList.receivedItems !== initialItems) {
    const incoming = new Map(initialItems.map((work) => [work.id, work]));
    // Refresh only file presentation for already loaded IDs. Preserve local
    // paging, selection and removals; a later snapshot cannot revive a tombstone.
    const merge = (work: SerializedWork) => {
      const fresh = incoming.get(work.id);
      if (!fresh) return work;
      const availability = mergeImageAvailabilityState(work.availability, fresh.availability);
      const url = isImageAvailable(availability) ? fresh.url : "";
      return availability === work.availability && url === work.url ? work : { ...work, availability, url };
    };
    setWorkList({ receivedItems: initialItems, items: workList.items.map(merge) });
    if (searchResult?.page) setSearchResult({ ...searchResult, page: { ...searchResult.page, items: searchResult.page.items.map(merge) } });
  }
  const [baseHasMore, setHasMore] = useState(initialHasMore);
  const [baseCursor, setCursor] = useState<string | null>(initialCursor);
  const hasMore = queryKey ? !!page?.hasMore : baseHasMore;
  const cursor = queryKey ? page?.nextCursor : baseCursor;
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);

  const [selectedWorkId, setSelectedWorkId] = useState<string | null>(
    initialItems[0]?.id ?? null,
  );
  const [shareMessage, setShareMessage] = useState<string | null>(null);

  const [isMobileDetailOpen, setIsMobileDetailOpen] = useState(false);
  const detailSheet = useRef<HTMLDivElement>(null);
  const desktopDetailTitle = useRef<HTMLHeadingElement>(null);
  const detailTrigger = useRef<HTMLElement | null>(null);
  const closeDetail = useCallback(() => {
    browseEpoch.current += 1;
    setIsMobileDetailOpen(false);
  }, []);
  useEffect(() => {
    if (!isMobileDetailOpen || !detailSheet.current) return;
    return containDialogFocus(detailSheet.current, detailSheet.current.closest<HTMLElement>("[data-work-sheet-layer]") ?? detailSheet.current, () => detailTrigger.current, closeDetail, () => searchInput.current);
  }, [closeDetail, isMobileDetailOpen]);
  useEffect(() => {
    if (!isMobileDetailOpen || typeof window.matchMedia !== "function") return;
    const device = window.matchMedia("(min-width: 1280px)");
    const onChange = () => { if (device.matches) closeDetail(); };
    device.addEventListener("change", onChange);
    return () => device.removeEventListener("change", onChange);
  }, [closeDetail, isMobileDetailOpen]);

  const [zoomedWork, setZoomedWork] = useState<SerializedWork | null>(null);
  const [zoomTrigger, setZoomTrigger] = useState<HTMLElement | null>(null);
  const [promptWork, setPromptWork] = useState<SerializedWork | null>(null);
  const [deletingWork, setDeletingWork] = useState<SerializedWork | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const filterCounts: Record<WorkFilter, number> = {
    all: counts.total,
    featured: counts.featured,
    pending: counts.pending,
    private: Math.max(counts.total - counts.pending - counts.featured, 0),
  };

  const filteredItems = items.filter((work) => matchesFilter(work, activeFilter));
  const selectedWork = filteredItems.find((work) => work.id === selectedWorkId) ?? filteredItems[0] ?? null;
  const selectedIndex = selectedWork ? filteredItems.findIndex((work) => work.id === selectedWork.id) : -1;
  function updateFilter(filter: WorkFilter) {
    browseEpoch.current += 1;
    setClearedFilters(false);
    setLoadMoreError(null);
    setActiveFilter(filter);
  }
  function clearFilters() {
    browseEpoch.current += 1;
    composing.current = false;
    setDraftQuery("");
    setSearch("");
    setLoadMoreError(null);
    setActiveFilter("all");
    setClearedFilters(true);
    searchInput.current?.focus({ preventScroll: true });
  }
  function openWork(work: SerializedWork, keyboard = false) {
    browseEpoch.current += 1;
    setShareMessage(null);
    setSelectedWorkId(work.id);
    detailTrigger.current = cardButtons.current.get(work.id) ?? null;
    if (window.matchMedia?.("(max-width: 1279px)").matches) setIsMobileDetailOpen(true);
    else if (keyboard) desktopDetailTitle.current?.focus({ preventScroll: true });
  }
  function moveWork(direction: -1 | 1) {
    const target = filteredItems[selectedIndex + direction];
    if (!target && (direction !== 1 || !hasMore || loadingPage.current)) return;
    const epoch = ++browseEpoch.current;
    if (target) {
      setShareMessage(null);
      setSelectedWorkId(target.id);
    } else if (direction === 1 && hasMore && selectedWork) {
      // Fetch only when the reader asks to cross the loaded boundary.
      void handleLoadMore(epoch);
    }
  }
  function onDetailKey(event: KeyboardEvent<HTMLElement>) {
    const direction = sequenceDirection(event);
    if (!direction || !selectedWork || zoomedWork || promptWork || deletingWork) return;
    if (!(event.target instanceof HTMLElement) || !event.currentTarget.contains(event.target)) return;
    if (event.target instanceof HTMLElement && event.target.closest('[role="dialog"]') !== event.currentTarget.closest('[role="dialog"]')) return;
    event.preventDefault();
    if (!event.repeat) moveWork(direction);
  }
  function backToList() {
    browseEpoch.current += 1;
    const target = detailTrigger.current?.isConnected ? detailTrigger.current : selectedWork && cardButtons.current.get(selectedWork.id);
    const element = target || searchInput.current;
    element?.focus({ preventScroll: true });
    element?.scrollIntoView?.({ block: "nearest", behavior: "instant" });
  }
  const sequence = selectedIndex >= 0 ? (
    <WorkSequenceControls index={selectedIndex} count={filteredItems.length} more={hasMore} loading={isLoadingMore} onMove={moveWork} />
  ) : null;
  const currentZoomedWork = zoomedWork ? items.find((work) => work.id === zoomedWork.id) : null;

  function applyShowcaseUpdate(updated: SerializedWork) {
    // The refreshed first page cannot update a selected work loaded from a
    // later page. Apply the server-confirmed showcase fields to that ID only.
    const merge = (work: SerializedWork) => work.id !== updated.id || work.ownerId !== updated.ownerId ? work : {
      ...work,
      showcaseStatus: updated.showcaseStatus,
      showPromptPublic: updated.showPromptPublic,
      submittedAt: updated.submittedAt,
      featuredAt: updated.featuredAt,
      reviewNote: updated.reviewNote,
      reviewedAt: updated.reviewedAt,
      reviewedById: updated.reviewedById,
      reviewer: updated.reviewer,
    };
    setWorkList((current) => ({ ...current, items: current.items.map(merge) }));
    setSearchResult((current) => current?.page ? { ...current, page: { ...current.page, items: current.page.items.map(merge) } } : current);
  }

  async function handleLoadMore(turnEpoch?: number) {
    if (!hasMore || !cursor || loadingPage.current) return;
    loadingPage.current = true;
    const requestedKey = queryKey;
    setLoadMoreError(null);
    setIsLoadingMore(true);
    try {
      let next: SearchPage;
      if (requestedKey) {
        next = await fetchSearchPage(keyword, activeFilter, cursor);
      } else {
        const response = await fetch(`/api/me/works?cursor=${encodeURIComponent(cursor)}&limit=24`);
        const result = (await response.json().catch(() => ({}))) as LoadMoreResponse;
        if (!response.ok || !result.data) throw new Error(result.error || "加载更多失败，请稍后再试");
        next = result.data;
      }
      const append = (current: SerializedWork[]) => {
        const existing = new Set(current.map((work) => work.id));
        for (const work of next.items) if (work.availability === "cleaned") cleanedIds.current.add(work.id);
        return [...current, ...next.items.filter((work) => !existing.has(work.id) && !deletedIds.current.has(work.id)).map((work) => cleanedIds.current.has(work.id) ? { ...work, availability: "cleaned" as const, url: "" } : work)];
      };
      if (requestedKey) {
        if (pendingKey.current !== requestedKey) return;
        setSearchResult((current) => current?.key === requestedKey && current.page?.nextCursor === cursor
          ? { ...current, page: { ...next, items: append(current.page.items) } }
          : current);
      } else {
        setWorkList((current) => ({ ...current, items: append(current.items) }));
        setHasMore(next.hasMore);
        setCursor(next.nextCursor);
      }
      if (turnEpoch !== undefined && turnEpoch === browseEpoch.current && pendingKey.current === requestedKey) {
        const known = new Set(items.map((work) => work.id));
        const firstNew = next.items.find((work) => !known.has(work.id) && !deletedIds.current.has(work.id) && matchesFilter(work, activeFilter));
        if (firstNew) { setShareMessage(null); setSelectedWorkId(firstNew.id); }
      }
    } catch (err) {
      if (pendingKey.current === requestedKey) setLoadMoreError(err instanceof Error ? err.message : "加载更多失败，请稍后再试");
    } finally {
      loadingPage.current = false;
      setIsLoadingMore(false);
    }
  }

  async function handleShare(work: SerializedWork) {
    const url = new URL(`/works/${work.id}`, window.location.origin).toString();
    setShareMessage(null);

    if (navigator.share) {
      try {
        await navigator.share({
          text: "来看看这张作品",
          title: "Narra Image 作品",
          url,
        });
        return;
      } catch {
        // 取消系统分享时回落到复制链接，避免用户没有任何反馈。
      }
    }

    if (!navigator.clipboard?.writeText) {
      setShareMessage("当前浏览器不支持自动复制，请手动复制详情页地址");
      return;
    }
    await navigator.clipboard.writeText(url);
    setShareMessage("链接已复制");
  }

  async function handleConfirmDelete() {
    if (!deletingWork) return;
    const deletedId = deletingWork.id;
    const nextSelected = items.find((item) => item.id !== deletedId) ?? null;
    setDeleteError(null);
    setIsDeleting(true);
    try {
      const response = await fetch(`/api/me/works/${deletedId}`, {
        method: "DELETE",
      });
      const result = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) {
        setDeleteError(result.error || "删除失败，请稍后再试");
        return;
      }
      deletedIds.current.add(deletedId);
      setWorkList((current) => ({ ...current, items: current.items.filter((item) => item.id !== deletedId) }));
      setSearchResult((current) => current?.page ? { ...current, page: { ...current.page, items: current.page.items.filter((item) => item.id !== deletedId) } } : current);
      setSelectedWorkId((current) =>
        current === deletedId ? nextSelected?.id ?? null : current,
      );
      setDeletingWork(null);
      router.refresh();
    } finally {
      setIsDeleting(false);
    }
  }

  if (!queryKey && workList.items.length === 0 && !baseHasMore) {
    return (
      <div className="studio-card grid gap-6 p-8 text-center md:p-10">
        <div>
          <h2 className="text-xl font-semibold text-[var(--ink)]">还没有作品</h2>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-[var(--ink-soft)]">
            创作的图片会自动保存在这里，默认仅你可见。
          </p>
        </div>
        <div>
          <Link
            href="/create"
            className="inline-flex items-center gap-2 rounded-lg bg-[var(--ink)] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[var(--accent)]"
          >
            去创作台
          </Link>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="grid gap-5 xl:grid-cols-[11rem_minmax(0,1fr)_20rem]">
        <aside className="h-fit py-2 xl:sticky xl:top-24 hidden xl:block">
          <h2 className="text-sm font-semibold text-[var(--ink)]">我的作品</h2>
          <div className="mt-4 grid gap-1.5">
            {(["all", "private", "pending", "featured"] as WorkFilter[]).map(
              (filter) => (
                <button
                  key={filter}
                  type="button"
                  aria-pressed={activeFilter === filter}
                  onClick={() => updateFilter(filter)}
                  className={`flex items-center justify-between rounded-lg px-3 py-2 text-sm transition ${
                    activeFilter === filter
                      ? "bg-[#eadfce] text-[var(--ink)] shadow-sm"
                      : "text-[var(--ink-soft)] hover:bg-white/60 hover:text-[var(--ink)]"
                  }`}
                >
                  <span>{filterLabels[filter]}</span>
                  <span className="text-xs tabular-nums">
                    {filterCounts[filter]}
                  </span>
                </button>
              ),
            )}
          </div>

        </aside>

        <section className="min-w-0">
          <div className="flex flex-col gap-3 border-b border-[var(--line)] pb-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex xl:hidden overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden rounded-lg border border-[var(--line)] bg-[#f4eadc] p-1 gap-1">
              {(["all", "private", "pending", "featured"] as WorkFilter[]).map(
                (filter) => (
                  <button
                    key={filter}
                    type="button"
                    aria-pressed={activeFilter === filter}
                    onClick={() => updateFilter(filter)}
                    className={`shrink-0 rounded-md px-3 py-1.5 text-sm font-medium transition ${
                      activeFilter === filter
                        ? "bg-[#fffaf2] text-[var(--ink)] shadow-sm"
                        : "text-[var(--ink-soft)] hover:text-[var(--ink)]"
                    }`}
                  >
                    {filterLabels[filter]}
                  </button>
                ),
              )}
            </div>

            <div className="flex items-center gap-2 w-full lg:max-w-md">
              <label className="relative min-w-0 flex-1">
                <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--ink-soft)]" />
                <input
                  ref={searchInput}
                  value={draftQuery}
                  onChange={(event) => {
                    browseEpoch.current += 1;
                    setClearedFilters(false);
                    setLoadMoreError(null);
                    setDraftQuery(event.target.value);
                    if (!composing.current) setSearch(event.target.value);
                  }}
                  onCompositionStart={() => { composing.current = true; }}
                  onCompositionEnd={(event) => { composing.current = false; setSearch(event.currentTarget.value); }}
                  maxLength={512}
                  aria-label="搜索作品或提示词"
                  placeholder="搜索作品或提示词"
                  className="h-11 w-full rounded-lg border border-[var(--line)] bg-[#fffaf2]/76 pl-10 pr-4 text-sm text-[var(--ink)] outline-none transition focus:border-[var(--accent)] focus:bg-white"
                />
              </label>
            </div>
          </div>

          {(queryKey || clearedFilters) && (
            <div className={styles.queryReceipt}>
              <span role="status" aria-live="polite" aria-atomic="true">
                {searchPending ? "正在查找作品…" : searchError ? "未能应用筛选" : queryKey
                  ? `${activeFilter !== "all" ? filterLabels[activeFilter] + " · " : ""}${hasMore ? "已载入" : "找到"} ${filteredItems.length} 张`
                  : "已恢复全部作品"}
              </span>
              {queryKey && <button type="button" className="inline-flex items-center gap-1.5" onClick={clearFilters}><X aria-hidden size={14} />清除条件</button>}
            </div>
          )}
          {searchPending ? (
            <div aria-hidden className="mt-4 grid min-h-48 gap-4 sm:grid-cols-2 2xl:grid-cols-3">
              {[0, 1].map((index) => <div key={index} className="aspect-[4/3] max-h-64 rounded-lg bg-[var(--surface-strong)]/50" />)}
            </div>
          ) : searchError ? (
            <div className="grid gap-3 py-10 text-center">
              <Alert variant="error">{searchError}</Alert>
              <button type="button" onClick={() => { setSearchResult(null); setSearchRetry((value) => value + 1); }} className="mx-auto rounded-lg border border-[var(--line)] px-4 py-2 text-sm">重试</button>
            </div>
          ) : filteredItems.length > 0 ? (
            <div className="mt-4 grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
              {filteredItems.map((work, index) => (
                <motion.article
                  key={work.id}
                  data-work-id={work.id}
                  data-availability={work.availability ?? "available"}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    ...MOTION_TRANSITION.enter,
                    delay: motionStagger(index % 18, 0.018, 0.22),
                  }}
                  onClick={() => openWork(work)}
                  className={`group cursor-pointer overflow-hidden rounded-lg border bg-[var(--surface)] transition-colors ${
                    selectedWork?.id === work.id
                      ? "border-[var(--accent)]"
                      : "border-[var(--line)]"
                  }`}
                >
                  <div
                    data-image-inspector-origin
                    className="relative overflow-hidden bg-[var(--surface-strong)]"
                    style={{ aspectRatio: getAspectRatio(work.size) }}
                  >
                    <button type="button" aria-label={`查看作品：${work.prompt.slice(0, 60)}`}
                      ref={(node) => { if (node) cardButtons.current.set(work.id, node); else cardButtons.current.delete(work.id); }}
                      className="block size-full text-left"
                      onClick={(event) => { event.stopPropagation(); openWork(work, event.detail === 0); }}>
                    {isImageAvailable(work.availability) ? <img
                      src={getThumbUrl(work.url, 640)}
                      alt="作品预览"
                      loading="lazy"
                      decoding="async"
                      className="size-full object-cover transition duration-500 motion-safe:group-hover:scale-[1.02]"
                    /> : <ImageUnavailable availability={work.availability} className="size-full" />}
                    </button>
                    <div className="absolute left-3 top-3">
                      <WorkStatusBadge status={work.showcaseStatus} />
                    </div>
                    <div className="absolute right-3 top-3 flex gap-1.5">
                      <button
                        type="button"
                        disabled={!isImageAvailable(work.availability)}
                        onClick={(event) => {
                          event.stopPropagation();
                          setZoomTrigger(event.currentTarget);
                          setZoomedWork(work);
                        }}
                        className="grid size-11 place-items-center rounded-full bg-black/55 text-white backdrop-blur-md transition hover:bg-black/65"
                        aria-label="放大预览"
                      >
                        <Expand className="size-4" />
                      </button>
                      <button
                        type="button"
                        disabled={!isImageAvailable(work.availability)}
                        onClick={(event) => {
                          event.stopPropagation();
                          void downloadImage(work.url);
                        }}
                        className="grid size-11 place-items-center rounded-full bg-black/55 text-white backdrop-blur-md transition hover:bg-black/65"
                        aria-label="下载作品"
                      >
                        <Download className="size-4" />
                      </button>
                    </div>
                  </div>

                  <div className="grid gap-2 px-3 pb-3 pt-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs text-[var(--ink-soft)]">
                          {formatTime(work.createdAt)} · {getRatioLabel(work.size)}
                        </p>
                        <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-[var(--ink)]">
                          {work.prompt}
                        </p>
                      </div>
                    </div>
                  </div>
                </motion.article>
              ))}
            </div>
          ) : (
            <div className="mt-4 rounded-xl border border-dashed border-[var(--line)] bg-white/45 px-5 py-12 text-center text-sm text-[var(--ink-soft)]">
              没有匹配的作品。换个关键词试试？
            </div>
          )}

          {isLoadingMore &&
            Array.from({ length: 4 }).map((_, index) => (
              <div
                key={`skeleton_${index}`}
                className="mt-4 h-72 animate-pulse rounded-xl bg-[var(--surface-strong)]/60"
                aria-hidden
              />
            ))}

          {hasMore ? (
            <div className="mt-6 flex flex-col items-center gap-3">
              {loadMoreError ? (
                <Alert variant="error" className="rounded-full px-4 py-2 text-xs">
                  {loadMoreError}
                </Alert>
              ) : null}
              <button
                type="button"
                onClick={() => void handleLoadMore()}
                disabled={isLoadingMore}
                className="inline-flex items-center gap-2 rounded-lg bg-[var(--ink)] px-6 py-3 text-sm font-semibold text-white shadow-md transition hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isLoadingMore ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    加载中
                  </>
                ) : loadMoreError ? (
                  "重试"
                ) : (
                  "加载更多"
                )}
              </button>
            </div>
          ) : items.length >= 24 ? (
            <div className="mt-6 text-center text-xs text-[var(--ink-soft)]/70">
              没有更多作品了
            </div>
          ) : null}
        </section>

        <aside onKeyDown={onDetailKey} aria-label="作品校阅" className="h-fit border-l border-[var(--line)] pl-5 py-2 xl:sticky xl:top-24 xl:max-h-[calc(100vh-7rem)] xl:overflow-y-auto hidden xl:block">
          {selectedWork ? (
            <div className="grid gap-4">
              <div className="flex items-center justify-between gap-3">
                <h2 ref={desktopDetailTitle} tabIndex={-1} className="text-base font-semibold text-[var(--ink)]">
                  作品详情
                </h2>
                {sequence}
              </div>
              {loadMoreError && <p role="alert" className="text-sm text-[var(--ink-soft)]">{loadMoreError}</p>}

              <button
                type="button"
                disabled={!isImageAvailable(selectedWork.availability)}
                onClick={(event) => { setZoomTrigger(event.currentTarget); setZoomedWork(selectedWork); }}
                className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--surface-strong)]"
              >
                {isImageAvailable(selectedWork.availability) ? <img
                  key={selectedWork.id}
                  src={getThumbUrl(selectedWork.url, 1080)}
                  alt="选中作品预览"
                  className={`${styles.preview} max-h-[28rem] w-full object-contain`}
                /> : <ImageUnavailable availability={selectedWork.availability} />}
              </button>

              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="line-clamp-2 text-lg font-semibold text-[var(--ink)]">
                      {selectedWork.prompt}
                    </h3>
                    <p className="mt-1 text-xs text-[var(--ink-soft)]">
                      创建于 {formatTime(selectedWork.createdAt)}
                    </p>
                  </div>
                  <WorkStatusBadge status={selectedWork.showcaseStatus} />
                </div>

                <dl className="mt-4 grid gap-3 text-sm">
                  <div className="flex justify-between gap-3 border-b border-[var(--line)] pb-2">
                    <dt className="text-[var(--ink-soft)]">模型</dt>
                    <dd className="font-medium text-[var(--ink)]">
                      {selectedWork.model}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3 border-b border-[var(--line)] pb-2">
                    <dt className="text-[var(--ink-soft)]">尺寸</dt>
                    <dd className="font-medium text-[var(--ink)]">
                      {selectedWork.size} ({getRatioLabel(selectedWork.size)})
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3 border-b border-[var(--line)] pb-2">
                    <dt className="text-[var(--ink-soft)]">公开范围</dt>
                    <dd className="font-medium text-[var(--ink)]">
                      {selectedWork.showcaseStatus === "FEATURED"
                        ? "首页精选"
                        : "仅自己可见"}
                    </dd>
                  </div>
                </dl>
              </div>

              <button type="button" onClick={backToList} className="min-h-11 justify-self-start text-sm text-[var(--ink-soft)] underline-offset-4 hover:underline">返回作品列表</button>
              <div className="border-y border-[var(--line)] py-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[var(--ink)]">
                    提示词
                  </span>
                  <button
                    type="button"
                    onClick={() => setPromptWork(selectedWork)}
                    className="text-xs font-medium text-[var(--accent)]"
                  >
                    查看完整
                  </button>
                </div>
                <p className="line-clamp-4 text-sm leading-relaxed text-[var(--ink-soft)]">
                  {selectedWork.prompt}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!isImageAvailable(selectedWork.availability)}
                  onClick={() => void downloadImage(selectedWork.url)}
                  className="inline-flex items-center justify-center gap-2 rounded-lg border border-[var(--line)] bg-white/60 px-4 py-2.5 text-sm font-semibold text-[var(--ink)] transition hover:border-[var(--accent)]"
                >
                  <Download className="size-4" />
                  下载
                </button>
                <button
                  type="button"
                  onClick={() => void handleShare(selectedWork)}
                  className="inline-flex items-center justify-center gap-2 rounded-lg border border-[var(--line)] bg-white/60 px-4 py-2.5 text-sm font-semibold text-[var(--ink)] transition hover:border-[var(--accent)]"
                >
                  <Share2 className="size-4" />
                  分享
                </button>
                <button
                  type="button"
                  onClick={() => setPromptWork(selectedWork)}
                  className="inline-flex items-center justify-center gap-2 rounded-lg border border-[var(--line)] bg-white/60 px-4 py-2.5 text-sm font-semibold text-[var(--ink)] transition hover:border-[var(--accent)]"
                >
                  <FileText className="size-4" />
                  提示词
                </button>
                <Link
                  href={`/works/${selectedWork.id}`}
                  className="inline-flex items-center justify-center gap-2 rounded-lg border border-[var(--line)] bg-white/60 px-4 py-2.5 text-sm font-semibold text-[var(--ink)] transition hover:border-[var(--accent)]"
                >
                  <ExternalLink className="size-4" />
                  详情
                </Link>
              </div>

              {shareMessage ? (
                <p className="text-xs text-[var(--ink-soft)]">{shareMessage}</p>
              ) : null}

              <WorkShowcaseControls work={selectedWork} onWorkUpdated={applyShowcaseUpdate} />

              <button
                type="button"
                onClick={() => {
                  setDeleteError(null);
                  setDeletingWork(selectedWork);
                }}
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-rose-200 bg-rose-50/60 px-4 py-2.5 text-sm font-semibold text-rose-600 transition hover:border-rose-400"
              >
                <Trash2 className="size-4" />
                删除
              </button>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-[var(--line)] p-8 text-center text-sm text-[var(--ink-soft)]">
              选择一张作品查看详情。
            </div>
          )}
        </aside>
      </div>

      {currentZoomedWork && isImageAvailable(currentZoomedWork.availability) ? (
        <ImageLightbox src={currentZoomedWork.url} returnFocus={zoomTrigger ?? undefined} onClose={() => setZoomedWork(null)}>
          <button
            type="button"
            onClick={() => void downloadImage(currentZoomedWork.url)}
            className="rounded-full bg-white/20 px-5 py-3 text-sm font-medium text-white backdrop-blur-md transition hover:bg-[var(--accent)]"
          >
            下载这张图
          </button>
        </ImageLightbox>
      ) : null}

      {promptWork ? (
        <PromptModal
          prompt={promptWork.prompt}
          negativePrompt={promptWork.negativePrompt}
          onClose={() => setPromptWork(null)}
        />
      ) : null}

      {deletingWork ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!isDeleting) setDeletingWork(null);
          }}
        >
          <div
            className="studio-card w-full max-w-md p-6"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 className="text-lg font-semibold text-[var(--ink)]">删除作品</h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ink-soft)]">
              删除后这张图片将不再出现在你的作品列表中，且无法恢复。是否继续？
            </p>
            {deleteError ? (
              <div className="mt-3">
                <Alert variant="error">{deleteError}</Alert>
              </div>
            ) : null}
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeletingWork(null)}
                className="rounded-lg border border-[var(--line)] px-4 py-2 text-sm text-[var(--ink-soft)] disabled:opacity-60"
              >
                取消
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-rose-700 disabled:opacity-60"
              >
                {isDeleting ? <Loader2 className="size-4 animate-spin" /> : null}
                {isDeleting ? "删除中" : "确认删除"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Mobile Detail Bottom Sheet */}
      <AnimatePresence>
        {isMobileDetailOpen && selectedWork && (
          <div data-work-sheet-layer>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={closeDetail}
              className="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs xl:hidden"
            />
            <motion.div
              ref={detailSheet}
              onKeyDown={onDetailKey}
              role="dialog"
              aria-modal="true"
              aria-label="作品详情"
              tabIndex={-1}
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={MOTION_SPRING.sheet}
              className="fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] rounded-t-[2rem] bg-[#fffaf2]/96 border-t border-[var(--line)] shadow-[0_-10px_35px_rgba(94,58,33,0.15)] overflow-y-auto pb-8 backdrop-blur-md xl:hidden"
            >
              <div className="sticky top-0 bg-[#fffaf2]/96 backdrop-blur-md pt-3 pb-1 px-6 border-b border-[var(--line)]/50 z-10">
                <div className="flex justify-center mb-2">
                  <div className="w-12 h-1.5 rounded-full bg-[var(--line)]" />
                </div>
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold text-[var(--ink)]">作品详情</h3>
                  <button
                    type="button"
                    onClick={closeDetail}
                    className="order-last min-h-11 rounded-full bg-white/60 px-3 text-xs font-semibold text-[var(--ink-soft)] hover:bg-white border border-[var(--line)] transition"
                  >
                    关闭
                  </button>
                  {sequence}
                </div>
              </div>

              <div className="p-6 grid gap-5">
                {loadMoreError && <p role="alert" className="text-sm text-[var(--ink-soft)]">{loadMoreError}</p>}
                <button
                  type="button"
                  disabled={!isImageAvailable(selectedWork.availability)}
                  onClick={(event) => { setZoomTrigger(event.currentTarget); setZoomedWork(selectedWork); }}
                  className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--surface-strong)] shadow-sm"
                >
                  {isImageAvailable(selectedWork.availability) ? <img
                    key={selectedWork.id}
                    src={getThumbUrl(selectedWork.url, 1080)}
                    alt="选中作品预览"
                    className={`${styles.preview} max-h-[50vh] w-full object-contain mx-auto`}
                  /> : <ImageUnavailable availability={selectedWork.availability} />}
                </button>

                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h4 className="line-clamp-2 text-lg font-semibold text-[var(--ink)]">
                        {selectedWork.prompt}
                      </h4>
                      <p className="mt-1 text-xs text-[var(--ink-soft)]">
                        创建于 {formatTime(selectedWork.createdAt)}
                      </p>
                    </div>
                    <div className="shrink-0">
                      <WorkStatusBadge status={selectedWork.showcaseStatus} />
                    </div>
                  </div>

                  <dl className="mt-4 grid gap-3 text-sm">
                    <div className="flex justify-between gap-3 border-b border-[var(--line)] pb-2">
                      <dt className="text-[var(--ink-soft)]">模型</dt>
                      <dd className="font-medium text-[var(--ink)]">
                        {selectedWork.model}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3 border-b border-[var(--line)] pb-2">
                      <dt className="text-[var(--ink-soft)]">尺寸</dt>
                      <dd className="font-medium text-[var(--ink)]">
                        {selectedWork.size} ({getRatioLabel(selectedWork.size)})
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3 border-b border-[var(--line)] pb-2">
                      <dt className="text-[var(--ink-soft)]">公开范围</dt>
                      <dd className="font-medium text-[var(--ink)]">
                        {selectedWork.showcaseStatus === "FEATURED"
                          ? "首页精选"
                          : "仅自己可见"}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="border-y border-[var(--line)] py-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[var(--ink)]">
                      提示词
                    </span>
                    <button
                      type="button"
                      onClick={() => setPromptWork(selectedWork)}
                      className="text-xs font-medium text-[var(--accent)]"
                    >
                      查看完整
                    </button>
                  </div>
                  <p className="line-clamp-4 text-sm leading-relaxed text-[var(--ink-soft)]">
                    {selectedWork.prompt}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={!isImageAvailable(selectedWork.availability)}
                    onClick={() => void downloadImage(selectedWork.url)}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-[var(--line)] bg-white/60 px-4 py-2.5 text-sm font-semibold text-[var(--ink)] transition hover:border-[var(--accent)]"
                  >
                    <Download className="size-4" />
                    下载
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleShare(selectedWork)}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-[var(--line)] bg-white/60 px-4 py-2.5 text-sm font-semibold text-[var(--ink)] transition hover:border-[var(--accent)]"
                  >
                    <Share2 className="size-4" />
                    分享
                  </button>
                  <button
                    type="button"
                    onClick={() => setPromptWork(selectedWork)}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-[var(--line)] bg-white/60 px-4 py-2.5 text-sm font-semibold text-[var(--ink)] transition hover:border-[var(--accent)]"
                  >
                    <FileText className="size-4" />
                    提示词
                  </button>
                  <Link
                    href={`/works/${selectedWork.id}`}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-[var(--line)] bg-white/60 px-4 py-2.5 text-sm font-semibold text-[var(--ink)] transition hover:border-[var(--accent)]"
                  >
                    <ExternalLink className="size-4" />
                    详情
                  </Link>
                </div>

                {shareMessage ? (
                  <p className="text-xs text-[var(--ink-soft)] text-center">{shareMessage}</p>
                ) : null}

                <WorkShowcaseControls work={selectedWork} onWorkUpdated={applyShowcaseUpdate} />

                <button
                  type="button"
                  onClick={() => {
                    setDeleteError(null);
                    setDeletingWork(selectedWork);
                    setIsMobileDetailOpen(false);
                  }}
                  className="inline-flex items-center justify-center gap-2 rounded-lg border border-rose-200 bg-rose-50/60 px-4 py-2.5 text-sm font-semibold text-rose-600 transition hover:border-rose-400 font-medium"
                >
                  <Trash2 className="size-4" />
                  删除作品
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

    </>
  );
}
