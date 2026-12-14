import "server-only";

import type { Prisma, User } from "@prisma/client";

import { formatAppDateKey } from "@/lib/timezone";
import { getCreatorConfig } from "./creator-config";
import { getCreatorDay } from "./creator-progress";
import {
  isCreatorRuleActive,
  selectCreatorRewards,
  MILESTONE_IDS,
  type CreatorConfig,
  type CreatorRuleId,
} from "./creator-rules";

type Tx = Prisma.TransactionClient;
type Participant = Pick<User, "id" | "credits" | "role" | "bannedAt">;
type ImageEvent = { workId: string; authorId: string };

/**
 * Call before inspecting/transitioning a work, in the same read-committed
 * transaction. If the media epoch is required, acquire it before this lock.
 * Settle one work per transaction, then take participant locks in ID order.
 */
export async function lockIncentiveImage(tx: Tx, workId: string) {
  await tx.$queryRaw`SELECT "id" FROM "GenerationImage" WHERE "id" = ${workId} FOR UPDATE`;
}

// NO KEY UPDATE serializes settlement, suspensions, reversals and ordinary
// balance writes while remaining compatible with WorkLike's FK key-share lock.
export async function lockParticipants(tx: Tx, authorId: string, actorId: string) {
  return tx.$queryRaw<Participant[]>`
    SELECT "id", "role", "bannedAt", "credits" FROM "User"
    WHERE "id" IN (${authorId}, ${actorId}) ORDER BY "id" FOR NO KEY UPDATE`;
}

export async function lockAuthor(tx: Tx, authorId: string) {
  return (await lockParticipants(tx, authorId, authorId))[0] ?? null;
}

async function canReceive(tx: Tx, author: Participant | null) {
  if (!author || author.bannedAt) return false;
  const state = await tx.creatorSuspension.findUnique({
    where: { authorId: author.id },
    select: { paused: true },
  });
  return !state?.paused;
}

type Settlement = ImageEvent & {
  config: CreatorConfig;
  actorId?: string;
  balance: number;
  now: Date;
};

function eventKey(id: CreatorRuleId, event: ImageEvent & { actorId?: string }) {
  if (id === "AUTHOR_FIRST_IMAGE") return JSON.stringify([id, event.authorId]);
  if (id === "IMAGE_LIKED") return JSON.stringify([id, event.workId, event.actorId]);
  return JSON.stringify([id, event.workId]);
}

/** Each candidate is a distinct single-use opportunity, in business priority order. */
async function grant(tx: Tx, event: Settlement, candidates: CreatorRuleId[]) {
  const { now, config, workId, authorId } = event;
  const active = candidates.filter((id) => isCreatorRuleActive(config.rules[id], now));
  if (!active.length) return 0;

  const dateKey = formatAppDateKey(now);
  const day = await getCreatorDay(tx, authorId, dateKey);
  const workCreditsCount = active.includes("IMAGE_LIKED") && config.rules.IMAGE_LIKED.workLimit !== null
    ? await tx.creatorLedger.count({ where: { workId, ruleId: "IMAGE_LIKED", credits: { gt: 0 } } })
    : 0;
  const awarded = selectCreatorRewards({
    config, day, candidates: active, now, balance: event.balance, workCreditsCount,
  });
  const rows: Prisma.CreatorLedgerCreateManyInput[] = [];
  for (const ruleId of awarded) {
    const rule = config.rules[ruleId];
    rows.push({
      authorId, workId, ruleId, dateKey,
      eventKey: eventKey(ruleId, event),
      credits: rule.credits,
      version: config.version,
      snapshot: {
        rule,
        dailyCreditLimit: config.dailyCreditLimit,
        dailyContributionLimit: config.dailyContributionLimit,
      },
      createdAt: now,
    });
  }

  if (!rows.length) return 0;
  const issued = await tx.creatorLedger.createManyAndReturn({
    data: rows, skipDuplicates: true, select: { credits: true },
  });
  const credits = issued.reduce((sum, row) => sum + row.credits, 0);
  if (credits) {
    await tx.user.update({
      where: { id: authorId },
      data: { credits: { increment: credits } },
      select: { id: true },
    });
  }
  return credits;
}

/** Called only after a legal first-feature transition; promptShared is the
 * server-verified, affirmative consent AND nonblank positive prompt snapshot. */
export async function settleImagePublication(tx: Tx, event: ImageEvent & { promptShared: boolean }) {
  const { authorId, workId, promptShared } = event;
  const author = await lockAuthor(tx, authorId);
  // A transaction may have waited across a policy edit or Beijing midnight.
  // Sample one policy and clock after the locks, before recording the event.
  const config = await getCreatorConfig(tx);
  const now = new Date();
  const published = await tx.creatorPublication.createMany({
    data: [{ authorId, workId, promptShared, createdAt: now }], skipDuplicates: true,
  });
  if (!published.count) return 0;
  const first = await tx.creatorFirstPublication.createMany({
    data: [{ authorId, workId, createdAt: now }], skipDuplicates: true,
  });
  if (!author || !(await canReceive(tx, author))) return 0;

  const candidates: CreatorRuleId[] = ["IMAGE_PUBLIC"];
  if (promptShared) candidates.push("PROMPT_SHARED");
  if (first.count) candidates.push("AUTHOR_FIRST_IMAGE");
  return grant(tx, { ...event, now, config, balance: author.credits }, candidates);
}

/** Call only on creation of a visible image like. Unlikes do not erase facts. */
export async function settleImageLike(tx: Tx, event: ImageEvent & { actorId: string; eligible?: boolean }) {
  const { authorId, actorId, workId } = event;
  const users = await lockParticipants(tx, authorId, actorId);
  const author = users.find((user) => user.id === authorId);
  const actor = users.find((user) => user.id === actorId);
  const config = await getCreatorConfig(tx);
  const now = new Date();
  const dateKey = formatAppDateKey(now);

  const active = isCreatorRuleActive(config.rules.IMAGE_LIKED, now)
    || MILESTONE_IDS.some((id) => isCreatorRuleActive(config.rules[id], now));
  let valid = active && event.eligible !== false && authorId !== actorId
    && !!actor && !actor.bannedAt && await canReceive(tx, author ?? null);
  if (valid) {
    const used = await tx.creatorLike.count({ where: { actorId, authorId, dateKey, valid: true } });
    valid = used < config.dailyContributionLimit;
  }
  const inserted = await tx.creatorLike.createMany({
    data: [{ workId, actorId, authorId, dateKey, valid, createdAt: now }],
    skipDuplicates: true,
  });
  if (!inserted.count || !valid || !author) return 0;

  const candidates: CreatorRuleId[] = ["IMAGE_LIKED"];
  const count = await tx.creatorLike.count({ where: { workId, valid: true } });
  for (const ruleId of MILESTONE_IDS) {
    // Exactly one new contribution: only N-1 -> N crosses threshold N. Consume
    // the tier even when off or over budget, never catch up after repricing.
    if (config.rules[ruleId].threshold !== count) continue;
    const crossed = await tx.creatorMilestone.createMany({
      data: [{ authorId, workId, ruleId, createdAt: now }], skipDuplicates: true,
    });
    if (crossed.count) candidates.push(ruleId);
  }
  return grant(tx, { ...event, now, config, balance: author.credits }, candidates);
}
