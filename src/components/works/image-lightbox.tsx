"use client";

/* eslint-disable @next/next/no-img-element */

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import { MOTION_TRANSITION } from "@/lib/motion";
import { X } from "lucide-react";

import { getThumbUrl } from "@/lib/image-url";

type ImageLightboxProps = {
  alt?: string;
  children?: ReactNode;
  onClose: () => void;
  rawSrc?: boolean;
  src: string;
};

export function ImageLightbox({
  alt = "作品大图",
  children,
  onClose,
  rawSrc = false,
  src,
}: ImageLightboxProps) {
  const displaySrc = rawSrc ? src : getThumbUrl(src, 1920, 90);
  const [isMounted, setIsMounted] = useState(false);
  // 关闭时先在组件内播完退场动画，再通知父级卸载，调用方无需包 AnimatePresence
  const [isClosing, setIsClosing] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setIsMounted(true), 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!isMounted) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        setIsClosing(true);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isMounted]);

  if (!isMounted) return null;

  const requestClose = () => setIsClosing(true);

  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: isClosing ? 0 : 1 }}
      transition={isClosing ? MOTION_TRANSITION.exit : MOTION_TRANSITION.enter}
      onAnimationComplete={() => {
        if (isClosing) onClose();
      }}
      className="fixed inset-0 z-[100] flex select-none items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      onClick={requestClose}
    >
      <button
        type="button"
        className="absolute right-5 top-5 inline-flex size-11 items-center justify-center rounded-full border border-white/35 bg-black/65 text-white shadow-[0_12px_30px_rgba(0,0,0,0.35)] backdrop-blur-md transition hover:scale-105 hover:bg-white hover:text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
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
        initial={{ scale: 0.96 }}
        animate={{ scale: isClosing ? 0.97 : 1 }}
        transition={isClosing ? MOTION_TRANSITION.exit : MOTION_TRANSITION.enter}
        className="flex max-h-[90vh] max-w-[90vw] flex-col items-center gap-4"
        onClick={(event) => event.stopPropagation()}
      >
        <img
          src={displaySrc}
          alt={alt}
          decoding="async"
          draggable={false}
          onDragStart={(event) => event.preventDefault()}
          className="max-h-[82vh] max-w-[90vw] select-none rounded-[1.5rem] object-contain shadow-2xl"
        />
        {children ? <div>{children}</div> : null}
      </motion.div>
    </motion.div>,
    document.body
  );
}
