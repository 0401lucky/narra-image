"use client";

import Link from "next/link";
import { useState } from "react";
import {
  ArrowUpRight,
  Film,
  Heart,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Loader2,
  ServerCog,
  Shield,
  Trash2,
} from "lucide-react";

import { Alert } from "@/components/ui/alert";
import type {
  SerializedSavedProviderSummary,
  SerializedUserCenterStats,
} from "../types";

type WorkspaceSectionProps = {
  role: "user" | "admin";
  savedProvider: SerializedSavedProviderSummary | null;
  stats: SerializedUserCenterStats;
  onClearSavedProvider: () => Promise<{ ok: boolean; error?: string }>;
};

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

export function WorkspaceSection({
  role,
  savedProvider,
  stats,
  onClearSavedProvider,
}: WorkspaceSectionProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [providerFeedback, setProviderFeedback] = useState<{
    text: string;
    type: "success" | "error";
  } | null>(null);

  async function handleClearProvider() {
    setClearing(true);
    setProviderFeedback(null);
    const result = await onClearSavedProvider();
    setClearing(false);

    if (!result.ok) {
      setProviderFeedback({ text: result.error || "清除失败，请稍后重试", type: "error" });
      return;
    }

    setConfirmClear(false);
    setProviderFeedback({ text: "已清除保存的自定义 API 渠道配置", type: "success" });
  }

  return (
    <div className="grid gap-5">
      {/* 创作资产快捷入口 */}
      <div className="studio-card rounded-[1.8rem] p-6 md:p-7">
        <h2 className="text-lg font-semibold text-[var(--ink)]">创作资产与快捷入口</h2>
        <p className="mt-1 text-xs text-[var(--ink-soft)]">
          快速进入你常用的创作模块，查看图片、视频、画布与精选互动数据。
        </p>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <Link
            href="/works"
            prefetch={false}
            className="group flex items-start justify-between gap-3 rounded-2xl border border-[var(--line)] bg-white/65 p-4 transition hover:-translate-y-0.5 hover:border-[var(--accent)]/45 hover:bg-white/95"
          >
            <div className="flex items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--accent)]/12 text-[var(--accent)]">
                <ImageIcon className="size-5" aria-hidden />
              </span>
              <div>
                <p className="text-sm font-semibold text-[var(--ink)]">我的作品库</p>
                <p className="mt-1 text-xs text-[var(--ink-soft)]">
                  共 {stats.worksTotal} 张 · 待审 {stats.worksPending} · 已精选 {stats.worksFeatured}
                </p>
              </div>
            </div>
            <ArrowUpRight className="size-4 shrink-0 text-[var(--ink-soft)] transition group-hover:text-[var(--accent)]" aria-hidden />
          </Link>

          <Link
            href="/video"
            prefetch={false}
            className="group flex items-start justify-between gap-3 rounded-2xl border border-[var(--line)] bg-white/65 p-4 transition hover:-translate-y-0.5 hover:border-[var(--accent)]/45 hover:bg-white/95"
          >
            <div className="flex items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--accent)]/12 text-[var(--accent)]">
                <Film className="size-5" aria-hidden />
              </span>
              <div>
                <p className="text-sm font-semibold text-[var(--ink)]">视频工作台</p>
                <p className="mt-1 text-xs text-[var(--ink-soft)]">
                  已生成 {stats.videosTotal} 个视频作品
                </p>
              </div>
            </div>
            <ArrowUpRight className="size-4 shrink-0 text-[var(--ink-soft)] transition group-hover:text-[var(--accent)]" aria-hidden />
          </Link>

          <Link
            href="/create"
            prefetch={false}
            className="group flex items-start justify-between gap-3 rounded-2xl border border-[var(--line)] bg-white/65 p-4 transition hover:-translate-y-0.5 hover:border-[var(--accent)]/45 hover:bg-white/95"
          >
            <div className="flex items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--accent)]/12 text-[var(--accent)]">
                <Layers className="size-5" aria-hidden />
              </span>
              <div>
                <p className="text-sm font-semibold text-[var(--ink)]">灵感画布与工作台</p>
                <p className="mt-1 text-xs text-[var(--ink-soft)]">
                  已保存 {stats.canvasesTotal} 张云端画布
                </p>
              </div>
            </div>
            <ArrowUpRight className="size-4 shrink-0 text-[var(--ink-soft)] transition group-hover:text-[var(--accent)]" aria-hidden />
          </Link>

          <Link
            href="/#gallery"
            prefetch={false}
            className="group flex items-start justify-between gap-3 rounded-2xl border border-[var(--line)] bg-white/65 p-4 transition hover:-translate-y-0.5 hover:border-[var(--accent)]/45 hover:bg-white/95"
          >
            <div className="flex items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--accent)]/12 text-[var(--accent)]">
                <Heart className="size-5" aria-hidden />
              </span>
              <div>
                <p className="text-sm font-semibold text-[var(--ink)]">社区精选互动</p>
                <p className="mt-1 text-xs text-[var(--ink-soft)]">
                  已点赞 {stats.likedWorksCount} 件社区作品
                </p>
              </div>
            </div>
            <ArrowUpRight className="size-4 shrink-0 text-[var(--ink-soft)] transition group-hover:text-[var(--accent)]" aria-hidden />
          </Link>

          {role === "admin" ? (
            <Link
              href="/admin"
              prefetch={false}
              className="group flex items-start justify-between gap-3 rounded-2xl border border-[var(--accent)]/30 bg-[var(--accent)]/6 p-4 transition hover:-translate-y-0.5 hover:border-[var(--accent)]/55 sm:col-span-2"
            >
              <div className="flex items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--accent)] text-white">
                  <Shield className="size-5" aria-hidden />
                </span>
                <div>
                  <p className="text-sm font-semibold text-[var(--ink)]">运营管理后台</p>
                  <p className="mt-1 text-xs text-[var(--ink-soft)]">
                    管理内置渠道、作品审核、用户积分、存储策略与兑换码
                  </p>
                </div>
              </div>
              <ArrowUpRight className="size-4 shrink-0 text-[var(--accent)]" aria-hidden />
            </Link>
          ) : null}
        </div>
      </div>

      {/* API 控制台 + 自定义渠道 */}
      <div className="grid gap-5 md:grid-cols-2">
        <div className="studio-card flex flex-col justify-between rounded-[1.8rem] p-6">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="grid size-9 place-items-center rounded-xl bg-[var(--accent)]/12 text-[var(--accent)]">
                <KeyRound className="size-4.5" aria-hidden />
              </span>
              <div>
                <h3 className="text-base font-semibold text-[var(--ink)]">开发者 API Key</h3>
                <p className="text-xs text-[var(--ink-soft)]">OpenAI 兼容接口密钥管理</p>
              </div>
            </div>

            <div className="mt-5 rounded-2xl border border-[var(--line)] bg-white/65 px-4 py-3.5">
              <p className="text-xs text-[var(--ink-soft)]">当前可用密钥</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--ink)]">
                {stats.activeApiKeys} <span className="text-xs font-normal text-[var(--ink-soft)]">把</span>
              </p>
            </div>
          </div>

          <Link
            href="/api-keys"
            prefetch={false}
            className="mt-5 inline-flex w-fit items-center gap-2 rounded-full bg-[var(--ink)] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-[var(--accent)]"
          >
            管理 API Key
            <ArrowUpRight className="size-3.5" aria-hidden />
          </Link>
        </div>

        <div className="studio-card flex flex-col justify-between rounded-[1.8rem] p-6">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="grid size-9 place-items-center rounded-xl bg-[var(--accent)]/12 text-[var(--accent)]">
                <ServerCog className="size-4.5" aria-hidden />
              </span>
              <div>
                <h3 className="text-base font-semibold text-[var(--ink)]">已保存的自填渠道</h3>
                <p className="text-xs text-[var(--ink-soft)]">创作台记住的个人 OpenAI 兼容端点</p>
              </div>
            </div>

            {savedProvider ? (
              <div className="mt-5 space-y-2 rounded-2xl border border-[var(--line)] bg-white/65 p-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--ink)]">
                    {savedProvider.label || "我的自定义渠道"}
                  </span>
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                    密钥已加密保存
                  </span>
                </div>
                <p className="truncate font-mono text-[11px] text-[var(--ink-soft)]">
                  {savedProvider.baseUrl}
                </p>
                <p className="text-[var(--ink-soft)]">
                  默认模型：<span className="font-medium text-[var(--ink)]">{savedProvider.model}</span>
                  {savedProvider.modelsCount > 0 ? `（共 ${savedProvider.modelsCount} 个模型）` : ""}
                </p>
                <p className="text-[11px] text-[var(--ink-soft)]/80">
                  更新于 {formatDateTime(savedProvider.updatedAt)}
                </p>
              </div>
            ) : (
              <p className="mt-5 rounded-2xl border border-dashed border-[var(--line)] px-4 py-5 text-xs leading-relaxed text-[var(--ink-soft)]">
                暂未保存自填 API 渠道。你可以在「创作台」切换至自填渠道并勾选“记住配置”，密钥将以加密形式安全存储。
              </p>
            )}

            {providerFeedback ? (
              <Alert
                variant={providerFeedback.type === "success" ? "success" : "error"}
                onDismiss={() => setProviderFeedback(null)}
                className="mt-4"
              >
                {providerFeedback.text}
              </Alert>
            ) : null}
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <Link
              href="/create"
              prefetch={false}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-white/80 px-4 py-2 text-xs font-semibold text-[var(--ink)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              前往创作台配置
              <ArrowUpRight className="size-3.5" aria-hidden />
            </Link>

            {savedProvider ? (
              confirmClear ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={clearing}
                    onClick={() => void handleClearProvider()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:opacity-60"
                  >
                    {clearing ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
                    确认清除
                  </button>
                  <button
                    type="button"
                    disabled={clearing}
                    onClick={() => setConfirmClear(false)}
                    className="cursor-pointer rounded-full border border-[var(--line)] px-3 py-2 text-xs text-[var(--ink-soft)]"
                  >
                    取消
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-rose-200 bg-white px-3.5 py-2 text-xs font-medium text-rose-600 transition hover:bg-rose-50"
                >
                  <Trash2 className="size-3.5" aria-hidden />
                  清除已保存配置
                </button>
              )
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
