import "server-only";

import { Prisma, type PrismaClient } from "@prisma/client";
import type { z } from "zod";

import { AdminAccessError, hasAdminPermission, type AdminAccess } from "@/lib/admin-permissions";
import { formatAppDateKey, getAppDayStart, parseAppDateBoundary } from "@/lib/timezone";
import type { creatorRiskQuerySchema } from "@/lib/validators";
import { CreatorRiskError } from "./creator-risk";
import { CREATOR_RULE_IDS } from "./creator-rules";

type Query = z.infer<typeof creatorRiskQuerySchema>;
type Tx = Prisma.TransactionClient;
type Totals = { issued: bigint; reversed: bigint; recipients: bigint };
type SourceSignal = {
  authorId: string;
  awards: bigint;
  issued: bigint;
  attempts: bigint;
  valid: bigint;
  sources: bigint;
  largestSource: bigint;
  reciprocal: bigint;
};

const PAGE_SIZE = 10;

function exact(value: bigint) {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new Error("统计值超出可精确表示的范围");
  return result;
}

function amounts(row: Totals) {
  const issued = exact(row.issued);
  const reversed = exact(row.reversed);
  return { issued, reversed, net: issued - reversed, recipients: exact(row.recipients) };
}

function period({ from, to }: Query, now: Date) {
  const end = to ? parseAppDateBoundary(to, "start") : getAppDayStart(now);
  const start = from ? parseAppDateBoundary(from, "start") : end && getAppDayStart(end, -6);
  if (!end || !start || start > end || end.getTime() - start.getTime() > 92 * 86_400_000) {
    throw new CreatorRiskError("请选择不超过 93 天的有效日期范围。", 400);
  }
  const days: string[] = [];
  for (let day = start; day <= end; day = getAppDayStart(day, 1)) days.push(formatAppDateKey(day));
  return { days, from: days[0], to: days[days.length - 1] };
}

const totals = Prisma.sql`
  COALESCE(SUM(credits) FILTER (WHERE credits > 0), 0) AS issued,
  -COALESCE(SUM(credits) FILTER (WHERE credits < 0), 0) AS reversed,
  COUNT(DISTINCT "authorId") FILTER (WHERE credits > 0) AS recipients`;

async function summary(tx: Tx, scope: Prisma.Sql) {
  const [row] = await tx.$queryRaw<Totals[]>`
    SELECT ${totals} FROM "CreatorLedger" WHERE ${scope}`;
  return amounts(row);
}

// Source IDs stay in SQL. Count distinct first interactions, not repeated
// toggles, across both directions. Signals are for review, never a verdict.
async function authorSignals(tx: Tx, scopedPeriod: Prisma.Sql, from: string, to: string, page: number) {
  const rows = await tx.$queryRaw<SourceSignal[]>`
    WITH contributions AS (
      SELECT "authorId", "actorId", COUNT(*) AS attempts, COUNT(*) FILTER (WHERE valid) AS valid
      FROM "CreatorLike"
      WHERE ${scopedPeriod} AND NOT legacy AND "authorId" <> "actorId"
      GROUP BY "authorId", "actorId"
    ), signals AS (
      SELECT "authorId", SUM(attempts)::bigint AS attempts, SUM(valid)::bigint AS valid,
             COUNT(*) AS sources, MAX(attempts) AS largest,
             COUNT(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM "CreatorLike" other
               WHERE other."authorId" = c."actorId" AND other."actorId" = c."authorId"
                 AND NOT other.legacy AND other."dateKey" BETWEEN ${from} AND ${to}
             )) AS reciprocal
      FROM contributions c GROUP BY "authorId"
    ), awards AS (
      SELECT "authorId", COUNT(*) AS awards, SUM(credits) AS issued
      FROM "CreatorLedger" WHERE ${scopedPeriod} AND credits > 0 GROUP BY "authorId"
    )
    SELECT "authorId", COALESCE(awards.awards, 0) AS awards, COALESCE(issued, 0) AS issued,
           COALESCE(attempts, 0) AS attempts, COALESCE(valid, 0) AS valid,
           COALESCE(sources, 0) AS sources, COALESCE(largest, 0) AS "largestSource",
           COALESCE(reciprocal, 0) AS reciprocal
    FROM awards FULL JOIN signals USING ("authorId")
    ORDER BY awards DESC, reciprocal DESC, "largestSource" DESC, "authorId"
    LIMIT ${PAGE_SIZE + 1} OFFSET ${(page - 1) * PAGE_SIZE}`;
  return {
    hasMore: rows.length > PAGE_SIZE,
    rows: rows.slice(0, PAGE_SIZE).map((row) => ({
      authorId: row.authorId, awards: exact(row.awards), issued: exact(row.issued),
      attempts: exact(row.attempts), valid: exact(row.valid), sources: exact(row.sources),
      largestSource: exact(row.largestSource), reciprocal: exact(row.reciprocal),
    })),
  };
}

/** All independent aggregations and the rows beneath them describe one
 * consistent snapshot. Date filters scope the period, not today / lifetime. */
