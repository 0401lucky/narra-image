"use client";

import { useState, type FormEvent } from "react";
import { Gift, Loader2, X } from "lucide-react";

import { Alert } from "@/components/ui/alert";

type RedeemCodeFormProps = {
  onRedeemed?: (credits: number, rewardCredits: number, code: string) => void;
};

export function RedeemCodeForm({ onRedeemed }: RedeemCodeFormProps) {
  const [code, setCode] = useState("");
  const [isPending, setIsPending] = useState(false);
  const [message, setMessage] = useState<{
    text: string;
    type: "error" | "success";
  } | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = code.trim();
    if (!trimmed) {
      setMessage({ text: "请输入兑换码", type: "error" });
      return;
    }

    setIsPending(true);
    setMessage(null);

    try {
      const response = await fetch("/api/me/redeem-codes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: trimmed }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        data?: {
          credits: number;
          rewardCredits: number;
        };
        error?: string;
      };

      if (!response.ok || !result.data) {
        setMessage({ text: result.error || "兑换失败，请核对兑换码", type: "error" });
        return;
      }

      setCode("");
      onRedeemed?.(result.data.credits, result.data.rewardCredits, trimmed);
      setMessage({
        text: `兑换成功，已到账 ${result.data.rewardCredits} 积分`,
        type: "success",
      });
    } catch {
      setMessage({ text: "兑换时发生网络错误，请稍后重试", type: "error" });
    } finally {
      setIsPending(false);
    }
  }

  return (
    <div className="studio-card flex flex-col justify-between rounded-[1.8rem] p-6">
      <div>
        <div className="flex items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-xl bg-[var(--accent)]/12 text-[var(--accent)]">
            <Gift className="size-4.5" aria-hidden />
          </span>
          <div>
            <h3 className="text-base font-semibold text-[var(--ink)]">兑换码充值</h3>
            <p className="text-xs text-[var(--ink-soft)]">输入活动或专属兑换码，积分实时到账</p>
          </div>
        </div>

        <form onSubmit={(event) => void handleSubmit(event)} className="mt-5 flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <input
              aria-label="积分兑换码"
              value={code}
              onChange={(event) => {
                setCode(event.target.value);
                if (message) setMessage(null);
              }}
              placeholder="输入兑换码（按回车提交）"
              maxLength={40}
              autoComplete="off"
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)]/65 py-3 pr-9 pl-4 font-mono text-sm uppercase tracking-wider text-[var(--ink)] outline-none transition placeholder:font-sans placeholder:normal-case placeholder:tracking-normal placeholder:text-[var(--ink-soft)]/60 focus:border-[var(--accent)] focus:bg-white/90 focus:ring-2 focus:ring-[var(--accent)]/20"
            />
            {code ? (
              <button
                type="button"
                onClick={() => setCode("")}
                aria-label="清空兑换码"
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-1 text-[var(--ink-soft)] transition hover:bg-black/5 hover:text-[var(--ink)]"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            ) : null}
          </div>
          <button
            type="submit"
            disabled={isPending || !code.trim()}
            className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full bg-[var(--ink)] px-5 py-3 text-sm font-semibold text-white shadow-md transition hover:-translate-y-0.5 hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:translate-y-0"
          >
            {isPending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Gift className="size-4" aria-hidden />
            )}
            立即兑换
          </button>
        </form>
      </div>

      {message ? (
        <Alert
          variant={message.type === "success" ? "success" : "error"}
          onDismiss={() => setMessage(null)}
          className="mt-4"
        >
          {message.text}
        </Alert>
      ) : null}
    </div>
  );
}
