"use client";

import { useEffect, useRef, type RefObject } from "react";

import { containDialogFocus } from "@/components/ui/dialog-focus";

import { HOME_MEDIA } from "../homepage/constants";

type UseMobileNavDialogOptions = { open: boolean; onClose: () => void };
type UseMobileNavDialogResult = {
  triggerRef: RefObject<HTMLButtonElement | null>;
  dialogRef: RefObject<HTMLDivElement | null>;
  portalRef: RefObject<HTMLDivElement | null>;
};

// 两种导航共用同一焦点层，切到桌面时及时解除页面锁；不改动背景已有的 inert 状态。
export function useMobileNavDialog({ open, onClose }: UseMobileNavDialogOptions): UseMobileNavDialogResult {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const portalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    const portal = portalRef.current;
    const trigger = triggerRef.current;
    if (!dialog || !portal) return;
    const brand = trigger?.closest("header")?.querySelector<HTMLAnchorElement>('a[href="/"]');
    const release = containDialogFocus(dialog, portal, trigger, onClose, brand);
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
