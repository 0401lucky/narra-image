"use client";

/* eslint-disable @next/next/no-img-element */

// 工作台内嵌「我的作品」选择器弹窗：调用 GET /api/me/works 浏览作品，支持一键加入参考图或填入提示词。
import { FileText, Images, Loader2, X } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { containDialogFocus } from "@/components/ui/dialog-focus";
import { Alert } from "@/components/ui/alert";
import { ImageUnavailable } from "@/components/ui/image-unavailable";
import { getThumbUrl } from "@/lib/image-url";
import { isImageAvailable } from "@/lib/storage/image-availability";
import type { ImageAvailability } from "@/lib/types";

import { StudioGlyph } from "./studio-glyph";

type WorkPickerItem = {
  id: string;
  url: string;
  prompt: string;
  size: string;
  model: string;
  availability?: ImageAvailability;
  createdAt: string;
};

type WorksPickerModalProps = {
  trigger: HTMLButtonElement;
  onClose: () => void;
  onAddReference: (url: string) => void;
  onPickPrompt: (promptText: string) => void;
};

export function WorksPickerModal({
  trigger,
  onClose,
  onAddReference,
  onPickPrompt,
}: WorksPickerModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closePicker = useEffectEvent(onClose);
  const [items, setItems] = useState<WorkPickerItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    return containDialogFocus(dialog, dialog, trigger, () => closePicker());
  }, [trigger]);

  useEffect(() => {
    const controller = new AbortController();

    void fetch("/api/me/works?limit=24", { signal: controller.signal })
      .then(async (response) => {
        const result = (await response.json().catch(() => null)) as {
          data?: { items?: WorkPickerItem[]; hasMore?: boolean; nextCursor?: string | null };
          error?: string;
        } | null;
        if (controller.signal.aborted) return;
        if (!response.ok || !result?.data) {
          setError(result?.error || "作品列表加载失败，请稍后重试");
          return;
        }
        setItems(result.data.items ?? []);
        setHasMore(Boolean(result.data.hasMore));
        setNextCursor(result.data.nextCursor ?? null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "作品列表加载失败");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, []);

  const handleLoadMore = useCallback(async () => {
    if (!hasMore || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const response = await fetch(`/api/me/works?limit=24&cursor=${encodeURIComponent(nextCursor)}`);
      const result = (await response.json().catch(() => null)) as {
        data?: { items?: WorkPickerItem[]; hasMore?: boolean; nextCursor?: string | null };
        error?: string;
      } | null;
      if (!response.ok || !result?.data) {
        setError(result?.error || "加载更多作品失败");
        return;
      }
      const incoming = result.data.items ?? [];
      setItems((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...incoming.filter((item) => !seen.has(item.id))];
      });
      setHasMore(Boolean(result.data.hasMore));
      setNextCursor(result.data.nextCursor ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载更多作品失败");
    } finally {
      setLoadingMore(false);
    }
  }, [hasMore, loadingMore, nextCursor]);

  return createPortal(
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="选择我的作品"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#21170f]/45 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85dvh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-[var(--line)] bg-[#fffcf7] shadow-[0_28px_72px_rgba(33,23,15,0.28)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--line)]/70 bg-[#faf4ea]/85 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Images aria-hidden className="size-4 text-[var(--accent)]" />
            <h2 className="text-sm font-semibold text-[var(--ink)]">我的作品</h2>
            <span className="hidden text-xs text-[var(--ink-soft)] sm:inline">可直接加入参考图或复用提示词</span>
          </div>
          <button
            type="button"
            aria-label="关闭我的作品"
            onClick={onClose}
            className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl p-1.5 text-[var(--ink-soft)] transition hover:bg-white hover:text-[var(--ink)]"
          >
            <X aria-hidden className="size-4" />
          </button>
        </div>

        <div className="premium-scrollbar flex-1 overflow-y-auto overscroll-contain p-3 sm:p-5">
          {error && (
            <Alert variant="error" className="mb-4">
              {error}
            </Alert>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-[var(--ink-soft)]">
              <Loader2 aria-hidden className="size-4 animate-spin text-[var(--accent)]" />
              正在加载我的作品…
            </div>
          ) : items.length === 0 ? (
            <div className="py-16 text-center text-xs text-[var(--ink-soft)]">
              你还没有生成过图片作品
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {items.map((item) => {
                  const available = isImageAvailable(item.availability);
                  return (
                    <article
                      key={item.id}
                      className="flex flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[#fffaf2] shadow-2xs"
                    >
                      <div className="aspect-square w-full overflow-hidden bg-[#efe6d8]">
                        {available ? (
                          <img
                            src={getThumbUrl(item.url, 384)}
                            alt={item.prompt.slice(0, 40) || "作品"}
                            loading="lazy"
                            decoding="async"
                            className="size-full object-cover"
                          />
                        ) : (
                          <ImageUnavailable availability={item.availability} className="size-full" />
                        )}
                      </div>
                      <div className="flex flex-1 flex-col gap-2 p-2.5">
                        <p className="line-clamp-2 flex-1 text-[11px] leading-snug text-[var(--ink-soft)]">
                          {item.prompt || "无提示词"}
                        </p>
                        <div className="grid grid-cols-1 gap-1.5 min-[430px]:grid-cols-2">
                          <button
                            type="button"
                            disabled={!available}
                            onClick={() => {
                              onAddReference(item.url);
                              onClose();
                            }}
                            className="inline-flex min-h-11 cursor-pointer items-center whitespace-nowrap lg:min-h-0 justify-center gap-1 rounded-xl bg-[#24170f] px-2 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <StudioGlyph mark="reference" className="size-3" />
                            参考图
                          </button>
                          <button
                            type="button"
                            disabled={!item.prompt}
                            onClick={() => {
                              onPickPrompt(item.prompt);
                              onClose();
                            }}
                            className="inline-flex min-h-11 cursor-pointer items-center whitespace-nowrap lg:min-h-0 justify-center gap-1 rounded-xl border border-[var(--line)] bg-white px-2 py-1.5 text-[11px] font-semibold text-[var(--ink)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <FileText aria-hidden className="size-3" />
                            提示词
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              {hasMore && (
                <div className="mt-4 flex justify-center">
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={() => void handleLoadMore()}
                    className="inline-flex min-h-11 cursor-pointer items-center whitespace-nowrap lg:min-h-0 gap-1.5 rounded-xl border border-[var(--line)] bg-white px-4 py-2 text-xs font-semibold text-[var(--ink)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
                  >
                    {loadingMore && <Loader2 aria-hidden className="size-3.5 animate-spin" />}
                    {loadingMore ? "加载中..." : "加载更多作品"}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
