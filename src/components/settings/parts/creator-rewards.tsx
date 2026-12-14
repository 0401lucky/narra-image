"use client";

import Link from "next/link";
import { ArrowUpRight, Award, ChevronDown } from "lucide-react";

import { formatAppDateTime } from "@/lib/timezone";
import type { SerializedCreatorSummary } from "@/lib/user-center-types";
import { cn } from "@/lib/utils";
import { useCreatorPages } from "../hooks/use-creator-pages";

type CreatorRewardsProps = { summary: SerializedCreatorSummary };

type LoadMoreProps = {
  loading: boolean;
  error: boolean;
  loadMore: () => Promise<void>;
};

function LoadMore({ loading, error, loadMore }: LoadMoreProps) {
  return (
    <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
      {error ? <p role="alert" className="text-xs text-rose-700">加载失败，请重试或刷新页面。</p> : null}
      <button
        type="button"
        className="min-h-10 rounded-full border border-[var(--line)] bg-white/70 px-4 text-sm hover:border-[var(--accent)] disabled:opacity-60"
        disabled={loading}
        onClick={() => void loadMore()}
      >
        {loading ? "加载中…" : error ? "重试" : "加载更多"}
      </button>
    </div>
  );
}

function WorkLink({ id }: { id: string }) {
  return (
    <Link
      href={`/works/${encodeURIComponent(id)}`}
      prefetch={false}
      className="inline-flex items-center gap-0.5 text-xs text-[var(--ink-soft)] hover:text-[var(--accent)] hover:underline"
    >
      作品 #{id.slice(-8)} <ArrowUpRight className="size-3" aria-hidden />
    </Link>
  );
}

type IncomeStatProps = {
  label: string;
  income: SerializedCreatorSummary["today"];
};

function IncomeStat({ label, income }: IncomeStatProps) {
  return (
    <div className="min-w-0 rounded-2xl border border-[var(--line)]/80 bg-white/55 p-3.5">
      <dt className="text-xs text-[var(--ink-soft)]">{label}</dt>
      <dd className="mt-1 break-all text-xl font-semibold tabular-nums tracking-tight text-[var(--ink)]">
        {income.earned} <span className="text-xs font-normal text-[var(--ink-soft)]">积分</span>
      </dd>
      {income.reversed ? (
        <dd className="mt-1 text-xs leading-5 text-[var(--ink-soft)]">
          已追回 {income.reversed} · 净额 {income.earned - income.reversed}
        </dd>
      ) : null}
    </div>
  );
}

