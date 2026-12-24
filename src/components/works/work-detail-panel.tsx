"use client";

/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { useCallback, useState } from "react";
import { Download, Expand, FileText, ArrowUpRight } from "lucide-react";

import type { SerializedPublicWorkDetail, SerializedWork } from "@/lib/prisma-mappers";
import { publicPromptIntentHref } from "@/lib/public-prompt-intent";
import { buildPromptPreview } from "@/lib/prompt-preview";
import { getDetailImageUrl } from "@/lib/image-url";
import { isImageAvailable } from "@/lib/storage/image-availability";
import { useLocalTime } from "@/components/ui/use-local-time";
import { ImageUnavailable } from "@/components/ui/image-unavailable";
import { canShowWorkPrompt, isFeaturedWork } from "@/lib/work-showcase";
import { downloadImage } from "@/components/works/download-image";
import { ImageLightbox } from "@/components/works/image-lightbox";
import { PromptModal } from "@/components/works/prompt-modal";
import { WorkShareButton } from "@/components/works/work-share-button";
import {
  WorkShowcaseControls,
  WorkStatusBadge,
} from "@/components/works/work-showcase-controls";

function formatTime(value: string | null, localTime: boolean) {
  if (!value) {
    return null;
  }

  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: localTime ? undefined : "UTC",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    month: "numeric",
    year: "numeric",
  }).format(new Date(value));
}

type WorkDetailPanelProps = {
  detailUrl: string;
  authenticated?: boolean;
} & (
  | { isOwner: true; work: SerializedWork }
  | { isOwner: false; work: SerializedPublicWorkDetail }
);

export function WorkDetailPanel({
  detailUrl,
  isOwner,
  authenticated = isOwner,
  work,
}: WorkDetailPanelProps) {
  const localTime = useLocalTime();
  const [zoomTrigger, setZoomTrigger] = useState<HTMLButtonElement | null>(null);
  const closeZoom = useCallback(() => setZoomTrigger(null), []);
  const [showPromptModal, setShowPromptModal] = useState(false);

  const showPrompt = work.prompt !== null && canShowWorkPrompt({
    isOwner,
    showcaseStatus: work.showcaseStatus,
    showPromptPublic: work.showPromptPublic,
  });
  const canReuse = isFeaturedWork(work.showcaseStatus) && work.showPromptPublic && !!work.prompt?.trim();
  const promptPreview = buildPromptPreview(work.prompt ?? "", 150);
  const displayImageUrl = getDetailImageUrl(work.url);
  const imageAvailable = isImageAvailable(work.availability);

  return (
    <>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="overflow-hidden self-start" data-testid="work-image" data-availability={work.availability ?? "available"}>
          {imageAvailable ? <button
            type="button"
            aria-haspopup="dialog"
            title="查看大图"
            onClick={(event) => setZoomTrigger(event.currentTarget)}
            className="group relative block w-full overflow-hidden rounded-lg bg-[var(--surface-strong)]/40"
          >
            <img
              src={displayImageUrl}
              alt="作品图片"
              decoding="async"
              className="mx-auto max-h-[65dvh] w-auto max-w-full object-contain transition duration-500 group-hover:scale-[1.01] md:max-h-[76dvh]"
            />
            <span className="absolute right-4 top-4 rounded-full bg-black/55 p-2 text-white opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-100">
              <Expand aria-hidden className="size-4" />
            </span>
          </button> : <ImageUnavailable availability={work.availability} className="min-h-80 rounded-lg" />}
        </div>

        <aside className="grid gap-4 self-start">
          <div className="border-b border-[var(--line)] pb-5">
            <div className="flex flex-wrap items-center gap-3">
              <WorkStatusBadge status={work.showcaseStatus} />

            </div>

            <h1 className="mt-4 text-2xl font-semibold tracking-tight text-[var(--ink)] md:text-[2rem]">
              {isOwner ? "作品" : work.authorNickname || "匿名创作者"}
            </h1>

            <div className="mt-4 grid gap-2.5 text-sm text-[var(--ink-soft)]">
              <p>模型：{work.model}</p>
              <p>尺寸：{work.size}</p>
              <p>作品创建时间：{formatTime(work.createdAt, localTime)}</p>
              {work.featuredAt ? <p>公开时间：{formatTime(work.featuredAt, localTime)}</p> : null}
            </div>

            <div className="mt-5 flex flex-wrap gap-2">
              {canReuse ? <Link href={publicPromptIntentHref({ source: "work", id: work.id }, authenticated)} prefetch={false} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[var(--ink)] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[var(--accent)]">{authenticated ? "使用提示词" : "登录后使用提示词"}<ArrowUpRight aria-hidden className="size-4" /></Link> : null}
              <button
                type="button"
                disabled={!imageAvailable}
                onClick={() => void downloadImage(work.url)}
                className="inline-flex items-center gap-2 min-h-11 rounded-lg border border-[var(--line)] px-4 py-2 text-sm font-medium text-[var(--ink)] transition-colors hover:border-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Download className="size-4" />
                下载图片
              </button>
              {isFeaturedWork(work.showcaseStatus) ? <WorkShareButton url={detailUrl} /> : null}
              {isOwner ? (
                <Link
                  href="/works"
                  className="rounded-full border border-[var(--line)] px-4 py-2 text-sm text-[var(--ink)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  返回作品页
                </Link>
              ) : null}
            </div>
          </div>

          {isOwner ? <WorkShowcaseControls work={work} /> : null}

          <div className="border-b border-[var(--line)] pb-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-semibold text-[var(--ink)]">提示词</h2>
              {showPrompt ? (
                <button
                  type="button"
                  onClick={() => setShowPromptModal(true)}
                  className="inline-flex items-center gap-2 rounded-full border border-[var(--line)] px-3 py-1.5 text-xs text-[var(--ink)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  <FileText className="size-3.5" />
                  查看完整提示词
                </button>
              ) : null}
            </div>
            {showPrompt ? (
              <div className="mt-4 grid gap-3">
                <div>
                  <p className="mt-2 text-sm leading-7 text-[var(--ink)]">
                    {promptPreview}
                  </p>

                </div>
              </div>
            ) : (
              <p className="mt-4 rounded-[1.2rem] border border-dashed border-[var(--line)] bg-[var(--surface-strong)]/30 px-4 py-4 text-sm leading-relaxed text-[var(--ink-soft)]">
                作者未公开提示词。
              </p>
            )}
          </div>
        </aside>
      </div>

      {zoomTrigger && imageAvailable ? (
        <ImageLightbox src={work.url} returnFocus={zoomTrigger} onClose={closeZoom}>
          <button
            type="button"
            onClick={() => void downloadImage(work.url)}
            className="rounded-full bg-white/20 px-5 py-3 text-sm font-medium text-white backdrop-blur-md transition hover:bg-[var(--accent)]"
          >
            下载这张图
          </button>
        </ImageLightbox>
      ) : null}

      {showPrompt && showPromptModal ? (
        <PromptModal
          negativePrompt={work.negativePrompt}
          onClose={() => setShowPromptModal(false)}
          prompt={work.prompt ?? ""}
        />
      ) : null}
    </>
  );
}
