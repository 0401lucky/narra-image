"use client";

/* eslint-disable @next/next/no-img-element */

import type {
  GeneratedVideo,
  GenerationImage,
  GenerationJob,
  User,
} from "@prisma/client";
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileSearch,
  FileSpreadsheet,
  FileText,
  Film,
  ImageIcon,
  KeyRound,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { Fragment, useMemo, useState, useTransition } from "react";

import { downloadImage } from "@/components/works/download-image";
import { ImageLightbox } from "@/components/works/image-lightbox";
import { PromptModal } from "@/components/works/prompt-modal";
import { getThumbUrl } from "@/lib/image-url";
import {
  getImageAvailability,
  imageUnavailableMessage,
  type ImageAvailabilitySource,
} from "@/lib/storage/image-availability";
import type { ImageAvailability } from "@/lib/types";
import { cn } from "@/lib/utils";
import { CleanupFailedButton } from "../cleanup-failed-button";
import { useAdminToast } from "../hooks/use-admin-toast";
import { AdminConfirmDialog, AdminModal } from "../ui/admin-modal";
import {
  buildGenerationsFilterUrl,
  GENERATION_PAGE_SIZE_OPTIONS,
  type GenerationPageSize,
  type GenerationsFilterState,
} from "./filter-url";
import type { ADMIN_LOG_FIELDS } from "./log-query";

export type GenerationAdminJob = Pick<GenerationJob, keyof typeof ADMIN_LOG_FIELDS> & {
  apiKey?: { id: string; keyPrefix: string; name: string } | null;
  channelName?: string | null;
  channelSlug?: string | null;
  images: Array<
    GenerationImage &
      ImageAvailabilitySource & { availability?: ImageAvailability }
  >;
  user: Pick<User, "email" | "nickname">;
  videos?: GeneratedVideo[];
};

type AdminImagePreview = { id: string | null; url: string };

function adminImageAvailability(image: GenerationAdminJob["images"][number]) {
  return image.availability ?? getImageAvailability(image);
}

function getUserDisplayName(user: GenerationAdminJob["user"] | null | undefined) {
  return user?.nickname?.trim() || user?.email || "未知用户";
}

export function isGenerationCoordinationRequired(job: GenerationAdminJob) {
  return (
    job.contractVersion >= 1 &&
    (job.handoffState === "UNKNOWN" || job.errorCode === "HANDOFF_UNKNOWN")
  );
}

export function getGenerationStatusBadge(job: GenerationAdminJob): {
  className: string;
  dotClassName: string;
  label: string;
} {
  if (isGenerationCoordinationRequired(job)) {
    return {
      className: "border-amber-300 bg-amber-50 text-amber-800",
      dotClassName: "bg-amber-500",
      label: "需人工协调",
    };
  }
  if (job.status === "PENDING" || job.status === "PROCESSING") {
    return {
      className: "border-sky-200 bg-sky-50 text-sky-800",
      dotClassName: "bg-sky-500 animate-pulse",
      label: "生成中",
    };
  }
  if (job.status === "FAILED") {
    return {
      className: "border-rose-200 bg-rose-50 text-rose-700",
      dotClassName: "bg-rose-500",
      label: "已失败",
    };
  }
  return {
    className: "border-emerald-200 bg-emerald-50 text-emerald-800",
    dotClassName: "bg-emerald-500",
    label: "已完成",
  };
}

function isVideoJob(job: GenerationAdminJob) {
  return (
    job.generationType === "TEXT_TO_VIDEO" ||
    job.generationType === "IMAGE_TO_VIDEO"
  );
}

function getMissingMediaLabel(job: GenerationAdminJob) {
  const image = job.images[0];
  if (image && adminImageAvailability(image) !== "available") {
    return imageUnavailableMessage(adminImageAvailability(image));
  }
  if (isGenerationCoordinationRequired(job)) return "待协调";
  if (job.status === "PENDING" || job.status === "PROCESSING") return "生成中";
  if (job.status === "FAILED") return "已失败";
  return isVideoJob(job) ? "视频缺失" : "图片缺失";
}

function readableAdminImage(job: GenerationAdminJob) {
  return job.images.find(
    (image) => adminImageAvailability(image) === "available" && image.url,
  );
}

function readableAdminVideo(job: GenerationAdminJob) {
  return job.videos?.find((video) => Boolean(video.url));
}

export function getCreditLabel(job: GenerationAdminJob) {
  if (isGenerationCoordinationRequired(job)) {
    return job.creditsSpent > 0 ? `保留 ${job.creditsSpent}` : "未扣积分";
  }
  if (job.status === "FAILED") {
    if (job.creditsSpent > 0 && !job.refundAppliedAt) {
      return `待处理 ${job.creditsSpent}`;
    }
    return job.refundAppliedAt ? "已退还" : "未扣分";
  }
  if (
    (job.status === "PENDING" || job.status === "PROCESSING") &&
    job.creditsSpent > 0
  ) {
    return `预扣 -${job.creditsSpent}`;
  }
  return `-${job.creditsSpent}`;
}

export function getProviderModeLabel(job: GenerationAdminJob) {
  return job.providerMode === "BUILT_IN" ? "内置渠道" : "自填渠道";
}

export function getGenerationTypeLabel(job: GenerationAdminJob) {
  switch (job.generationType) {
    case "IMAGE_TO_IMAGE":
      return "图生图";
    case "TEXT_TO_VIDEO":
      return "文生视频";
    case "IMAGE_TO_VIDEO":
      return "图生视频";
    default:
      return "文生图";
  }
}

export function getClientSourceLabel(job: GenerationAdminJob) {
  return job.clientSource === "API" ? "API 调用" : "网页端";
}

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function formatLogTimeShort(value: Date | string) {
  const date = new Date(value);
  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(
    date.getHours(),
  )}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

function formatLogTimeFull(value: Date | string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "2-digit",
    second: "2-digit",
    year: "numeric",
  }).format(new Date(value));
}

