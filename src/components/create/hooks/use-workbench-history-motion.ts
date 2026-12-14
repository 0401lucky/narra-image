"use client";

// 只消费本次手选记录的意图。轮询、置顶、删除回退和刷新不会驱动换组动效。
// 在提交新 DOM 后仅装饰当前结果，不保留可交互的旧图片或等待退出动画。
import { useLayoutEffect, useRef, type RefObject } from "react";

import { MOTION_DURATION, MOTION_EASE } from "@/lib/motion";
import type { GenerationItem } from "../types";

type UseWorkbenchHistoryMotionResult = {
  markerRef: RefObject<HTMLSpanElement | null>;
  groupRef: RefObject<HTMLDivElement | null>;
  prepareSwitch: (id: string) => void;
};

export function useWorkbenchHistoryMotion(
  records: GenerationItem[],
  selectedId: string | null,
  tabbed: boolean,
  visible: boolean,
): UseWorkbenchHistoryMotionResult {
  const markerRef = useRef<HTMLSpanElement>(null);
  const groupRef = useRef<HTMLDivElement>(null);
  const intent = useRef<{ id: string; offset: number } | null>(null);

  function prepareSwitch(id: string) {
    const from = records.findIndex((record) => record.id === selectedId);
    const to = records.findIndex((record) => record.id === id);
    intent.current = from < 0 || to < 0 || from === to
      ? null
      : { id, offset: to > from ? -8 : 8 };
  }

  useLayoutEffect(() => {
    const change = intent.current;
    intent.current = null;
    if (!change || change.id !== selectedId || !visible || document.hidden) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (reduce?.matches) return;

    const animations: Animation[] = [];
    function enter(node: HTMLElement | null, offset: number, opacity: number) {
      if (!node?.animate) return;
      animations.push(node.animate([
        { opacity, transform: `translateY(${offset}px)` },
        { opacity: 1, transform: "none" },
      ], {
        duration: (tabbed ? MOTION_DURATION.fast : MOTION_DURATION.base) * 1000,
        easing: `cubic-bezier(${MOTION_EASE.out.join(",")})`,
      }));
    }
    if (!tabbed) enter(markerRef.current, change.offset * 1.5, 0.25);
    enter(groupRef.current, change.offset, 0.55);
    const last = animations.at(-1);
    if (!last) return;

    function stop() {
      for (const animation of animations) animation.cancel();
      reduce?.removeEventListener?.("change", stop);
      document.removeEventListener("visibilitychange", stop);
    }
    reduce?.addEventListener?.("change", stop);
    document.addEventListener("visibilitychange", stop);
    last.onfinish = stop;
    return stop;
  }, [selectedId, tabbed, visible]);

  return { markerRef, groupRef, prepareSwitch };
}
