"use client";

import { AlertTriangle, ArrowLeftRight, Clock3, Download, RotateCcw, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type RefObject } from "react";

import { Alert } from "@/components/ui/alert";
import { getGenerationSizeLabel } from "@/lib/generation/sizes";
import { isImageAvailable } from "@/lib/storage/image-availability";
import { cn } from "@/lib/utils";

import { getGenerationDisplayStatus } from "../generation-display-status";
import { useWorkbenchResultMotion } from "../hooks/use-workbench-result-motion";
import type { GenerationItem, StudioGifQuote } from "../types";
import { describeSizeDowngrade, getImageDimensionLabel, getImageRatioLabel } from "../utils";
import { StudioGlyph } from "./studio-glyph";
import { getResultAspectRatio, WorkbenchResultMedia } from "./workbench-result-media";
import styles from "./workbench-result-stage.module.css";
import { ProofCompareTools, useProofCompare } from "./workbench-proof-compare";

type AddReferenceResult = { ok: true } | { ok: false; reason: string };

type WorkbenchResultStageProps = {
  record: GenerationItem | null;
  gifRetryQuote?: StudioGifQuote | null;
  retryQuote?: { total: number; channelName?: string; model?: string } | null;
  retryUnavailableReason?: string | null;
  panelVisible?: boolean;
  groupRef?: RefObject<HTMLDivElement | null>;
  cancelling?: boolean;
  retrying?: boolean;
  submissionPending?: boolean;
  cancelError?: string | null;
  onZoom: (url: string, meta?: { dimensionLabel?: string; ratioLabel?: string; recordId?: string; imageId?: string; trigger?: HTMLElement }) => void;
  onDownload: (url: string) => void;
  onAddToReference: (url: string) => AddReferenceResult | void;
  onGoToEdit?: () => void;
  onReuseConfig: (generation: GenerationItem) => void;
  onRetry: (generation: GenerationItem) => void;
  onCancel: (generation: GenerationItem) => void;
  className?: string;
};

