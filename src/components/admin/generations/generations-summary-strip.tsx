import {
  Activity,
  AlertTriangle,
  Clock,
  Coins,
  ShieldAlert,
} from "lucide-react";
import Link from "next/link";

import {
  buildGenerationsFilterUrl,
  type GenerationsFilterState,
} from "./filter-url";

export type GenerationsSummaryMetrics = {
  avgDurationMs: number | null;
  coordinationCount: number;
  failedMatchCount: number;
  pendingCount: number;
  succeededCount: number;
  totalCount: number;
  totalCreditsSpent: number;
};

function formatAvgDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.round((ms % 60_000) / 1000);
  return `${mins}m ${secs}s`;
}

export function GenerationsSummaryStrip({
  filters,
  metrics,
}: {
  filters: GenerationsFilterState;
  metrics: GenerationsSummaryMetrics;
}) {
  const successRate =
    metrics.totalCount > 0
      ? ((metrics.succeededCount / metrics.totalCount) * 100).toFixed(1)
      : null;

  const failedHref = buildGenerationsFilterUrl({
    ...filters,
    page: 1,
    status: "FAILED",
  });
  const coordinationHref = buildGenerationsFilterUrl({
    ...filters,
    page: 1,
    status: "COORDINATION",
  });
  const activeHref = buildGenerationsFilterUrl({
    ...filters,
    page: 1,
    status: "ACTIVE",
  });

  return (
    <section
      aria-label="使用日志汇总指标"
      className="grid grid-cols-2 gap-3 xl:grid-cols-4"
    >
      {/* 1. 筛选命中总量与成功率 */}
      <div className="studio-card flex items-start justify-between gap-3 px-4 py-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink-soft)]">
            <Activity className="size-3.5 text-[#c25934]" aria-hidden />
            <span>命中日志总量</span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono text-xl font-semibold tabular-nums text-[var(--ink)]">
              {metrics.totalCount.toLocaleString("zh-CN")}
            </span>
            <span className="text-xs text-[var(--ink-soft)]">条</span>
          </div>
          <div className="mt-1 text-[11px] text-[var(--ink-soft)]">
            {successRate !== null ? (
              <>
                成功{" "}
                <span className="font-mono font-semibold tabular-nums text-emerald-700">
                  {metrics.succeededCount.toLocaleString("zh-CN")}
                </span>{" "}
                · 成功率{" "}
                <span className="font-mono font-semibold tabular-nums text-emerald-700">
                  {successRate}%
                </span>
              </>
            ) : (
              "当前筛选暂无记录"
            )}
          </div>
        </div>
      </div>

      {/* 2. 筛选累计消耗积分 */}
      <div className="studio-card flex items-start justify-between gap-3 px-4 py-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink-soft)]">
            <Coins className="size-3.5 text-[var(--admin-ink-credit)]" aria-hidden />
            <span>筛选累计积分</span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono text-xl font-semibold tabular-nums text-[var(--admin-ink-credit)]">
              {metrics.totalCreditsSpent.toLocaleString("zh-CN")}
            </span>
            <span className="text-xs text-[var(--ink-soft)]">积分</span>
          </div>
          <div className="mt-1 text-[11px] text-[var(--ink-soft)]">
            {metrics.totalCount > 0 ? (
              <>
                均值{" "}
                <span className="font-mono tabular-nums text-[var(--ink)]">
                  {(metrics.totalCreditsSpent / metrics.totalCount).toFixed(2)}
                </span>{" "}
                积分 / 次
              </>
            ) : (
              "随筛选范围实时汇总"
            )}
          </div>
        </div>
      </div>

      {/* 3. 本页平均耗时与生成中 */}
      <div className="studio-card flex items-start justify-between gap-3 px-4 py-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink-soft)]">
            <Clock className="size-3.5 text-sky-700" aria-hidden />
            <span>本页平均耗时</span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono text-xl font-semibold tabular-nums text-[var(--ink)]">
              {formatAvgDuration(metrics.avgDurationMs)}
            </span>
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--ink-soft)]">
            <span>生成中</span>
            <Link
              href={activeHref}
              className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-1.5 py-0.2 font-mono font-semibold tabular-nums text-sky-800 transition hover:border-sky-400"
            >
              {metrics.pendingCount}
            </Link>
            <span>条</span>
          </div>
        </div>
      </div>

      {/* 4. 异常失败与人工协调 */}
      <div className="studio-card flex items-start justify-between gap-3 px-4 py-3.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink-soft)]">
            {metrics.coordinationCount > 0 ? (
              <ShieldAlert className="size-3.5 text-amber-700" aria-hidden />
            ) : (
              <AlertTriangle className="size-3.5 text-rose-600" aria-hidden />
            )}
            <span>异常与契约协调</span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-baseline gap-2">
            <Link
              href={coordinationHref}
              className="inline-flex items-baseline gap-1 hover:underline"
              title="查看需人工协调任务"
            >
              <span
                className={`font-mono text-xl font-semibold tabular-nums ${
                  metrics.coordinationCount > 0
                    ? "text-amber-800"
                    : "text-[var(--ink)]"
                }`}
              >
                {metrics.coordinationCount}
              </span>
              <span className="text-xs text-[var(--ink-soft)]">待协调</span>
            </Link>
            <span className="text-[var(--line)]">·</span>
            <Link
              href={failedHref}
              className="inline-flex items-baseline gap-1 text-xs text-[var(--ink-soft)] hover:text-rose-700"
              title="查看当前筛选范围内的失败日志"
            >
              <span>失败</span>
              <span className="font-mono font-semibold tabular-nums text-rose-700">
                {metrics.failedMatchCount}
              </span>
            </Link>
          </div>
          <div className="mt-1 text-[11px] text-[var(--ink-soft)]">
            {metrics.coordinationCount > 0
              ? "点击数字直达 HANDOFF_UNKNOWN 排障"
              : "所有 Worker 契约交接状态正常"}
          </div>
        </div>
      </div>
    </section>
  );
}
