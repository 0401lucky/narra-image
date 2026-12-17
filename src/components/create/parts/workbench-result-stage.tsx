"use client";

// 右栏「生成结果」纯图片画廊：直接聚焦生成结果图、点击放大查看、下载与加入参考图。
import {
  AlertTriangle,
  Clock3,
  Download,
  RotateCcw,
  Ruler,
  X,
} from "lucide-react";
import { useEffect, useState, type RefObject } from "react";

import { Alert } from "@/components/ui/alert";
import { getGenerationSizeLabel } from "@/lib/generation/sizes";
import { isImageAvailable } from "@/lib/storage/image-availability";
import { cn } from "@/lib/utils";

import { getGenerationDisplayStatus } from "../generation-display-status";
import { useWorkbenchResultMotion } from "../hooks/use-workbench-result-motion";
import type { GenerationItem, StudioGifQuote } from "../types";
import {
  describeSizeDowngrade,
  getImageDimensionLabel,
  getImageRatioLabel,
} from "../utils";
import { StudioGlyph } from "./studio-glyph";
import { WorkbenchResultMedia } from "./workbench-result-media";
import styles from "./workbench-result-stage.module.css";

type WorkbenchResultStageProps = {
  record: GenerationItem | null;
  gifRetryQuote?: StudioGifQuote | null;
  panelVisible?: boolean;
  groupRef?: RefObject<HTMLDivElement | null>;
  cancelling?: boolean;
  retrying?: boolean;
  submissionPending?: boolean;
  cancelError?: string | null;
  onZoom: (url: string, meta?: { dimensionLabel?: string; ratioLabel?: string; recordId?: string; imageId?: string }) => void;
  onDownload: (url: string) => void;
  onAddToReference: (url: string) => void;
  onReuseConfig: (generation: GenerationItem) => void;
  onRetry: (generation: GenerationItem) => void;
  onCancel: (generation: GenerationItem) => void;
  className?: string;
};

type WaitTimerProps = {
  createdAt: string;
  active: boolean;
};

// 首屏保留固定占位，挂载和回到前台都按任务创建时间重算，不累计浏览器延迟。
function WaitTimer({ createdAt, active }: WaitTimerProps) {
  const start = Date.parse(createdAt);
  const [elapsed, setElapsed] = useState<number | null>(null);
  useEffect(() => {
    if (!active || !Number.isFinite(start)) return;
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - start) / 1000)));
    tick();
    const handle = window.setInterval(tick, 1000);
    return () => window.clearInterval(handle);
  }, [active, start]);
  if (!Number.isFinite(start)) return null;
  const digits = (n: number) => String(n).padStart(2, "0");
  const clock = elapsed === null ? "--:--" : [
    ...(elapsed >= 3600 ? [Math.floor(elapsed / 3600)] : []),
    Math.floor(elapsed / 60) % 60,
    elapsed % 60,
  ].map(digits).join(":");

  return (
    <span role="timer" aria-live="off" className="whitespace-nowrap text-xs tabular-nums text-[var(--ink-soft)]">
      已等待 {clock}
    </span>
  );
}

function formatDuration(ms: number | null | undefined) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
  const totalSeconds = Math.max(1, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) return `${seconds}秒`;
  if (seconds === 0) return `${minutes}分钟`;
  return `${minutes}分${seconds}秒`;
}

function getGalleryGridClass(itemCount: number) {
  if (itemCount <= 1) return "max-w-[400px] grid-cols-1";
  if (itemCount === 3) return "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3";
  return "max-w-4xl grid-cols-1 sm:grid-cols-2";
}

