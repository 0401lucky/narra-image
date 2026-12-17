"use client";

import { useCallback, useId, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, RefreshCw } from "lucide-react";

import { ImageLightbox } from "@/components/works/image-lightbox";
import { normalizeImageUrl } from "@/lib/image-url";
import { isImageAvailable } from "@/lib/storage/image-availability";
import { cn } from "@/lib/utils";

import { GalleryCard } from "./homepage/gallery-card";
import { GALLERY_MESSAGES, HOME_GALLERY_COMPACT_LIMIT } from "./homepage/gallery-constants";
import { useFeaturedGallery, type FeaturedPageOptions } from "./homepage/hooks/use-featured-gallery";
import { useHomeMotion } from "./homepage/hooks/use-home-motion";
import styles from "./homepage/gallery.module.css";

type FeaturedGalleryProps = FeaturedPageOptions & { isAuthenticated?: boolean };
type PreviewTarget = { id: string; trigger: HTMLButtonElement };

export function FeaturedGallery({ isAuthenticated = false, ...options }: FeaturedGalleryProps) {
  const { items, hasMore, error, isLoading, retry, nextCursor } = useFeaturedGallery(options);
  const preview = options.variant === "preview";
  const showAll = preview && !error && !isLoading && (hasMore || items.length > HOME_GALLERY_COMPACT_LIMIT);
  const remixHintId = useId();
  const gridRef = useRef<HTMLDivElement>(null);
  const { enabled } = useHomeMotion();
  const [target, setTarget] = useState<PreviewTarget | null>(null);
  const closeZoom = useCallback(() => setTarget(null), []);
  const zoomed = target && items.find((work) => work.id === target.id && work.image && isImageAvailable(work.availability));
  if (target && !zoomed) setTarget(null);

  return (
    <>
      <p id={remixHintId} className={styles.hint}>
        {!isAuthenticated ? (
          <>{preview ? GALLERY_MESSAGES.guestRemix : GALLERY_MESSAGES.guestCollectionRemix}<br /></>
        ) : null}
        {GALLERY_MESSAGES.remixHint}
      </p>

      <div
        ref={gridRef}
        data-gallery-grid
        data-gallery-variant={preview ? "preview" : "collection"}
        role="group"
        aria-label="精选作品"
        tabIndex={-1}
        className={items.length ? styles.grid : undefined}
      >
        {items.map((work, index) => (
          <GalleryCard
            key={work.id}
            work={work}
            index={index}
            priority={!preview && index === 0}
            isAuthenticated={isAuthenticated}
            remixHintId={remixHintId}
            onZoom={(trigger) => setTarget({ id: work.id, trigger })}
          />
        ))}
        {!items.length && !error && !isLoading ? (
          <div role="status" className={styles.empty}>
            {options.currentCursor ? GALLERY_MESSAGES.expiredPage : "精选作品还在筹备中，期待下一个光影故事。"}
          </div>
        ) : null}
      </div>

      {showAll ? (
        <div className={cn(styles.statusArea, !hasMore && styles.compactOnly)}>
          <Link href="/featured" prefetch={false} className={styles.loadMore}>
            查看全部精选<ArrowRight aria-hidden />
          </Link>
        </div>
      ) : null}

      {error || isLoading || !preview ? (
        <div data-gallery-status className={styles.statusArea}>
          {error ? <p role="alert" className={cn(styles.statusText, styles.pageError)}>{error}</p> : null}
          {isLoading ? <p role="status" className={styles.statusText}>正在加载精选作品...</p> : null}
          {!preview && !error && !isLoading && !hasMore && items.length > 0 ? (
            <p role="status" className={styles.statusText}>本次精选已浏览完，新的灵感正在路上。</p>
          ) : null}
          <div className={styles.pageActions}>
            {!preview && options.currentCursor ? (
              <Link href="/featured" prefetch={false} className={styles.loadMore}>
                <ArrowLeft aria-hidden />返回第一页
              </Link>
            ) : null}
            {error || isLoading ? (
              <button type="button" className={styles.loadMore} disabled={isLoading} onClick={() => void retry()}>
                <RefreshCw aria-hidden />{isLoading ? "加载中..." : "重新加载"}
              </button>
            ) : !preview && nextCursor ? (
              <Link href={`/featured?cursor=${encodeURIComponent(nextCursor)}`} prefetch={false} className={styles.loadMore}>
                下一页<ArrowRight aria-hidden />
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}

      {target && zoomed ? (
        <ImageLightbox
          src={zoomed.image}
          fallbackSrc={normalizeImageUrl(zoomed.image)}
          alt={`作品大图 ${zoomed.title}`}
          returnFocus={target.trigger}
          focusFallback={gridRef}
          disableMotion={!enabled}
          onClose={closeZoom}
        />
      ) : null}
    </>
  );
}
