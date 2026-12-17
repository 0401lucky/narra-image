"use client";

/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { useCallback, useState } from "react";
import { Download, Expand, FileText } from "lucide-react";

import type { SerializedPublicWorkDetail, SerializedWork } from "@/lib/prisma-mappers";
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
} & (
  | { isOwner: true; work: SerializedWork }
  | { isOwner: false; work: SerializedPublicWorkDetail }
);

export function WorkDetailPanel({
  detailUrl,
  isOwner,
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
  const promptPreview = buildPromptPreview(work.prompt ?? "", 150);
  const displayImageUrl = getDetailImageUrl(work.url);
  const imageAvailable = isImageAvailable(work.availability);

  return (
    <>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="studio-card overflow-hidden rounded-[1.8rem] p-3 md:p-4" data-testid="work-image" data-availability={work.availability ?? "available"}>
          {imageAvailable ? <button
            type="button"
            aria-haspopup="dialog"
            title="查看大图"
            onClick={(event) => setZoomTrigger(event.currentTarget)}
            className="group relative block w-full overflow-hidden rounded-[1.4rem] border border-[var(--line)] bg-[var(--surface-strong)]/40"
          >
            <img
              src={displayImageUrl}
              alt="作品图片"
              decoding="async"
              className="mx-auto max-h-[56vh] w-auto max-w-full object-contain transition duration-500 group-hover:scale-[1.01] md:max-h-[62vh]"
            />
            <span className="absolute right-4 top-4 rounded-full bg-black/55 p-2 text-white opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-100">
              <Expand aria-hidden className="size-4" />
            </span>
          </button> : <ImageUnavailable availability={work.availability} className="min-h-80 rounded-[1.4rem]" />}
        </div>

        <aside className="grid gap-4 self-start">
          <div className="studio-card rounded-[1.8rem] p-4 md:p-5">
            <div className="flex flex-wrap items-center gap-3">
              <WorkStatusBadge status={work.showcaseStatus} />
              {isFeaturedWork(work.showcaseStatus) ? (
                <span className="text-sm text-[var(--ink-soft)]">
                  {work.authorNickname || "匿名创作者"}
                </span>
              ) : null}
            </div>

            <h1 className="mt-4 text-2xl font-semibold tracking-tight text-[var(--ink)] md:text-[2rem]">
              单图作品详情
            </h1>

            <div className="mt-4 grid gap-2.5 text-sm text-[var(--ink-soft)]">
              <p>模型：{work.model}</p>
              <p>尺寸：{work.size}</p>
              <p>作品创建时间：{formatTime(work.createdAt, localTime)}</p>
              {work.featuredAt ? <p>公开时间：{formatTime(work.featuredAt, localTime)}</p> : null}
            </div>

            <div className="mt-5 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!imageAvailable}
                onClick={() => void downloadImage(work.url)}
                className="inline-flex items-center gap-2 rounded-full bg-[var(--ink)] px-4 py-2 text-sm font-medium text-white transition hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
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

          <div className="studio-card rounded-[1.8rem] p-4 md:p-5">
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
                  <p className="text-sm font-medium text-[var(--ink-soft)]">主提示词摘要</p>
                  <p className="mt-2 text-sm leading-7 text-[var(--ink)]">
                    {promptPreview}
                  </p>
                  <p className="mt-3 text-xs text-[var(--ink-soft)]">
                    详情页默认只展示摘要，完整提示词通过弹窗查看，避免页面过长。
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
