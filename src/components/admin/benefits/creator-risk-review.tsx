import Link from "next/link";

import { hasAdminPermission, type AdminAccess } from "@/lib/admin-permissions";
import type { CreatorRiskReport } from "@/lib/benefits/creator-report";
import { CREATOR_RULE_LABELS, creatorRuleIdSchema } from "@/lib/benefits/creator-rules";
import { formatAppDateTime } from "@/lib/timezone";

import { CreatorRiskAction } from "./creator-risk-action";

type CreatorRiskReviewProps = {
  access: AdminAccess;
  report: CreatorRiskReport;
  filters: Record<string, string | undefined>;
};

type PagerProps = {
  filters: CreatorRiskReviewProps["filters"];
  field: "page" | "riskPage" | "auditPage";
  hasMore: boolean;
  label: string;
};

function riskHref(filters: PagerProps["filters"]) {
  const params = new URLSearchParams({ tab: "risk" });
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  return `/admin/benefits?${params}`;
}

function Pager({ filters, field, label, hasMore }: PagerProps) {
  const page = Number(filters[field] || 1);
  if (page <= 1 && !hasMore) return null;
  return (
    <nav aria-label={label} className="flex items-center justify-end gap-4 pt-2 text-sm text-[#a34624]">
      {page > 1 ? <Link className="py-2" href={riskHref({ ...filters, [field]: String(page - 1) })}>上一页</Link> : null}
      <span className="text-xs text-[var(--ink-soft)]">第 {page} 页</span>
      {hasMore ? <Link className="py-2" href={riskHref({ ...filters, [field]: String(page + 1) })}>下一页</Link> : null}
    </nav>
  );
}

export function CreatorRiskReview({ access, report, filters }: CreatorRiskReviewProps) {
  return (
    <>
      <section className="studio-card min-w-0 p-5">
        <h2 className="font-semibold">高频获奖与互动核查</h2>
        <p className="mt-1 text-xs leading-relaxed text-[var(--ink-soft)]">
          按发放笔数排序。仅统计每人每图首次非自赞，含未计奖的互动。双向来源指区间内也收到该作者点赞的账号，仅供人工核查，不自动处罚。
        </p>
        <ul className="mt-3 divide-y divide-[var(--line)]">
          {report.signals.rows.map((row) => (
            <li key={row.authorId} className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3">
              <div className="grid min-w-0 gap-1 text-xs leading-relaxed text-[var(--ink-soft)]">
                <p className="font-semibold break-all text-[var(--ink)]">
                  {row.authorId}{!row.exists ? " · 账号已删除" : row.paused ? " · 已暂停" : ""}
                </p>
                <p>获奖 {row.awards} 笔 · 共 {row.issued} 分 · 互动 {row.attempts} 次（有效 {row.valid} 次）</p>
                <p>来源 {row.sources} 人 · 单一来源最多 {row.largestSource} 次 · 双向来源 {row.reciprocal} 人</p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Link
                  href={riskHref({ from: report.from, to: report.to, authorId: row.authorId, workId: filters.workId })}
                  className="py-2 text-xs font-medium text-[#a34624] hover:underline"
                >核查作者</Link>
                {row.exists && !report.target ? (
                  <CreatorRiskAction key={String(row.paused)} kind="suspension" authorId={row.authorId} paused={row.paused} />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
        {!report.signals.rows.length ? <p className="py-5 text-sm text-[var(--ink-soft)]">所选范围没有发放或互动。</p> : null}
        <Pager filters={filters} label="互动核查分页" field="riskPage" hasMore={report.signals.hasMore} />
      </section>

      <section className="studio-card min-w-0 p-5">
        <h2 className="font-semibold">发放核对与异常追回</h2>
        <p className="mt-1 text-xs leading-relaxed text-[var(--ink-soft)]">
          仅列原始发放。{hasAdminPermission(access, "users.credits")
            ? "只可原额追回一次，确认前请核实作者、作品和流水。"
            : "追回还需要调整用户积分权限。"}
        </p>
        <ul className="mt-3 divide-y divide-[var(--line)]">
          {report.grants.rows.map((row) => {
            const ruleId = creatorRuleIdSchema.safeParse(row.ruleId).data;
            const label = ruleId ? CREATOR_RULE_LABELS[ruleId] : "历史激励";
            return (
              <li key={row.id} className="grid min-w-0 gap-2 py-4 text-xs leading-relaxed break-all text-[var(--ink-soft)] lg:grid-cols-[1fr_2fr_auto] lg:items-center">
                <div>
                  <p className="text-sm font-semibold text-[var(--ink)]">
                    {label} <span className="font-mono text-[var(--admin-ink-credit)] tabular-nums">+{row.credits}</span>
                  </p>
                  <p>{formatAppDateTime(row.createdAt)}</p>
                </div>
                <div>
                  <p>作者：{row.authorId}</p><p>作品：{row.workId}</p><p>流水：{row.id}</p>
                </div>
                {row.reversed ? <span>已追回</span> : row.canReverse ? (
                  <CreatorRiskAction
                    kind="reversal" authorId={row.authorId} workId={row.workId}
                    ledgerId={row.id} credits={row.credits} label={label}
                  />
                ) : <span>仅查看</span>}
              </li>
            );
          })}
        </ul>
        {!report.grants.rows.length ? <p className="py-5 text-sm text-[var(--ink-soft)]">本页无发放记录。</p> : null}
        <Pager filters={filters} label="发放核对分页" field="page" hasMore={report.grants.hasMore} />
      </section>

      <section className="studio-card min-w-0 p-5">
        <h2 className="font-semibold">风控操作记录</h2>
        <p className="mt-1 text-xs leading-relaxed text-[var(--ink-soft)]">
          按操作发生时间筛选。指定作品后仅显示对应的追回记录，清空作品筛选可查看暂停和恢复记录。
        </p>
        <ul className="mt-3 divide-y divide-[var(--line)]">
          {report.audits.rows.map((row) => (
            <li key={row.id} className="grid min-w-0 gap-1 py-3 text-xs leading-relaxed break-all text-[var(--ink-soft)]">
              <p className="font-semibold text-[var(--ink)]">
                {row.action === "REVERSE" ? "全额追回" : row.action === "PAUSE" ? "暂停激励" : "恢复激励"} · {formatAppDateTime(row.createdAt)}
              </p>
              <p>操作人：{row.actorId} · 作者：{row.authorId}</p>
              {row.ledgerId ? <p>原流水：{row.ledgerId}</p> : null}
              <p>原因：{row.reason}</p>
            </li>
          ))}
        </ul>
        {!report.audits.rows.length ? <p className="py-5 text-sm text-[var(--ink-soft)]">本页暂无风控操作。</p> : null}
        <Pager filters={filters} label="风控操作分页" field="auditPage" hasMore={report.audits.hasMore} />
      </section>
    </>
  );
}