function getLatencyInfo(job: GenerationAdminJob): {
  className: string;
  label: string;
  ms: number | null;
} {
  if (job.status === "PENDING" || job.status === "PROCESSING") {
    return {
      className: "border-sky-200 bg-sky-50 text-sky-700",
      label: "运行中",
      ms: null,
    };
  }
  if (!job.completedAt) {
    return {
      className: "border-[var(--line)] bg-[#faf7f1] text-[var(--ink-soft)]",
      label: "—",
      ms: null,
    };
  }
  const start = new Date(job.startedAt ?? job.createdAt).getTime();
  const end = new Date(job.completedAt).getTime();
  const ms = Math.max(0, end - start);
  const label =
    ms < 1000
      ? `${ms}ms`
      : ms < 60_000
        ? `${(ms / 1000).toFixed(1)}s`
        : `${Math.floor(ms / 60_000)}m${Math.round((ms % 60_000) / 1000)}s`;

  if (ms < 10_000) {
    return {
      className: "border-emerald-200 bg-emerald-50/80 text-emerald-700",
      label,
      ms,
    };
  }
  if (ms < 30_000) {
    return {
      className: "border-amber-200 bg-amber-50/80 text-amber-800",
      label,
      ms,
    };
  }
  return {
    className: "border-rose-200 bg-rose-50/80 text-rose-700",
    label,
    ms,
  };
}

function formatSpecSummary(job: GenerationAdminJob) {
  const parts: string[] = [];
  if (isVideoJob(job)) {
    if (job.durationSeconds) parts.push(`${job.durationSeconds}s`);
    if (job.aspectRatio) parts.push(job.aspectRatio);
    else if (job.size) parts.push(job.size);
  } else {
    if (job.size) parts.push(job.size);
    if (job.count > 1) parts.push(`×${job.count}`);
  }
  return parts.join(" · ");
}

