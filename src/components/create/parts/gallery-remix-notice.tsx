"use client";

import { useState } from "react";

import { GENERATION_PROMPT_MAX_LENGTH } from "@/lib/generation/limits";

export type GalleryRemixOffer = { id: string; prompt: string | null; truncated: boolean };

export function GalleryRemixNotice({ offer, hasDraft, fromCanvas, onApply }: {
  offer: GalleryRemixOffer;
  hasDraft: boolean;
  fromCanvas: boolean;
  onApply: (prompt: string) => void;
}) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  const text = offer.prompt;
  const action = hasDraft ? "替换当前提示词" : "填入提示词";
  function dismiss() {
    setDismissed(true);
    // Remove only the consumed intent; do not navigate or remount the workspace.
    const url = new URL(window.location.href);
    if (url.searchParams.get("remix") === offer.id) {
      url.searchParams.delete("remix");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
  }
  return (
    <section aria-label="精选作品做同款" className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-[var(--line)] bg-[#fffaf2] px-4 py-2 text-sm">
      <div className="min-w-0 flex-1 basis-48">
        <p className="font-semibold">{text ? "接着做同款" : "这件作品的提示词暂不可用"}</p>
        {text && <p className="truncate text-xs" dir="auto">{text.slice(0, 140)}</p>}
        {text && offer.truncated && (
          <p className="text-xs text-[var(--ink-soft)]">只填入前 {GENERATION_PROMPT_MAX_LENGTH} 个字符。</p>
        )}
      </div>
      {text && <button type="button" className="min-h-11 rounded-lg bg-[var(--ink)] px-3 font-semibold text-white" onClick={() => { onApply(text); dismiss(); }}>
        {fromCanvas ? "切到工作台并" : ""}{action}
      </button>}
      <button type="button" className="min-h-11 px-2 text-[var(--ink-soft)] underline" onClick={dismiss}>
        {text ? "暂不使用" : "知道了"}
      </button>
    </section>
  );
}
