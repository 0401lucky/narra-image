"use client";

/* eslint-disable @next/next/no-img-element */
import { ArrowLeft, ArrowRight, Plus, Undo2, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { motion, useReducedMotion } from "motion/react";

import { MOTION_TRANSITION } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { MAX_REFERENCE_IMAGES } from "../constants";
import type { ReferenceImage } from "../types";
import { StudioGlyph } from "./studio-glyph";

const dragType = "application/x-narra-workbench-reference";
const tool = "inline-flex min-h-11 items-center justify-center gap-1 rounded-md px-2 text-xs hover:bg-[var(--line)]/45 disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-[var(--accent)] lg:min-h-8";

type ReferenceStripProps = {
  images: ReferenceImage[];
  removedPosition: number | null;
  onMove: (id: string, direction: -1 | 1) => void;
  onReorder: (id: string, target: string) => void;
  onRemove: (id: string) => void;
  onUndo?: () => string | null;
  onAdd: () => void;
};

export function ReferenceStrip({ images, removedPosition, onMove, onReorder, onRemove, onUndo, onAdd }: ReferenceStripProps) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const index = Math.max(0, images.findIndex((item) => item.id === activeId));
  const current = images[index];
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const undoButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<{ id?: string } | null>(null);
  const reduced = useReducedMotion();

  useLayoutEffect(() => {
    const target = returnFocus.current;
    if (!target) return;
    (target.id ? buttons.current.get(target.id) : undoButton.current)?.focus({ preventScroll: true });
    returnFocus.current = null;
  }, [images]);

  function move(id: string, delta: -1 | 1) {
    const from = images.findIndex((item) => item.id === id);
    if (from < 0 || !images[from + delta]) return;
    returnFocus.current = { id };
    setActiveId(id);
    onMove(id, delta);
  }
  function remove(id: string) {
    const from = images.findIndex((item) => item.id === id);
    if (from < 0) return;
    const next = images[from + 1] ?? images[from - 1];
    returnFocus.current = { id: next?.id };
    setActiveId(next?.id ?? null);
    onRemove(id);
  }
  function handleKey(event: KeyboardEvent<HTMLButtonElement>, from: number) {
    const delta = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : null;
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (delta !== null) {
      event.preventDefault();
      if (event.altKey) return move(images[from].id, delta);
      const next = images[from + delta];
      if (next) {
        setActiveId(next.id);
        buttons.current.get(next.id)?.focus();
      }
    } else if (event.key === "Delete" && !event.altKey) {
      event.preventDefault();
      remove(images[from].id);
    }
  }
  return (
    <>
      {images.length > 0 ? (
        <>
          <ol aria-label="参考图顺序" className="grid grid-cols-4 gap-2">
            {images.map((item, position) => (
              <motion.li key={item.id} layout={reduced ? false : "position"} transition={MOTION_TRANSITION.enter}>
                <button
                  ref={(node) => { if (node) buttons.current.set(item.id, node); else buttons.current.delete(item.id); }}
                  type="button"
                  draggable
                  aria-pressed={item.id === current?.id}
                  aria-label={`选择参考图 ${position + 1}`}
                  aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Delete"
                  onFocus={() => setActiveId(item.id)}
                  onClick={() => setActiveId(item.id)}
                  onKeyDown={(event) => handleKey(event, position)}
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData(dragType, item.id);
                    setActiveId(item.id);
                  }}
                  onDragOver={(event) => {
                    if (!event.dataTransfer.types.includes(dragType)) return;
                    event.preventDefault();
                    event.stopPropagation();
                    event.dataTransfer.dropEffect = "move";
                  }}
                  onDrop={(event) => {
                    if (!event.dataTransfer.types.includes(dragType)) return;
                    event.preventDefault();
                    event.stopPropagation();
                    const src = event.dataTransfer.getData(dragType);
                    if (src !== item.id && images.some((entry) => entry.id === src)) {
                      returnFocus.current = { id: src };
                      setActiveId(src);
                      onReorder(src, item.id);
                    }
                  }}
                  className={cn("relative block aspect-square min-h-11 w-full cursor-pointer overflow-hidden rounded-lg border bg-white outline-offset-2 focus-visible:outline-2 focus-visible:outline-[var(--ink)]", item.id === current?.id ? "border-[var(--accent)] ring-2 ring-[var(--accent)]/40" : "border-[var(--line)]")}
                >
                  <img src={item.previewUrl} alt={`参考图 ${position + 1}`} draggable={false} className="size-full object-cover" />
                  <span aria-hidden="true" className="absolute bottom-1 left-1 rounded bg-black/65 px-1.5 text-[10px] leading-4 tabular-nums text-white">{String(position + 1).padStart(2, "0")}</span>
                </button>
              </motion.li>
            ))}
            {images.length < MAX_REFERENCE_IMAGES && images.length % 4 !== 0 && <li>
              <button type="button" onClick={onAdd} aria-label="继续添加参考图" className="flex aspect-square w-full items-center justify-center rounded-lg border border-dashed border-[var(--line)] text-[var(--ink-soft)] hover:border-[var(--accent)] hover:text-[var(--accent)]">
                <Plus aria-hidden className="size-5" />
              </button>
            </li>}
          </ol>
          {current && <div role="group" aria-label="所选参考图操作" className="mt-2 flex flex-wrap items-center gap-0.5 border-t border-[var(--line)] pt-1 text-[var(--ink-soft)]">
            <span role="status" aria-atomic="true" className="mr-auto text-xs tabular-nums">第 {index + 1} 张</span>
            <button type="button" className={tool} aria-label={`参考图 ${index + 1} 前移`} disabled={!index} onClick={() => move(current.id, -1)}><ArrowLeft aria-hidden className="size-3.5" />前移</button>
            <button type="button" className={tool} aria-label={`参考图 ${index + 1} 后移`} disabled={index === images.length - 1} onClick={() => move(current.id, 1)}>后移<ArrowRight aria-hidden className="size-3.5" /></button>
            <button type="button" className={tool} aria-label={`移除参考图 ${index + 1}`} onClick={() => remove(current.id)}><X aria-hidden className="size-3.5" />移除</button>
          </div>}
        </>
      ) : (
        <button type="button" onClick={onAdd} className="flex min-h-12 w-full items-center justify-center gap-2 text-xs text-[var(--ink-soft)] hover:text-[var(--ink)]">
          <StudioGlyph mark="reference" className="size-5" />暂无参考图 · 拖拽、粘贴或上传
        </button>
      )}
      {removedPosition !== null && onUndo && <div className="mt-1 flex items-center gap-2 border-t border-[var(--line)] pt-1 text-xs">
        <span role="status" className="mr-auto text-[var(--ink-soft)]">已移除第 {removedPosition} 张</span>
        <button type="button" ref={undoButton} className={cn(tool, "text-[var(--accent)]")} onClick={() => {
          const id = onUndo();
          if (id) { setActiveId(id); returnFocus.current = { id }; }
        }}><Undo2 aria-hidden className="size-3.5" />撤销移除</button>
      </div>}
    </>
  );
}
