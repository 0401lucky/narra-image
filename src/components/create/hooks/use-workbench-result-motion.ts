"use client";

// 只在看过本条记录的等待场景时允许显影。观察器控制本地动效与计时，不参与任务轮询。
// 每张图独立结束，地址变化、不可用、切出结果区或开启减少动效都会放弃尚未完成的显影。
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import { isImageAvailable } from "@/lib/storage/image-availability";

import type { GenerationImage, GenerationItem } from "../types";

type ResultTransition = {
  recordId: string | undefined;
  pending: boolean;
  remaining: GenerationImage[];
};

export type ResultImageIdentity = Pick<GenerationImage, "id" | "url">;

type UseWorkbenchResultMotionResult = {
  ref: RefObject<HTMLElement | null>;
  active: boolean;
  reducedMotion: boolean;
  revealing: GenerationImage[];
  finish: (image: ResultImageIdentity) => void;
};

export function useWorkbenchResultMotion(record: GenerationItem | null, panelVisible = true): UseWorkbenchResultMotionResult {
  const ref = useRef<HTMLElement>(null);
  const recordId = record?.id;
  const pending = record?.status === "pending";
  const [inViewport, setInViewport] = useState(false);
  const active = inViewport && panelVisible;
  const [reducedMotion, setReducedMotion] = useState(true);
  const [transition, setTransition] = useState<ResultTransition>({ recordId, pending, remaining: [] });
  const { remaining } = transition;
  const watching = pending || remaining.length > 0;

  if (transition.recordId !== recordId || transition.pending !== pending) {
    const justCompleted = transition.recordId === recordId && transition.pending && record?.status === "succeeded";
    setTransition({
      recordId,
      pending,
      remaining: justCompleted && active && !reducedMotion && !document.hidden
        ? record.images.filter((image) => isImageAvailable(image.availability))
        : [],
    });
  } else if (remaining.length) {
    const current = active && !reducedMotion
      ? remaining.filter((image) => record?.images.some((next) =>
          next.id === image.id && next.url === image.url && isImageAvailable(next.availability)))
      : [];
    if (current.length !== remaining.length) setTransition({ recordId, pending, remaining: current });
  }

  const finish = useCallback((image: ResultImageIdentity) => {
    setTransition((prev) => {
      if (prev.recordId !== recordId) return prev;
      const remaining = prev.remaining.filter((item) => item.id !== image.id || item.url !== image.url);
      return remaining.length === prev.remaining.length ? prev : { ...prev, remaining };
    });
  }, [recordId]);

  useEffect(() => {
    const element = ref.current;
    if (!watching || !element) return;
    let disposed = false;
    let inView = true;
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const update = () => {
      if (disposed) return;
      setInViewport(!document.hidden && inView &&
        (element.checkVisibility?.({ visibilityProperty: true }) ?? getComputedStyle(element).display !== "none"));
      setReducedMotion(preference?.matches ?? false);
    };

    // 工作台的移动端标签通过 display 切换，隐藏时组件仍然挂载。
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => {
      for (const entry of entries) if (entry.target === element) inView = entry.isIntersecting;
      update();
    });
    observer?.observe(element);
    document.addEventListener("visibilitychange", update);
    preference?.addEventListener?.("change", update);
    update();
    return () => {
      disposed = true;
      observer?.disconnect();
      document.removeEventListener("visibilitychange", update);
      preference?.removeEventListener?.("change", update);
    };
  }, [recordId, watching]);

  return { ref, active, reducedMotion, revealing: remaining, finish };
}
