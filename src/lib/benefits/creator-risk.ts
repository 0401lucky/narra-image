import "server-only";

import type { Prisma } from "@prisma/client";

import { AdminAccessError, hasAdminPermission } from "@/lib/admin-permissions";
import { formatAppDateKey } from "@/lib/timezone";
import { creatorReversalSchema, creatorSuspensionSchema } from "@/lib/validators";
import { lockParticipants } from "./creator-settlement";

type Tx = Prisma.TransactionClient;

export class CreatorRiskError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409) {
    super(message);
    this.name = "CreatorRiskError";
  }
}

// Lock the target and operator in the same order as like settlement, then
// recheck access. A concurrent revocation cannot slip between check and debit.
async function participants(tx: Tx, actorId: string, authorId: string, needsCredits: boolean) {
  const locked = await lockParticipants(tx, authorId, actorId);
  const actor = await tx.user.findUnique({
    where: { id: actorId },
    select: { role: true, bannedAt: true, isSuperAdmin: true, adminPermissions: true },
  });
  if (!actor || actor.bannedAt || actor.role !== "ADMIN"
    || !hasAdminPermission(actor, "benefits.manage")
    || (needsCredits && !hasAdminPermission(actor, "users.credits"))) {
    throw new AdminAccessError();
  }
  return { actor, author: locked.find((user) => user.id === authorId) };
}

/** Only changes the ability to receive new rewards. Never suspend login, likes or publication. */
export async function setCreatorSuspension(tx: Tx, actorId: string, input: unknown) {
  const { authorId, paused, reason } = creatorSuspensionSchema.parse(input);
  const { author } = await participants(tx, actorId, authorId, false);
  if (!author) throw new CreatorRiskError("用户不存在", 404);

  const previous = await tx.creatorSuspension.findUnique({ where: { authorId }, select: { paused: true } });
  if (paused === !!previous?.paused) {
    throw new CreatorRiskError("激励资格已变更，请刷新后核对。", 409);
  }
  await tx.creatorSuspension.upsert({
    where: { authorId }, update: { paused }, create: { authorId, paused },
  });
  await tx.creatorAudit.create({
    data: {
      actorId, authorId, action: paused ? "PAUSE" : "RESUME", reason,
      before: { paused: !!previous?.paused }, after: { paused },
    },
  });
  return { authorId, paused };
}

/** The original positive entry never changes. Its author and amount, not client
 * supplied copies, determine the debit. All callers must provide the same tx. */
export async function reverseCreatorLedger(tx: Tx, actorId: string, input: unknown) {
  const { ledgerId, reason } = creatorReversalSchema.parse(input);
  const source = await tx.creatorLedger.findUnique({
    where: { id: ledgerId },
    select: { authorId: true, workId: true, ruleId: true, version: true, credits: true, reversalOfId: true },
  });
  if (!source) throw new CreatorRiskError("原发放流水不存在", 404);
  if (source.reversalOfId || source.credits <= 0) {
    throw new CreatorRiskError("只能追回原始正向发放记录。", 400);
  }
  const { authorId, workId, ruleId, version, credits } = source;
  const { actor, author } = await participants(tx, actorId, authorId, true);
  if (!author) throw new CreatorRiskError("用户不存在，已保留原始记录。", 404);
  if (!actor.isSuperAdmin && author.role === "ADMIN") {
    throw new AdminAccessError("不能操作管理员账号");
  }
  // Under READ COMMITTED a second contender sees the first committed reversal
  // after acquiring the same row lock; the unique FK is a final database guard.
  const reversed = await tx.creatorLedger.findUnique({
    where: { reversalOfId: ledgerId }, select: { id: true },
  });
  if (reversed) throw new CreatorRiskError("该笔激励已全额追回，请勿重复操作。", 409);
  const debit = await tx.user.updateMany({
    where: { id: authorId, role: author.role, credits: { gte: credits } },
    data: { credits: { decrement: credits } },
  });
  if (debit.count !== 1) throw new CreatorRiskError("用户积分余额不足或状态已变更，未扣减积分。", 409);

  const now = new Date();
  const reversal = await tx.creatorLedger.create({
    data: {
      eventKey: `reverse:${ledgerId}`, reversalOfId: ledgerId,
      authorId, workId, ruleId, version, credits: -credits,
      dateKey: formatAppDateKey(now), createdAt: now, snapshot: { reversalOfId: ledgerId },
    },
    select: { id: true },
  });
  await tx.creatorAudit.create({
    data: {
      actorId, action: "REVERSE", authorId, ledgerId, reason, createdAt: now,
      before: { ledgerId, credits }, after: { ledgerId: reversal.id, credits: -credits },
    },
  });
  return { ledgerId, reversalId: reversal.id, credits: -credits };
}
