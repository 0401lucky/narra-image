"use client";

import { useEffect, useRef, type RefObject } from "react";

import { containDialogFocus } from "@/components/ui/dialog-focus";

import { HOME_MEDIA } from "../constants";

type UseHomeNavDialogOptions = { open: boolean; onClose: () => void };
type UseHomeNavDialogResult = {
  triggerRef: RefObject<HTMLButtonElement | null>;
  dialogRef: RefObject<HTMLDivElement | null>;
  portalRef: RefObject<HTMLDivElement | null>;
};

// 首页抽屉挂在 body，避免固定定位受毛玻璃/页面转场祖先限制；关闭归还焦点及滚动。
export function useHomeNavDialog({ open, onClose }: UseHomeNavDialogOptions): UseHomeNavDialogResult {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const portalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    const portal = portalRef.current;
    const trigger = triggerRef.current;
    if (!dialog || !portal) return;
    const release = containDialogFocus(dialog, portal, trigger, onClose);
    const desktop = window.matchMedia?.(HOME_MEDIA.fullNavigation);
    const handleDesktop = () => { if (desktop?.matches) onClose(); };
    desktop?.addEventListener("change", handleDesktop);
    return () => {
      desktop?.removeEventListener("change", handleDesktop);
      release();
    };
  }, [onClose, open]);

  return { triggerRef, dialogRef, portalRef };
}
