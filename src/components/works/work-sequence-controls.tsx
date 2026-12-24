"use client";

import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import type { KeyboardEvent } from "react";

import styles from "./work-sequence.module.css";

/** Arrows are local to the artwork reader. Native form/text interactions win. */
export function sequenceDirection(event: KeyboardEvent<HTMLElement>): -1 | 0 | 1 {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return 0;
  const target = event.target;
  if (!(target instanceof HTMLElement) || target.closest('input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=slider], [role=combobox], [role=radiogroup]')) return 0;
  return event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
}

export function WorkSequenceControls({ index, count, more, loading, onMove }: {
  index: number;
  count: number;
  more: boolean;
  loading: boolean;
  onMove: (direction: -1 | 1) => void;
}) {
  const atEnd = index + 1 === count;
  const isFetchingNext = atEnd && more && loading;
  const nextLabel = isFetchingNext ? "正在载入下一页" : atEnd && more ? "载入下一页并查看下一张" : "下一张作品";
  return (
    <nav aria-label="作品翻阅" className={styles.sequence}>
      <button type="button" aria-label="上一张作品" title="上一张（←）" aria-keyshortcuts="ArrowLeft"
        aria-disabled={index <= 0} onClick={() => { if (index > 0) onMove(-1); }}>
        <ChevronLeft aria-hidden size={17} />
      </button>
      <span className={styles.position} role="status" aria-live="polite" aria-atomic="true">
        <span className="sr-only">第 {index + 1} 张，{more ? "已载入" : "共"} {count} 张</span>
        <span aria-hidden className={styles.digits} key={index}>{String(index + 1).padStart(2, "0")}</span>
        <span aria-hidden className={styles.divider}>/</span>
        <span aria-hidden>{String(count).padStart(2, "0")}{more ? "+" : ""}</span>
      </span>
      <button type="button" aria-label={nextLabel} title={atEnd && more ? nextLabel : "下一张（→）"} aria-keyshortcuts="ArrowRight"
        aria-disabled={atEnd && (!more || loading)} onClick={() => { if (!atEnd || (more && !loading)) onMove(1); }}>
        {isFetchingNext ? <Loader2 aria-hidden size={16} className="motion-safe:animate-spin" /> : <ChevronRight aria-hidden size={17} />}
      </button>
    </nav>
  );
}
