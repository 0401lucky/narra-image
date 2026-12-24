"use client";

/* eslint-disable @next/next/no-img-element */

import { type SyntheticEvent, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Check, ChevronDown, Copy, Expand, Heart, LockKeyhole, User } from "lucide-react";

import { GENERATION_PROMPT_MAX_LENGTH } from "@/lib/generation/limits";
import { publicPromptIntentHref, publicPromptIntentToken } from "@/lib/public-prompt-intent";
import { getThumbSrcSet, getThumbUrl, normalizeImageUrl } from "@/lib/image-url";
import type { SerializedFeaturedWork } from "@/lib/prisma-mappers";
import { imageUnavailableMessage, isImageAvailable } from "@/lib/storage/image-availability";
import { cn } from "@/lib/utils";

import { GALLERY_CASCADE_DELAY, GALLERY_MESSAGES, GALLERY_PAGE_SIZE } from "./gallery-constants";
import { HomeReveal } from "./home-reveal";
import { usePromptClipboard } from "./hooks/use-prompt-clipboard";
import { useWorkLike } from "./hooks/use-work-like";
import styles from "./gallery.module.css";

type GalleryCardProps = {
  work: SerializedFeaturedWork;
  index: number;
  priority: boolean;
  isAuthenticated: boolean;
  remixHintId: string;
  onZoom: (trigger: HTMLButtonElement) => void;
};

function fallbackToOriginalImage(
  event: SyntheticEvent<HTMLImageElement>,
  originalSrc: string,
  onUnavailable: () => void,
) {
  const image = event.currentTarget;
  const fallbackSrc = normalizeImageUrl(originalSrc);
  if (!fallbackSrc || image.dataset.originalFallback === "true" || image.getAttribute("src") === fallbackSrc) {
    onUnavailable();
    return;
  }
  image.dataset.originalFallback = "true";
  image.removeAttribute("srcset");
  image.src = fallbackSrc;
}

