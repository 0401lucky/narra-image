"use client";

/* eslint-disable @next/next/no-img-element */

// 左栏「生成记录」列表（桌面端固定侧栏，平板/手机端滑出抽屉）。
import {
  AlertCircle,
  Ban,
  CheckSquare,
  Clock3,
  ImageOff,
  ListMinus,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Square,
} from "lucide-react";

import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";

import { containDialogFocus } from "@/components/ui/dialog-focus";
import { useLocalTime } from "@/components/ui/use-local-time";
import { Alert } from "@/components/ui/alert";
import { getThumbUrl } from "@/lib/image-url";
import { isImageAvailable } from "@/lib/storage/image-availability";
import { motionIndexStyle } from "@/lib/motion";
import { cn } from "@/lib/utils";

import { getGenerationDisplayStatus } from "../generation-display-status";
import type { GenerationItem } from "../types";
import { getGenerationSourceImageUrls } from "../utils";

import { StudioGlyph } from "./studio-glyph";

type WorkbenchHistoryRailProps = {
  records: GenerationItem[];
  inert: boolean;
  cancellingIds: ReadonlySet<string>;
  selectedId: string | null;
  returnFocus?: RefObject<HTMLButtonElement | null>;
  markerRef: RefObject<HTMLSpanElement | null>;
  checkedIds: ReadonlySet<string>;
  allChecked: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  loadError: string | null;
  hiding: boolean;
  notice: string | null;
  open: boolean;
  onClose: () => void;
  onNewDraft: () => void;
  onSelectRecord: (id: string) => void;
  onToggleCheck: (id: string) => void;
  onToggleSelectAll: () => void;
  onDeleteSelected: () => void;
  onDeleteSingle: (id: string) => void;
  onLoadMore: () => void;
  onDismissNotice: () => void;
};

function formatDurationShort(ms: number | null | undefined) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
  const totalSeconds = Math.max(1, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) return `${seconds}秒`;
  if (seconds === 0) return `${minutes}分钟`;
  return `${minutes}分${seconds}秒`;
}

function formatRecordTimestamp(dateStr: string, local: boolean) {
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return "";
  const yyyy = local ? date.getFullYear() : date.getUTCFullYear();
  const mm = String((local ? date.getMonth() : date.getUTCMonth()) + 1).padStart(2, "0");
  const dd = String(local ? date.getDate() : date.getUTCDate()).padStart(2, "0");
  const hh = String(local ? date.getHours() : date.getUTCHours()).padStart(2, "0");
  const min = String(local ? date.getMinutes() : date.getUTCMinutes()).padStart(2, "0");
  return `${yyyy}/${mm}/${dd} ${hh}:${min}`;
}