export async function getCreatorRiskReport(db: PrismaClient, query: Query, access: AdminAccess, now = new Date()) {
  if (!hasAdminPermission(access, "benefits.manage")) throw new AdminAccessError();
  const { authorId, workId, page, riskPage, auditPage } = query;
  const todayKey = formatAppDateKey(now);
  const { days, from, to } = period(query, now);
  const scope = Prisma.sql`TRUE
    ${authorId ? Prisma.sql`AND "authorId" = ${authorId}` : Prisma.empty}
    ${workId ? Prisma.sql`AND "workId" = ${workId}` : Prisma.empty}`;
  const scopedPeriod = Prisma.sql`${scope} AND "dateKey" BETWEEN ${from} AND ${to}`;

  return db.$transaction(async (tx) => {
    const lifetime = await summary(tx, scope);
    const today = await summary(tx, Prisma.sql`${scope} AND "dateKey" = ${todayKey}`);
    const selected = await summary(tx, scopedPeriod);
    const byDay = await tx.$queryRaw<(Totals & { dateKey: string })[]>`
      SELECT "dateKey", ${totals} FROM "CreatorLedger" WHERE ${scopedPeriod} GROUP BY "dateKey"`;
    const daily = new Map(byDay.map((row) => [row.dateKey, amounts(row)]));
    const trend = days.map((dateKey) => ({
      dateKey, ...(daily.get(dateKey) ?? { issued: 0, reversed: 0, net: 0, recipients: 0 }),
    }));
    const byType = await tx.$queryRaw<(Totals & { ruleId: string })[]>`
      SELECT "ruleId", ${totals} FROM "CreatorLedger" WHERE ${scopedPeriod} GROUP BY "ruleId"`;
    const types = CREATOR_RULE_IDS.map((ruleId) => {
      const row = byType.find((entry) => entry.ruleId === ruleId);
      const issued = row ? exact(row.issued) : 0;
      return {
        ruleId, issued,
        reversed: row ? exact(row.reversed) : 0,
        share: selected.issued ? Math.round(1000 * issued / selected.issued) / 10 : 0,
      };
    });
    const signals = await authorSignals(tx, scopedPeriod, from, to, riskPage);
    const grants = await tx.creatorLedger.findMany({
      where: { authorId, workId, credits: { gt: 0 }, dateKey: { gte: from, lte: to } },
      select: {
        id: true, authorId: true, workId: true, credits: true, ruleId: true, createdAt: true,
        reversal: { select: { id: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE + 1,
    });
    const ids = new Set([...signals.rows, ...grants].map((row) => row.authorId));
    if (authorId) ids.add(authorId);
    const users = await tx.user.findMany({
      where: { id: { in: [...ids] } }, select: { id: true, role: true },
    });
    const userRoles = new Map(users.map((row) => [row.id, row.role]));
    const suspended = await tx.creatorSuspension.findMany({
      where: { authorId: { in: [...ids] }, paused: true }, select: { authorId: true },
    });
    const paused = new Set(suspended.map((row) => row.authorId));
    function status(id: string) {
      return { authorId: id, exists: userRoles.has(id), paused: paused.has(id) };
    }

    const audits = await tx.$queryRaw<{
      id: string; actorId: string; authorId: string; ledgerId: string | null;
      action: "PAUSE" | "RESUME" | "REVERSE"; reason: string; createdAt: Date;
    }[]>`
      SELECT id, "actorId", "authorId", "ledgerId", action, reason, "createdAt"
      FROM "CreatorAudit" a
      WHERE action IN ('PAUSE','RESUME','REVERSE')
        AND "createdAt" BETWEEN ${parseAppDateBoundary(from, "start")} AND ${parseAppDateBoundary(to, "end")}
        ${authorId ? Prisma.sql`AND a."authorId" = ${authorId}` : Prisma.empty}
        ${workId ? Prisma.sql`AND EXISTS (SELECT 1 FROM "CreatorLedger" l
          WHERE l.id = a."ledgerId" AND l."workId" = ${workId})` : Prisma.empty}
      ORDER BY "createdAt" DESC, id DESC LIMIT ${PAGE_SIZE + 1} OFFSET ${(auditPage - 1) * PAGE_SIZE}`;

    return {
      todayKey, from, to, today, lifetime, selected, trend, types,
      target: authorId ? status(authorId) : null,
      signals: {
        hasMore: signals.hasMore,
        rows: signals.rows.map((row) => ({ ...row, ...status(row.authorId) })),
      },
      grants: {
        hasMore: grants.length > PAGE_SIZE,
        rows: grants.slice(0, PAGE_SIZE).map(({ reversal, createdAt, ...row }) => ({
          ...row, reversed: !!reversal, createdAt: createdAt.toISOString(),
          canReverse: !reversal && hasAdminPermission(access, "users.credits")
            && userRoles.has(row.authorId) && (access.isSuperAdmin || userRoles.get(row.authorId) !== "ADMIN"),
        })),
      },
      audits: {
        hasMore: audits.length > PAGE_SIZE,
        rows: audits.slice(0, PAGE_SIZE).map(({ createdAt, ...row }) => ({ ...row, createdAt: createdAt.toISOString() })),
      },
    };
  }, { isolationLevel: "RepeatableRead", timeout: 15_000 });
}

export type CreatorRiskReport = Awaited<ReturnType<typeof getCreatorRiskReport>>;
