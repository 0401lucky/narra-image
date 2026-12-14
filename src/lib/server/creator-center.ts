import "server-only";

import type { Prisma } from "@prisma/client";

import { getCreatorHistory, getCreatorProgress } from "@/lib/benefits/creator-progress";
import {
  CREATOR_RULE_IDS,
  CREATOR_RULE_LABELS,
  MILESTONE_IDS,
  PUBLICATION_IDS,
  creatorRuleIdSchema,
  isCreatorRuleActive,
  selectCreatorRewards,
} from "@/lib/benefits/creator-rules";
import { getImageAvailability, imageAvailabilityInclude } from "@/lib/storage/image-availability";
import type {
  CreatorMilestoneProgress,
  CreatorPage,
  CreatorPublicationHint,
  SerializedCreatorSummary,
  SerializedCreditActivity,
} from "@/lib/user-center-types";

type Tx = Prisma.TransactionClient;
type CreatorProgress = Awaited<ReturnType<typeof getCreatorProgress>>;
type Cursor = { before: string; id: string };
const RECEIPT_COUNT = 20;
const WORK_COUNT = 5;
const newestFirst = [{ createdAt: "desc" }, { id: "desc" }] as const;

function beforeCursor(cursor?: Cursor) {
  if (!cursor) return {};
  const at = new Date(cursor.before);
  return { OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: cursor.id } }] };
}

function page<T extends { createdAt: Date; id: string }>(rows: T[], take: number) {
  const items = rows.slice(0, take);
  const last = items.at(-1);
  return {
    items,
    next: rows.length > take && last ? { before: last.createdAt.toISOString(), id: last.id } : null,
  };
}

// Only select receipt facts safe for the author. In particular, eventKey can
// contain the liker ID, and the snapshot can contain old (disabled) rules.
export async function getCreatorReceiptPage(
  tx: Tx,
  authorId: string,
  cursor?: Cursor,
): Promise<CreatorPage<SerializedCreditActivity>> {
  const rows = cursor
    ? await tx.creatorLedger.findMany({
        where: { authorId, ...beforeCursor(cursor) },
        select: { id: true, credits: true, workId: true, ruleId: true, createdAt: true },
        orderBy: [...newestFirst],
        take: RECEIPT_COUNT + 1,
      })
    : await getCreatorHistory(tx, authorId, RECEIPT_COUNT + 1);
  const { items, next } = page(rows, RECEIPT_COUNT);
  if (!items.length) return { items: [], next: null };

  const works = await tx.generationImage.findMany({
    where: { job: { userId: authorId }, id: { in: items.map((row) => row.workId) } },
    select: { id: true },
  });
  const present = new Set(works.map((work) => work.id));
  return {
    next,
    items: items.map((row) => {
      const rule = creatorRuleIdSchema.safeParse(row.ruleId);
      const label = rule.success ? CREATOR_RULE_LABELS[rule.data] : "创作奖励";
      const reversal = row.credits < 0;
      const workId = present.has(row.workId) ? row.workId : null;
      return {
        id: `creator:${row.id}`,
        kind: reversal ? "creator_reversal" : "creator_reward",
        title: reversal ? `${label} · 异常追回` : label,
        delta: row.credits,
        workId,
        detail: workId ? `作品 #${workId.slice(-8)}` : "作品已删除",
        createdAt: row.createdAt.toISOString(),
      };
    }),
  };
}

export async function getCreatorMilestonePage(
  tx: Tx,
  authorId: string,
  progress: CreatorProgress,
  now: Date,
  cursor?: Cursor,
): Promise<CreatorPage<CreatorMilestoneProgress> | null> {
  const tiers = MILESTONE_IDS.filter((id) => isCreatorRuleActive(progress.config.rules[id], now));
  if (progress.paused || tiers.length === 0) return null;
  const rows = await tx.generationImage.findMany({
    where: { job: { userId: authorId }, showcaseStatus: "FEATURED", ...beforeCursor(cursor) },
    orderBy: [...newestFirst],
    select: { id: true, createdAt: true },
    take: WORK_COUNT + 1,
  });
  const { items, next } = page(rows, WORK_COUNT);
  if (!items.length) return { items: [], next: null };
  const workId = { in: items.map((row) => row.id) };
  const [contributions, facts] = await Promise.all([
    tx.creatorLike.groupBy({
      by: ["workId"],
      where: { authorId, workId, valid: true },
      _count: { _all: true },
    }),
    tx.creatorMilestone.findMany({ where: { authorId, workId }, select: { workId: true, ruleId: true } }),
  ]);
  return {
    next,
    items: items.map(({ id }) => {
      const validLikes = contributions.find((row) => row.workId === id)?._count._all ?? 0;
      // Lowering a threshold cannot trigger a past crossing; raising an
      // already-consumed tier cannot make it eligible a second time.
      for (const tier of tiers) {
        const { threshold, credits } = progress.config.rules[tier];
        if (threshold !== null && threshold > validLikes
          && !facts.some((fact) => fact.workId === id && fact.ruleId === tier)) {
          return { workId: id, validLikes, next: { threshold, credits } };
        }
      }
      return { workId: id, validLikes, next: null };
    }),
  };
}

