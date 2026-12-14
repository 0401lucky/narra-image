"use client";

// 页面切换走带游标的真实链接，viewer / cursor 改变时由父级 key 重挂载。
// 这里只保留当前一页，并处理服务端首读失败后的显式重试；滚动和可见性不会拉取作品。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { SerializedFeaturedWork } from "@/lib/prisma-mappers";
import { mergeImageAvailabilityState } from "@/lib/storage/image-availability";
import { featuredCursorResponseSchema, featuredPageResponseSchema } from "@/lib/validators";

import { GALLERY_MESSAGES, GALLERY_PAGE_SIZE, HOME_GALLERY_LIMIT } from "../gallery-constants";
import { GalleryRequestError, requestGalleryJson } from "../gallery-request";

export type FeaturedPageOptions = {
  variant?: "preview" | "collection";
  works: SerializedFeaturedWork[];
  initialHasMore?: boolean;
  initialNextCursor?: string | null;
  initialError?: boolean;
  currentCursor?: string | null;
};

type GallerySnapshot = {
  items: SerializedFeaturedWork[];
  hasMore: boolean;
  nextCursor: string | null;
  isLoading: boolean;
  error: string | null;
};

type UseFeaturedGalleryResult = GallerySnapshot & {
  retry: () => Promise<void>;
};

type GallerySession = { source: GallerySnapshot; view: GallerySnapshot };

// RSC 刷新需要撤下移除的卡片和已收回的提示词；没有新数据时不能因新数组引用覆盖重试结果。
function samePage(previous: GallerySnapshot, incoming: GallerySnapshot) {
  if (previous === incoming) return true;
  if (previous.hasMore !== incoming.hasMore || previous.nextCursor !== incoming.nextCursor
    || previous.error !== incoming.error || previous.items.length !== incoming.items.length) return false;
  return previous.items.every((work, index) => {
    const next = incoming.items[index];
    if (work === next) return true;
    const keys = Object.keys(work) as Array<keyof SerializedFeaturedWork>;
    return keys.length === Object.keys(next).length && keys.every((key) => work[key] === next[key]);
  });
}

// 只有同 ID 的清理事实不可逆，其他内容以新公开投影为准。点赞仍归 GalleryCard 按 ID 管理。
function refreshPage(previous: GallerySnapshot, incoming: GallerySnapshot): GallerySnapshot {
  const availability = new Map(previous.items.map((work) => [work.id, work.availability]));
  return {
    ...incoming,
    items: incoming.items.map((work) => {
      const state = mergeImageAvailabilityState(availability.get(work.id), work.availability);
      return state === "cleaned" || state === "unavailable" ? { ...work, availability: state, image: "" } : work;
    }),
  };
}

function pageSnapshot(
  works: SerializedFeaturedWork[], limit: number, hasMore: boolean, nextCursor: string | null,
  currentCursor: string | null,
): GallerySnapshot {
  const unique = new Map<string, SerializedFeaturedWork>();
  for (const work of works) {
    if (!unique.has(work.id)) unique.set(work.id, work);
  }
  const invalidCursor = hasMore && (
    !featuredCursorResponseSchema.safeParse(nextCursor).success || nextCursor === currentCursor
  );
  return {
    items: [...unique.values()].slice(0, limit),
    hasMore: hasMore || unique.size > limit,
    nextCursor: hasMore && !invalidCursor ? nextCursor : null,
    isLoading: false,
    error: invalidCursor ? GALLERY_MESSAGES.cursorError : null,
  };
}

export function useFeaturedGallery({
  works,
  variant = "collection",
  initialHasMore = false,
  initialNextCursor = null,
  initialError = false,
  currentCursor = null,
}: FeaturedPageOptions): UseFeaturedGalleryResult {
  const limit = variant === "preview" ? HOME_GALLERY_LIMIT : GALLERY_PAGE_SIZE;
  const incoming = useMemo(() => {
    const initial = pageSnapshot(works, limit, initialHasMore, initialNextCursor, currentCursor);
    return initialError ? { ...initial, error: GALLERY_MESSAGES.bootstrapError } : initial;
  }, [works, limit, initialHasMore, initialNextCursor, currentCursor, initialError]);
  const [{ source, view }, setSession] = useState<GallerySession>(() => ({ source: incoming, view: incoming }));
  if (!samePage(source, incoming)) setSession({ source: incoming, view: refreshPage(view, incoming) });

  const retryable = useRef<GallerySnapshot | null>(null);
  const requestRef = useRef<AbortController | null>(null);

  useEffect(() => {
    retryable.current = source.error ? source : null;
    return () => {
      retryable.current = null;
      const request = requestRef.current;
      requestRef.current = null;
      request?.abort(new GalleryRequestError("aborted"));
    };
  }, [source]);

  const retry = useCallback(async () => {
    if (retryable.current !== source || requestRef.current || !view.error) return;
    const previous = view;
    const controller = new AbortController();
    requestRef.current = controller;
    const isCurrent = () => requestRef.current === controller;
    const publish = (next: GallerySnapshot) => {
      setSession((current) => current.source === source ? { source, view: next } : current);
    };
    publish({ ...previous, isLoading: true, error: null });
    try {
      const query = new URLSearchParams();
      if (currentCursor) query.set("cursor", currentCursor);
      query.set("limit", String(limit));
      const payload = await requestGalleryJson(`/api/works/featured?${query}`, { controller });
      if (!isCurrent() || controller.signal.aborted) return;
      const parsed = featuredPageResponseSchema.safeParse(payload);
      if (!parsed.success || parsed.data.items.length > limit) {
        publish({ ...previous, error: GALLERY_MESSAGES.pageFormatError });
        return;
      }
      const page = parsed.data;
      const next = pageSnapshot(page.items, limit, page.hasMore, page.nextCursor, currentCursor);
      if (!next.error) retryable.current = null;
      publish(next.error ? { ...previous, error: next.error } : refreshPage(previous, next));
    } catch (error) {
      if (!isCurrent()) return;
      const message = error instanceof GalleryRequestError && error.reason === "timeout"
        ? GALLERY_MESSAGES.pageTimeout : GALLERY_MESSAGES.pageError;
      publish({ ...previous, error: message });
    } finally {
      if (isCurrent()) requestRef.current = null;
    }
  }, [currentCursor, limit, source, view]);

  return { ...view, retry };
}
