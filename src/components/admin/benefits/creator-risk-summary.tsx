import type { CreatorRiskReport } from "@/lib/benefits/creator-report";
import { CREATOR_RULE_LABELS } from "@/lib/benefits/creator-rules";

type CreatorRiskSummaryProps = { report: CreatorRiskReport };

export function CreatorRiskSummary({ report }: CreatorRiskSummaryProps) {
  const cards = [
    { title: "今日发放", values: report.today },
    { title: "区间发放", values: report.selected },
    { title: "累计发放", values: report.lifetime },
  ];
  return (
    <>
      <section aria-label="激励概况" className="grid min-w-0 gap-3 md:grid-cols-3">
        {cards.map(({ title, values }) => (
          <div key={title} className="studio-card min-w-0 p-5">
            <p className="text-sm font-medium text-[var(--ink-soft)]">{title}</p>
            <p className="my-1.5 font-mono text-2xl font-semibold break-all text-[var(--admin-ink-credit)] tabular-nums">
              {values.issued.toLocaleString("zh-CN")} <span className="text-sm">分</span>
            </p>
            <p className="text-xs leading-relaxed text-[var(--ink-soft)]">
              {values.recipients} 人获奖 · 追回 {values.reversed} · 净额 {values.net}
            </p>
          </div>
        ))}
      </section>
      <div className="grid min-w-0 gap-5 lg:grid-cols-2">
        <section className="studio-card min-w-0 p-5">
          <h2 className="font-semibold">每日趋势</h2>
          <p className="mt-1 text-xs text-[var(--ink-soft)]">按记账日统计，人数按作者去重。</p>
          <div className="premium-scrollbar mt-3 max-h-72 overflow-auto">
            <table className="w-full text-right text-xs tabular-nums">
              <thead className="sticky top-0 bg-[#f9f5ed] text-[var(--ink-soft)]">
                <tr>
                  <th className="py-2 text-left">日期</th>
                  <th>发放</th><th>追回</th><th>净额</th><th>人数</th>
                </tr>
              </thead>
              <tbody>
                {report.trend.toReversed().map((row) => (
                  <tr key={row.dateKey} className="border-t border-[var(--line)]">
                    <td className="py-2.5 text-left whitespace-nowrap">{row.dateKey}</td>
                    <td className="font-mono text-[var(--admin-ink-credit)]">{row.issued}</td>
                    <td>{row.reversed}</td><td>{row.net}</td><td>{row.recipients}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section className="studio-card min-w-0 p-5">
          <h2 className="font-semibold">区间发放占比</h2>
          <p className="mt-1 text-xs text-[var(--ink-soft)]">按正向积分计算，追回另列，不改写原始发放。</p>
          <ul className="mt-3 grid gap-2.5">
            {report.types.map((type) => (
              <li key={type.ruleId} className="grid min-w-0 gap-1">
                <div className="flex flex-wrap justify-between gap-x-2 text-xs">
                  <span>{CREATOR_RULE_LABELS[type.ruleId]}</span>
                  <span className="font-mono text-[var(--admin-ink-credit)] tabular-nums">
                    {type.issued} 分 · {type.share}%{type.reversed ? ` · 追回 ${type.reversed}` : ""}
                  </span>
                </div>
                <progress
                  className="h-1.5 w-full overflow-hidden rounded-full accent-[#c25934]"
                  value={type.share}
                  max={100}
                  aria-label={`${CREATOR_RULE_LABELS[type.ruleId]}发放占比`}
                />
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
