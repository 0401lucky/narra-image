"use client";

// 只在当前可见的待生成校样第一次完成时显影一张图。其余结果立即可用。
// 观察和显影均为 UI 状态，不驱动任务或请求。
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { isImageAvailable } from "@/lib/storage/image-availability";
import type { GenerationImage, GenerationItem } from "../types";

type ResultTransition = { recordId: string | undefined; pending: boolean; remaining: GenerationImage[] };
export type ResultImageIdentity = Pick<GenerationImage, "id" | "url">;

type UseWorkbenchResultMotionResult = {
  ref: RefObject<HTMLElement | null>;
  active: boolean;
  visibleFrames: number[];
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
  const [visibleFrames, setVisibleFrames] = useState<number[]>([]);
  const [reducedMotion, setReducedMotion] = useState(true);
  const [transition, setTransition] = useState<ResultTransition>({ recordId, pending, remaining: [] });
  const { remaining } = transition;
  const watching = pending || remaining.length > 0;

  if (transition.recordId !== recordId || transition.pending !== pending) {
    const justCompleted = transition.recordId === recordId && transition.pending && record?.status === "succeeded";
    // GIF 直接以原始资源呈现，避免遮挡动画开头或重新挂载而触发重播。
    const firstVisible = justCompleted && active && !reducedMotion && !document.hidden && record.outputFormat !== "gif"
      ? record.images.find((image, index) => visibleFrames.includes(index) && isImageAvailable(image.availability)) : undefined;
    setTransition({ recordId, pending, remaining: firstVisible ? [firstVisible] : [] });
  } else if (remaining.length) {
    const current = active && !reducedMotion && !document.hidden
      ? remaining.filter((image) => record?.images.some((next, index) =>
          visibleFrames.includes(index) && next.id === image.id && next.url === image.url && isImageAvailable(next.availability)))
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
    let inView = typeof IntersectionObserver === "undefined";
    const frames = Array.from(element.querySelectorAll<HTMLElement>("[data-result-frame]"));
    const visible = new Set<number>(inView ? frames.map((frame) => Number(frame.dataset.resultFrame)) : []);
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const update = () => {
      if (disposed) return;
      const showing = !document.hidden && inView &&
        (element.checkVisibility?.({ visibilityProperty: true }) ?? getComputedStyle(element).display !== "none");
      setInViewport(showing);
      setReducedMotion(preference?.matches ?? false);
      const next = showing ? [...visible].sort((a, b) => a - b) : [];
      setVisibleFrames((prev) => prev.length === next.length && prev.every((n, index) => n === next[index]) ? prev : next);
    };
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === element) inView = entry.isIntersecting;
        else if (entry.target instanceof HTMLElement) {
          const index = Number(entry.target.dataset.resultFrame);
          if (Number.isInteger(index)) {
            if (entry.isIntersecting) visible.add(index);
            else visible.delete(index);
          }
        }
      }
      update();
    });
    observer?.observe(element);
    frames.forEach((frame) => observer?.observe(frame));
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

  return { ref, active, visibleFrames, reducedMotion, revealing: remaining, finish };
}
