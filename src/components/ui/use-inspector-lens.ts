"use client";

import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";

type Point = { x: number; y: number };
const zero = { x: 0, y: 0 };
const scale = 2;

function bounds(stage: HTMLElement, image: HTMLImageElement) {
  return {
    x: Math.max(0, (image.offsetWidth * scale - stage.clientWidth) / 2),
    y: Math.max(0, (image.offsetHeight * scale - stage.clientHeight) / 2),
  };
}

function clamp(value: number, limit: number) { return Math.max(-limit, Math.min(limit, value)); }

/** Layout rectangle of the contained image, ignoring its current pan/zoom/enter transform. */
export function fittedImageRect(stage: HTMLElement, image: HTMLImageElement) {
  const frame = stage.getBoundingClientRect();
  return new DOMRect(frame.left + (frame.width - image.offsetWidth) / 2, frame.top + (frame.height - image.offsetHeight) / 2, image.offsetWidth, image.offsetHeight);
}

export function useInspectorLens(src: string) {
  const imageRef = useRef<HTMLImageElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ src, ready: false, zoomed: false });
  // A live result can replace its source without dismissing the dialog. Its lens
  // is a new view, but focus, the history entry and the modal scope must survive.
  if (view.src !== src) setView({ src, ready: false, zoomed: false });
  const zoomed = view.src === src && view.zoomed;
  const ready = view.src === src && view.ready;
  const toggleRef = useRef<HTMLButtonElement>(null);
  const pan = useRef<Point>(zero);
  const drag = useRef<{ id: number; start: Point; origin: Point; limits: Point } | null>(null);
  const dragged = useRef(false);

  const apply = useCallback((point: Point, limits: Point) => {
    const value = { x: clamp(point.x, limits.x), y: clamp(point.y, limits.y) };
    pan.current = value;
    imageRef.current?.style.setProperty("--lens-x", value.x + "px");
    imageRef.current?.style.setProperty("--lens-y", value.y + "px");
  }, [imageRef]);

  function toggle(at?: Point) {
    const image = imageRef.current;
    const stage = stageRef.current;
    if (!image || !stage || !ready) return;
    drag.current = null;
    delete image.dataset.dragging;
    if (!zoomed && at) {
      const r = stage.getBoundingClientRect();
      // The entering thumbnail may still be in flight. Anchor the pixel that is
      // *visually* under the pointer before the entrance animation is cancelled.
      const painted = image.getBoundingClientRect();
      const dx = at.x - r.left - r.width / 2, dy = at.y - r.top - r.height / 2;
      const u = painted.width ? (at.x - painted.left) / painted.width - .5 : dx / (image.offsetWidth || 1);
      const v = painted.height ? (at.y - painted.top) / painted.height - .5 : dy / (image.offsetHeight || 1);
      apply({ x: dx - u * image.offsetWidth * scale, y: dy - v * image.offsetHeight * scale }, bounds(stage, image));
    } else apply(zero, zero);
    setView({ src, ready: true, zoomed: !zoomed });
  }

  useLayoutEffect(() => {
    if (!zoomed || !stageRef.current || !imageRef.current) return;
    const stage = stageRef.current;
    const image = imageRef.current;
    const resize = () => apply(pan.current, bounds(stage, image));
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
    observer?.observe(stage);
    observer?.observe(image);
    window.addEventListener("resize", resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      drag.current = null;
      dragged.current = false;
      delete image.dataset.dragging;
    };
  }, [zoomed, src, imageRef, stageRef, apply]);

  function keyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (!zoomed || e.altKey || e.ctrlKey || e.metaKey || !imageRef.current || !stageRef.current) return;
    const step = e.shiftKey ? 128 : 48;
    const delta: Record<string, Point> = { ArrowRight: { x: -step, y: 0 }, ArrowLeft: { x: step, y: 0 }, ArrowDown: { x: 0, y: -step }, ArrowUp: { x: 0, y: step } };
    if (!delta[e.key] && e.key !== "Home") return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Home") { toggle(); return; }
    apply({ x: pan.current.x + delta[e.key].x, y: pan.current.y + delta[e.key].y }, bounds(stageRef.current, imageRef.current));
  }

  function pointerDown(e: PointerEvent<HTMLImageElement>) {
    if (!zoomed || !stageRef.current || !e.isPrimary || e.button !== 0) return;
    dragged.current = false;
    drag.current = { id: e.pointerId, start: { x: e.clientX, y: e.clientY }, origin: pan.current, limits: bounds(stageRef.current, e.currentTarget) };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function pointerMove(e: PointerEvent<HTMLImageElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const x = e.clientX - d.start.x, y = e.clientY - d.start.y;
    if (!dragged.current && Math.hypot(x, y) < 4) return;
    dragged.current = true;
    e.currentTarget.dataset.dragging = "true";
    apply({ x: d.origin.x + x, y: d.origin.y + y }, d.limits);
  }
  function pointerEnd(e: PointerEvent<HTMLImageElement>) {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    delete e.currentTarget.dataset.dragging;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  }
  function clickImage(e: MouseEvent<HTMLImageElement>) {
    if (dragged.current) { dragged.current = false; return; }
    if (!ready) return;
    toggle({ x: e.clientX, y: e.clientY });
    toggleRef.current?.focus({ preventScroll: true });
  }
  const markReady = useCallback(() => setView((v) => v.src === src && !v.ready ? { ...v, ready: true } : v), [src]);
  return {
    ready, zoomed, imageRef, stageRef, toggleRef, toggle, keyDown,
    markReady,
    markFailed: () => setView({ src, ready: false, zoomed: false }),
    imageEvents: { onClick: clickImage, onPointerDown: pointerDown, onPointerMove: pointerMove, onPointerUp: pointerEnd, onPointerCancel: pointerEnd, onLostPointerCapture: pointerEnd },
  };
}
