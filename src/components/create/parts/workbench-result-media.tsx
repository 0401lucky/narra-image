"use client";

/* eslint-disable @next/next/no-img-element */

import { ImageOff, ZoomIn } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";

import { ImageUnavailable } from "@/components/ui/image-unavailable";
import { getAspectRatio } from "@/lib/generation/sizes";
import { getThumbUrl } from "@/lib/image-url";
import { MOTION_DURATION } from "@/lib/motion";
import { isImageAvailable } from "@/lib/storage/image-availability";
import { cn } from "@/lib/utils";

import { HISTORY_IMAGE_DRAG_MIME } from "../constants";
import type { ResultImageIdentity } from "../hooks/use-workbench-result-motion";
import type { GenerationItem } from "../types";
import { parseSizePixels } from "../utils";
import { WorkbenchGenerationScene } from "./workbench-generation-scene";
import styles from "./workbench-result-media.module.css";

type WorkbenchResultMediaProps = {
  record: GenerationItem;
  index: number;
  total: number;
  active: boolean;
  reducedMotion: boolean;
  cancelling: boolean;
  reveal: boolean;
  onFinish: (image: ResultImageIdentity) => void;
  onZoom: () => void;
};

type ResourceState = {
  key: string | null;
  status: "loading" | "ready" | "error";
};

export function WorkbenchResultMedia({
  record, index, total, active, reducedMotion, cancelling, reveal, onFinish, onZoom,
}: WorkbenchResultMediaProps) {
  const image = record.status === "succeeded" ? record.images[index] : undefined;
  const messageId = useId();
  const available = image && isImageAvailable(image.availability);
  const src = available
    ? record.outputFormat === "gif" ? image.url : getThumbUrl(image.url, total > 1 ? 640 : 1080)
    : null;
  const key = available ? JSON.stringify([image.id, src]) : null;
  const [resource, setResource] = useState<ResourceState>({ key, status: "loading" });
  if (key !== resource.key) setResource({ key, status: "loading" });

  const settle = useCallback((status: "ready" | "error") => {
    setResource((current) => current.key === key && current.status === "loading"
      ? { key, status }
      : current);
  }, [key]);

  // SSR 后再水合时，缓存命中的缩略图可能已经发完 load/error。
  const checkCached = useCallback((target: HTMLImageElement | null) => {
    if (target?.complete) settle(target.naturalWidth > 0 ? "ready" : "error");
  }, [settle]);

  const delayMs = index * 45;
  const startMs = 140 + delayMs;
  const loading = resource.status === "loading";
  const failed = resource.status === "error";
  const revealing = reveal && resource.status === "ready";

  const imageId = image?.id;
  const imageUrl = image?.url;
  useEffect(() => {
    if (!imageId || !imageUrl || !reveal || loading) return;
    const identity = { id: imageId, url: imageUrl };
    if (failed) {
      onFinish(identity);
      return;
    }
    // 用户样式可能关闭 CSS 动画，缺少 animationend 时也要移除纸面与监听器。
    const fallback = window.setTimeout(() => onFinish(identity), startMs + MOTION_DURATION.reveal * 1000 + 100);
    return () => window.clearTimeout(fallback);
  }, [failed, imageId, imageUrl, loading, onFinish, reveal, startMs]);

  const actual = image?.actualWidth && image.actualHeight
    ? { width: image.actualWidth, height: image.actualHeight }
    : parseSizePixels(image?.actualSize);
  const aspectRatio = actual ? `${actual.width} / ${actual.height}` : getAspectRatio(record.size) ?? "1 / 1";

  return (
    <div className="relative isolate w-full overflow-hidden bg-[#efe6d8]/65" style={{ aspectRatio }}>
      {(!image || (reveal && !failed)) && (
        <WorkbenchGenerationScene
          recordId={record.id}
          index={index}
          total={total}
          active={active}
          reducedMotion={reducedMotion}
          delayMs={delayMs}
          phase={image ? (revealing ? "revealing" : "loading") : (cancelling ? "cancelling" : "waiting")}
        />
      )}
      {!image && total > 1 && <span className="sr-only">第 {index + 1} / {total} 张</span>}
      {image && (!available || !src ? (
        <ImageUnavailable availability={image.availability} className="absolute inset-0 min-h-0 gap-1 p-1 text-xs" />
      ) : (
        <button
          type="button"
          aria-label={`放大查看生成结果 ${index + 1}`}
          aria-describedby={loading || failed ? messageId : undefined}
          onClick={onZoom}
          className="group/zoom absolute inset-0 z-10 block size-full cursor-zoom-in focus-visible:-outline-offset-4"
        >
          {failed ? (
            <span id={messageId} className="flex flex-wrap items-center justify-center gap-1 text-xs text-[var(--ink-soft)]">
              <ImageOff aria-hidden className="size-4" />
              图片加载失败
              <span className="text-[var(--accent)]">查看原图</span>
            </span>
          ) : (
            <>
              {loading && (
                <span
                  id={messageId}
                  className={cn(
                    "text-xs text-[var(--ink-soft)]",
                    reveal && "absolute bottom-[7%] left-1/2 -translate-x-1/2 rounded-full bg-[#fffaf0db] px-2 py-0.5 text-[10px] whitespace-nowrap",
                  )}
                >
                  正在加载图片
                </span>
              )}
              <img
                key={key}
                ref={checkCached}
                src={src}
                alt={`生成结果 ${index + 1}`}
                loading="lazy"
                decoding="async"
                draggable
                onLoad={() => settle("ready")}
                onError={() => settle("error")}
                onAnimationEnd={revealing ? () => onFinish(image) : undefined}
                onDragStart={(event) => {
                  event.dataTransfer.setData(HISTORY_IMAGE_DRAG_MIME, image.url);
                  event.dataTransfer.setData("text/uri-list", image.url);
                  event.dataTransfer.effectAllowed = "copy";
                }}
                className={cn(
                  "absolute inset-0 block size-full object-contain",
                  loading && "opacity-0",
                  revealing ? styles.reveal : "motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover/zoom:scale-[1.015]",
                )}
                style={revealing ? { animationDelay: `${startMs}ms` } : undefined}
              />
              {!loading && (
                <span
                  aria-hidden
                  className="pointer-events-none absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-medium text-white opacity-0 backdrop-blur-xs transition group-hover/zoom:opacity-100"
                >
                  <ZoomIn className="size-3" />
                  点击放大
                </span>
              )}
            </>
          )}
        </button>
      ))}
    </div>
  );
}
