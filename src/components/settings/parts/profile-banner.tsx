"use client";

/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import {
  ArrowUpRight,
  CalendarDays,
  Camera,
  Coins,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Loader2,
  ShieldCheck,
  User,
  WandSparkles,
} from "lucide-react";

import { CheckInButton } from "@/components/benefits/check-in-button";
import { getThumbUrl } from "@/lib/image-url";
import { cn } from "@/lib/utils";
import type { SerializedUserCenterStats, SettingsTab } from "../types";

type ProfileBannerProps = {
  avatarUrl: string | null;
  checkedInToday: boolean;
  checkInReward: number;
  createdAt: string;
  credits: number;
  email: string;
  nickname: string | null;
  oauthProvider: string | null;
  role: "user" | "admin";
  stats: SerializedUserCenterStats;
  uploadingAvatar: boolean;
  onCheckInSuccess: (nextCredits: number) => void;
  onPickAvatar: () => void;
  onSelectTab: (tab: SettingsTab) => void;
};

function formatJoinDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getUTCFullYear()} 年 ${date.getUTCMonth() + 1} 月加入`;
}

export function ProfileBanner({
  avatarUrl,
  checkedInToday,
  checkInReward,
  createdAt,
  credits,
  email,
  nickname,
  oauthProvider,
  role,
  stats,
  uploadingAvatar,
  onCheckInSuccess,
  onPickAvatar,
  onSelectTab,
}: ProfileBannerProps) {
  const displayName = nickname?.trim() || email.split("@")[0] || "创作者";
  const publicLabel = nickname?.trim() ? `公开署名：${nickname.trim()}` : "公开页显示为「匿名创作者」";
  const joinLabel = formatJoinDate(createdAt);

  return (
    <section className="studio-card relative min-w-0 overflow-hidden rounded-[2rem] p-4 sm:p-6 md:p-8">
      {/* 暖色纸面高光层次 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_88%_12%,rgba(217,100,58,0.12),transparent_42%),radial-gradient(circle_at_10%_95%,rgba(241,185,154,0.16),transparent_38%)]"
      />

      <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-col gap-5 sm:flex-row sm:items-center">
          {/* 头像 + 快捷更换按钮 */}
          <div className="relative shrink-0 self-start">
            <div className="size-20 overflow-hidden rounded-full border-[3px] border-[var(--accent-soft)] bg-[var(--surface-strong)] shadow-[0_14px_34px_rgba(94,58,33,0.16)] sm:size-24">
              {avatarUrl ? (
                <img
                  src={getThumbUrl(avatarUrl, 256, 85)}
                  alt="用户头像"
                  className="size-full object-cover"
                />
              ) : (
                <div className="flex size-full items-center justify-center bg-gradient-to-br from-[var(--accent)] to-[var(--accent-soft)]">
                  <User className="size-10 text-white" aria-hidden />
                </div>
              )}
            </div>
            <button
              type="button"
              disabled={uploadingAvatar}
              onClick={onPickAvatar}
              aria-label="更换头像"
              title="更换头像"
              className="absolute -right-1 -bottom-1 flex size-9 cursor-pointer items-center justify-center rounded-full border-2 border-[#fffaf2] bg-[var(--ink)] text-white shadow-md transition hover:scale-105 hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {uploadingAvatar ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Camera className="size-4" aria-hidden />
              )}
            </button>
          </div>

          {/* 身份主信息 */}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-2xl font-semibold tracking-tight text-[var(--ink)] sm:text-3xl">
                {displayName}
              </h1>
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold",
                  role === "admin"
                    ? "bg-[var(--accent)]/14 text-[var(--accent)] ring-1 ring-[var(--accent)]/25"
                    : "border border-[var(--line)] bg-white/75 text-[var(--ink-soft)]",
                )}
              >
                {role === "admin" ? "管理员" : "创作者"}
              </span>
              {oauthProvider === "linuxdo" ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50/90 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                  <ShieldCheck className="size-3.5" aria-hidden />
                  LinuxDo 已绑定
                </span>
              ) : null}
            </div>

            <p className="mt-1.5 truncate text-sm text-[var(--ink-soft)]">{email}</p>

            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--ink-soft)]">
              <span>{publicLabel}</span>
              {joinLabel ? (
                <span className="inline-flex items-center gap-1">
                  <CalendarDays className="size-3.5 text-[var(--accent)]/80" aria-hidden />
                  {joinLabel}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        {/* 快捷操作 */}
        <div className="flex flex-wrap items-center gap-2.5">
          <CheckInButton
            checkedInToday={checkedInToday}
            rewardCredits={checkInReward}
            onCheckedIn={onCheckInSuccess}
          />
          <Link
            href="/create"
            prefetch={false}
            className="inline-flex items-center gap-2 rounded-full bg-[var(--ink)] px-5 py-2.5 text-sm font-semibold text-white shadow-[0_12px_28px_rgba(33,23,15,0.18)] transition hover:-translate-y-0.5 hover:bg-[var(--accent)]"
          >
            <WandSparkles className="size-4" aria-hidden />
            前往创作台
          </Link>
        </div>
      </div>

      {/* 资产统计摘要条 */}
      <div className="relative mt-6 grid grid-cols-2 gap-2 border-t border-[var(--line)] pt-6 sm:grid-cols-4 sm:gap-3 max-sm:[&>*]:p-2.5 max-sm:[&>*>.tabular-nums]:text-base">
        <button
          type="button"
          onClick={() => onSelectTab("credits")}
          className="group cursor-pointer rounded-2xl border border-[var(--line)] bg-white/65 p-4 text-left transition hover:-translate-y-0.5 hover:border-[var(--accent)]/45 hover:bg-white/90"
        >
          <div className="flex items-center justify-between text-xs text-[var(--ink-soft)]">
            <span className="inline-flex items-center gap-1.5">
              <Coins className="size-3.5 text-[var(--accent)]" aria-hidden />
              当前积分
            </span>
            <ArrowUpRight
              className="size-3.5 opacity-40 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--accent)] group-hover:opacity-100"
              aria-hidden
            />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums tracking-tight text-[var(--accent)]">
            {credits}
          </p>
          <p className="mt-1 text-[11px] text-[var(--ink-soft)]">
            累计签到 {stats.totalCheckIns} 次
          </p>
        </button>

        <Link
          href="/works"
          prefetch={false}
          className="group rounded-2xl border border-[var(--line)] bg-white/65 p-4 transition hover:-translate-y-0.5 hover:border-[var(--accent)]/45 hover:bg-white/90"
        >
          <div className="flex items-center justify-between text-xs text-[var(--ink-soft)]">
            <span className="inline-flex items-center gap-1.5">
              <ImageIcon className="size-3.5 text-[var(--accent)]" aria-hidden />
              我的作品
            </span>
            <ArrowUpRight
              className="size-3.5 opacity-40 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--accent)] group-hover:opacity-100"
              aria-hidden
            />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums tracking-tight text-[var(--ink)]">
            {stats.worksTotal}
          </p>
          <p className="mt-1 text-[11px] text-[var(--ink-soft)]">
            已精选 {stats.worksFeatured} · 视频 {stats.videosTotal}
          </p>
        </Link>

        <Link
          href="/create"
          prefetch={false}
          className="group rounded-2xl border border-[var(--line)] bg-white/65 p-4 transition hover:-translate-y-0.5 hover:border-[var(--accent)]/45 hover:bg-white/90"
        >
          <div className="flex items-center justify-between text-xs text-[var(--ink-soft)]">
            <span className="inline-flex items-center gap-1.5">
              <Layers className="size-3.5 text-[var(--accent)]" aria-hidden />
              创作画布
            </span>
            <ArrowUpRight
              className="size-3.5 opacity-40 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--accent)] group-hover:opacity-100"
              aria-hidden
            />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums tracking-tight text-[var(--ink)]">
            {stats.canvasesTotal}
          </p>
          <p className="mt-1 text-[11px] text-[var(--ink-soft)]">
            点赞佳作 {stats.likedWorksCount} 件
          </p>
        </Link>

        <Link
          href="/api-keys"
          prefetch={false}
          className="group rounded-2xl border border-[var(--line)] bg-white/65 p-4 transition hover:-translate-y-0.5 hover:border-[var(--accent)]/45 hover:bg-white/90"
        >
          <div className="flex items-center justify-between text-xs text-[var(--ink-soft)]">
            <span className="inline-flex items-center gap-1.5">
              <KeyRound className="size-3.5 text-[var(--accent)]" aria-hidden />
              活跃 API Key
            </span>
            <ArrowUpRight
              className="size-3.5 opacity-40 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--accent)] group-hover:opacity-100"
              aria-hidden
            />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums tracking-tight text-[var(--ink)]">
            {stats.activeApiKeys}
          </p>
          <p className="mt-1 text-[11px] text-[var(--ink-soft)]">
            OpenAI 兼容接口管理
          </p>
        </Link>
      </div>
    </section>
  );
}
