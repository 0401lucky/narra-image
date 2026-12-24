"use client";

/* eslint-disable @next/next/no-img-element */
import { CheckCircle2, Film, Loader2, XCircle } from "lucide-react";

import type { GenerationItem } from "@/components/create/types";

type VideoHistoryRailProps = {
  generations: GenerationItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
};

export function VideoHistoryRail({ generations, selectedId, onSelect }: VideoHistoryRailProps) {
  if (generations.length === 0) {
    return (
      <div className="flex h-12 shrink-0 lg:h-28 items-center justify-center border-t border-[var(--line)]/60 bg-[#f6efe6]/82 text-xs text-[var(--ink-soft)]/70">
        历史视频会显示在这里
      </div>
    );
  }

  return (
    <div className="shrink-0 border-t border-[var(--line)]/60 bg-[var(--surface)] px-3 pt-1.5 pb-[max(.375rem,env(safe-area-inset-bottom))] lg:px-4 lg:py-3">
      <div role="group" aria-label="视频记录" className="premium-scrollbar flex gap-2 overflow-x-auto overscroll-x-contain pb-1">
        {generations.map((generation) => {
          const video = generation.videos?.[0];
          const isSelected = generation.id === selectedId;
          return (
            <button
              key={generation.id}
              type="button"
              onClick={() => onSelect(generation.id)}
              title={generation.prompt}
              aria-label={`查看视频：${generation.prompt}`}
              aria-pressed={isSelected}
              className={`relative h-12 w-[4.5rem] lg:h-16 lg:w-24 shrink-0 overflow-hidden rounded-md border-2 bg-[#e4dbcf] transition-colors ${
                isSelected ? "border-[var(--accent)]" : "border-transparent hover:border-[var(--line)]"
              }`}
            >
              {video?.posterUrl ? (
                <img src={video.posterUrl} alt="视频封面" className="size-full object-cover" loading="lazy" />
              ) : <span aria-hidden className="grid size-full place-items-center text-[var(--ink-soft)]"><Film className="size-5" /></span>}
              <span className="absolute bottom-0.5 right-0.5">
                {generation.status === "succeeded" && <CheckCircle2 className="size-4 text-emerald-500" />}
                {generation.status === "pending" && <Loader2 className="size-4 motion-safe:animate-spin text-amber-500" />}
                {generation.status === "failed" && <XCircle className="size-4 text-rose-500" />}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