// 挂载和回到前台均按真实任务创建时间重算，不累计浏览器延迟。
function WaitTimer({ createdAt, active }: { createdAt: string; active: boolean }) {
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

  return <span role="timer" aria-live="off" className={styles.timing}>已等待 {clock}</span>;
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

function ReferenceFeedback({ result, onGoToEdit }: { result: AddReferenceResult | null; onGoToEdit?: () => void }) {
  return (
    <div className={styles.feedback} aria-live="polite" data-error={result?.ok === false}>
      {result?.ok ? <>
        <span>已加入参考图</span>
        {onGoToEdit && <button type="button" className={styles.textLink} onClick={onGoToEdit}>去编辑</button>}
      </> : result?.reason}
    </div>
  );
}

export function WorkbenchResultStage({
  record, gifRetryQuote, retryQuote, retryUnavailableReason, panelVisible = true, groupRef,
  cancelling = false, retrying = false, submissionPending = false, cancelError, onZoom, onDownload,
  onAddToReference, onGoToEdit, onReuseConfig, onRetry, onCancel, className,
}: WorkbenchResultStageProps) {
  const { ref, active, visibleFrames, reducedMotion, revealing, finish } = useWorkbenchResultMotion(record, panelVisible);
  const retryQuoteId = useId();
  const compare = useProofCompare(record);
  const compareTrigger = useRef<HTMLButtonElement>(null);
  const [peeking, setPeeking] = useState(false);
  const face = peeking ? (compare.face === "A" ? "B" : "A") : compare.face;
  const status = record && getGenerationDisplayStatus(record, cancelling);
  const pending = record?.status === "pending";
  const cancelled = status === "cancelled";
  const terminalError = status === "failed" || cancelled;
  const isGif = record?.outputFormat === "gif";
  const activeQuote = isGif ? gifRetryQuote : retryQuote;
  const customQuote = Boolean(!isGif && retryQuote?.total === 0 && retryQuote.channelName?.includes("自填 API"));
  const quoteUnavailable = retryUnavailableReason || (!activeQuote
    ? isGif ? "当前无法使用原 GIF 渠道或模型。复用参数后再生成。" : "暂无当前积分报价。复用参数后再生成。"
    : null);
  const retryLabel = retrying ? "正在重新生成…" : activeQuote && !customQuote ? `重新生成 · ${activeQuote.total} 积分` : "重新生成";
  const durationLabel = pending ? null : formatDuration(record?.durationMs);
  const total = pending ? Math.max(1, Math.min(4, record.count || 1)) : record?.images.length ?? 0;
  const [width, height] = record ? getResultAspectRatio(record, pending ? undefined : record.images[0]).split("/").map(Number) : [1, 1];
  const [feedback, setFeedback] = useState<{ recordId: string; imageId: string; result: AddReferenceResult } | null>(null);
  if (feedback && feedback.recordId !== record?.id) setFeedback(null);

  return (
    <section ref={ref} aria-label="生成结果" className={cn(styles.stage, "flex", className)}
      onKeyDown={(event) => {
        if (compare.open && event.key === "Escape" && !event.defaultPrevented) {
          event.stopPropagation();
          compare.close();
          compareTrigger.current?.focus({ preventScroll: true });
        }
      }}>
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <h2>生成结果</h2>
          {record && (
            <div className={styles.statusGroup}>
              <span role="status" aria-live="polite" aria-label={status === "pending" ? "图片生成中" : undefined}
                tabIndex={-1} className={styles.status} data-status={status}>
                <i aria-hidden />
                {status === "pending" && "生成中"}
                {status === "cancelling" && "正在取消"}
                {cancelled && "已取消"}
                {status === "succeeded" && `已完成 · ${total} 张${isGif && total === 1 ? " GIF" : ""}`}
                {status === "failed" && "生成失败"}
              </span>
              {pending && <WaitTimer key={record.id} createdAt={record.createdAt} active={active} />}
              {durationLabel && <span className={styles.timing}><Clock3 aria-hidden className="size-3.5" />用时 {durationLabel}</span>}
            </div>
          )}
        </div>
        {record && !terminalError && (
          <div className={styles.actions}>
            {compare.enabled && <button type="button" ref={compareTrigger} aria-expanded={compare.open}
              aria-controls={compare.open ? compare.panelId : undefined} onClick={compare.toggle} className={styles.action}>
              <ArrowLeftRight aria-hidden className="size-4" />{compare.open ? "退出对比" : "对比校样"}
            </button>}
            <button type="button" onClick={() => onReuseConfig(record)} className={styles.action}>
              <StudioGlyph mark="reuse" className="size-4" />复用参数
            </button>
            {pending && <button type="button" disabled={status === "cancelling"} onClick={() => onCancel(record)} className={styles.action}>
              <X aria-hidden className="size-4" />取消生成
            </button>}
          </div>
        )}
      </div>

      {cancelError && status === "pending" && <Alert className="mx-4 mt-3 shrink-0 sm:mx-6">{cancelError}</Alert>}
      <div className={cn(styles.scroll, "premium-scrollbar")}>
        {compare.open && panelVisible && <ProofCompareTools key="compare-controls" compare={compare} peek={setPeeking} />}
        {!record ? (
          <div className={styles.empty}>
            <div className={styles.emptyPrint} aria-hidden><StudioGlyph mark="expose" className="size-8" /></div>
            <h3>第一张作品，从这里开始</h3>
            <p>生成的图片会出现在这里。</p>
            {onGoToEdit && <button type="button" onClick={onGoToEdit} className={styles.textLink}>开始创作</button>}
          </div>
        ) : terminalError ? (
          <div key={record.id} className={styles.failure} data-cancelled={cancelled}>
            <div className={styles.failureIcon} aria-hidden>{cancelled ? <X /> : <AlertTriangle />}</div>
            <h3>{cancelled ? "已取消生成" : record.status === "succeeded" ? "本次未返回图片" : "本次生成未能完成"}</h3>
            <p>{record.errorMessage || (cancelled ? "可复用参数再次生成。" : "未能生成图片，请稍后重试。")}</p>
            {quoteUnavailable ? <p className={styles.quote} id={retryQuoteId}>{quoteUnavailable}</p>
              : isGif && gifRetryQuote ? <p className={styles.quote} id={retryQuoteId}>GIF · {gifRetryQuote.frames} 帧 × {gifRetryQuote.frameDurationMs} ms · 基础 {gifRetryQuote.base} + {gifRetryQuote.frames} × {gifRetryQuote.perFrame} 积分</p>
                : retryQuote && <p className={styles.quote} id={retryQuoteId}>{[retryQuote.channelName, retryQuote.model].filter(Boolean).join(" · ") || "按当前渠道报价"}</p>}
            <div className={styles.actions}>
              <button type="button" disabled={submissionPending || retrying || Boolean(quoteUnavailable)} aria-busy={retrying}
                aria-describedby={retryQuoteId} onClick={() => onRetry(record)} className={cn(styles.action, styles.primary)}>
                <RotateCcw aria-hidden className="size-4" />{retryLabel}
              </button>
              <button type="button" onClick={() => onReuseConfig(record)} className={styles.action}>
                <StudioGlyph mark="reuse" className="size-4" />复用参数
              </button>
            </div>
          </div>
        ) : (
          <div key={record.id} ref={pending ? undefined : groupRef} className={styles.gallery} data-count={total} data-proof-layout={compare.open ? compare.layout : undefined} style={total === 1 ? { maxWidth: `min(46rem, ${Math.max(1, width / height * 66)}dvh)` } : undefined}>
            {Array.from({ length: total }, (_, index) => {
              const image = pending ? undefined : record.images[index];
              const imageAvailable = image && isImageAvailable(image.availability);
              const downgrade = image && describeSizeDowngrade(record, image);
              const dimensionLabel = image && getImageDimensionLabel(record, image);
              const ratioLabel = image && getImageRatioLabel(record, image);
              const result = feedback?.recordId === record.id && feedback.imageId === image?.id ? feedback.result : null;
              const mark = !compare.open ? undefined : image?.id === compare.a?.id ? "A" : image?.id === compare.b?.id ? "B" : undefined;
              const concealed = compare.open && (!mark || (compare.layout === "flip" && mark !== face));
              return (
                <article key={index} className={styles.card} data-proof-mark={mark} hidden={concealed}
                  aria-label={mark ? mark + " 号校样 · 第 " + (index + 1) + " 张" : undefined}>
                  <WorkbenchResultMedia record={record} index={index} total={total}
                    comparisonSelected={Boolean(mark) && panelVisible} active={active && visibleFrames.includes(index)} reducedMotion={reducedMotion} cancelling={status === "cancelling"}
                    reveal={revealing.some((item) => item.id === image?.id && item.url === image?.url)} onFinish={finish}
                    onZoom={(trigger) => {
                      if (image && imageAvailable) onZoom(image.url, { dimensionLabel, ratioLabel, recordId: record.id, imageId: image.id, trigger });
                    }} />
                  <div className={styles.footer}>
                    <p className={styles.caption}>
                      {total > 1 && <span className={styles.index}>{String(index + 1).padStart(2, "0")}</span>}
                      <span>{image ? [dimensionLabel, ratioLabel].filter(Boolean).join(" · ") : `${getGenerationSizeLabel(record.size)} · 请求尺寸`}</span>
                    </p>
                    {image && (
                      <div className={styles.mediaActions}>
                        <button type="button" aria-label="加入参考图" title="加入参考图" disabled={!imageAvailable}
                          onClick={() => {
                            const next = onAddToReference(image.url);
                            if (next) setFeedback({ recordId: record.id, imageId: image.id, result: next });
                          }} className={styles.action}>
                          <StudioGlyph mark="reference" className="size-4" /> <span className={styles.referenceText}>加入参考图</span>
                        </button>
                        <button type="button" disabled={!imageAvailable} onClick={() => onDownload(image.url)}
                          aria-label="下载保存" title="下载保存" className={styles.action}>
                          <Download aria-hidden className="size-4" /> <span className={styles.downloadText}>下载</span>
                        </button>
                      </div>
                    )}
                  </div>
                  {downgrade && <p className={styles.downgrade}>
                    <AlertTriangle aria-hidden className="size-3.5 shrink-0" />
                    {downgrade.shrunk ? "渠道降级了请求尺寸" : "渠道返回了不同尺寸"}：请求 {downgrade.requested}，实际 {downgrade.actual}
                  </p>}
                  {image && <ReferenceFeedback result={result} onGoToEdit={onGoToEdit} />}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
