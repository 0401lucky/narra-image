"use client";

/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import { MOTION_TRANSITION } from "@/lib/motion";
import { X } from "lucide-react";

import { containDialogFocus } from "@/components/ui/dialog-focus";
import { getDetailImageUrl } from "@/lib/image-url";

type ImageLightboxProps = {
  alt?: string;
  children?: ReactNode;
  onClose: () => void;
  rawSrc?: boolean;
  disableMotion?: boolean;
  fallbackSrc?: string;
  focusFallback?: RefObject<HTMLElement | null>;
  returnFocus?: HTMLElement;
  src: string;
};

export function ImageLightbox({
  alt = "作品大图",
  children,
  onClose,
  rawSrc = false,
  disableMotion = false,
  fallbackSrc,
  focusFallback,
  returnFocus,
  src,
}: ImageLightboxProps) {
  const displaySrc = rawSrc ? src : getDetailImageUrl(src);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [isMounted, setIsMounted] = useState(false);
  // 关闭时先在组件内播完退场动画，再通知父级卸载，调用方无需包 AnimatePresence
  const [isClosing, setIsClosing] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setIsMounted(true), 0);
    return () => clearTimeout(timer);
  }, []);

  const requestClose = useCallback(() => {
    if (disableMotion) onClose();
    else setIsClosing(true);
  }, [disableMotion, onClose]);

  useEffect(() => {
    if (!isMounted) return;
    const dialog = dialogRef.current;
    if (dialog && returnFocus) {
      return containDialogFocus(dialog, dialog, returnFocus, requestClose, focusFallback?.current);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.isComposing) {
        event.stopPropagation();
        requestClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [focusFallback, isMounted, requestClose, returnFocus]);

  if (!isMounted) return null;

  return createPortal(
    <motion.div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={alt}
      tabIndex={-1}
      initial={disableMotion ? false : { opacity: 0 }}
      animate={{ opacity: isClosing ? 0 : 1 }}
      transition={isClosing ? MOTION_TRANSITION.exit : MOTION_TRANSITION.enter}
      onAnimationComplete={() => {
        if (isClosing) onClose();
      }}
      className="fixed inset-0 z-[100] flex select-none items-center justify-center bg-black/80 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] backdrop-blur-sm"
      onClick={requestClose}
    >
      <button
        type="button"
        className="absolute right-5 top-5 z-10 inline-flex size-11 items-center justify-center rounded-full border border-white/35 bg-black/65 text-white shadow-[0_12px_30px_rgba(0,0,0,0.35)] backdrop-blur-md transition hover:scale-105 hover:bg-white hover:text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        onClick={(event) => {
          event.stopPropagation();
          requestClose();
        }}
        aria-label="关闭大图"
        title="关闭"
      >
        <X className="size-6" strokeWidth={2.6} />
      </button>
      <motion.div
        initial={disableMotion ? false : { scale: 0.96 }}
        animate={{ scale: isClosing ? 0.97 : 1 }}
        transition={isClosing ? MOTION_TRANSITION.exit : MOTION_TRANSITION.enter}
        className="flex max-h-full max-w-[90vw] flex-col items-center gap-4"
        onClick={(event) => event.stopPropagation()}
      >
        {failedSrc === displaySrc ? (
          <p role="alert" className="text-white">大图暂时无法加载，请稍后再试。</p>
        ) : (
          <img
            key={displaySrc}
            src={displaySrc}
            alt={alt}
            decoding="async"
            draggable={false}
            onDragStart={(event) => event.preventDefault()}
            onError={(event) => {
              const image = event.currentTarget;
              if (fallbackSrc && image.getAttribute("src") !== fallbackSrc) image.src = fallbackSrc;
              else setFailedSrc(displaySrc);
            }}
            className="min-h-0 max-h-[82dvh] max-w-[90vw] select-none rounded-[1.5rem] object-contain shadow-2xl"
          />
        )}
        {children ? <div className="shrink-0">{children}</div> : null}
      </motion.div>
    </motion.div>,
    document.body
  );
}
