"use client";

import { usePublicationHint } from "./hooks/use-publication-hint";

type PublicationNoticeProps = { workId: string; share: boolean };

export function PublicationNotice({ workId, share }: PublicationNoticeProps) {
  const hint = usePublicationHint(workId);
  if (!hint) return null;
  const rewards = share ? hint.shared : hint.hidden;
  const promptOption = !share && hint.shared.find((reward) => reward.requiresPrompt);
  if (!rewards.length && !promptOption) return null;
  return (
    <aside
      aria-live="polite"
      aria-label="投稿激励说明"
      className="mt-3 rounded-2xl border border-[var(--accent)]/20 bg-[var(--accent)]/5 px-4 py-3 text-xs leading-5 text-[var(--ink-soft)]"
    >
      <p className="font-semibold text-[var(--ink)]">以首次正式公开时的规则和额度为准</p>
      {rewards.length ? (
        <ul className="mt-1">
          {rewards.map((reward) => (
            <li key={reward.label} className="flex flex-wrap items-center justify-between gap-x-2">
              <span>{reward.label}{reward.dailyLimit !== null ? ` · 每日最多 ${reward.dailyLimit} 次` : null}</span>
              <span className="font-medium text-[var(--accent)]">可能获得 {reward.credits} 分</span>
            </li>
          ))}
        </ul>
      ) : null}
      {promptOption ? (
        <p className="mt-1">
          如自愿共享完整提示词，可能获得 {promptOption.credits} 分
          {promptOption.dailyLimit !== null ? `（每日最多 ${promptOption.dailyLimit} 次）` : null}，按共享后的规则重新核算。
        </p>
      ) : null}
      <p className="mt-1">
        今日剩余额度 {hint.remaining} 分，超限不补发。下架重投不重复奖励。
        {hint.shared.some((reward) => reward.requiresPrompt) ? "首次隐藏提示词，之后再公开也不能补领。" : null}
      </p>
    </aside>
  );
}