export function WorkbenchHistoryRail({
  records,
  inert,
  cancellingIds,
  selectedId,
  returnFocus,
  markerRef,
  checkedIds,
  allChecked,
  hasMore,
  loadingMore,
  loadError,
  hiding,
  notice,
  open,
  onClose,
  onNewDraft,
  onSelectRecord,
  onToggleCheck,
  onToggleSelectAll,
  onDeleteSelected,
  onDeleteSingle,
  onLoadMore,
  onDismissNotice,
}: WorkbenchHistoryRailProps) {
  const checkedCount = checkedIds.size;
  const [desktopExpanded, setDesktopExpanded] = useState(false);
  const localTime = useLocalTime();
  const layerRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const closeDrawer = useEffectEvent(onClose);

  useEffect(() => {
    const drawer = drawerRef.current;
    const layer = layerRef.current;
    if (!open || !drawer || !layer) return;
    // 保留原侧栏的滚动节点与切换动画，仅移动抽屉打开时隔离背景。
    return containDialogFocus(drawer, layer, () => returnFocus?.current ?? null, () => closeDrawer());
  }, [open, returnFocus]);

  return (
    <div ref={layerRef} className="contents">
      {open && (
        <div
          aria-hidden
          onClick={onClose}
          className="fixed inset-0 z-30 bg-[#21170f]/30 backdrop-blur-[1px] lg:hidden"
        />
      )}

      <aside
        ref={drawerRef}
        role={open ? "dialog" : undefined}
        aria-modal={open || undefined}
        tabIndex={open ? -1 : undefined}
        aria-label="生成记录"
        inert={inert}
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex h-full w-[288px] shrink-0 flex-col border-r border-[var(--line)] bg-[var(--surface,#f6efe5)] transition-transform duration-200 ease-out motion-reduce:transition-none lg:relative lg:z-0 lg:translate-x-0",
          open ? "translate-x-0 shadow-2xl lg:shadow-none" : "-translate-x-full",
          desktopExpanded ? "lg:w-[220px] xl:w-[240px]" : "lg:w-[76px]",
        )}
      >
        <div className={cn("shrink-0 border-b border-[var(--line)]/70 px-3.5 py-3", !desktopExpanded && "lg:px-2")}>
          <div className={cn("flex items-center justify-between gap-2", !desktopExpanded && "lg:justify-center")}>
            <div className={cn("flex items-center gap-2", !desktopExpanded && "lg:sr-only")}>
              <h2 className="text-sm font-semibold tracking-tight text-[var(--ink)]">生成记录</h2>
              <span className="rounded-full border border-[var(--line)] bg-[#fffaf2] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-soft)]">
                {records.length}
              </span>
            </div>
            {!open && <button type="button" aria-expanded={desktopExpanded} aria-label={desktopExpanded ? "收起生成记录" : "展开生成记录"} title={desktopExpanded ? "收起生成记录" : "展开生成记录"}
              onClick={() => setDesktopExpanded((current) => !current)} className="hidden min-h-10 min-w-10 items-center justify-center rounded-lg text-[var(--ink-soft)] hover:bg-[var(--bg,#f5efe6)] hover:text-[var(--ink)] lg:inline-flex">
              {desktopExpanded ? <PanelLeftClose aria-hidden className="size-4" /> : <PanelLeftOpen aria-hidden className="size-4" />}
            </button>}
            <button
              type="button"
              aria-label="关闭生成记录"
              onClick={onClose}
              className="inline-flex size-11 items-center justify-center rounded-lg p-1.5 text-[var(--ink-soft)] transition hover:bg-white/70 hover:text-[var(--ink)] lg:hidden"
            >
              <PanelLeftClose aria-hidden className="size-4" />
            </button>
          </div>

          <div className={cn("mt-2 flex items-center gap-1", !desktopExpanded && "lg:flex-col")}>
            <button
              type="button"
              onClick={onNewDraft}
              aria-label="新建"
              className={cn("inline-flex h-11 flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg bg-[var(--ink,#24170f)] px-2 text-xs font-semibold text-white transition hover:bg-[var(--accent)] lg:h-9", !desktopExpanded && "lg:w-11 lg:flex-none")}
            >
              <Plus aria-hidden className="size-4" />
              <span className={cn(!desktopExpanded && "lg:sr-only")}>新建</span>
            </button>
            <button
              type="button"
              disabled={records.length === 0}
              onClick={onToggleSelectAll}
              className={cn(
                "inline-flex h-11 lg:h-8 cursor-pointer items-center justify-center gap-1 rounded-xl border px-2.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-45",
                !desktopExpanded && "lg:hidden",
                allChecked
                  ? "border-[var(--accent)] bg-[#fff4e8] text-[var(--accent)]"
                  : "border-[var(--line)] bg-[#fffaf2]/80 text-[var(--ink-soft)] hover:border-[#c78f55] hover:text-[var(--ink)]",
              )}
            >
              {allChecked ? (
                <CheckSquare aria-hidden className="size-3.5" />
              ) : (
                <Square aria-hidden className="size-3.5" />
              )}
              全选
            </button>
            <button
              type="button"
              disabled={checkedCount === 0 || hiding}
              title="从生成记录中移出（作品页图片仍保留）"
              onClick={onDeleteSelected}
              className={cn("inline-flex h-11 lg:h-8 cursor-pointer items-center justify-center gap-1 rounded-lg border border-[var(--line)] bg-transparent px-1.5 text-xs font-medium text-[var(--ink-soft)] transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-45", !desktopExpanded && "lg:hidden")}
            >
              <ListMinus aria-hidden className="size-3.5" />
              {checkedCount > 0 ? `移出(${checkedCount})` : "移出"}
            </button>
          </div>
        </div>

        {(notice || loadError) && !desktopExpanded && (
          <button type="button" aria-label="展开记录并查看通知" onClick={() => setDesktopExpanded(true)}
            className="mx-auto mt-2 hidden size-10 items-center justify-center rounded-lg text-amber-700 hover:bg-amber-50 lg:flex">
            <AlertCircle aria-hidden className="size-4" />
          </button>
        )}
        {(notice || loadError) && (
          <div className={cn("shrink-0 space-y-2 border-b border-[var(--line)]/60 px-3 py-2.5", !desktopExpanded && "lg:hidden")}>
            {notice && (
              <Alert variant="warning" onDismiss={onDismissNotice} className="px-3 py-2 text-xs">
                {notice}
              </Alert>
            )}
            {loadError && (
              <Alert variant="error" className="px-3 py-2 text-xs">
                <span>{loadError}</span>
                <button
                  type="button"
                  onClick={onLoadMore}
                  className="ml-2 font-semibold underline"
                >
                  重试
                </button>
              </Alert>
            )}
          </div>
        )}

        <div className={cn("premium-scrollbar flex-1 overflow-y-auto px-2 py-2", !desktopExpanded && "lg:px-1")}>
          {records.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-2 py-8 text-center">
              <StudioGlyph mark="history" className="mb-2 size-6 text-[var(--ink-soft)]/35" />
              <p className={cn("text-xs font-medium text-[var(--ink)]", !desktopExpanded && "lg:sr-only")}>暂无生成记录</p>
            </div>
          ) : (
            <ul className="space-y-1">
              {records.map((record, recordIndex) => {
                const isSelected = record.id === selectedId;
                const isChecked = checkedIds.has(record.id);
                const firstImage = record.images[0] ?? null;
                const firstAvailable = firstImage && isImageAvailable(firstImage.availability);
                const isImageToImage = record.generationType === "image_to_image"
                  || getGenerationSourceImageUrls(record).length > 0;
                const status = getGenerationDisplayStatus(record, cancellingIds.has(record.id));
                const duration = record.status === "pending" ? null : formatDurationShort(record.durationMs);

                return (
                  <li
                    key={record.id}
                    style={motionIndexStyle(recordIndex)}
                    className={cn(
                      "motion-fade-up group relative rounded-lg border transition-colors",
                      isSelected
                        ? "border-[var(--accent)] bg-[var(--bg,#f5efe6)]"
                        : "border-transparent hover:bg-[var(--bg,#f5efe6)]",
                    )}
                  >
                    {isSelected && (
                      <span
                        ref={markerRef}
                        aria-hidden
                        className="pointer-events-none absolute -left-px top-1/2 hidden h-7 w-1 -translate-y-1/2 rounded-full bg-[var(--accent)] lg:block"
                      />
                    )}
                    <div className={cn("flex items-start py-2 lg:gap-1 lg:px-1.5", !desktopExpanded && "lg:justify-center lg:px-0")}>
                      <label
                        className={cn("flex size-11 shrink-0 lg:mt-0.5 lg:size-5 cursor-pointer items-center justify-center", !desktopExpanded && "lg:hidden")}
                        onClick={(event) => event.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => onToggleCheck(record.id)}
                          aria-label={`选择记录 ${record.prompt.slice(0, 20) || record.id}`}
                          className="size-3.5 cursor-pointer rounded border-[var(--line)] accent-[var(--accent)]"
                        />
                      </label>

                      <button
                        type="button"
                        aria-current={isSelected ? "true" : undefined}
                        onClick={() => onSelectRecord(record.id)}
                        title={record.prompt}
                        className={cn("flex min-w-0 flex-1 cursor-pointer items-start gap-2 text-left", !desktopExpanded && "lg:flex-none")}
                      >
                        <div className="relative flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[var(--line)]/80 bg-[var(--bg,#efe5d7)]">
                          {status === "pending" ? (
                            <StudioGlyph mark="expose" className="size-4 text-[var(--accent)]" />
                          ) : status === "cancelled" || status === "cancelling" ? (
                            <Ban aria-hidden className="size-4 text-[var(--ink-soft)]" />
                          ) : status === "failed" ? (
                            <AlertCircle aria-hidden className="size-4 text-rose-500" />
                          ) : firstAvailable ? (
                            <img
                              src={record.outputFormat === "gif" ? firstImage.url : getThumbUrl(firstImage.url, 128)}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              className="size-full object-cover"
                            />
                          ) : (
                            <ImageOff aria-hidden className="size-4 text-[var(--ink-soft)]/60" />
                          )}
                        </div>

                        <div className={cn("min-w-0 flex-1", !desktopExpanded && "lg:sr-only")}>
                          <div className="flex items-start justify-between gap-1.5">
                            <p className="line-clamp-1 text-xs font-semibold text-[var(--ink)]">
                              {record.prompt || "未命名生图任务"}
                            </p>
                          </div>

                          <div className="mt-1.5 flex flex-wrap items-center gap-1">
                            {status === "pending" ? (
                              <span className="rounded-md border border-amber-300/70 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
                                生成中
                              </span>
                            ) : status === "cancelling" || status === "cancelled" ? (
                              <span className="rounded-md border border-[var(--line)] bg-[#f5f1eb] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ink-soft)]">
                                {status === "cancelling" ? "正在取消" : "已取消"}
                              </span>
                            ) : status === "succeeded" ? (
                              <span className="rounded-md border border-emerald-200/90 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                                成功 {record.images.length}
                              </span>
                            ) : (
                              <span className="rounded-md border border-rose-200/90 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600">
                                失败
                              </span>
                            )}

                            <span className="rounded-md bg-[#efe5d7]/80 px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-soft)]">
                              {record.outputFormat === "gif"
                                ? `GIF · ${status === "succeeded" ? record.images.length : record.count} 张`
                                : `${record.count} 张`}
                            </span>

                            {duration && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] text-[var(--ink-soft)]">
                                <Clock3 aria-hidden className="size-2.5" />
                                {duration}
                              </span>
                            )}
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <p className="text-[10px] tabular-nums text-[var(--ink-soft)]/80">
                              {formatRecordTimestamp(record.createdAt, localTime)}
                            </p>
                            {isImageToImage && (
                              <span className="rounded bg-[#f8e4d8] px-1 py-[1px] text-[9px] font-medium text-[#b54722]">
                                图生图
                              </span>
                            )}
                          </div>
                        </div>
                      </button>

                      {record.status !== "pending" && (
                        <button
                          type="button"
                          disabled={hiding}
                          aria-label={`移出记录 ${record.prompt.slice(0, 20) || record.id}`}
                          title="从生成记录中移出（作品页图片仍保留）"
                          onClick={(event) => {
                            event.stopPropagation();
                            onDeleteSingle(record.id);
                          }}
                          className={cn("inline-flex size-11 shrink-0 items-center justify-center rounded-lg p-1 text-[var(--ink-soft)] lg:size-auto opacity-100 transition hover:bg-rose-50 hover:text-rose-600 focus:opacity-100 lg:opacity-0 lg:group-hover:opacity-100", !desktopExpanded && "lg:hidden")}
                        >
                          <ListMinus aria-hidden className="size-3.5" />
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {hasMore && (
            <div className="mt-3 flex justify-center">
              <button
                type="button"
                disabled={loadingMore}
                onClick={onLoadMore}
                className="inline-flex min-h-11 w-full cursor-pointer lg:min-h-0 items-center justify-center gap-1 rounded-lg border border-[var(--line)] bg-transparent px-1.5 py-2 text-xs font-medium text-[var(--ink-soft)] transition hover:border-[var(--accent)] hover:text-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loadingMore && <Loader2 aria-hidden className="size-3.5 animate-spin" />}
                {loadingMore ? "加载中..." : "加载更多记录"}
              </button>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
