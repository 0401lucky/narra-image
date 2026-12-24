"use client";

/* eslint-disable @next/next/no-img-element */

import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Scan, X, ZoomIn } from "lucide-react";
import { useReducedMotion } from "motion/react";

import { containDialogFocus } from "@/components/ui/dialog-focus";
import { MOTION_DURATION, MOTION_EASE } from "@/lib/motion";
import { fittedImageRect, useInspectorLens } from "./use-inspector-lens";
import styles from "./image-inspector.module.css";

const HISTORY_KEY = "__narraImageInspector";
const subscribe = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;
const InspectorCloseContext = createContext<(after?: () => void) => void>(() => {});
export function useImageInspectorClose() { return useContext(InspectorCloseContext); }

type Props = {
  alt: string;
  src: string;
  fallbackSrc?: string;
  closeLabel?: string;
  disableMotion?: boolean;
  returnFocus?: HTMLElement | null;
  focusFallback?: RefObject<HTMLElement | null>;
  meta?: ReactNode;
  onClose: () => void;
  children?: ReactNode;
};

function originRect(trigger: HTMLElement | null): DOMRect | null {
  if (!trigger?.isConnected || trigger.getClientRects().length === 0) return null;
  const image = trigger.matches("img") ? trigger : trigger.querySelector("img")
    ?? trigger.closest("[data-image-inspector-origin]")?.querySelector("img");
  const candidate = image ?? trigger;
  const rect = candidate.getBoundingClientRect();
  if (rect.width < 8 || rect.height < 8 || rect.bottom <= 0 || rect.right <= 0 || rect.top >= window.innerHeight || rect.left >= window.innerWidth) return null;
  // A contained thumbnail may have letterboxing: animate from the photograph, not its oversized hit target.
  if (image instanceof HTMLImageElement && image.naturalWidth && image.naturalHeight && getComputedStyle(image).objectFit === "contain") {
    const scale = Math.min(rect.width / image.naturalWidth, rect.height / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    return new DOMRect(rect.left + (rect.width - w) / 2, rect.top + (rect.height - h) / 2, w, h);
  }
  return rect;
}

function originTransform(origin: DOMRect, destination: DOMRect): string | null {
  if (destination.width < 8 || destination.height < 8) return null;
  const x = origin.left + origin.width / 2 - destination.left - destination.width / 2;
  const y = origin.top + origin.height / 2 - destination.top - destination.height / 2;
  const scale = Math.max(.025, Math.min(origin.width / destination.width, origin.height / destination.height));
  return `translate(${x}px, ${y}px) scale(${scale})`;
}

function useVisibleViewport(ref: RefObject<HTMLDivElement | null>, mounted: boolean) {
  useLayoutEffect(() => {
    if (!mounted || !ref.current) return;
    const node = ref.current;
    const vv = window.visualViewport;
    if (!vv) return;
    let raf: number | null = null;
    const measure = () => {
      raf = null;
      if (vv.width <= 0 || vv.height <= 0) return;
      node.style.setProperty("--inspector-top", `${vv.offsetTop}px`);
      node.style.setProperty("--inspector-left", `${vv.offsetLeft}px`);
      node.style.setProperty("--inspector-width", `${vv.width}px`);
      node.style.setProperty("--inspector-height", `${vv.height}px`);
    };
    const schedule = () => { if (raf === null) raf = requestAnimationFrame(measure); };
    measure();
    vv.addEventListener("resize", schedule);
    vv.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    return () => {
      if (raf !== null) cancelAnimationFrame(raf);
      vv.removeEventListener("resize", schedule);
      vv.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [ref, mounted]);
}

// Only touch clients acquire a same-URL history entry; Back therefore closes the
// viewer before leaving the underlying work. Do not rewrite a real route entry.
function useTouchBack(id: string, mounted: boolean, requestClose: () => void) {
  const active = useRef(false);
  const closing = useRef(false);
  const closeRef = useRef(requestClose);
  useLayoutEffect(() => { closeRef.current = requestClose; }, [requestClose]);
  useEffect(() => {
    if (!mounted || !window.matchMedia?.("(pointer: coarse)").matches) return;
    const href = location.href;
    active.current = true;
    const ownsEntry = () => location.href === href && history.state?.[HISTORY_KEY] === id;
    if (!ownsEntry()) history.pushState({ ...history.state, [HISTORY_KEY]: id }, "", href);
    const onPop = () => {
      if (!ownsEntry()) {
        closing.current = true;
        closeRef.current();
      }
    };
    window.addEventListener("popstate", onPop);
    return () => {
      active.current = false;
      window.removeEventListener("popstate", onPop);
      // A revoked/deleted image may unmount the overlay directly. Defer cleanup
      // so StrictMode's effect replay and a new viewer cannot pop the active layer.
      queueMicrotask(() => {
        if (!active.current && !closing.current && ownsEntry()) {
          closing.current = true;
          history.back();
        }
      });
    };
  }, [id, mounted]);

  return useCallback(() => {
    if (active.current && !closing.current && history.state?.[HISTORY_KEY] === id) {
      closing.current = true;
      history.back();
    }
  }, [id]);
}

export function ImageInspector({ alt, src, fallbackSrc, closeLabel = "关闭大图", disableMotion, returnFocus, focusFallback, meta, onClose, children }: Props) {
  const id = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const { imageRef, stageRef, toggleRef, ready, zoomed, toggle, keyDown, imageEvents, markReady, markFailed } = useInspectorLens(src);
  const triggerRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  const sourceAtOpen = useRef<DOMRect | null>(null);
  const animation = useRef<Animation | null>(null);
  const entered = useRef(false);
  const closing = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot);
  const [isClosing, setIsClosing] = useState(false);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const reduceMotion = useReducedMotion();
  const noMotion = Boolean(disableMotion || reduceMotion);
  useLayoutEffect(() => { closeRef.current = onClose; }, [onClose]);
  useLayoutEffect(() => {
    if (!mounted) return;
    triggerRef.current = returnFocus ?? (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null);
    sourceAtOpen.current = originRect(triggerRef.current);
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
      animation.current?.cancel();
    };
    // Capture before the first portal paint, not on every result refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted]);

  useVisibleViewport(dialogRef, mounted);

  const beginCloseRef = useRef<() => void>(() => {});
  const releaseHistory = useTouchBack(id, mounted, () => beginCloseRef.current());
  const requestClose = useCallback((after?: () => void) => {
    if (closing.current) return;
    closing.current = true;
    releaseHistory();
    const finish = () => {
      closeRef.current();
      // Let React release the modal's inert/scroll lock before entering the editor.
      if (after) setTimeout(after, 0);
    };
    if (noMotion) { finish(); return; }
    setIsClosing(true);
    const image = imageRef.current;
    const target = originRect(triggerRef.current);
    if (image && target && typeof image.animate === "function") {
      const currentTransform = getComputedStyle(image).transform;
      animation.current?.cancel();
      const to = originTransform(target, stageRef.current ? fittedImageRect(stageRef.current, image) : image.getBoundingClientRect());
      if (to) animation.current = image.animate([{ transform: currentTransform, opacity: 1 }, { transform: to, opacity: .9 }], { duration: MOTION_DURATION.fast * 1000, easing: `cubic-bezier(${MOTION_EASE.in.join(",")})`, fill: "forwards" });
    }
    timer.current = setTimeout(finish, MOTION_DURATION.fast * 1000);
  }, [noMotion, releaseHistory, imageRef, stageRef]);
  useLayoutEffect(() => { beginCloseRef.current = () => requestClose(); }, [requestClose]);

  const requestCloseRef = useRef(requestClose);
  useLayoutEffect(() => { requestCloseRef.current = requestClose; }, [requestClose]);
  useEffect(() => {
    if (!mounted || !dialogRef.current) return;
    const dialog = dialogRef.current;
    return containDialogFocus(dialog, dialog, () => triggerRef.current, () => requestCloseRef.current(), () => focusFallback?.current ?? null);
    // Focus belongs to the viewer lifetime; callbacks changing must not steal
    // focus while adding a reference or while the selected image refreshes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted]);

  const revealImage = useCallback(() => {
    const image = imageRef.current;
    if (noMotion || entered.current || closing.current || !image || !image.complete || !image.naturalWidth) return;
    const from = sourceAtOpen.current && originTransform(sourceAtOpen.current, image.getBoundingClientRect());
    entered.current = true;
    if (from && typeof image.animate === "function") {
      animation.current = image.animate([{ transform: from, opacity: .75 }, { transform: "none", opacity: 1 }], { duration: MOTION_DURATION.slow * 1000, easing: `cubic-bezier(${MOTION_EASE.out.join(",")})` });
    }
  }, [noMotion, imageRef]);
  useEffect(() => {
    if (mounted && imageRef.current?.complete && imageRef.current.naturalWidth) {
      markReady();
      revealImage();
    }
  }, [mounted, src, markReady, revealImage, imageRef]);

  if (!mounted) return null;

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={alt}
      tabIndex={-1}
      className={styles.inspector}
      data-closing={isClosing || undefined}
      data-motion={!noMotion || undefined}
      data-actions={Boolean(children) || undefined}
      onClick={(event) => { if (event.target === event.currentTarget) requestClose(); }}
    >
      <header className={styles.header}>
        <div className={styles.meta}>{meta}</div>
        <button
          ref={toggleRef}
          type="button"
          className={styles.lensToggle}
          disabled={!ready}
          aria-label={zoomed ? "恢复适应画面" : "放大至两倍查看细节"}
          aria-describedby={zoomed ? id + "-pan-hint" : undefined}
          onClick={() => { animation.current?.cancel(); toggle(); }}
          onKeyDown={keyDown}
        >
          {zoomed ? <Scan aria-hidden size={16} /> : <ZoomIn aria-hidden size={16} />}
          {zoomed ? "适应画面" : "2×"}
        </button>
        <span className="sr-only" id={id + "-pan-hint"}>方向键移动，Home 恢复全图。</span>
        <button
          type="button"
          className={`${styles.close} inline-flex size-11 items-center justify-center rounded-full border border-white/35 bg-black/65 text-white transition enabled:hover:bg-white enabled:hover:text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white`}
          onClick={() => requestClose()}
          aria-label={closeLabel}
        >
          <X aria-hidden className="size-5" />
        </button>
      </header>

      <div ref={stageRef} className={styles.stage} data-zoomed={zoomed || undefined} onClick={(event) => { if (event.target === event.currentTarget) requestClose(); }}>
        {failedSrc === src ? (
          <p role="alert" className="px-4 text-center text-sm text-white">大图暂时无法加载，请稍后再试。</p>
        ) : (
          <img
            key={src}
            ref={imageRef}
            src={src}
            alt={alt}
            decoding="async"
            draggable={false}
            onDragStart={(event) => event.preventDefault()}
            {...imageEvents}
            onClick={(event) => { if (!closing.current) { imageEvents.onClick(event); animation.current?.cancel(); } }}
            onLoad={() => { markReady(); revealImage(); }}
            onError={(event) => {
              const image = event.currentTarget;
              if (fallbackSrc && image.getAttribute("src") !== fallbackSrc) image.src = fallbackSrc;
              else { markFailed(); setFailedSrc(src); }
            }}
            className={styles.image}
          />
        )}
      </div>
      {children && <footer className={styles.footer}><InspectorCloseContext.Provider value={requestClose}>{children}</InspectorCloseContext.Provider></footer>}
    </div>,
    document.body,
  );
}
