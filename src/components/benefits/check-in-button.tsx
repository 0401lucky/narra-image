"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";

import { cn } from "@/lib/utils";

export type CheckInButtonVariant = "compact" | "default" | "inline";

type CheckInButtonProps = {
  checkedInToday: boolean;
  onCheckedIn?: (credits: number) => void;
  rewardCredits: number;
  variant?: CheckInButtonVariant;
};

const variantStyles: Record<
  CheckInButtonVariant,
  {
    base: string;
    checked: string;
    unchecked: string;
  }
> = {
  default: {
    base: "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed",
    checked: "border-[var(--line)] text-[var(--ink-soft)] opacity-60",
    unchecked:
      "border-[var(--accent)]/40 bg-[var(--accent)]/8 text-[var(--accent)] hover:border-[var(--accent)] hover:bg-[var(--accent)]/14",
  },
  compact: {
    base: "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed",
    checked: "border-[var(--line)] text-[var(--ink-soft)] opacity-65",
    unchecked:
      "border-[var(--accent)]/40 bg-[var(--accent)]/8 text-[var(--accent)] hover:border-[var(--accent)] hover:bg-[var(--accent)]/14",
  },
  inline: {
    base: "inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full text-xs font-medium transition disabled:cursor-default",
    checked: "px-2 text-[var(--ink-soft)]/75",
    unchecked:
      "bg-[var(--accent)]/12 px-2.5 text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white",
  },
};

export function CheckInButton({
  checkedInToday,
  onCheckedIn,
  rewardCredits,
  variant = "default",
}: CheckInButtonProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [hasCheckedInToday, setHasCheckedInToday] = useState(checkedInToday);
  const [message, setMessage] = useState("");
  const isCheckedIn = checkedInToday || hasCheckedInToday;
  const styles = variantStyles[variant];

  async function handleCheckIn() {
    setMessage("");

    const response = await fetch("/api/me/check-in", {
      method: "POST",
    });
    const result = (await response.json()) as {
      data?: {
        checkedIn: boolean;
        credits: number;
        rewardCredits: number;
      };
      error?: string;
    };

    if (!response.ok) {
      setMessage(result.error || "签到失败");
      return;
    }

    const payload = result.data;
    if (!payload) {
      setMessage("签到失败");
      return;
    }

    setHasCheckedInToday(true);
    setMessage(payload.checkedIn ? `签到成功，已到账 ${payload.rewardCredits} 积分` : "今日已签");
    onCheckedIn?.(payload.credits);
    startTransition(() => {
      router.refresh();
    });
  }

  return (
    <div className="flex shrink-0 items-center whitespace-nowrap">
      <button
        type="button"
        disabled={isPending || isCheckedIn}
        onClick={() => startTransition(handleCheckIn)}
        aria-label={isCheckedIn ? "今日已签" : `每日签到领取 ${rewardCredits} 积分`}
        title={isCheckedIn ? "今日已完成签到" : `每日签到可领 +${rewardCredits} 积分`}
        className={cn(styles.base, isCheckedIn ? styles.checked : styles.unchecked)}
      >
        {isPending ? (
          "签到中..."
        ) : isCheckedIn ? (
          <>
            <Check aria-hidden className="size-3.5" strokeWidth={2.2} />
            <span>{variant === "inline" ? "已签" : "今日已签"}</span>
          </>
        ) : (
          `签到 +${rewardCredits}`
        )}
      </button>
      <span className="sr-only" aria-live="polite">
        {message || `签到可领取 ${rewardCredits} 积分`}
      </span>
    </div>
  );
}
