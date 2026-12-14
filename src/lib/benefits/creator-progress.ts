import "server-only";

import type { Prisma } from "@prisma/client";

import { formatAppDateKey } from "@/lib/timezone";
import { getCreatorConfig } from "./creator-config";
import { creatorRuleIdSchema, type CreatorRuleId } from "./creator-rules";

/** Gross receipts consume quota even after a reversal. */
export async function getCreatorDay(tx: Prisma.TransactionClient, authorId: string, dateKey: string) {
  const rows = await tx.creatorLedger.groupBy({
    by: ["ruleId"],
    where: { authorId, dateKey, credits: { gt: 0 } },
    _count: { _all: true },
    _sum: { credits: true },
  });
  let credits = 0;
  const counts: Partial<Record<CreatorRuleId, number>> = {};
  for (const row of rows) {
    credits += row._sum.credits ?? 0;
    const rule = creatorRuleIdSchema.safeParse(row.ruleId);
    if (rule.success) counts[rule.data] = row._count._all;
  }
  return { credits, counts };
}

/** Server-only source for composing owner projections; never send raw configuration. */
export async function getCreatorProgress(tx: Prisma.TransactionClient, authorId: string, now = new Date()) {
  const dateKey = formatAppDateKey(now);
  const [config, day, suspension, first] = await Promise.all([
    getCreatorConfig(tx),
    getCreatorDay(tx, authorId, dateKey),
    tx.creatorSuspension.findUnique({ where: { authorId }, select: { paused: true } }),
    tx.creatorFirstPublication.findUnique({ where: { authorId }, select: { authorId: true } }),
  ]);
  return { config, day, dateKey, paused: !!suspension?.paused, firstPublished: !!first };
}

export function getCreatorHistory(tx: Prisma.TransactionClient, authorId: string, take = 20) {
  return tx.creatorLedger.findMany({
    where: { authorId },
    select: { id: true, credits: true, workId: true, ruleId: true, createdAt: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
  });
}
