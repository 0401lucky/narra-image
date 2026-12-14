import "server-only";

import { ZodError, type z } from "zod";

import { AdminAccessError } from "@/lib/admin-permissions";
import { db } from "@/lib/db";
import { requireAdminRecord } from "@/lib/server/current-user";
import { jsonAdminError, jsonError, jsonOk } from "@/lib/server/http";
import { parseAppDateBoundary } from "@/lib/timezone";
import {
  creatorConfigSchema,
  type creatorAuditQuerySchema,
  type creatorLedgerQuerySchema,
} from "@/lib/validators";

const PAGE_SIZE = 20;

type LedgerQuery = z.infer<typeof creatorLedgerQuerySchema>;
type AuditQuery = z.infer<typeof creatorAuditQuerySchema>;

// Query strings are not a source of authority. Do not silently accept duplicate filters.
export function creatorQueryParams(request: Request) {
  const params = new URL(request.url).searchParams;
  return Object.fromEntries(
    Array.from(params.keys(), (key) => [key, params.getAll(key).length === 1 ? params.get(key) : null]),
  );
}

export async function creatorAdminResponse<T>(run: (actorId: string) => Promise<T | null>) {
  try {
    const admin = await requireAdminRecord("benefits.manage");
    const data = await run(admin.id);
    if (data === null) return jsonError("规则已由其他管理员修改，请重新载入后再保存。", 409);
    return jsonOk(data, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof AdminAccessError) return jsonAdminError(error);
    if (error instanceof ZodError || error instanceof SyntaxError) {
      return jsonError("请检查激励规则、筛选条件或请求格式。", 400);
    }
    // Never return database errors, internal query text or untrusted fields.
    return jsonError("积分与激励暂不可用，请稍后重试。", 500);
  }
}

function pageArgs(page: number) {
  return {
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
    orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
  };
}

export async function listCreatorLedger({ page, authorId, workId, ruleId, from, to }: LedgerQuery) {
  const where = { authorId, workId, ruleId, dateKey: { gte: from, lte: to } };
  const [records, total] = await Promise.all([
    db.creatorLedger.findMany({
      ...pageArgs(page),
      where,
      // No eventKey/snapshot (may identify the liker), profile, prompt or stored balance.
      select: {
        id: true, authorId: true, workId: true, ruleId: true, credits: true,
        version: true, createdAt: true, reversalOfId: true,
      },
    }),
    db.creatorLedger.count({ where }),
  ]);
  const existing = records.length
    ? await db.generationImage.findMany({
        select: { id: true },
        where: { id: { in: [...new Set(records.map((row) => row.workId))] } },
      })
    : [];
  const workIds = new Set(existing.map((work) => work.id));
  const rows = records.map((row) => ({
    id: row.id,
    authorId: row.authorId,
    workId: row.workId,
    workDeleted: !workIds.has(row.workId),
    ruleId: row.ruleId,
    credits: row.credits,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    reversalOfId: row.reversalOfId,
  }));
  return { rows, page, pageSize: PAGE_SIZE, total };
}

export async function listCreatorConfigAudits({ page, actorId, from, to }: AuditQuery) {
  // CONFIG changes are global. Risk reasons and administrative actions are a separate projection.
  const where = {
    action: "CONFIG",
    actorId,
    createdAt: {
      gte: from ? parseAppDateBoundary(from, "start") ?? undefined : undefined,
      lte: to ? parseAppDateBoundary(to, "end") ?? undefined : undefined,
    },
  };
  const [records, total] = await Promise.all([
    db.creatorAudit.findMany({
      ...pageArgs(page),
      where,
      select: { id: true, actorId: true, createdAt: true, before: true, after: true },
    }),
    db.creatorAudit.count({ where }),
  ]);
  const rows = records.map((row) => ({
    id: row.id,
    actorId: row.actorId,
    createdAt: row.createdAt.toISOString(),
    before: creatorConfigSchema.safeParse(row.before).data ?? null,
    after: creatorConfigSchema.safeParse(row.after).data ?? null,
  }));
  return { rows, page, pageSize: PAGE_SIZE, total };
}
