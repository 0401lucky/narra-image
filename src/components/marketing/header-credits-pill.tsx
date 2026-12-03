"use client";

import { useState } from "react";
import Link from "next/link";
import { Sparkles } from "lucide-react";

import { CheckInButton } from "@/components/benefits/check-in-button";
import { cn } from "@/lib/utils";

type HeaderCreditsPillProps = {
  credits: number;
  checkInSummary: {
    checkedInToday: boolean;
    checkInReward: number;
  } | null;
  className?: string;
};

// 顶栏一体化「积分 + 每日签到」胶囊，严格对齐 36px 基准高度
export function HeaderCreditsPill({
  credits,
  checkInSummary,
  className,
}: HeaderCreditsPillProps) {
  const [optimistic, setOptimistic] = useState<{ base: number; value: number } | null>(null);
  const displayCredits =
    optimistic !== null && optimistic.base === credits ? optimistic.value : credits;

  return (
    <div
      className={cn(
        "inline-flex h-9 shrink-0 items-center rounded-full border border-[var(--line)] bg-[#faf7f2]/90 shadow-[0_1px_2px_rgba(33,23,15,0.04)] transition-colors hover:border-[var(--accent)]/35",
        checkInSummary ? "px-3 min-[480px]:pl-3 min-[480px]:pr-1" : "px-3",
        className,
      )}
    >
      <Link
        href="/settings"
        prefetch={false}
        title="剩余积分 · 前往个人中心查看"
        aria-label={`剩余积分 ${displayCredits}`}
        className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-[var(--ink-soft)] transition-colors hover:text-[var(--ink)]"
      >
        <Sparkles aria-hidden className="size-3.5 shrink-0 text-[var(--accent)]" strokeWidth={2} />
        <span className="font-semibold tabular-nums text-[var(--ink)]">{displayCredits}</span>
      </Link>

      {checkInSummary ? (
        <span className="hidden min-[480px]:inline-flex shrink-0 items-center">
          <span aria-hidden className="mx-2 h-3.5 w-px bg-[var(--line)]" />
          <CheckInButton
            checkedInToday={checkInSummary.checkedInToday}
            rewardCredits={checkInSummary.checkInReward}
            onCheckedIn={(nextCredits) => setOptimistic({ base: credits, value: nextCredits })}
            variant="inline"
          />
        </span>
      ) : null}
    </div>
  );
}