export async function getCreatorSummary(
  tx: Tx,
  authorId: string,
  now = new Date(),
): Promise<SerializedCreatorSummary | null> {
  const [progress, history] = await Promise.all([
    getCreatorProgress(tx, authorId, now),
    getCreatorReceiptPage(tx, authorId),
  ]);
  const { config, paused, day, dateKey, firstPublished } = progress;
  const active = CREATOR_RULE_IDS.filter((id) => isCreatorRuleActive(config.rules[id], now));
  if (!active.length && !history.items.length) return null;
  const visible = paused ? [] : active;
  const sum = async (positive: boolean, date?: string) => {
    const result = await tx.creatorLedger.aggregate({
      where: { authorId, ...(date ? { dateKey: date } : {}), credits: positive ? { gt: 0 } : { lt: 0 } },
      _sum: { credits: true },
    });
    return Math.abs(result._sum.credits ?? 0);
  };
  const [earned, reversed, reversedToday, milestones] = await Promise.all([
    sum(true),
    sum(false),
    sum(false, dateKey),
    getCreatorMilestonePage(tx, authorId, progress, now),
  ]);
  return {
    paused,
    dailyLimit: visible.length ? config.dailyCreditLimit : null,
    contributionLimit: (milestones || visible.includes("IMAGE_LIKED")) ? config.dailyContributionLimit : null,
    today: { earned: day.credits, reversed: reversedToday },
    total: { earned, reversed },
    history,
    milestones,
    rules: visible.map((id) => {
      const { credits, dailyLimit, description, threshold, workLimit, endsAt } = config.rules[id];
      return {
        label: CREATOR_RULE_LABELS[id],
        credits,
        dailyLimit,
        todayCount: day.counts[id] ?? 0,
        firstPublished: id === "AUTHOR_FIRST_IMAGE" ? firstPublished : null,
        threshold,
        workLimit,
        description,
        endsAt,
      };
    }),
  };
}

// Read-only projection for a single private, owner-visible image. No implied
// consent: preview both choices in the same order the settlement service uses.
export async function getPublicationHint(
  tx: Tx,
  authorId: string,
  workId: string,
  now = new Date(),
): Promise<CreatorPublicationHint | null | undefined> {
  const image = await tx.generationImage.findFirst({
    where: { id: workId, job: { userId: authorId } },
    select: {
      showcaseStatus: true,
      mediaAssetId: true,
      ...imageAvailabilityInclude,
      job: { select: { prompt: true, user: { select: { credits: true, bannedAt: true } } } },
    },
  });
  if (!image || image.job.user.bannedAt) return undefined;
  if (image.showcaseStatus !== "PRIVATE" || getImageAvailability(image) !== "available") return null;
  if (await tx.creatorPublication.findUnique({ where: { workId }, select: { workId: true } })) return null;
  const { paused, config, day, firstPublished } = await getCreatorProgress(tx, authorId, now);
  if (paused) return null;
  const preview = (share: boolean) => {
    const candidates = PUBLICATION_IDS.filter((id) => {
      if (id === "AUTHOR_FIRST_IMAGE") return !firstPublished;
      if (id === "PROMPT_SHARED") return share && !!image.job.prompt.trim();
      return true;
    });
    return selectCreatorRewards({ config, day, now, candidates, balance: image.job.user.credits })
      .map((id) => ({
        label: CREATOR_RULE_LABELS[id],
        credits: config.rules[id].credits,
        dailyLimit: config.rules[id].dailyLimit,
        requiresPrompt: id === "PROMPT_SHARED",
      }));
  };
  const hidden = preview(false);
  const shared = preview(true);
  return hidden.length || shared.length
    ? { hidden, shared, remaining: Math.max(0, config.dailyCreditLimit - day.credits) }
    : null;
}
