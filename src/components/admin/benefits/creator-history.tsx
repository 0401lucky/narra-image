import Link from "next/link";

import { AdminPagination } from "@/components/admin/admin-pagination";
import { Alert } from "@/components/ui/alert";
import { hasAdminPermission, type AdminAccess } from "@/lib/admin-permissions";
import { CREATOR_RULE_IDS, CREATOR_RULE_LABELS, creatorRuleIdSchema } from "@/lib/benefits/creator-rules";
import { db } from "@/lib/db";
import { listCreatorConfigAudits, listCreatorLedger } from "@/lib/server/admin-creator-benefits";
import { formatAppDateKey, formatAppDateTime } from "@/lib/timezone";
import { cn } from "@/lib/utils";
import { creatorAuditQuerySchema, creatorLedgerQuerySchema } from "@/lib/validators";

import { describeCreatorChanges } from "./config-changes";
import { BENEFIT_INPUT } from "./constants";
import { LedgerAccount } from "./ledger-account";

type HistoryTab = "ledger" | "audit";
type HistoryQuery = Record<string, string | string[] | undefined>;
type FilterProps = { tab: HistoryTab; query: HistoryQuery };
type CreatorHistoryProps = FilterProps & { access: AdminAccess };
type LedgerEntry = Awaited<ReturnType<typeof listCreatorLedger>>["rows"][number];

function Filters({ tab, query }: FilterProps) {
  const value = (key: string) => typeof query[key] === "string" ? query[key] : "";
  return (
    <form action="/admin/benefits" method="get" className="studio-card flex flex-wrap items-end gap-3 p-5 text-xs font-medium text-[var(--ink-soft)]">
      <input type="hidden" name="tab" value={tab} />
      {tab === "ledger" ? (
        <>
          <label className="grid min-w-0 grow basis-40 gap-1.5">作者 ID
            <input className={BENEFIT_INPUT} name="authorId" defaultValue={value("authorId")} maxLength={128} />
          </label>
          <label className="grid min-w-0 grow basis-40 gap-1.5">作品 ID
            <input className={BENEFIT_INPUT} name="workId" defaultValue={value("workId")} maxLength={128} />
          </label>
          <label className="grid min-w-0 grow basis-40 gap-1.5">奖励类型
            <select className={BENEFIT_INPUT} name="ruleId" defaultValue={value("ruleId")}>
              <option value="">全部类型</option>
              {CREATOR_RULE_IDS.map((id) => <option key={id} value={id}>{CREATOR_RULE_LABELS[id]}</option>)}
            </select>
          </label>
        </>
      ) : (
        <label className="grid min-w-0 grow basis-40 gap-1.5">操作人 ID
          <input className={BENEFIT_INPUT} name="actorId" defaultValue={value("actorId")} maxLength={128} />
        </label>
      )}
      <label className="grid min-w-0 grow basis-36 gap-1.5">开始日期（北京）
        <input className={BENEFIT_INPUT} type="date" name="from" defaultValue={value("from")} />
      </label>
      <label className="grid min-w-0 grow basis-36 gap-1.5">结束日期（北京）
        <input className={BENEFIT_INPUT} type="date" name="to" defaultValue={value("to")} />
      </label>
      <div className="flex items-center gap-4">
        <button type="submit" className="rounded-full bg-[#c25934] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#ad4c2a]">筛选</button>
        <Link className="py-2.5 text-sm hover:underline" href={`/admin/benefits?tab=${tab}`}>重置</Link>
      </div>
    </form>
  );
}

// Resolve only the visible page. Ledger IDs survive deletion; the ledger API stays ID-only.
async function loadAuthors(rows: LedgerEntry[]) {
  const users = await db.user.findMany({
    where: { id: { in: [...new Set(rows.map((row) => row.authorId))] } },
    select: { id: true, nickname: true, email: true },
  });
  return new Map(users.map((user) => [user.id, user]));
}

type LedgerRowProps = {
  row: LedgerEntry;
  access: AdminAccess;
  authors: Awaited<ReturnType<typeof loadAuthors>> | null | undefined;
};