function escapeCsvField(value: string | number | null | undefined) {
  const str = String(value ?? "");
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildUsageLogsCsv(jobs: GenerationAdminJob[]) {
  const header = [
    "时间",
    "任务ID",
    "状态",
    "类型",
    "调用入口",
    "用户邮箱",
    "用户昵称",
    "API令牌",
    "渠道模式",
    "渠道名称",
    "模型",
    "规格",
    "耗时",
    "重试次数",
    "积分结算",
    "错误码",
    "错误信息",
    "提示词",
  ];
  const rows = jobs.map((job) => {
    const latency = getLatencyInfo(job);
    const badge = getGenerationStatusBadge(job);
    return [
      new Date(job.createdAt).toISOString(),
      job.id,
      badge.label,
      getGenerationTypeLabel(job),
      getClientSourceLabel(job),
      job.user?.email ?? "",
      job.user?.nickname ?? "",
      job.apiKey ? `${job.apiKey.name} (${job.apiKey.keyPrefix})` : "",
      getProviderModeLabel(job),
      job.channelName ?? job.providerLabel ?? "",
      job.model,
      formatSpecSummary(job),
      latency.label,
      job.attemptCount,
      getCreditLabel(job),
      job.errorCode ?? "",
      job.errorMessage ?? "",
      job.prompt,
    ]
      .map(escapeCsvField)
      .join(",");
  });
  return `﻿${[header.join(","), ...rows].join("\r\n")}`;
}

function SourceImageMiniStrip({
  onZoom,
  urls,
}: {
  onZoom: (url: string) => void;
  urls: string[];
}) {
  if (urls.length === 0) return null;
  const visibleUrls = urls.slice(0, 2);
  const remaining = urls.length - visibleUrls.length;

  return (
    <div className="flex shrink-0 items-center gap-1">
      {visibleUrls.map((url, index) => (
        <button
          key={`${url}-${index}`}
          type="button"
          onClick={() => onZoom(url)}
          className="group relative overflow-hidden rounded-md border border-amber-300 bg-amber-50/70 transition hover:border-amber-500"
          title={`查看参考图 ${index + 1}`}
          aria-label={`查看参考图 ${index + 1}`}
        >
          <img
            src={getThumbUrl(url, 96)}
            alt={`参考图 ${index + 1}`}
            loading="lazy"
            decoding="async"
            className="size-7 object-cover"
          />
          <span className="absolute inset-x-0 bottom-0 bg-amber-950/65 px-0.5 text-center text-[8px] leading-tight text-white opacity-0 transition group-hover:opacity-100">
            参考
          </span>
        </button>
      ))}
      {remaining > 0 ? (
        <span className="inline-flex size-7 items-center justify-center rounded-md border border-amber-200 bg-amber-50 font-mono text-[10px] font-semibold text-amber-800">
          +{remaining}
        </span>
      ) : null}
    </div>
  );
}

export type GenerationUsageLogTableProps = {
  failedCount?: number;
  filters?: GenerationsFilterState;
  jobs: GenerationAdminJob[];
  onInspectJob?: (job: GenerationAdminJob) => void;
};

export function GenerationUsageLogTable({
  failedCount,
  filters,
  jobs,
  onInspectJob,
}: GenerationUsageLogTableProps) {
  const router = useRouter();
  const toast = useAdminToast();
  const [isPending, startTransition] = useTransition();
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [promptJob, setPromptJob] = useState<GenerationAdminJob | null>(null);
  const [zoomedGeneratedImage, setZoomedGeneratedImage] =
    useState<AdminImagePreview | null>(null);
  const [previewVideoUrl, setPreviewVideoUrl] = useState<string | null>(null);
  const [zoomedSourceImage, setZoomedSourceImage] = useState<string | null>(
    null,
  );
  const [deleteTargetIds, setDeleteTargetIds] = useState<string[] | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  const visibleJobs = useMemo(
    () => jobs.filter((job) => !hiddenIds.has(job.id)),
    [hiddenIds, jobs],
  );
  const selectedVisibleCount = visibleJobs.filter((job) =>
    selectedIds.has(job.id),
  ).length;
  const allSelected =
    visibleJobs.length > 0 && selectedVisibleCount === visibleJobs.length;
  const deleteCount = deleteTargetIds?.length ?? 0;

  function applyQuickFilter(patch: Partial<GenerationsFilterState>) {
    if (typeof router.push !== "function") return;
    const base: Partial<GenerationsFilterState> = filters ?? {};
    router.push(
      buildGenerationsFilterUrl({
        ...base,
        ...patch,
        page: 1,
      }),
    );
  }

  function toggleAll() {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (allSelected) {
        visibleJobs.forEach((job) => next.delete(job.id));
      } else {
        visibleJobs.forEach((job) => next.add(job.id));
      }
      return next;
    });
  }

  function toggleOne(id: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function toggleExpanded(id: string) {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  async function handleCopyText(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopyFeedback(`${label}已复制`);
      toast.success(`${label}已复制`, text.length > 60 ? `${text.slice(0, 60)}…` : text);
    } catch {
      setCopyFeedback("复制失败，请手动复制");
      toast.error("复制失败", "浏览器拒绝写入剪贴板");
    }
  }

  async function handleCopyMediaUrl(job: GenerationAdminJob) {
    const url = readableAdminImage(job)?.url ?? readableAdminVideo(job)?.url;
    if (!url) return;
    await handleCopyText("媒体地址", url);
  }

  function handleExportCsv() {
    if (visibleJobs.length === 0) return;
    try {
      const csv = buildUsageLogsCsv(visibleJobs);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      a.href = url;
      a.download = `narra-usage-logs-${stamp}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success("使用日志已导出", `已导出当前页 ${visibleJobs.length} 条日志`);
    } catch {
      toast.error("导出 CSV 失败");
    }
  }

  function handleRefresh() {
    startTransition(() => {
      router.refresh();
    });
  }

  async function handleConfirmDelete() {
    if (!deleteTargetIds?.length) return;
    setDeleteError(null);
    setIsDeleting(true);
    try {
      const response = await fetch("/api/admin/generations", {
        body: JSON.stringify({ ids: deleteTargetIds }),
        headers: { "Content-Type": "application/json" },
        method: "DELETE",
      });
      const result = (await response.json().catch(() => ({}))) as {
        data?: {
          deletedIds?: string[];
          protectedIds?: string[];
        };
        error?: string;
      };
      if (!response.ok) {
        const msg = result.error || "删除失败，请稍后再试";
        setDeleteError(msg);
        toast.error("删除生成记录失败", msg);
        return;
      }

      const deletedIds = result.data?.deletedIds ?? [];
      const protectedIds = result.data?.protectedIds ?? [];
      setHiddenIds((current) => {
        const next = new Set(current);
        deletedIds.forEach((id) => next.add(id));
        return next;
      });
      setSelectedIds((current) => {
        const next = new Set(current);
        deletedIds.forEach((id) => next.delete(id));
        return next;
      });
      if (protectedIds.length > 0) {
        const msg = `已删除 ${deletedIds.length} 条；${protectedIds.length} 条契约任务需保留协调证据，未删除。`;
        setCopyFeedback(msg);
        toast.warning("部分记录受契约保护", msg);
      } else if (deletedIds.length > 0) {
        const msg = `已删除 ${deletedIds.length} 条记录。`;
        setCopyFeedback(msg);
        toast.success("删除成功", msg);
      } else {
        setCopyFeedback("没有记录被删除，列表已刷新。");
      }
      setDeleteTargetIds(null);
      startTransition(() => {
        router.refresh();
      });
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <>
      <div className="studio-card overflow-hidden">
        {/* 日志工具栏 */}
        <div className="flex flex-col gap-2.5 border-b border-[var(--line)] bg-[#faf7f1] px-4 py-2.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--ink-soft)]">
            <span>
              已选{" "}
              <span className="font-mono font-semibold tabular-nums text-[var(--ink)]">
                {selectedVisibleCount}
              </span>{" "}
              条 · 本页共{" "}
              <span className="font-mono font-semibold tabular-nums text-[var(--ink)]">
                {visibleJobs.length}
              </span>{" "}
              条
            </span>
            <span className="hidden text-[11px] text-[var(--ink-soft)]/75 xl:inline">
              提示：点击表内渠道、用户、令牌或模型标签可一键追加筛选
            </span>
            {copyFeedback ? (
              <span className="font-medium text-[#b54722]">{copyFeedback}</span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {filters ? (
              <label className="inline-flex items-center gap-1.5 text-xs text-[var(--ink-soft)]">
                <span className="sr-only">每页条数</span>
                <select
                  aria-label="每页显示条数"
                  value={filters.pageSize}
                  onChange={(e) =>
                    applyQuickFilter({
                      pageSize: Number(e.target.value) as GenerationPageSize,
                    })
                  }
                  className="rounded-lg border border-[var(--admin-line)] bg-white px-2 py-1.5 font-mono text-xs text-[var(--ink)] outline-none"
                >
                  {GENERATION_PAGE_SIZE_OPTIONS.map((size) => (
                    <option key={size} value={size}>
                      {size} 条/页
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            <button
              type="button"
              onClick={handleRefresh}
              disabled={isPending}
              title="刷新日志列表"
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-white px-2.5 py-1.5 text-xs font-medium text-[var(--ink-soft)] transition hover:border-[#c85a32] hover:text-[#c85a32] disabled:opacity-50"
            >
              <RefreshCw
                className={cn("size-3.5", isPending && "animate-spin")}
                aria-hidden
              />
              刷新
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={visibleJobs.length === 0}
              title="导出当前页可见日志为 CSV"
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-white px-2.5 py-1.5 text-xs font-medium text-[var(--ink-soft)] transition hover:border-[#c85a32] hover:text-[#c85a32] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <FileSpreadsheet className="size-3.5" aria-hidden />
              导出 CSV
            </button>

            {typeof failedCount === "number" ? (
              <CleanupFailedButton compact failedCount={failedCount} />
            ) : null}

            <button
              type="button"
              onClick={toggleAll}
              disabled={visibleJobs.length === 0}
              className="rounded-lg border border-[var(--line)] bg-white px-2.5 py-1.5 text-xs font-medium text-[var(--ink-soft)] transition hover:border-[#c85a32] hover:text-[#c85a32] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {allSelected ? "取消全选" : "全选本页"}
            </button>

            <button
              type="button"
              disabled={selectedVisibleCount === 0 || isDeleting || isPending}
              onClick={() =>
                setDeleteTargetIds(
                  visibleJobs
                    .filter((job) => selectedIds.has(job.id))
                    .map((job) => job.id),
                )
              }
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Trash2 className="size-3.5" aria-hidden />
              批量删除
            </button>
          </div>
        </div>

        {/* 移动端紧凑日志流 */}
        <div className="grid gap-2.5 p-3 lg:hidden">
          {visibleJobs.map((job) => {
            const image = readableAdminImage(job);
            const video = readableAdminVideo(job);
            const checked = selectedIds.has(job.id);
            const badge = getGenerationStatusBadge(job);
            const latency = getLatencyInfo(job);
            return (
              <article
                key={job.id}
                className={cn(
                  "rounded-xl border border-[var(--line)] bg-white p-3 text-xs transition",
                  checked && "ring-2 ring-[#c85a32]/30",
                )}
              >
                <div className="flex items-center justify-between gap-2 border-b border-[var(--line)]/60 pb-2">
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={`选择生成记录 ${job.id}`}
                      checked={checked}
                      onChange={() => toggleOne(job.id)}
                      className="size-4 shrink-0 rounded accent-[#c85a32]"
                    />
                    <span className="font-mono text-[11px] tabular-nums text-[var(--ink-soft)]">
                      {formatLogTimeShort(job.createdAt)}
                    </span>
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                        badge.className,
                      )}
                    >
                      <span
                        className={cn("size-1.5 rounded-full", badge.dotClassName)}
                      />
                      {badge.label}
                    </span>
                  </div>
                  <span className="font-mono text-xs font-semibold tabular-nums text-[var(--admin-ink-credit)]">
                    {getCreditLabel(job)}
                  </span>
                </div>

                <div className="mt-2.5 flex items-start gap-2.5">
                  {image ? (
                    <button
                      type="button"
                      onClick={() =>
                        setZoomedGeneratedImage({ id: image.id, url: image.url })
                      }
                      className="shrink-0 overflow-hidden rounded-lg border border-[var(--line)] bg-[#f4ede1]"
                      title="查看生成图片"
                      aria-label={`查看生成图片 ${job.id}`}
                    >
                      <img
                        src={getThumbUrl(image.url, 128)}
                        alt="生成预览"
                        loading="lazy"
                        decoding="async"
                        className="size-12 object-cover"
                      />
                    </button>
                  ) : video ? (
                    <button
                      type="button"
                      onClick={() => setPreviewVideoUrl(video.url)}
                      className="relative flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-violet-200 bg-violet-50 text-violet-700"
                      aria-label={`预览生成视频 ${job.id}`}
                    >
                      {video.posterUrl ? (
                        <img
                          src={getThumbUrl(video.posterUrl, 128)}
                          alt="视频封面"
                          className="size-full object-cover"
                        />
                      ) : (
                        <Film className="size-5" aria-hidden />
                      )}
                    </button>
                  ) : (
                    <div className="flex size-12 shrink-0 items-center justify-center rounded-lg border border-[var(--line)] bg-[#faf7f1] px-1 text-center text-[10px] text-[var(--ink-soft)]">
                      {job.images.length || job.status !== "SUCCEEDED" ? (
                        <span>{getMissingMediaLabel(job)}</span>
                      ) : (
                        <ImageIcon className="size-4" aria-hidden />
                      )}
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-semibold text-[var(--ink)]">
                        {getUserDisplayName(job.user)}
                      </span>
                      <span className="rounded bg-[#f4ede1] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ink)]">
                        {job.model}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[var(--ink-soft)]">
                      {job.prompt}
                    </p>
                    {job.status === "FAILED" &&
                    (job.errorCode || job.errorMessage) ? (
                      <p className="mt-1 line-clamp-1 font-mono text-[10px] text-rose-600">
                        {job.errorCode ? `[${job.errorCode}] ` : ""}
                        {job.errorMessage}
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="rounded border border-[var(--line)] bg-[#faf7f1] px-1.5 py-0.5 text-[var(--ink-soft)]">
                    {job.channelName || getProviderModeLabel(job)}
                  </span>
                  <span className="rounded border border-[var(--line)] bg-[#faf7f1] px-1.5 py-0.5 text-[var(--ink-soft)]">
                    {getGenerationTypeLabel(job)}
                  </span>
                  <span className="rounded border border-[var(--line)] bg-[#faf7f1] px-1.5 py-0.5 text-[var(--ink-soft)]">
                    {job.apiKey ? `API · ${job.apiKey.name}` : getClientSourceLabel(job)}
                  </span>
                  <span
                    className={cn(
                      "rounded border px-1.5 py-0.5 font-mono tabular-nums",
                      latency.className,
                    )}
                  >
                    {latency.label}
                  </span>
                </div>

                {job.sourceImageUrls.length > 0 ? (
                  <div className="mt-2 flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50/50 px-2 py-1.5">
                    <span className="text-[11px] font-medium text-amber-800">
                      参考图 ({job.sourceImageUrls.length})
                    </span>
                    <SourceImageMiniStrip
                      urls={job.sourceImageUrls}
                      onZoom={setZoomedSourceImage}
                    />
                  </div>
                ) : null}

                <div className="mt-2.5 flex items-center justify-between border-t border-[var(--line)]/60 pt-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyText("任务 ID", job.id)}
                    className="font-mono text-[10px] text-[var(--ink-soft)] hover:text-[#c25934]"
                  >
                    {job.id.slice(0, 14)}…
                  </button>
                  <div className="flex items-center gap-1">
                    {onInspectJob ? (
                      <button
                        type="button"
                        onClick={() => onInspectJob(job)}
                        aria-label={`查看任务排障详情 ${job.id}`}
                        className="inline-flex size-7 items-center justify-center rounded-md border border-[var(--line)] bg-white text-[var(--ink-soft)] hover:text-[#c85a32]"
                      >
                        <FileSearch className="size-3.5" aria-hidden />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setPromptJob(job)}
                      aria-label="完整提示词"
                      className="inline-flex size-7 items-center justify-center rounded-md border border-[var(--line)] bg-white text-[var(--ink-soft)] hover:text-[#c85a32]"
                    >
                      <FileText className="size-3.5" aria-hidden />
                    </button>
                    <button
                      type="button"
                      disabled={!image && !video}
                      onClick={() => void handleCopyMediaUrl(job)}
                      aria-label="复制媒体地址"
                      className="inline-flex size-7 items-center justify-center rounded-md border border-[var(--line)] bg-white text-[var(--ink-soft)] disabled:opacity-35"
                    >
                      <Copy className="size-3.5" aria-hidden />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTargetIds([job.id])}
                      aria-label={`删除记录 ${job.id}`}
                      className="inline-flex size-7 items-center justify-center rounded-md border border-rose-200 bg-rose-50/70 text-rose-600"
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        {/* 桌面端 new-api 风格高密度使用日志表 */}
        <div className="hidden overflow-x-auto lg:block">
          <table className="w-full min-w-[1180px] text-left text-xs">
            <thead className="border-b border-[var(--line)] bg-[#f7f2e9]/90 text-[11px] font-semibold text-[var(--ink-soft)]">
              <tr>
                <th className="w-10 py-2.5 pr-1 pl-3.5">
                  <input
                    type="checkbox"
                    aria-label="选择本页生成记录"
                    checked={allSelected}
                    onChange={toggleAll}
                    className="size-3.5 rounded accent-[#c85a32]"
                  />
                </th>
                <th className="w-[136px] px-2.5 py-2.5">时间 / ID</th>
                <th className="w-[138px] px-2.5 py-2.5">渠道</th>
                <th className="w-[176px] px-2.5 py-2.5">用户 / 令牌</th>
                <th className="w-[128px] px-2.5 py-2.5">状态 / 类型</th>
                <th className="w-[196px] px-2.5 py-2.5">模型 / 规格</th>
                <th className="w-[92px] px-2.5 py-2.5">用时</th>
                <th className="w-[88px] px-2.5 py-2.5 text-right">积分</th>
                <th className="px-2.5 py-2.5">产物与日志详情</th>
                <th className="w-[154px] py-2.5 pr-3.5 pl-2 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]/70">
              {visibleJobs.map((job) => {
                const image = readableAdminImage(job);
                const video = readableAdminVideo(job);
                const checked = selectedIds.has(job.id);
                const expanded = expandedIds.has(job.id);
                const badge = getGenerationStatusBadge(job);
                const latency = getLatencyInfo(job);
                const specSummary = formatSpecSummary(job);

                return (
                  <Fragment key={job.id}>
                    <tr
                      className={cn(
                        "transition-colors hover:bg-[#faf6ee]/90",
                        checked
                          ? "bg-[#f6efe3]"
                          : expanded
                            ? "bg-[#faf7f1]/70"
                            : "bg-white",
                      )}
                    >
                      {/* 勾选框 */}
                      <td className="py-2.5 pr-1 pl-3.5 align-middle">
                        <input
                          type="checkbox"
                          aria-label={`选择生成记录 ${job.id}`}
                          checked={checked}
                          onChange={() => toggleOne(job.id)}
                          className="size-3.5 rounded accent-[#c85a32]"
                        />
                      </td>

                      {/* 时间 / ID */}
                      <td className="px-2.5 py-2.5 align-middle">
                        <div
                          className="font-mono text-[11px] font-medium whitespace-nowrap tabular-nums text-[var(--ink)]"
                          title={formatLogTimeFull(job.createdAt)}
                        >
                          {formatLogTimeShort(job.createdAt)}
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopyText("任务 ID", job.id)}
                          title={`点击复制完整任务 ID: ${job.id}`}
                          className="mt-0.5 block max-w-[116px] truncate font-mono text-[10px] text-[var(--ink-soft)]/75 transition hover:text-[#c25934]"
                        >
                          {job.id.slice(0, 12)}…
                        </button>
                      </td>

                      {/* 渠道 */}
                      <td className="px-2.5 py-2.5 align-middle">
                        {job.providerChannelId && job.channelName ? (
                          <button
                            type="button"
                            onClick={() =>
                              applyQuickFilter({
                                channelId:
                                  filters?.channelId === job.providerChannelId
                                    ? ""
                                    : (job.providerChannelId ?? ""),
                              })
                            }
                            title={`按渠道「${job.channelName}」筛选`}
                            className={cn(
                              "inline-flex max-w-[126px] items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition",
                              filters?.channelId === job.providerChannelId
                                ? "border-[#c25934]/50 bg-[#f9e6df] text-[#c25934]"
                                : "border-indigo-200/80 bg-indigo-50/75 text-indigo-800 hover:border-indigo-400",
                            )}
                          >
                            <span className="truncate">{job.channelName}</span>
                          </button>
                        ) : job.providerMode === "CUSTOM" ? (
                          <button
                            type="button"
                            onClick={() =>
                              applyQuickFilter({
                                mode: filters?.mode === "CUSTOM" ? "" : "CUSTOM",
                              })
                            }
                            title={
                              job.providerLabel
                                ? `用户自填渠道 · ${job.providerLabel}`
                                : "筛选全部自填渠道日志"
                            }
                            className={cn(
                              "inline-flex max-w-[126px] items-center rounded-md border px-2 py-0.5 text-[11px] font-medium transition",
                              filters?.mode === "CUSTOM"
                                ? "border-[#c25934]/50 bg-[#f9e6df] text-[#c25934]"
                                : "border-amber-200 bg-amber-50/80 text-amber-800 hover:border-amber-400",
                            )}
                          >
                            <span className="truncate">
                              {job.providerLabel || "自填渠道"}
                            </span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              applyQuickFilter({
                                mode:
                                  filters?.mode === "BUILT_IN" ? "" : "BUILT_IN",
                              })
                            }
                            className={cn(
                              "inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium transition",
                              filters?.mode === "BUILT_IN"
                                ? "border-[#c25934]/50 bg-[#f9e6df] text-[#c25934]"
                                : "border-[var(--line)] bg-[#faf7f1] text-[var(--ink-soft)] hover:border-[#c25934]/40 hover:text-[#c25934]",
                            )}
                          >
                            内置渠道
                          </button>
                        )}
                        <div className="mt-0.5 text-[10px] text-[var(--ink-soft)]/75">
                          {getProviderModeLabel(job)}
                        </div>
                      </td>

                      {/* 用户 / 令牌 */}
                      <td className="px-2.5 py-2.5 align-middle">
                        <button
                          type="button"
                          onClick={() => {
                            const targetUser = job.user?.email || job.userId;
                            applyQuickFilter({
                              user:
                                filters?.user === targetUser ? "" : targetUser,
                            });
                          }}
                          title={`按用户筛选：${job.user?.nickname ? `${job.user.nickname} (${job.user.email})` : job.user?.email || job.userId}`}
                          className={cn(
                            "block max-w-[164px] truncate text-left font-medium transition",
                            filters?.user &&
                              filters.user === (job.user?.email || job.userId)
                              ? "text-[#c25934] underline decoration-[#c25934]/50 underline-offset-2"
                              : "text-[var(--ink)] hover:text-[#c25934]",
                          )}
                        >
                          {getUserDisplayName(job.user)}
                        </button>
                        <div className="mt-0.5 flex items-center gap-1">
                          {job.clientSource === "API" ? (
                            <button
                              type="button"
                              onClick={() =>
                                applyQuickFilter(
                                  job.apiKey
                                    ? {
                                        source: "API",
                                        token:
                                          filters?.token === job.apiKey.name
                                            ? ""
                                            : job.apiKey.name,
                                      }
                                    : {
                                        source:
                                          filters?.source === "API" ? "" : "API",
                                      },
                                )
                              }
                              title={
                                job.apiKey
                                  ? `令牌 ${job.apiKey.name} (${job.apiKey.keyPrefix}…) · 点击筛选`
                                  : "API 密钥调用 · 点击筛选"
                              }
                              className={cn(
                                "inline-flex max-w-[160px] items-center gap-1 rounded border px-1.5 py-0.2 font-mono text-[10px] font-medium transition",
                                job.apiKey && filters?.token === job.apiKey.name
                                  ? "border-[#c25934]/50 bg-[#f9e6df] text-[#c25934]"
                                  : "border-teal-200 bg-teal-50/80 text-teal-800 hover:border-teal-400",
                              )}
                            >
                              <KeyRound className="size-2.5 shrink-0" aria-hidden />
                              <span className="truncate">
                                {job.apiKey
                                  ? `${job.apiKey.name} · ${job.apiKey.keyPrefix}`
                                  : "API 调用"}
                              </span>
                            </button>
                          ) : (
                            <span className="rounded border border-[var(--line)] bg-[#faf7f1] px-1.5 py-0.2 text-[10px] text-[var(--ink-soft)]">
                              网页端
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 状态 / 类型 */}
                      <td className="px-2.5 py-2.5 align-middle">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap",
                            badge.className,
                          )}
                        >
                          <span
                            className={cn(
                              "size-1.5 rounded-full",
                              badge.dotClassName,
                            )}
                          />
                          {badge.label}
                        </span>
                        <div className="mt-1 flex items-center gap-1">
                          <span
                            className={cn(
                              "rounded px-1.5 py-0.2 text-[10px] font-medium",
                              isVideoJob(job)
                                ? "bg-violet-50 text-violet-700"
                                : "bg-[#f4ede1] text-[var(--ink-soft)]",
                            )}
                          >
                            {getGenerationTypeLabel(job)}
                          </span>
                        </div>
                      </td>

                      {/* 模型 / 规格 */}
                      <td className="px-2.5 py-2.5 align-middle">
                        <button
                          type="button"
                          onClick={() =>
                            applyQuickFilter({
                              model:
                                filters?.model === job.model ? "" : job.model,
                            })
                          }
                          title={`按模型「${job.model}」筛选`}
                          className={cn(
                            "inline-block max-w-[182px] truncate rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium transition",
                            filters?.model === job.model
                              ? "border-[#c25934]/50 bg-[#f9e6df] text-[#c25934]"
                              : "border-[#e5dec9] bg-[#f7f2e9] text-[#292524] hover:border-[#c25934]/50 hover:bg-[#f9e6df]/60 hover:text-[#c25934]",
                          )}
                        >
                          {job.model}
                        </button>
                        {specSummary ? (
                          <div className="mt-0.5 font-mono text-[10px] text-[var(--ink-soft)]/80">
                            {specSummary}
                          </div>
                        ) : null}
                      </td>

                      {/* 用时 / 重试 */}
                      <td className="px-2.5 py-2.5 align-middle">
                        <span
                          className={cn(
                            "inline-flex rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-medium whitespace-nowrap tabular-nums",
                            latency.className,
                          )}
                        >
                          {latency.label}
                        </span>
                        {job.attemptCount > 1 ||
                        (job.attemptCount > 0 && job.status === "FAILED") ? (
                          <div className="mt-0.5 font-mono text-[10px] text-amber-700">
                            重试 {job.attemptCount} 次
                          </div>
                        ) : null}
                      </td>

                      {/* 积分 */}
                      <td className="px-2.5 py-2.5 text-right align-middle">
                        <span
                          className={cn(
                            "font-mono text-xs font-semibold whitespace-nowrap tabular-nums",
                            isGenerationCoordinationRequired(job)
                              ? "text-amber-700"
                              : job.status === "FAILED" && job.refundAppliedAt
                                ? "text-emerald-700"
                                : job.creditsSpent > 0
                                  ? "text-[var(--admin-ink-credit)]"
                                  : "text-[var(--ink-soft)]",
                          )}
                        >
                          {getCreditLabel(job)}
                        </span>
                      </td>

                      {/* 产物与日志详情 */}
                      <td className="max-w-[300px] px-2.5 py-2.5 align-middle">
                        <div className="flex items-center gap-2">
                          {image ? (
                            <button
                              type="button"
                              onClick={() =>
                                setZoomedGeneratedImage({
                                  id: image.id,
                                  url: image.url,
                                })
                              }
                              className="shrink-0 overflow-hidden rounded-lg border border-[var(--line)] bg-[#f4ede1] transition hover:border-[#c25934]"
                              title="查看生成图片"
                              aria-label={`查看生成图片 ${job.id}`}
                            >
                              <img
                                src={getThumbUrl(image.url, 96)}
                                alt="生成预览"
                                loading="lazy"
                                decoding="async"
                                className="size-9 object-cover"
                              />
                            </button>
                          ) : video ? (
                            <button
                              type="button"
                              onClick={() => setPreviewVideoUrl(video.url)}
                              className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-violet-200 bg-violet-50 text-violet-700 transition hover:border-violet-400"
                              title="预览生成视频"
                              aria-label={`预览生成视频 ${job.id}`}
                            >
                              {video.posterUrl ? (
                                <img
                                  src={getThumbUrl(video.posterUrl, 96)}
                                  alt="视频封面"
                                  className="size-full object-cover"
                                />
                              ) : (
                                <Film className="size-4" aria-hidden />
                              )}
                            </button>
                          ) : (
                            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-[var(--line)] bg-[#faf7f1] px-0.5 text-center text-[9px] leading-tight text-[var(--ink-soft)]">
                              {job.images.length || job.status !== "SUCCEEDED" ? (
                                <span>{getMissingMediaLabel(job)}</span>
                              ) : (
                                <ImageIcon className="size-3.5" aria-hidden />
                              )}
                            </div>
                          )}

                          {job.sourceImageUrls.length > 0 ? (
                            <SourceImageMiniStrip
                              urls={job.sourceImageUrls}
                              onZoom={setZoomedSourceImage}
                            />
                          ) : null}

                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => setPromptJob(job)}
                              className="block w-full truncate text-left text-xs text-[var(--ink)] transition hover:text-[#c25934]"
                              title={job.prompt}
                            >
                              {job.prompt}
                            </button>
                            {job.status === "FAILED" &&
                            (job.errorCode || job.errorMessage) ? (
                              <p
                                className="mt-0.5 truncate font-mono text-[10px] text-rose-600"
                                title={job.errorMessage ?? job.errorCode ?? ""}
                              >
                                {job.errorCode ? `[${job.errorCode}] ` : ""}
                                {job.errorMessage}
                              </p>
                            ) : null}
                          </div>
                        </div>
                      </td>

                      {/* 操作 */}
                      <td className="py-2.5 pr-3.5 pl-2 text-right align-middle">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => toggleExpanded(job.id)}
                            aria-expanded={expanded}
                            aria-label={`展开日志详情 ${job.id}`}
                            title={expanded ? "收起详情" : "展开日志详情"}
                            className={cn(
                              "inline-flex size-7 items-center justify-center rounded-md border transition",
                              expanded
                                ? "border-[#c25934]/40 bg-[#f9e6df] text-[#c25934]"
                                : "border-[var(--line)] bg-white text-[var(--ink-soft)] hover:border-[#c85a32] hover:text-[#c85a32]",
                            )}
                          >
                            {expanded ? (
                              <ChevronDown className="size-3.5" aria-hidden />
                            ) : (
                              <ChevronRight className="size-3.5" aria-hidden />
                            )}
                          </button>

                          {onInspectJob ? (
                            <button
                              type="button"
                              onClick={() => onInspectJob(job)}
                              className="inline-flex size-7 items-center justify-center rounded-md border border-[var(--line)] bg-white text-[var(--ink-soft)] transition hover:border-[#c85a32] hover:text-[#c85a32]"
                              title="排障与重试轨迹"
                              aria-label={`查看任务排障详情 ${job.id}`}
                            >
                              <FileSearch className="size-3.5" aria-hidden />
                            </button>
                          ) : null}

                          <button
                            type="button"
                            onClick={() => setPromptJob(job)}
                            className="inline-flex size-7 items-center justify-center rounded-md border border-[var(--line)] bg-white text-[var(--ink-soft)] transition hover:border-[#c85a32] hover:text-[#c85a32]"
                            title="完整提示词"
                            aria-label="完整提示词"
                          >
                            <FileText className="size-3.5" aria-hidden />
                          </button>

                          <button
                            type="button"
                            disabled={!image && !video}
                            onClick={() => void handleCopyMediaUrl(job)}
                            className="inline-flex size-7 items-center justify-center rounded-md border border-[var(--line)] bg-white text-[var(--ink-soft)] transition hover:border-[#c85a32] hover:text-[#c85a32] disabled:cursor-not-allowed disabled:opacity-35"
                            title="复制媒体地址"
                            aria-label="复制媒体地址"
                          >
                            <Copy className="size-3.5" aria-hidden />
                          </button>

                          <button
                            type="button"
                            disabled={!image}
                            onClick={() =>
                              image
                                ? void downloadImage(
                                    image.url,
                                    "narra-generation",
                                  )
                                : undefined
                            }
                            className="inline-flex size-7 items-center justify-center rounded-md border border-[var(--line)] bg-white text-[var(--ink-soft)] transition hover:border-[#c85a32] hover:text-[#c85a32] disabled:cursor-not-allowed disabled:opacity-35"
                            title="下载图片"
                            aria-label="下载图片"
                          >
                            <Download className="size-3.5" aria-hidden />
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setDeleteError(null);
                              setDeleteTargetIds([job.id]);
                            }}
                            className="inline-flex size-7 items-center justify-center rounded-md border border-rose-200 bg-rose-50/70 text-rose-600 transition hover:bg-rose-100"
                            title="删除记录"
                            aria-label={`删除记录 ${job.id}`}
                          >
                            <Trash2 className="size-3.5" aria-hidden />
                          </button>
                        </div>
                      </td>
                    </tr>

                    {/* 行内展开日志详情面板 */}
                    {expanded ? (
                      <tr className="bg-[#faf7f1]/85">
                        <td colSpan={10} className="px-5 py-3.5">
                          <div className="grid gap-4 lg:grid-cols-12">
                            <div className="space-y-2.5 lg:col-span-7">
                              <div className="rounded-xl border border-[var(--line)] bg-white p-3">
                                <div className="mb-1 flex items-center justify-between">
                                  <span className="text-[11px] font-semibold text-[var(--ink-soft)]">
                                    完整提示词（Prompt）
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleCopyText("提示词", job.prompt)
                                    }
                                    className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-soft)] hover:text-[#c25934]"
                                  >
                                    <Copy className="size-3" aria-hidden />
                                    复制
                                  </button>
                                </div>
                                <p className="max-h-28 overflow-y-auto whitespace-pre-wrap break-words text-xs leading-relaxed text-[var(--ink)]">
                                  {job.prompt}
                                </p>
                                {job.negativePrompt ? (
                                  <div className="mt-2 border-t border-[var(--line)]/60 pt-2">
                                    <span className="text-[10px] font-semibold text-[var(--ink-soft)]">
                                      负向提示词：
                                    </span>
                                    <p className="mt-0.5 whitespace-pre-wrap break-words text-[11px] text-[var(--ink-soft)]">
                                      {job.negativePrompt}
                                    </p>
                                  </div>
                                ) : null}
                              </div>

                              {job.errorCode || job.errorMessage ? (
                                <div className="rounded-xl border border-rose-200 bg-rose-50/75 p-3">
                                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-rose-800">
                                    <span>错误诊断信息</span>
                                    {job.errorCode ? (
                                      <span className="rounded border border-rose-300 bg-white px-1.5 py-0.5 font-mono text-[10px]">
                                        {job.errorCode}
                                      </span>
                                    ) : null}
                                  </div>
                                  <pre className="mt-1.5 max-h-28 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-rose-900">
                                    {job.errorMessage || "未记录详细错误文本"}
                                  </pre>
                                </div>
                              ) : null}
                            </div>

                            <div className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--line)] bg-white p-3 lg:col-span-5">
                              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
                                <div className="col-span-2">
                                  <dt className="text-[var(--ink-soft)]">
                                    完整任务 ID
                                  </dt>
                                  <dd className="mt-0.5 flex items-center gap-1.5 font-mono text-[var(--ink)]">
                                    <span className="truncate">{job.id}</span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleCopyText("任务 ID", job.id)
                                      }
                                      className="shrink-0 text-[var(--ink-soft)] hover:text-[#c25934]"
                                      aria-label="复制完整任务 ID"
                                    >
                                      <Copy className="size-3" aria-hidden />
                                    </button>
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-[var(--ink-soft)]">
                                    用户邮箱
                                  </dt>
                                  <dd className="mt-0.5 truncate font-mono text-[var(--ink)]">
                                    {job.user?.email || "—"}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-[var(--ink-soft)]">
                                    API 令牌
                                  </dt>
                                  <dd className="mt-0.5 truncate font-mono text-[var(--ink)]">
                                    {job.apiKey
                                      ? `${job.apiKey.name} (${job.apiKey.keyPrefix}…)`
                                      : "网页会话"}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-[var(--ink-soft)]">
                                    生成参数
                                  </dt>
                                  <dd className="mt-0.5 font-mono text-[var(--ink)]">
                                    {job.size} · {job.quality} ·{" "}
                                    {job.outputFormat}
                                    {job.seed !== null ? ` · seed ${job.seed}` : ""}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-[var(--ink-soft)]">
                                    契约 / 重试
                                  </dt>
                                  <dd className="mt-0.5 font-mono text-[var(--ink)]">
                                    v{job.contractVersion} · 重试{" "}
                                    {job.attemptCount} 次
                                    {job.handoffState
                                      ? ` · ${job.handoffState}`
                                      : ""}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-[var(--ink-soft)]">
                                    创建时间
                                  </dt>
                                  <dd className="mt-0.5 font-mono text-[var(--ink)]">
                                    {formatLogTimeFull(job.createdAt)}
                                  </dd>
                                </div>
                                <div>
                                  <dt className="text-[var(--ink-soft)]">
                                    完成 / 退还
                                  </dt>
                                  <dd className="mt-0.5 font-mono text-[var(--ink)]">
                                    {job.completedAt
                                      ? formatLogTimeFull(job.completedAt)
                                      : job.refundAppliedAt
                                        ? `已退 ${formatLogTimeShort(job.refundAppliedAt)}`
                                        : "—"}
                                  </dd>
                                </div>
                              </dl>

                              {onInspectJob ? (
                                <div className="flex justify-end border-t border-[var(--line)]/60 pt-2.5">
                                  <button
                                    type="button"
                                    onClick={() => onInspectJob(job)}
                                    className="inline-flex items-center gap-1.5 rounded-full bg-[#c25934] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#ad4c2a]"
                                  >
                                    <FileSearch className="size-3.5" aria-hidden />
                                    打开完整排障与重试轨迹
                                  </button>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>

        {visibleJobs.length === 0 ? (
          <div className="border-t border-[var(--line)] px-6 py-12 text-center text-sm text-[var(--ink-soft)]">
            本页记录已清空。
          </div>
        ) : null}
      </div>

      {promptJob ? (
        <PromptModal
          prompt={promptJob.prompt}
          negativePrompt={promptJob.negativePrompt}
          onClose={() => setPromptJob(null)}
        />
      ) : null}

      {zoomedGeneratedImage &&
      visibleJobs.some((job) =>
        job.images.some(
          (image) =>
            image.id === zoomedGeneratedImage.id &&
            adminImageAvailability(image) === "available",
        ),
      ) ? (
        <ImageLightbox
          src={zoomedGeneratedImage.url}
          alt="生成图片大图"
          onClose={() => setZoomedGeneratedImage(null)}
        >
          <span className="rounded-full bg-white/90 px-4 py-2 text-sm font-medium text-[var(--ink)]">
            生成图片
          </span>
        </ImageLightbox>
      ) : null}

      {previewVideoUrl ? (
        <AdminModal
          open
          onClose={() => setPreviewVideoUrl(null)}
          size="lg"
          eyebrow="VIDEO PREVIEW"
          title="生成视频预览"
        >
          <video
            src={previewVideoUrl}
            controls
            autoPlay
            playsInline
            className="max-h-[70vh] w-full rounded-xl bg-black"
          />
        </AdminModal>
      ) : null}

      {zoomedSourceImage ? (
        <ImageLightbox
          src={zoomedSourceImage}
          alt="参考图大图"
          onClose={() => setZoomedSourceImage(null)}
        >
          <span className="rounded-full bg-amber-100 px-4 py-2 text-sm font-medium text-amber-800">
            图生图上传参考图
          </span>
        </ImageLightbox>
      ) : null}

      <AdminConfirmDialog
        open={deleteTargetIds !== null}
        onClose={() => {
          if (!isDeleting) setDeleteTargetIds(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
        busy={isDeleting}
        tone="danger"
        title="删除生成记录"
        description={`将尝试永久删除 ${deleteCount} 条生成任务及其关联图片记录，操作不可恢复。v1 契约任务及含重试证据的任务会自动受保护保留。`}
        confirmLabel={isDeleting ? "删除中…" : "确认删除"}
        error={deleteError}
      />
    </>
  );
}
