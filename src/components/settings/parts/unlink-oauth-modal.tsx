"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { MOTION_TRANSITION } from "@/lib/motion";
import { AlertTriangle, Loader2, X } from "lucide-react";

import { Alert } from "@/components/ui/alert";

type UnlinkOAuthModalProps = {
  open: boolean;
  providerLabel: string;
  unlinking: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
};

export function UnlinkOAuthModal({
  open,
  providerLabel,
  unlinking,
  error,
  onCancel,
  onConfirm,
}: UnlinkOAuthModalProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !unlinking) {
        event.stopPropagation();
        onCancel();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, unlinking, onCancel]);

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={MOTION_TRANSITION.fade}
          className="fixed inset-0 z-[105] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!unlinking) onCancel();
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="unlink-oauth-title"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 4 }}
            transition={MOTION_TRANSITION.enter}
            className="admin-floating-surface relative w-full max-w-md rounded-[1.8rem] p-6"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              disabled={unlinking}
              onClick={onCancel}
              aria-label="关闭确认弹窗"
              className="absolute top-4 right-4 grid size-8 place-items-center rounded-xl text-[var(--ink-soft)] transition hover:bg-black/5 hover:text-[var(--ink)] disabled:opacity-50"
            >
              <X className="size-4.5" aria-hidden />
            </button>

            <div className="flex items-start gap-3.5 pr-6">
              <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-rose-50 text-rose-600 ring-1 ring-rose-200/80">
                <AlertTriangle className="size-5" aria-hidden />
              </span>
              <div>
                <h3
                  id="unlink-oauth-title"
                  className="text-lg font-semibold text-[var(--ink)]"
                >
                  解绑 {providerLabel}
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--ink-soft)]">
                  解绑后将无法再通过 {providerLabel} 直接登录本账号，请使用邮箱与密码登录。你的积分、作品与画布数据不受影响。
                </p>
              </div>
            </div>

            {error ? (
              <Alert variant="error" className="mt-4">
                {error}
              </Alert>
            ) : null}

            <div className="mt-6 flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                disabled={unlinking}
                onClick={onCancel}
                className="cursor-pointer rounded-full border border-[var(--line)] bg-white/70 px-4 py-2 text-sm font-medium text-[var(--ink-soft)] transition hover:border-[var(--ink)]/30 hover:text-[var(--ink)] disabled:opacity-60"
              >
                取消
              </button>
              <button
                type="button"
                disabled={unlinking}
                onClick={onConfirm}
                className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-rose-600 px-5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-700 disabled:opacity-60"
              >
                {unlinking ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : null}
                {unlinking ? "解绑中..." : "确认解绑"}
              </button>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