function LedgerRow({ row, access, authors }: LedgerRowProps) {
  const author = authors?.get(row.authorId);
  const id = creatorRuleIdSchema.safeParse(row.ruleId).data;
  const date = formatAppDateKey(new Date(row.createdAt));
  const risk = new URLSearchParams({ tab: "risk", authorId: row.authorId, workId: row.workId, from: date, to: date });
  return (
    <li className="grid min-w-0 gap-2 px-5 py-4 text-xs break-all text-[var(--ink-soft)] lg:grid-cols-[1fr_1.3fr_1.2fr_auto] lg:items-center lg:gap-5">
      <div>
        <p className="mb-1 text-sm font-semibold text-[var(--ink)]">
          {row.reversalOfId ? "追回 · " : null}{id ? CREATOR_RULE_LABELS[id] : "历史激励"}
        </p>
        <p>{formatAppDateTime(row.createdAt)} · v{row.version}</p>
      </div>
      <div className="grid min-w-0 gap-1">
        {author ? (
          <LedgerAccount access={access} userId={row.authorId} nickname={author.nickname} email={author.email} />
        ) : null}
        <p>作者 ID：{authors && !author ? "账号已删除 · " : null}{row.authorId}</p>
        <p>作品：{row.workDeleted ? "已删除 · " : null}{row.workId}</p>
      </div>
      <div className="grid gap-1">
        <p>流水：{row.id}</p>
        {row.reversalOfId ? <p>原流水：{row.reversalOfId}</p> : (
          <Link href={`/admin/benefits?${risk}`} className="w-fit text-[#a34624] hover:underline">核查该作品</Link>
        )}
      </div>
      <span className={cn("font-mono text-base font-semibold tabular-nums", row.credits < 0 ? "text-rose-700" : "text-[var(--admin-ink-credit)]")}>
        {row.credits > 0 ? "+" : ""}{row.credits}
      </span>
    </li>
  );
}

function AuditRow({ row }: { row: Awaited<ReturnType<typeof listCreatorConfigAudits>>["rows"][number] }) {
  const changes = row.before && row.after ? describeCreatorChanges(row.before, row.after) : null;
  return (
    <li className="grid gap-2 px-5 py-4 text-sm break-words text-[var(--ink)]">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="font-semibold">操作人：{row.actorId}</span>
        <span className="text-xs text-[var(--ink-soft)]">{formatAppDateTime(row.createdAt)}</span>
        {row.before && row.after ? <span className="font-mono text-xs">v{row.before.version} → v{row.after.version}</span> : null}
      </div>
      {changes?.length ? (
        <ul className="grid list-inside list-disc gap-1 text-[var(--ink-soft)]">
          {changes.map((change) => <li key={change}>{change}</li>)}
        </ul>
      ) : <p>{changes ? "规则内容未变" : "历史配置无法解析，请核对原始审计记录。"}</p>}
    </li>
  );
}

async function getHistory(tab: HistoryTab, query: HistoryQuery) {
  if (tab === "ledger") {
    const parsed = creatorLedgerQuerySchema.safeParse(query);
    if (!parsed.success) return null;
    return { kind: tab, ...await listCreatorLedger(parsed.data) };
  }
  const parsed = creatorAuditQuerySchema.safeParse(query);
  if (!parsed.success) return null;
  return { kind: tab, ...await listCreatorConfigAudits(parsed.data) };
}

export async function CreatorHistory({ tab, query, access }: CreatorHistoryProps) {
  const result = await getHistory(tab, query).catch(() => undefined);
  const authors = result?.kind === "ledger" && result.rows.length && hasAdminPermission(access, "users.read")
    ? await loadAuthors(result.rows).catch(() => null)
    : undefined;
  const extraParams: Record<string, string> = { tab };
  for (const [key, value] of Object.entries(query)) {
    if (key !== "page" && typeof value === "string" && value) extraParams[key] = value;
  }
  return (
    <>
      <Filters key={JSON.stringify(extraParams)} tab={tab} query={query} />
      {authors === null ? <Alert variant="warning">作者账号暂时无法加载，仍可通过作者 ID 核对流水。</Alert> : null}
      {result ? (
        <>
          <section className="studio-card min-w-0">
            <header className="flex items-center justify-between gap-3 border-b border-[var(--line)] px-5 py-4">
              <h2 className="text-base font-semibold">{tab === "ledger" ? "发放与追回流水" : "规则修改记录"}</h2>
              <span className="text-xs text-[var(--ink-soft)]">共 {result.total} 条</span>
            </header>
            {result.rows.length ? (
              <ul className="divide-y divide-[var(--line)]">
                {result.kind === "ledger"
                  ? result.rows.map((row) => <LedgerRow key={row.id} row={row} access={access} authors={authors} />)
                  : result.rows.map((row) => <AuditRow key={row.id} row={row} />)}
              </ul>
            ) : <p className="p-10 text-center text-sm text-[var(--ink-soft)]">当前页没有符合条件的记录。</p>}
          </section>
          <AdminPagination
            basePath="/admin/benefits"
            extraParams={extraParams}
            currentPage={result.page}
            totalPages={Math.ceil(result.total / result.pageSize)}
          />
        </>
      ) : (
        <Alert>{result === null ? "请检查日期范围、筛选条件或页码。" : "加载失败，请刷新后重试。"}</Alert>
      )}
    </>
  );
}
