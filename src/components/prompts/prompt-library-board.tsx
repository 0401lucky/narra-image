"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition, useCallback } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Library,
  Loader2,
  Search,
  SlidersHorizontal,
  Tags,
  WandSparkles,
  X,
} from "lucide-react";

import { publicPromptIntentHref } from "@/lib/public-prompt-intent";
import { createPortal } from "react-dom";
import { containDialogFocus } from "@/components/ui/dialog-focus";
import { cn } from "@/lib/utils";
import type { PromptLibraryPrompt, PromptLibraryResponse } from "@/lib/prompts/types";

type PromptLibraryBoardProps = {
  canCreate: boolean;
  initialData: PromptLibraryResponse;
  isAdmin: boolean;
};

type ApiResponse<T> = {
  data?: T;
  error?: string;
};

const ALL_SOURCE = "all";

export function PromptLibraryBoard({ canCreate, initialData, isAdmin }: PromptLibraryBoardProps) {
  const [data, setData] = useState(initialData);
  const [keyword, setKeyword] = useState("");
  const [source, setSource] = useState(ALL_SOURCE);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [selectedPrompt, setSelectedPrompt] = useState<PromptLibraryPrompt | null>(null);
  const closeDetail = useCallback(() => setSelectedPrompt(null), []);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [isFilterExpanded, setIsFilterExpanded] = useState(false);
  const firstFetchSkippedRef = useRef(false);
  const requestRef = useRef<AbortController | null>(null);
  const [settledKey, setSettledKey] = useState(JSON.stringify(["", ALL_SOURCE, []]));
  const queryKey = JSON.stringify([keyword.trim(), source, [...selectedTags].sort()]);
  const queryPending = queryKey !== settledKey;

  const totalSourceCount = useMemo(
    () => data.categories.reduce((sum, item) => sum + item.itemCount, 0),
    [data.categories],
  );
  const hasMore = data.items.length < data.total;

  useEffect(() => {
    if (!firstFetchSkippedRef.current) {
      firstFetchSkippedRef.current = true;
      return;
    }

    requestRef.current?.abort();
    const timer = window.setTimeout(() => {
      startTransition(async () => {
        await fetchPromptPage({ nextPage: 1, replace: true });
      });
    }, 220);

    return () => { window.clearTimeout(timer); requestRef.current?.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyword, source, selectedTags.join("|")]);

  async function fetchPromptPage({ nextPage, replace }: { nextPage: number; replace: boolean }) {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setError(null);
    const params = new URLSearchParams({
      page: String(nextPage),
      pageSize: String(data.pageSize),
    });
    if (keyword.trim()) params.set("keyword", keyword.trim());
    if (source !== ALL_SOURCE) params.set("source", source);
    for (const tag of selectedTags) {
      params.append("tag", tag);
    }

    try {
      const response = await fetch(`/api/prompts?${params.toString()}`, { signal: controller.signal });
      const result = (await response.json()) as ApiResponse<PromptLibraryResponse>;
      if (controller.signal.aborted) return;
      if (!response.ok || !result.data) throw new Error(result.error || "提示词加载失败");
      const nextData = result.data;
      setSettledKey(queryKey);
      setData((current) => ({ ...nextData, items: replace ? nextData.items : [...current.items, ...nextData.items] }));
    } catch (error) {
      if (controller.signal.aborted) return;
      setSettledKey(queryKey);
      setError(error instanceof Error ? error.message : "提示词加载失败");
    }
  }

  async function copyPrompt(item: PromptLibraryPrompt) {
    try { await navigator.clipboard.writeText(item.prompt); }
    catch { setSelectedPrompt(item); setError("无法自动复制，请在详情中手动选中文本。"); return; }
    setCopiedId(item.id);
    window.setTimeout(() => setCopiedId((current) => (current === item.id ? null : current)), 1200);
  }

  function toggleTag(tag: string) {
    setSelectedTags((current) =>
      current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag],
    );
  }

  function clearFilters() {
    setKeyword("");
    setSource(ALL_SOURCE);
    setSelectedTags([]);
  }

  return (
    <>
      <section className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        
        <div className="mb-7 flex flex-col gap-5 border-b border-[var(--line)] pb-6 md:flex-row md:items-end md:justify-between">
          <h1 className="font-serif text-3xl font-semibold tracking-tight text-[var(--ink)] sm:text-4xl">提示词库</h1>
          <div className="flex w-full items-center gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 py-3 transition-colors focus-within:border-[var(--accent)] md:max-w-xl">
            <Search aria-hidden className="size-5 shrink-0 text-[var(--ink-soft)]" />
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="搜索标题或提示词"
              aria-label="搜索标题或提示词"
              className="min-w-0 flex-1 bg-transparent text-base text-[var(--ink)] outline-none placeholder:text-[var(--ink-soft)]"
            />
            {keyword ? <button type="button" aria-label="清除搜索" onClick={() => setKeyword("")} className="grid size-8 place-items-center rounded-full text-[var(--ink-soft)] hover:text-[var(--ink)]"><X className="size-4" /></button> : null}
          </div>
        </div>

        {/* Category horizontal bar + Filters trigger */}
        <div className="mb-6 flex flex-col gap-4 border-b border-[var(--line)]/50 pb-5 md:flex-row md:items-center md:justify-between">
          
          {/* Horizontal scrollable Source Tabs (Elegant Custom Scrollbar) */}
          <div className="flex flex-1 min-w-0 items-center gap-2 overflow-x-auto pb-2 pr-4 [scrollbar-width:thin] [scrollbar-color:rgba(84,52,29,0.18)_transparent] [&::-webkit-scrollbar]:h-1 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-[var(--line)] hover:[&::-webkit-scrollbar-thumb]:bg-[var(--accent)]/50">
            <button
              type="button"
              onClick={() => setSource(ALL_SOURCE)}
              className={cn(
                "flex shrink-0 items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition-all duration-300",
                source === ALL_SOURCE
                  ? "bg-[#21170f] text-white shadow-sm"
                  : "border border-[var(--line)] bg-[#fffaf2]/58 text-[var(--ink-soft)] hover:border-[var(--accent)]/40 hover:bg-[#fffaf2] hover:text-[var(--ink)]"
              )}
            >
              <span>全部来源</span>
              <span className={cn(
                "rounded-full px-1.5 py-0.5 text-[11px] font-semibold",
                source === ALL_SOURCE
                  ? "bg-white/20 text-white"
                  : "bg-[var(--line)] text-[var(--ink-soft)]"
              )}>
                {totalSourceCount}
              </span>
            </button>

            {data.categories.map((item) => {
              const active = source === item.slug;
              return (
                <button
                  key={item.slug}
                  type="button"
                  onClick={() => setSource(item.slug)}
                  className={cn(
                    "flex shrink-0 items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition-all duration-300",
                    active
                      ? "bg-[#21170f] text-white shadow-sm"
                      : "border border-[var(--line)] bg-[#fffaf2]/58 text-[var(--ink-soft)] hover:border-[var(--accent)]/40 hover:bg-[#fffaf2] hover:text-[var(--ink)]"
                  )}
                >
                  <span className="max-w-[140px] truncate">{item.name}</span>
                  <span className={cn(
                    "rounded-full px-1.5 py-0.5 text-[11px] font-semibold",
                    active
                      ? "bg-white/20 text-white"
                      : "bg-[var(--line)] text-[var(--ink-soft)]"
                  )}>
                    {item.itemCount}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Action Tools */}
          <div className="flex shrink-0 items-center gap-2 self-end md:self-auto">
            <button
              type="button"
              onClick={() => setIsFilterExpanded(!isFilterExpanded)}
              aria-expanded={isFilterExpanded}
              aria-controls="prompt-tag-filters"
              className={cn(
                "inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition-all duration-300 cursor-pointer",
                selectedTags.length > 0 || isFilterExpanded
                  ? "border-[var(--accent)] bg-[var(--accent)]/5 text-[var(--accent)]"
                  : "border border-[var(--line)] bg-[#fffaf2]/58 text-[var(--ink-soft)] hover:border-[var(--accent)]/40 hover:bg-[#fffaf2] hover:text-[var(--ink)]"
              )}
            >
              <SlidersHorizontal className="size-4" />
              <span>筛选标签</span>
              {selectedTags.length > 0 && (
                <span className="grid size-5 place-items-center rounded-full bg-[var(--accent)] text-[10px] font-bold text-white">
                  {selectedTags.length}
                </span>
              )}
              {isFilterExpanded ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
            </button>

            {isAdmin && (
              <Link
                href="/admin/prompts"
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[#21170f] px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-all duration-300 hover:bg-[var(--accent)]"
              >
                <span>同步管理</span>
                <ExternalLink className="size-3.5" />
              </Link>
            )}
          </div>
        </div>

        {/* Collapsible tag filtering section */}
        <div
          id="prompt-tag-filters"
          inert={!isFilterExpanded}
          aria-hidden={!isFilterExpanded}
          className={cn(
            "overflow-hidden transition-[max-height,opacity] duration-300 ease-in-out motion-reduce:transition-none",
            isFilterExpanded ? "mb-6 max-h-[30rem] opacity-100" : "max-h-0 opacity-0"
          )}
        >
          <div className="rounded-2xl border border-[var(--line)] bg-[#fffaf2]/74 p-5 shadow-[0_12px_36px_rgba(84,52,29,0.03)] backdrop-blur-xl">
            <div className="flex items-center justify-between border-b border-[var(--line)]/50 pb-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
                <Tags className="size-4 text-[var(--accent)]" />
                <span>按标签筛选提示词</span>
              </div>
              {selectedTags.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedTags([])}
                  className="text-xs text-[var(--accent)] hover:underline cursor-pointer"
                >
                  清空已选标签
                </button>
              )}
            </div>
            
            <div className="mt-4 flex flex-wrap gap-2 overflow-y-auto max-h-56 pr-2 py-1">
              {data.tags.map((tag) => {
                const active = selectedTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(tag)}
                    className={cn(
                      "rounded-full px-3.5 py-1.5 text-xs font-medium transition-all duration-200 cursor-pointer",
                      active
                        ? "bg-[var(--accent)] text-white shadow-sm"
                        : "border border-[var(--line)] bg-white/60 text-[var(--ink-soft)] hover:border-[var(--accent)]/40 hover:bg-white hover:text-[var(--ink)]"
                    )}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Active Filter Chips indicator */}
        {(keyword || source !== ALL_SOURCE || selectedTags.length > 0) && (
          <div className="mb-6 flex flex-wrap items-center gap-2 rounded-2xl bg-[var(--accent)]/5 px-4 py-2.5 text-xs text-[var(--ink-soft)] border border-[var(--accent)]/10">
            <span className="font-semibold text-[var(--accent)]">当前筛选条件：</span>
            {keyword && (
              <span className="inline-flex items-center gap-1 rounded-full bg-white/80 px-2.5 py-0.5 border border-[var(--line)] shadow-sm">
                搜索: &quot;{keyword}&quot;
                <button type="button" onClick={() => setKeyword("")} className="hover:text-red-500 ml-1 cursor-pointer"><X className="size-3" /></button>
              </span>
            )}
            {source !== ALL_SOURCE && (
              <span className="inline-flex items-center gap-1 rounded-full bg-white/80 px-2.5 py-0.5 border border-[var(--line)] shadow-sm">
                分类: {data.categories.find(c => c.slug === source)?.name || source}
                <button type="button" onClick={() => setSource(ALL_SOURCE)} className="hover:text-red-500 ml-1 cursor-pointer"><X className="size-3" /></button>
              </span>
            )}
            {selectedTags.map(tag => (
              <span key={tag} className="inline-flex items-center gap-1 rounded-full bg-white/80 px-2.5 py-0.5 border border-[var(--line)] shadow-sm">
                标签: #{tag}
                <button type="button" onClick={() => toggleTag(tag)} className="hover:text-red-500 ml-1 cursor-pointer"><X className="size-3" /></button>
              </span>
            ))}
            <button
              type="button"
              onClick={clearFilters}
              className="ml-auto text-xs font-semibold text-[var(--accent)] hover:underline cursor-pointer"
            >
              重置所有筛选
            </button>
          </div>
        )}

        {/* Gallery Content Section */}
        <div className="min-w-0">
          <div className="mb-6 flex items-center justify-between">
            <div className="flex items-baseline gap-2">
              <span role="status" className="text-sm text-[var(--ink-soft)]">{data.total} 条提示词</span>
            </div>
            {isPending && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-white/70 px-2.5 py-1 text-xs font-semibold text-[var(--ink-soft)] shadow-sm animate-pulse">
                <Loader2 className="size-3.5 animate-spin" />
                正在加载数据...
              </span>
            )}
          </div>

          {error && (
            <div className="mb-6 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3.5 text-sm text-rose-700 shadow-sm">
              {error}
            </div>
          )}

          {queryPending ? <div role="status" className="grid min-h-40 place-items-center text-sm text-[var(--ink-soft)]">搜索提示词中…</div> : data.items.length > 0 ? (
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {data.items.map((item) => (
                <PromptCard
                  key={item.id}
                  canCreate={canCreate}
                  copied={copiedId === item.id}
                  item={item}
                  onCopy={() => void copyPrompt(item)}
                  onOpen={() => setSelectedPrompt(item)}
                />
              ))}
            </div>
          ) : (
            <div className="grid min-h-80 place-items-center rounded-3xl border border-dashed border-[var(--line)] bg-[#fffaf2]/58 px-6 py-12 text-center shadow-inner">
              <div className="max-w-md">
                <Library className="mx-auto size-12 text-[var(--ink-soft)]/30" />
                <p className="mt-4 text-base font-bold text-[var(--ink)]">暂无匹配提示词结果</p>
                <p className="mt-2 text-sm text-[var(--ink-soft)]">
                  {totalSourceCount === 0 ? "管理员同步 GitHub 来源后会显示丰富内容。" : "尝试更改关键词、选择不同的来源或精简筛选标签。"}
                </p>
                {(keyword || source !== ALL_SOURCE || selectedTags.length > 0) && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#21170f] px-5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-[var(--accent)] cursor-pointer"
                  >
                    重置筛选条件
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Load More Trigger */}
          {hasMore && !queryPending && !error && (
            <div className="mt-10 flex justify-center">
              <button
                type="button"
                onClick={() => startTransition(async () => { await fetchPromptPage({ nextPage: data.page + 1, replace: false }); })}
                disabled={isPending || queryPending}
                className="inline-flex items-center gap-2 rounded-full border border-[var(--line)] bg-[#fffaf2]/80 px-6 py-3 text-sm font-semibold text-[var(--ink)] shadow-[0_4px_14px_rgba(84,52,29,0.04)] transition hover:border-[var(--accent)] hover:bg-white hover:text-[var(--accent)] disabled:opacity-50 cursor-pointer"
              >
                {isPending ? <Loader2 className="size-4 animate-spin" /> : null}
                <span>加载更多提示词</span>
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Prompts Detail Drawer / Dialog */}
      {selectedPrompt && (
        <PromptDetailDialog
          canCreate={canCreate}
          copied={copiedId === selectedPrompt.id}
          item={selectedPrompt}
          onClose={closeDetail}
          onCopy={() => void copyPrompt(selectedPrompt)}
        />
      )}
    </>
  );
}

function PromptCard({
  canCreate,
  copied,
  item,
  onCopy,
  onOpen,
}: {
  canCreate: boolean;
  copied: boolean;
  item: PromptLibraryPrompt;
  onCopy: () => void;
  onOpen: () => void;
}) {
  return (
    <article className="group flex flex-col overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--surface)] transition-colors hover:border-[var(--accent)]/60">
      <button type="button" onClick={onOpen} aria-label={`查看提示词：${item.title}`} className="block flex-1 text-left focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
        <div className="relative aspect-[4/3] overflow-hidden bg-[var(--surface-strong)]">
          {item.coverUrl ? (
            <img src={item.coverUrl} alt={item.title} loading="lazy" decoding="async" className="size-full object-cover transition-transform duration-500 motion-safe:group-hover:scale-[1.025]" />
          ) : (
            <div className="grid size-full place-items-center px-5 text-center text-sm text-[var(--ink-soft)]">{item.title}</div>
          )}
        </div>
        <div className="p-4">
          <h3 className="line-clamp-2 text-base font-semibold leading-snug text-[var(--ink)]">{item.title}</h3>
          <p className="mt-2 truncate text-xs text-[var(--ink-soft)]">{item.source.name}{item.tags.length ? ` · ${item.tags.slice(0, 2).join(" · ")}` : ""}</p>
        </div>
      </button>
      {/* Grid Card action buttons footer */}
      <div className="flex items-center gap-2 border-t border-[var(--line)]/50 px-4 py-3.5 bg-[#fffaf2]/35">
        <button
          type="button"
          onClick={onCopy}
          className={cn(
            "inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--line)] bg-white/70 py-2.5 text-xs font-semibold text-[var(--ink)] transition-all duration-200 cursor-pointer",
            copied ? "border-[var(--accent)] text-[var(--accent)] bg-[var(--accent)]/5" : "hover:border-[var(--accent)]/60 hover:bg-white hover:text-[var(--ink)]"
          )}
        >
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied ? "已复制" : "复制提示词"}
        </button>
        <Link
          href={publicPromptIntentHref({ source: "library", id: item.id }, canCreate)}
          prefetch={false}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--ink)] py-2.5 text-xs font-semibold text-white transition-all duration-300 hover:bg-[var(--accent)] hover:shadow-sm hover:shadow-[var(--accent)]/20"
        >
          <WandSparkles className="size-3.5" />
          使用提示词
        </Link>
      </div>
    </article>
  );
}

function PromptDetailDialog({
  canCreate,
  copied,
  item,
  onClose,
  onCopy,
}: {
  canCreate: boolean;
  copied: boolean;
  item: PromptLibraryPrompt;
  onClose: () => void;
  onCopy: () => void;
}) {
  const portalRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (portalRef.current && dialogRef.current) return containDialogFocus(dialogRef.current, portalRef.current, trigger, onClose);
  }, [onClose]);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div ref={portalRef}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 backdrop-blur-[3px]"
      onClick={onClose}
    >
      <div ref={dialogRef}
        role="dialog" aria-modal="true" aria-label={item.title} tabIndex={-1}
        className="relative flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-[0_24px_60px_rgba(20,12,7,0.2)]"
        onClick={(event) => event.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-[var(--line)]/60 px-6 py-4">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)]/10 px-2.5 py-0.5 text-xs font-semibold text-[var(--accent)]">
              {item.source.name}
            </span>
            <h2 className="mt-1.5 truncate font-serif text-xl font-bold text-[var(--ink)] sm:text-2xl">
              {item.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex size-11 shrink-0 items-center justify-center rounded-full text-[var(--ink-soft)] transition-all duration-200 hover:bg-[#21170f]/5 hover:text-[var(--ink)] cursor-pointer"
            aria-label="关闭"
          >
            <X className="size-5" />
          </button>
        </div>

        {/* Modal Layout Grid */}
        <div className="grid flex-1 overflow-y-auto md:grid-cols-[1fr_1.3fr]">
          
          {/* Left panel cover image */}
          <div className="relative flex min-h-64 items-center justify-center bg-[#eadcca]/60 p-6 md:h-full md:min-h-0 md:p-8">
            {item.coverUrl ? (
              <img
                src={item.coverUrl}
                alt={item.title}
                className="max-h-[35dvh] w-full rounded-2xl object-contain shadow-md md:max-h-[52dvh]"
              />
            ) : (
              <div className="grid size-full place-items-center text-center text-lg font-semibold text-[var(--ink-soft)]">
                {item.title}
              </div>
            )}
          </div>

          {/* Right panel meta descriptions & tools */}
          <div className="flex flex-col p-6 sm:p-8">
            <div className="flex flex-wrap gap-1.5">
              {item.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border border-[var(--line)] bg-white/60 px-3 py-1 text-xs font-medium text-[var(--ink-soft)]"
                >
                  #{tag}
                </span>
              ))}
            </div>

            {/* Code syntax prompt input area */}
            <div className="relative mt-5 flex-1 rounded-2xl border border-[var(--line)] bg-white p-5 shadow-inner">
              <div className="absolute right-3 top-3">
                <button
                  type="button"
                  onClick={onCopy}
                  className="flex size-8 items-center justify-center rounded-lg border border-[var(--line)] bg-[#fffaf2]/80 text-[var(--ink-soft)] transition-colors hover:border-[var(--accent)] hover:bg-white hover:text-[var(--accent)] cursor-pointer"
                  title="复制提示词"
                >
                  {copied ? <Check className="size-4 text-[var(--accent)]" /> : <Copy className="size-4" />}
                </button>
              </div>
              <div className="overflow-y-auto max-h-64 pr-2">
                <p className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-[var(--ink)] select-all pr-6">
                  {item.prompt}
                </p>
              </div>
            </div>

            {/* Quick Actions */}
            <div className="mt-6 flex flex-col gap-2.5">
              <Link
                href={publicPromptIntentHref({ source: "library", id: item.id }, canCreate)}
          prefetch={false}
                className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[var(--ink)] px-5 py-3.5 text-sm font-semibold text-white shadow-md transition-all duration-300 hover:bg-[var(--accent)] hover:shadow-lg"
              >
                <WandSparkles className="size-4" />
                <span>使用提示词</span>
              </Link>

              <button
                type="button"
                onClick={onCopy}
                className={cn(
                  "inline-flex w-full items-center justify-center gap-2 rounded-2xl border px-5 py-3.5 text-sm font-semibold transition-all duration-200 cursor-pointer",
                  copied
                    ? "border-[var(--accent)] bg-[var(--accent)]/5 text-[var(--accent)]"
                    : "border-[var(--line)] bg-white text-[var(--ink)] hover:border-[var(--accent)] hover:bg-[#fffaf2]/40"
                )}
              >
                {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                <span>{copied ? "已复制到剪切板" : "复制提示词文本"}</span>
              </button>
            </div>

            {/* Github source reference */}
            <a
              href={item.sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-4 flex items-center justify-center gap-1 text-xs font-semibold text-[var(--ink-soft)] transition-colors hover:text-[var(--accent)]"
            >
              <span>在 GitHub 上查看此提示词来源</span>
              <ExternalLink className="size-3" />
            </a>
          </div>
        </div>
      </div>
    </div>, document.body,
  );
}