export function GalleryCard({ work, index, priority, isAuthenticated, remixHintId, onZoom }: GalleryCardProps) {
  const promptId = useId();
  const titleId = `${promptId}-title`;
  const remixFallbackId = `${promptId}-remix-fallback`;
  const disclosureRef = useRef<HTMLButtonElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const [pinned, setPinned] = useState(false);
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const imageFailed = failedImage === work.image;
  const [failedAvatar, setFailedAvatar] = useState<string | null>(null);
  const open = pinned;
  const publicPrompt = work.showPromptPublic === true && typeof work.prompt === "string" && work.prompt.trim()
    ? work.prompt
    : null;
  const remixIntent = { source: "work" as const, id: work.id };
  const remixHref = publicPrompt !== null && publicPromptIntentToken(remixIntent) ? publicPromptIntentHref(remixIntent, isAuthenticated) : null;
  const clipboard = usePromptClipboard({ text: publicPrompt ?? "", identity: `work:${work.id}` });
  const like = useWorkLike(work);

  function closePrompt() {
    setPinned(false);
    clipboard.reset();
  }

  useEffect(() => {
    if (clipboard.status === "manual" && open) {
      promptRef.current?.focus();
      promptRef.current?.select();
    }
  }, [clipboard.status, open]);

  return (
    <HomeReveal className={styles.entrance} delay={(index % GALLERY_PAGE_SIZE) * GALLERY_CASCADE_DELAY}>
      <article
        data-gallery-card
        data-work-id={work.id}
        data-prompt-public={publicPrompt !== null}
        aria-labelledby={titleId}
        className={styles.card}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing || !open) return;
          event.preventDefault();
          event.stopPropagation();
          closePrompt();
          disclosureRef.current?.focus();
        }}
      >
        <div data-gallery-frame data-image-inspector-origin className={styles.frame}>
          <div className={styles.media}>
            <div data-gallery-image-layer className={styles.imageClip}>
              {!isImageAvailable(work.availability) ? (
                <div className={styles.imageUnavailable}>{imageUnavailableMessage(work.availability)}<br />仍可打开作品详情</div>
              ) : imageFailed ? (
                <div className={styles.imageUnavailable}>图片暂时无法加载<br />仍可打开作品详情</div>
              ) : (
                <img
                  key={work.image}
                  data-gallery-image
                  src={getThumbUrl(work.image, 1080)}
                  srcSet={getThumbSrcSet(work.image, [384, 640, 828, 1080, 1200, 1920]) || undefined}
                  sizes="(min-width: 1024px) 25vw, (min-width: 640px) 50vw, 100vw"
                  alt={work.title}
                  width={640}
                  height={800}
                  loading={priority ? "eager" : "lazy"}
                  decoding="async"
                  fetchPriority={priority ? "high" : "auto"}
                  className={styles.image}
                  onError={(event) => fallbackToOriginalImage(event, work.image, () => setFailedImage(work.image))}
                />
              )}
            </div>

            <Link
              href={`/works/${encodeURIComponent(work.id)}`}
              prefetch={false}
              aria-label={`查看作品 ${work.title}`}
              data-gallery-detail
              className={styles.detailLink}
            >
              <span aria-hidden className={styles.detailBadge}>
                详情<ArrowUpRight aria-hidden className={styles.viewIcon} />
              </span>
            </Link>
          </div>
          <div data-gallery-info data-open={open} className={styles.info}>
            <h3 id={titleId} className="sr-only">{work.title}</h3>
            <div className={styles.byline}>
              <span className={styles.author}>
                {work.authorAvatar && failedAvatar !== work.authorAvatar ? (
                  <img
                    key={work.authorAvatar}
                    src={getThumbUrl(work.authorAvatar, 48)}
                    alt=""
                    width={24}
                    height={24}
                    loading="lazy"
                    decoding="async"
                    className={styles.avatar}
                    onError={(event) => fallbackToOriginalImage(event, work.authorAvatar ?? "", () => setFailedAvatar(work.authorAvatar))}
                  />
                ) : <span className={styles.avatar}><User aria-hidden className={styles.smallIcon} /></span>}
                <span className={styles.authorName}>{work.authorName}</span>
              </span>
              <div className={styles.topActions}>
                {isImageAvailable(work.availability) && work.image && !imageFailed ? (
                  <button
                    type="button"
                    data-gallery-zoom
                    aria-label={`放大图片 ${work.title}`}
                    aria-haspopup="dialog"
                    title="放大图片"
                    className={styles.zoomButton}
                    onClick={(event) => onZoom(event.currentTarget)}
                  >
                    <Expand aria-hidden className={styles.zoomIcon} />
                  </button>
                ) : null}
                <button
                  type="button"
                  data-gallery-like
                  disabled={like.pending}
                  aria-busy={like.pending}
                  aria-pressed={like.likedByMe}
                  aria-label={`${like.likedByMe ? "取消点赞" : "点赞"} ${work.title}`}
                  onClick={() => void like.toggleLike()}
                  className={cn(styles.likeButton, like.likedByMe && styles.liked)}
                >
                  <Heart aria-hidden className={cn(styles.smallIcon, like.likedByMe && styles.filledHeart)} />
                  <span>{like.likeCount}</span>
                </button>
              </div>
              <button
                ref={disclosureRef}
                type="button"
                data-gallery-disclosure
                aria-expanded={open}
                aria-controls={promptId}
                aria-label={`${open ? "收起" : "查看"}提示词 ${work.title}`}
                className={styles.disclosure}
                onClick={() => {
                  if (open) closePrompt();
                  else {
                    setPinned(true);
                  }
                }}
              >
                {publicPrompt === null ? <LockKeyhole aria-hidden className={styles.smallIcon} /> : null}
                <span>{open ? "收起" : "灵感词"}</span>
                <ChevronDown aria-hidden className={cn(styles.smallIcon, open && styles.chevronOpen)} />
              </button>
            </div>
            {like.error ? <p role="alert" className={styles.likeError}>{like.error}</p> : null}
            <div id={promptId} data-open={open} aria-hidden={!open} inert={!open} className={styles.drawer}>
              <div className={styles.drawerClip}>
                <div className={styles.drawerBody}>
                  <div className={styles.modelMeta}>模型 · {work.title}</div>
                  {publicPrompt === null ? (
                    <p className={styles.promptExplanation}>
                      {work.showPromptPublic === true ? GALLERY_MESSAGES.emptyPrompt : GALLERY_MESSAGES.hiddenPrompt}
                    </p>
                  ) : (
                    <>
                      <label htmlFor={`${promptId}-text`} className={styles.promptLabel}>公开提示词 · 完整内容</label>
                      <textarea
                        ref={promptRef}
                        id={`${promptId}-text`}
                        data-gallery-prompt
                        aria-label={`完整公开提示词 ${work.title}`}
                        aria-describedby={remixHref ? undefined : remixFallbackId}
                        readOnly
                        spellCheck={false}
                        rows={3}
                        value={publicPrompt}
                        className={styles.promptText}
                      />
                      {!remixHref ? (
                        <p id={remixFallbackId} data-gallery-remix-fallback className={styles.promptExplanation}>
                          {GALLERY_MESSAGES.remixFallback} {GALLERY_MESSAGES.manualModeHint}
                          {publicPrompt.length > GENERATION_PROMPT_MAX_LENGTH ? <> {GALLERY_MESSAGES.manualPromptLimit}</> : null}
                        </p>
                      ) : null}
                      <div className={styles.promptActions}>
                        <button
                          type="button"
                          data-gallery-copy
                          disabled={clipboard.status === "copying"}
                          aria-describedby={remixHref ? undefined : remixFallbackId}
                          onClick={() => { if (publicPrompt !== null) void clipboard.copy(); }}
                          className={styles.copyButton}
                        >
                          {clipboard.status === "copied" ? <Check aria-hidden className={styles.smallIcon} /> : <Copy aria-hidden className={styles.smallIcon} />}
                          {clipboard.status === "copying" ? "复制中" : clipboard.status === "copied" ? "已复制" : "复制提示词"}
                        </button>
                        {remixHref ? (
                          <Link
                            data-gallery-remix
                            href={remixHref}
                            prefetch={false}
                            aria-describedby={remixHintId}
                            className={styles.remixButton}
                          >
                            {isAuthenticated ? "做同款" : "登录后做同款"}<ArrowUpRight aria-hidden className={styles.smallIcon} />
                          </Link>
                        ) : (
                          <Link
                            data-gallery-manual-create
                            href={isAuthenticated ? "/create" : "/login"}
                            prefetch={false}
                            aria-describedby={remixFallbackId}
                            className={styles.remixButton}
                          >
                            {isAuthenticated ? GALLERY_MESSAGES.manualCreate : GALLERY_MESSAGES.manualLogin}<ArrowUpRight aria-hidden className={styles.smallIcon} />
                          </Link>
                        )}
                      </div>
                      {clipboard.status === "manual" || clipboard.status === "copied" ? (
                        <p role="status" aria-live="polite" className={styles.copyStatus}>
                          {clipboard.status === "manual" ? GALLERY_MESSAGES.clipboardManual : "完整提示词已复制。"}
                        </p>
                      ) : null}
                      {remixHref && publicPrompt.length > GENERATION_PROMPT_MAX_LENGTH ? (
                        <p className={styles.copyStatus}>{GALLERY_MESSAGES.remixPrefillLimit}</p>
                      ) : null}
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </article>
    </HomeReveal>
  );
}
