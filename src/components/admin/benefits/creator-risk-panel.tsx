import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import type { AdminAccess } from "@/lib/admin-permissions";
import { getCreatorRiskReport } from "@/lib/benefits/creator-report";
import { CreatorRiskError } from "@/lib/benefits/creator-risk";
import { db } from "@/lib/db";
import { creatorRiskQuerySchema } from "@/lib/validators";

import { BENEFIT_INPUT } from "./constants";
import { CreatorRiskAction } from "./creator-risk-action";
import { CreatorRiskReview } from "./creator-risk-review";
import { CreatorRiskSummary } from "./creator-risk-summary";

type CreatorRiskPanelProps = {
  access: AdminAccess;
  initialFilters?: Record<string, string | undefined>;
};

export async function CreatorRiskPanel({ access, initialFilters = {} }: CreatorRiskPanelProps) {
  const parsed = creatorRiskQuerySchema.safeParse(initialFilters);
  const report = parsed.success
    ? await getCreatorRiskReport(db, parsed.data, access).catch((error: unknown) =>
        error instanceof CreatorRiskError ? error.message : "统计暂不可用，请稍后刷新。")
    : "请检查查询条件和日期范围。";
  const filters = typeof report === "string" ? initialFilters : { ...initialFilters, from: report.from, to: report.to };
  return (
    <div className="grid min-w-0 gap-5">
      <form action="/admin/benefits" method="get" className="studio-card grid min-w-0 gap-3 p-5 sm:grid-cols-2 lg:grid-cols-4">
        <input type="hidden" name="tab" value="risk" />
        <label className="grid min-w-0 gap-1.5 text-xs text-[var(--ink-soft)]">
          作者 ID<input className={BENEFIT_INPUT} maxLength={128} name="authorId" defaultValue={filters.authorId} placeholder="精确查找或暂停作者" />
        </label>
        <label className="grid min-w-0 gap-1.5 text-xs text-[var(--ink-soft)]">
          作品 ID<input className={BENEFIT_INPUT} maxLength={128} name="workId" defaultValue={filters.workId} placeholder="全部作品" />
        </label>
        <label className="grid min-w-0 gap-1.5 text-xs text-[var(--ink-soft)]">
          开始日期<input className={BENEFIT_INPUT} type="date" name="from" defaultValue={filters.from} />
        </label>
        <label className="grid min-w-0 gap-1.5 text-xs text-[var(--ink-soft)]">
          结束日期<input className={BENEFIT_INPUT} type="date" name="to" defaultValue={filters.to} />
        </label>
        <div className="col-span-full flex flex-wrap items-center gap-3">
          <button type="submit" className="rounded-full bg-[#c25934] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#ad4c2a]">查询风控</button>
          <Link className="px-2 py-2 text-sm text-[var(--ink-soft)]" href="/admin/benefits?tab=risk">重置</Link>
          <span className="text-xs leading-relaxed text-[var(--ink-soft)]">按北京时间，默认近 7 天，最长 93 天。今日和累计不受日期筛选影响。</span>
        </div>
      </form>
      {typeof report === "string" ? <Alert>{report}</Alert> : (
        <>
          {report.target ? (
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#ebcebc] bg-[#f9f1e8] px-5 py-3">
              <p className="text-sm break-all">
                作者 {report.target.authorId} · {!report.target.exists ? "用户不存在或已删除" : report.target.paused ? "已暂停激励" : "激励资格正常"}
              </p>
              {report.target.exists ? (
                <CreatorRiskAction
                  key={String(report.target.paused)} kind="suspension"
                  authorId={report.target.authorId} paused={report.target.paused}
                />
              ) : null}
            </div>
          ) : null}
          <CreatorRiskSummary report={report} />
          <CreatorRiskReview access={access} report={report} filters={filters} />
        </>
      )}
    </div>
  );
}