export function CreatorRewards({ summary }: CreatorRewardsProps) {
  const history = useCreatorPages("history", summary.history);
  const milestones = useCreatorPages("milestones", summary.milestones);
  const limit = summary.dailyLimit;
  const remaining = limit !== null ? Math.max(0, limit - summary.today.earned) : null;
  return (
    <section aria-label="创作激励" className="studio-card min-w-0 rounded-[1.8rem] p-5 text-[var(--ink)] md:p-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Award className="size-5 text-[var(--accent)]" aria-hidden />创作激励
        </h2>
        <span className="text-xs text-[var(--ink-soft)]">每日 00:00 按北京时间重置</span>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3">
        <IncomeStat label="今日创作收入" income={summary.today} />
        <IncomeStat label="累计创作收入" income={summary.total} />
      </dl>
      {summary.paused ? (
        <p className="mt-3 text-sm text-[var(--ink-soft)]">创作激励已暂停。仍可投稿和点赞，暂停期间不发放或补发奖励。</p>
      ) : null}
      {limit !== null ? (
        <div className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-[var(--ink-soft)]">
            <span>今日额度 {summary.today.earned} / {limit} 分</span>
            <span>{remaining ? `剩余 ${remaining} 分` : "今日额度已用完"}</span>
          </div>
          <progress
            aria-label="今日创作积分进度"
            className="mt-2 block h-2 w-full overflow-hidden rounded-full accent-[var(--accent)]"
            max={limit}
            value={Math.min(limit, summary.today.earned)}
          />
          <p className="mt-2 text-xs leading-5 text-[var(--ink-soft)]">
            各项独立结算，单笔超过剩余额度则跳过，不拆分、不补发。追回不释放额度。
          </p>
        </div>
      ) : null}
      {summary.rules.length ? (
        <ul className="mt-3 divide-y divide-[var(--line)]/70 text-sm" aria-label="当前生效规则">
          {summary.rules.map((rule) => (
            <li key={rule.label} className="flex items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <h3 className="font-medium">{rule.label}</h3>
                <p className="mt-1 text-xs leading-5 text-[var(--ink-soft)]">
                  {rule.firstPublished !== null
                    ? rule.firstPublished ? "已首次公开，不再重复奖励" : "每个账户仅首次公开图片时有机会获得"
                    : rule.threshold !== null
                      ? `每张图片首次达到 ${rule.threshold} 个有效赞`
                      : `今日已获 ${rule.todayCount}${rule.dailyLimit === null ? "" : ` / ${rule.dailyLimit}`} 次`}
                  {rule.workLimit !== null ? ` · 每张图片最多 ${rule.workLimit} 次` : null}
                  {rule.endsAt ? ` · 截至 ${formatAppDateTime(rule.endsAt)}` : null}
                </p>
                {rule.description ? (
                  <p className="mt-1 text-xs leading-5 break-words text-[var(--ink-soft)]">{rule.description}</p>
                ) : null}
              </div>
              <span className="shrink-0 text-sm font-semibold tabular-nums text-[var(--accent)]">
                {rule.credits} 分
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {summary.contributionLimit !== null ? (
        <p className="mb-3 text-xs leading-5 text-[var(--ink-soft)]">
          同一人每天最多为你贡献 {summary.contributionLimit} 个有效赞。自赞、取消后重赞不计，累计有效赞与公开点赞数可能不同。
        </p>
      ) : null}
      {milestones.page ? (
        <div className="border-t border-[var(--line)] py-4">
          <h3 className="text-sm font-semibold">下一档获赞里程碑</h3>
          {milestones.page.items.length ? (
            <ul className="mt-2 grid gap-3">
              {milestones.page.items.map((item) => (
                <li key={item.workId} className="flex flex-wrap items-center justify-between gap-1 text-xs tabular-nums">
                  <WorkLink id={item.workId} />
                  <span>{item.next
                    ? `${item.validLikes} / ${item.next.threshold} 个有效赞 · ${item.next.credits} 分`
                    : `${item.validLikes} 个有效赞 · 暂无下一档`}</span>
                </li>
              ))}
            </ul>
          ) : <p className="mt-2 text-xs text-[var(--ink-soft)]">暂无公开图片。</p>}
          {milestones.page.next ? <LoadMore {...milestones} /> : null}
        </div>
      ) : null}
      {history.page?.items.length ? (
        <details className="group border-t border-[var(--line)] pt-3">
          <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold">
            创作收支明细 <ChevronDown className="size-4 group-open:rotate-180" aria-hidden />
          </summary>
          <ul className="divide-y divide-[var(--line)]/70">
            {history.page.items.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                <div className="min-w-0">
                  <p className="font-medium">{item.title}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--ink-soft)]">
                    {item.workId ? <WorkLink id={item.workId} /> : <span>{item.detail}</span>}
                    <time dateTime={item.createdAt}>{formatAppDateTime(item.createdAt)}</time>
                  </div>
                </div>
                <span className={cn("shrink-0 font-semibold tabular-nums", item.delta > 0 ? "text-emerald-700" : "text-rose-700")}>
                  {item.delta > 0 ? "+" : ""}{item.delta}
                </span>
              </li>
            ))}
          </ul>
          {history.page.next ? <LoadMore {...history} /> : null}
        </details>
      ) : null}
    </section>
  );
}