export function WorkbenchResultStage({
  record,
  gifRetryQuote,
  panelVisible = true,
  groupRef,
  cancelling = false,
  retrying = false,
  submissionPending = false,
  cancelError,
  onZoom,
  onDownload,
  onAddToReference,
  onReuseConfig,
  onRetry,
  onCancel,
  className,
}: WorkbenchResultStageProps) {
  const { ref, active, reducedMotion, revealing, finish } = useWorkbenchResultMotion(record, panelVisible);
  const status = record && getGenerationDisplayStatus(record, cancelling);
  const pending = record?.status === "pending";
  const cancelled = status === "cancelled";
  const gifRetryUnavailable = record?.outputFormat === "gif" && !gifRetryQuote;
  const retryLabel = retrying ? "正在重新生成…" : gifRetryQuote ? `重新生成 · ${gifRetryQuote.total} 积分` : "重新生成";
  const durationLabel = pending ? null : formatDuration(record?.durationMs);
  const total = pending ? Math.max(1, Math.min(4, record.count || 1)) : record?.images.length ?? 0;

  return (
    <section
      ref={ref}
      aria-label="生成结果"
      className={cn(
        styles.stage,
        "flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[radial-gradient(circle_at_74%_10%,rgba(217,100,58,0.07),transparent_32%),linear-gradient(180deg,#faf6ef_0%,#f2e9dc_100%)]",
        className,
      )}
    >
      {/* 顶栏 */}
      <div className={cn(styles.header, "flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--line)]/70 bg-[#fffaf2]/78 px-4 py-3 backdrop-blur-sm sm:px-5")}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold tracking-tight text-[var(--ink)]">生成结果</h2>
          {record && (
            <>
              <span
                role="status"
                aria-live="polite"
                aria-label={status === "pending" ? "图片生成中" : undefined}
                tabIndex={-1}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold",
                  status === "pending" && "bg-[#f9e9d9] text-[#914021]",
                  (status === "cancelling" || cancelled) && "bg-[#eee9e3] text-[#645952]",
                  status === "succeeded" && "bg-emerald-50 text-emerald-700",
                  status === "failed" && "bg-rose-50 text-rose-700",
                )}
              >
                <span aria-hidden className="size-1.5 rounded-full bg-current" />
                {status === "pending" && "生成中"}
                {status === "cancelling" && "正在取消"}
                {cancelled && "已取消"}
                {status === "succeeded" && `已完成 · ${total} 张${record.outputFormat === "gif" && total === 1 ? " GIF" : ""}`}
                {status === "failed" && "生成失败"}
              </span>
              {pending && <WaitTimer key={record.id} createdAt={record.createdAt} active={active} />}
              {durationLabel && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--line)]/80 bg-white/75 px-2.5 py-0.5 text-[11px] text-[var(--ink-soft)]">
                  <Clock3 aria-hidden className="size-3" />
                  用时 {durationLabel}
                </span>
              )}
            </>
          )}
        </div>

        {record && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onReuseConfig(record)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--line)] bg-white/85 px-3 py-1.5 text-xs font-semibold text-[var(--ink)] shadow-2xs transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              <StudioGlyph mark="reuse" className="size-3.5" />
              复用参数
            </button>
            {pending && (
              <button
                type="button"
                disabled={status === "cancelling"}
                onClick={() => onCancel(record)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[var(--line)] bg-white/85 px-3 py-1.5 text-xs font-semibold text-[var(--ink-soft)] transition enabled:hover:border-rose-300 enabled:hover:bg-rose-50 enabled:hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <X aria-hidden className="size-3.5" />
                取消生成
              </button>
            )}
            {(status === "failed" || cancelled) && (
              <button
                type="button"
                disabled={submissionPending || retrying || gifRetryUnavailable}
                aria-busy={retrying}
                onClick={() => onRetry(record)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#24170f] px-3 py-1.5 text-xs font-semibold text-white transition enabled:hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <RotateCcw aria-hidden className="size-3.5" />
                {retryLabel}
              </button>
            )}
          </div>
        )}
      </div>

      {/* 主画廊内容（直接展示图片 / 生成卡片，不堆砌重复提示词块） */}
      {cancelError && status === "pending" && <Alert className="mx-4 mt-3 shrink-0 sm:mx-6">{cancelError}</Alert>}
      <div className="premium-scrollbar flex-1 overflow-y-auto px-4 py-5 [scrollbar-gutter:stable] sm:px-6">
        {!record ? (
          <div className="motion-fade-up mx-auto flex h-full max-w-md flex-col items-center justify-center text-center">
            <div className="mb-4 flex size-16 items-center justify-center rounded-3xl border border-[var(--line)] bg-[#fffaf2] shadow-[0_14px_30px_rgba(84,52,29,0.08)]">
              <StudioGlyph mark="expose" className="size-7 text-[var(--accent)]" />
            </div>
            <h3 className="text-base font-semibold text-[var(--ink)]">准备好开始创作了吗</h3>
            <p className="mt-2 text-xs leading-relaxed text-[var(--ink-soft)]">
              在中间「生图工作台」填写提示词或拖入参考图，点击「开始生成」后，图片会直接在这里呈现。
            </p>
          </div>
        ) : status === "failed" || cancelled ? (
          <div
            key={record.id}
            className={cn(
              "motion-fade-up max-w-xl rounded-2xl border p-5 shadow-2xs",
              cancelled ? "border-[var(--line)] bg-[#fffaf2] text-[var(--ink)]" : "border-rose-200 bg-rose-50/85 text-rose-700",
            )}
          >
            <p className="text-sm font-semibold">
              {cancelled ? "已取消生成" : record.status === "succeeded" ? "本次未返回图片" : "本次生成未能完成"}
            </p>
            <p className="mt-1.5 text-xs leading-relaxed [overflow-wrap:anywhere]">
              {record.errorMessage || (cancelled ? "可复用参数再次生成。" : "生成失败或图片未能成功返回，预扣积分已按规则处理。")}
            </p>
            {record.outputFormat === "gif" && (
              <p className="mt-2 text-xs leading-relaxed">
                {gifRetryQuote
                  ? `重新生成 GIF · ${gifRetryQuote.frames} 帧 × ${gifRetryQuote.frameDurationMs} ms，按现价 ${gifRetryQuote.base} + ${gifRetryQuote.frames} × ${gifRetryQuote.perFrame} = ${gifRetryQuote.total} 积分。`
                  : "当前无法使用原 GIF 渠道或模型，未自动切换其他格式。"}
              </p>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={submissionPending || retrying || gifRetryUnavailable}
                aria-busy={retrying}
                onClick={() => onRetry(record)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#24170f] px-3.5 py-2 text-xs font-semibold text-white transition enabled:hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <RotateCcw aria-hidden className="size-3.5" />
                {retryLabel}
              </button>
              <button
                type="button"
                onClick={() => onReuseConfig(record)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[var(--line)] bg-white px-3.5 py-2 text-xs font-semibold text-[var(--ink)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <StudioGlyph mark="reuse" className="size-3.5" />
                复用参数修改
              </button>
            </div>
          </div>
        ) : (
          <div
            key={record.id}
            ref={pending ? undefined : groupRef}
            className={cn("grid items-start gap-4", getGalleryGridClass(total))}
          >
            {Array.from({ length: total }, (_, index) => {
              const image = pending ? undefined : record.images[index];
              const imageAvailable = image && isImageAvailable(image.availability);
              const downgrade = image && describeSizeDowngrade(record, image);
              const dimensionLabel = image && getImageDimensionLabel(record, image);
              const ratioLabel = image && getImageRatioLabel(record, image);

              return (
                <article
                  key={index}
                  className={cn(styles.card, "min-w-0 overflow-hidden rounded-2xl border border-[var(--line)] bg-[#fffcf7] shadow-[0_14px_34px_rgba(84,52,29,0.09)]")}
                >
                  <WorkbenchResultMedia
                    record={record}
                    index={index}
                    total={total}
                    active={active}
                    reducedMotion={reducedMotion}
                    cancelling={status === "cancelling"}
                    reveal={revealing.some((item) => item.id === image?.id)}
                    onFinish={finish}
                    onZoom={() => {
                      if (image && imageAvailable) {
                        onZoom(image.url, { dimensionLabel, ratioLabel, recordId: record.id, imageId: image.id });
                      }
                    }}
                  />

                  {downgrade && (
                    <div
                      className="flex items-start gap-1.5 border-t border-amber-400/35 bg-amber-50 px-3.5 py-2 text-[11px] leading-snug text-amber-800"
                      title="渠道返回的实际像素与请求不一致，常见于部分上游渠道对超大尺寸的静默降级"
                    >
                      <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                      <span>
                        {downgrade.shrunk ? "渠道降级了请求尺寸" : "渠道返回了不同尺寸"}：请求 {downgrade.requested}，实际 {downgrade.actual}
                      </span>
                    </div>
                  )}

                  {!image && total > 1 && (
                    <div className={cn(styles.footer, "items-center border-t border-[var(--line)]/60 bg-[#fffaf2]/92 text-[11px] text-[var(--ink-soft)]")}>
                      <span className="inline-flex items-center gap-1"><Ruler aria-hidden className="size-3" />请求尺寸</span>
                      <span className="font-medium text-[var(--ink)]">{getGenerationSizeLabel(record.size)}</span>
                    </div>
                  )}
                  {image && (
                    <div className={cn(styles.footer, "border-t border-[var(--line)]/60 bg-[#fffaf2]/92")}>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ink-soft)]">
                        <span className="inline-flex items-center gap-1 font-medium text-[var(--ink)]">
                          <Ruler aria-hidden className="size-3 text-[var(--ink-soft)]" />
                          {dimensionLabel}
                          <span className="text-[var(--ink-soft)]">· {ratioLabel}</span>
                        </span>
                        {durationLabel && <span className={styles.duration}>{durationLabel}</span>}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-label="加入参考图"
                          title="加入参考图"
                          disabled={!imageAvailable}
                          onClick={() => onAddToReference(image.url)}
                          className="inline-flex flex-auto cursor-pointer whitespace-nowrap items-center justify-center gap-1.5 rounded-xl border border-[var(--line)] bg-[#f4ebde] px-2.5 py-1.5 text-xs font-semibold text-[var(--ink)] transition hover:border-[var(--accent)] hover:bg-[#fff4e8] hover:text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <StudioGlyph mark="reference" className="size-3.5" />
                          <span className={styles.referenceText}>加入参考图</span>
                        </button>
                        <button
                          type="button"
                          disabled={!imageAvailable}
                          onClick={() => onDownload(image.url)}
                          aria-label="下载保存"
                          title="下载保存"
                          className="inline-flex flex-auto cursor-pointer items-center justify-center gap-1 rounded-xl border border-[var(--line)] bg-white px-3 py-1.5 text-xs font-medium text-[var(--ink-soft)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <Download aria-hidden className="size-3.5" />
                          <span className={styles.downloadText}>下载</span>
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
