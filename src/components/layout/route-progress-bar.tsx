"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";

const FINISH_DURATION_MS = 220;
const STALL_TIMEOUT_MS = 8000;

function shouldTrackAnchorNavigation(anchor: HTMLAnchorElement, event: MouseEvent): boolean {
  if (event.defaultPrevented || event.button !== 0) return false;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  if (anchor.hasAttribute("download")) return false;

  const target = anchor.getAttribute("target");
  if (target && target !== "_self") return false;

  const rawHref = anchor.getAttribute("href");
  if (!rawHref || rawHref.startsWith("#") || rawHref.startsWith("mailto:") || rawHref.startsWith("tel:")) {
    return false;
  }

  let nextUrl: URL;
  try {
    nextUrl = new URL(anchor.href, window.location.href);
  } catch {
    return false;
  }

  if (nextUrl.origin !== window.location.origin) return false;

  // 同路径+同查询（仅 hash 变化或完全相同）不触发路由加载条
  const currentPathWithSearch = `${window.location.pathname}${window.location.search}`;
  const nextPathWithSearch = `${nextUrl.pathname}${nextUrl.search}`;
  if (currentPathWithSearch === nextPathWithSearch) return false;

  return true;
}

function RouteProgressBarInner() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const routeKey = `${pathname}?${searchParams.toString()}`;

  const [visible, setVisible] = useState(false);
  const [progress, setProgress] = useState(0);

  const activeRef = useRef(false);
  const lastRouteKeyRef = useRef(routeKey);
  const trickleTimerRef = useRef<number | null>(null);
  const finishTimerRef = useRef<number | null>(null);
  const stallTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (trickleTimerRef.current !== null) {
      window.clearInterval(trickleTimerRef.current);
      trickleTimerRef.current = null;
    }
    if (finishTimerRef.current !== null) {
      window.clearTimeout(finishTimerRef.current);
      finishTimerRef.current = null;
    }
    if (stallTimerRef.current !== null) {
      window.clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  }, []);

  const complete = useCallback(() => {
    if (!activeRef.current) return;
    activeRef.current = false;
    clearTimers();
    setProgress(100);
    finishTimerRef.current = window.setTimeout(() => {
      setVisible(false);
      setProgress(0);
      finishTimerRef.current = null;
    }, FINISH_DURATION_MS);
  }, [clearTimers]);

  const start = useCallback(() => {
    clearTimers();
    activeRef.current = true;
    setVisible(true);
    setProgress(18);

    trickleTimerRef.current = window.setInterval(() => {
      setProgress((current) => {
        if (current >= 88) return current;
        const step = current < 50 ? 11 : current < 75 ? 5 : 2;
        return Math.min(88, current + step);
      });
    }, 180);

    stallTimerRef.current = window.setTimeout(() => {
      complete();
    }, STALL_TIMEOUT_MS);
  }, [clearTimers, complete]);

  useEffect(() => {
    if (lastRouteKeyRef.current !== routeKey) {
      lastRouteKeyRef.current = routeKey;
      // 路由已真正提交：快速收尾完成进度条
      const frame = window.requestAnimationFrame(() => {
        complete();
      });
      return () => window.cancelAnimationFrame(frame);
    }
    return undefined;
  }, [routeKey, complete]);

  useEffect(() => {
    function handleDocumentClick(event: MouseEvent) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (!shouldTrackAnchorNavigation(anchor, event)) return;
      start();
    }

    function handlePopState() {
      start();
    }

    document.addEventListener("click", handleDocumentClick, true);
    window.addEventListener("popstate", handlePopState);
    return () => {
      document.removeEventListener("click", handleDocumentClick, true);
      window.removeEventListener("popstate", handlePopState);
      clearTimers();
    };
  }, [clearTimers, start]);

  if (!visible) return null;

  return (
    <div
      aria-hidden="true"
      data-route-progress="active"
      className="route-progress-track"
    >
      <span
        className="route-progress-bar"
        style={{
          opacity: progress >= 100 ? 0 : 1,
          transform: `scaleX(${Math.max(0.04, progress / 100)})`,
        }}
      />
    </div>
  );
}

export function RouteProgressBar() {
  return (
    <Suspense fallback={null}>
      <RouteProgressBarInner />
    </Suspense>
  );
}
