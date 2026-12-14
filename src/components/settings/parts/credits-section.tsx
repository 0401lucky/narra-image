"use client";

import { useMemo, useState } from "react";
import { CalendarCheck2, Flame, History, Sparkles } from "lucide-react";

import { CheckInButton } from "@/components/benefits/check-in-button";
import { RedeemCodeForm } from "@/components/settings/redeem-code-form";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import { ACTIVITY_FILTERS, CREDIT_ACTIVITY_STYLES } from "../constants";
import { CreatorRewards } from "./creator-rewards";
import { formatAppDateTime } from "@/lib/timezone";
import type { SerializedCreatorSummary } from "@/lib/user-center-types";
import type { SerializedCreditActivity } from "../types";

type ActivityFilter = (typeof ACTIVITY_FILTERS)[number]["id"];

type CreditsSectionProps = {
  activities: SerializedCreditActivity[];
  creator: SerializedCreatorSummary | null;
  checkedInToday: boolean;
  checkInReward: number;
  credits: number;
  totalCheckIns: number;
  totalCreditsSpent: number;
  onCheckInSuccess: (nextCredits: number) => void;
  onRedeemSuccess: (nextCredits: number, rewardCredits: number, code: string) => void;
};

function formatActivityTime(iso: string): string {
  return formatAppDateTime(iso, {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "2-digit",
  });
}

export function CreditsSection({
  activities,
  creator,
  checkedInToday,
  checkInReward,
  credits,
  totalCheckIns,
  totalCreditsSpent,
  onCheckInSuccess,
  onRedeemSuccess,
}: CreditsSectionProps) {
  const [filter, setFilter] = useState<ActivityFilter>("all");

  const filteredActivities = useMemo(() => {
    if (filter === "income") {
      return activities.filter((item) => item.kind !== "generation" && item.kind !== "creator_reversal");
    }
    if (filter === "creator" && creator) {
      return activities.filter((item) => item.kind === "creator_reward" || item.kind === "creator_reversal");
    }
    if (filter === "spend") {
      return activities.filter((item) => item.kind === "generation");
    }
    return activities;
  }, [activities, creator, filter]);

  return (
    <div className="grid min-w-0 grid-cols-1 gap-5">
      {/* 积分总览 + 兑换码 */}
      <div className="grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-2">
        <div className="studio-card relative overflow-hidden rounded-[1.8rem] p-6">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-br from-[var(--accent)]/10 via-transparent to-amber-200/10"
          />
          <div className="relative flex flex-col justify-between gap-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex min-w-0 items-center gap-3.5">
                <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent)]/15 text-[var(--accent)]">
                  <Sparkles className="size-6" aria-hidden />
                </div>
                <div>
                  <p className="text-xs font-medium text-[var(--ink-soft)]">可用积分余额</p>
                  <p className="mt-0.5 text-2xl font-bold tabular-nums tracking-tight text-[var(--accent)] sm:text-3xl">
                    {credits}
                  </p>
                </div>
              </div>

              <CheckInButton
                checkedInToday={checkedInToday}
                rewardCredits={checkInReward}
                onCheckedIn={onCheckInSuccess}
              />
            </div>

            <div className="grid grid-cols-2 gap-3 border-t border-[var(--line)] pt-4">
              <div className="rounded-xl border border-[var(--line)]/80 bg-white/65 px-3.5 py-2.5">
                <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-soft)]">
                  <CalendarCheck2 className="size-3.5 text-emerald-600" aria-hidden />
                  累计签到
                </span>
                <p className="mt-1 text-lg font-semibold tabular-nums text-[var(--ink)]">
                  {totalCheckIns} <span className="text-xs font-normal text-[var(--ink-soft)]">天</span>
                </p>
              </div>
              <div className="rounded-xl border border-[var(--line)]/80 bg-white/65 px-3.5 py-2.5">
                <span className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-soft)]">
                  <Flame className="size-3.5 text-[var(--accent)]" aria-hidden />
                  累计消耗
                </span>
                <p className="mt-1 text-lg font-semibold tabular-nums text-[var(--ink)]">
                  {totalCreditsSpent} <span className="text-xs font-normal text-[var(--ink-soft)]">积分</span>
                </p>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-[var(--ink-soft)]">
              积分用于调用站点内置图片/视频模型与开发者 API；使用自填 OpenAI 兼容渠道不消耗站内积分。
            </p>
          </div>
        </div>

        <RedeemCodeForm onRedeemed={onRedeemSuccess} />
      </div>

      {creator ? <CreatorRewards summary={creator} /> : null}

      {/* 近期积分动态 */}
      <div className="studio-card rounded-[1.8rem] p-6 md:p-7">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-[var(--ink)]">近期积分动态</h2>
            <p className="mt-0.5 text-xs text-[var(--ink-soft)]">
              最近 20 条签到、兑换{creator ? "、创作收支" : ""}与内置渠道生成记录
            </p>
          </div>

          <div
            role="group"
            aria-label="筛选积分动态"
            className="inline-flex max-w-full flex-wrap self-start rounded-2xl border border-[var(--line)] bg-[#efe7db]/75 p-1"
          >
            {ACTIVITY_FILTERS.map((option) => {
              if (!creator && option.id === "creator") return null;
              const active = (filter === "creator" && !creator ? "all" : filter) === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(option.id)}
                  className={cn(
                    "cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-medium transition",
                    active
                      ? "bg-white text-[var(--ink)] shadow-xs ring-1 ring-[var(--line)]"
                      : "text-[var(--ink-soft)] hover:text-[var(--ink)]",
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        {filteredActivities.length === 0 ? (
          <EmptyState
            icon={History}
            title="暂无对应积分记录"
            description="完成每日签到、兑换积分或使用内置渠道创作后，变动明细会显示在这里。"
            className="mt-5 rounded-2xl p-8 shadow-none"
          />
        ) : (
          <ul className="mt-5 divide-y divide-[var(--line)]/75">
            {filteredActivities.map((item) => {
              const style = CREDIT_ACTIVITY_STYLES[item.kind];
              const deltaText =
                item.kind === "refund"
                  ? "已退还"
                  : item.delta > 0
                    ? `+${item.delta}`
                    : `${item.delta}`;
              return (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-4 py-3.5 first:pt-1 last:pb-1"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={cn(
                        "inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                        style.badgeClass,
                      )}
                    >
                      {style.label}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[var(--ink)]">
                        {item.title}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-[var(--ink-soft)]">
                        {item.detail}
                      </p>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={cn("text-sm font-semibold tabular-nums", style.deltaClass)}>
                      {deltaText}
                    </p>
                    <p className="mt-0.5 text-[11px] tabular-nums text-[var(--ink-soft)]">
                      {formatActivityTime(item.createdAt)}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
