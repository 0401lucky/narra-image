import { z } from "zod";

// Stable identities, not names or thresholds. Never recycle an ID for a new award.
export const PUBLICATION_IDS = ["IMAGE_PUBLIC", "PROMPT_SHARED", "AUTHOR_FIRST_IMAGE"] as const;
export const MILESTONE_IDS = ["LIKE_MILESTONE_1", "LIKE_MILESTONE_2", "LIKE_MILESTONE_3"] as const;
export const CREATOR_RULE_IDS = [...PUBLICATION_IDS, "IMAGE_LIKED", ...MILESTONE_IDS] as const;
export type CreatorRuleId = (typeof CREATOR_RULE_IDS)[number];

export const CREATOR_RULE_LABELS: Record<CreatorRuleId, string> = {
  IMAGE_PUBLIC: "图片首次公开",
  PROMPT_SHARED: "完整提示词共享",
  AUTHOR_FIRST_IMAGE: "首件公开作品",
  IMAGE_LIKED: "图片获赞",
  LIKE_MILESTONE_1: "获赞里程碑 · 第一档",
  LIKE_MILESTONE_2: "获赞里程碑 · 第二档",
  LIKE_MILESTONE_3: "获赞里程碑 · 第三档",
};

export const creatorRuleIdSchema = z.enum(CREATOR_RULE_IDS);
export const MAX_CREATOR_INT = 2_147_483_647;
const positive = z.int("请填写整数").min(1, "请填写正整数").max(MAX_CREATOR_INT, "数值过大");
const instant = z.iso.datetime({ offset: true, error: "请填写带时区的时间" })
  .refine((value) => Number.isFinite(Date.parse(value)), "时间无效");

const ruleSchema = z.strictObject({
  enabled: z.boolean(),
  credits: positive,
  dailyLimit: positive.nullable(),
  workLimit: positive.nullable(),
  threshold: positive.nullable(),
  startsAt: instant.nullable(),
  endsAt: instant.nullable(),
  description: z.string().trim().max(300, "说明最多 300 字"),
}).refine(({ startsAt, endsAt }) => !startsAt || !endsAt || Date.parse(startsAt) < Date.parse(endsAt), {
  message: "结束时间须晚于开始时间",
  path: ["endsAt"],
});

export type CreatorRule = z.infer<typeof ruleSchema>;

// Admin writes are strict full snapshots: never coerce a missing switch to true
// or accept knobs that the corresponding settlement path cannot enforce.
export const creatorConfigSchema = z.strictObject({
  version: z.int().nonnegative().max(MAX_CREATOR_INT),
  dailyCreditLimit: positive,
  dailyContributionLimit: positive,
  rules: z.record(creatorRuleIdSchema, ruleSchema),
}).superRefine(({ rules }, ctx) => {
  let previous = 0;
  for (const id of CREATOR_RULE_IDS) {
    const rule = rules[id];
    const error = (field: keyof CreatorRule, message: string) =>
      ctx.addIssue({ code: "custom", path: ["rules", id, field], message });
    if (id !== "IMAGE_LIKED" && rule.workLimit !== null) {
      error("workLimit", "仅图片获赞可配置单作品限制");
    }
    if (id !== "IMAGE_PUBLIC" && id !== "PROMPT_SHARED" && id !== "IMAGE_LIKED" && rule.dailyLimit !== null) {
      error("dailyLimit", "此规则不支持每日次数限制");
    }
    if (MILESTONE_IDS.some((tier) => tier === id)) {
      if (rule.threshold === null || rule.threshold <= previous) {
        error("threshold", "里程碑门槛必须为严格递增的正整数");
      } else {
        previous = rule.threshold;
      }
    } else if (rule.threshold !== null) {
      error("threshold", "仅里程碑可配置门槛");
    }
  }
});

export type CreatorConfig = z.infer<typeof creatorConfigSchema>;

function disabled(credits: number, dailyLimit: number | null = null, threshold: number | null = null): CreatorRule {
  return {
    enabled: false,
    credits,
    dailyLimit,
    threshold,
    workLimit: null,
    startsAt: null,
    endsAt: null,
    description: "",
  };
}

export const DEFAULT_CREATOR_CONFIG: CreatorConfig = {
  version: 0,
  dailyCreditLimit: 100,
  dailyContributionLimit: 3,
  rules: {
    IMAGE_PUBLIC: disabled(5, 3),
    PROMPT_SHARED: disabled(2, 3),
    AUTHOR_FIRST_IMAGE: disabled(20),
    IMAGE_LIKED: disabled(1, 20),
    LIKE_MILESTONE_1: disabled(10, null, 10),
    LIKE_MILESTONE_2: disabled(30, null, 50),
    LIKE_MILESTONE_3: disabled(50, null, 100),
  },
};

export function isCreatorRuleActive(rule: CreatorRule, now = new Date()) {
  return rule.enabled
    && (!rule.startsAt || Date.parse(rule.startsAt) <= now.getTime())
    && (!rule.endsAt || now.getTime() < Date.parse(rule.endsAt));
}

/**
 * Preview and settlement share this ordered, whole-grant quota check. Only the
 * server records facts and issues credits; a preview is not a reservation.
 */
export function selectCreatorRewards({
  config, day, candidates, now, balance = 0, workCreditsCount = 0,
}: {
  config: CreatorConfig;
  day: { credits: number; counts: Partial<Record<CreatorRuleId, number>> };
  candidates: readonly CreatorRuleId[];
  now: Date;
  balance?: number;
  /** Positive IMAGE_LIKED receipt count on this image, not its public like count. */
  workCreditsCount?: number;
}): CreatorRuleId[] {
  let remaining = Math.min(config.dailyCreditLimit - day.credits, MAX_CREATOR_INT - balance);
  const selected: CreatorRuleId[] = [];
  for (const id of new Set(candidates)) {
    const rule = config.rules[id];
    if (!isCreatorRuleActive(rule, now) || rule.credits > remaining) continue;
    if (rule.dailyLimit !== null && (day.counts[id] ?? 0) >= rule.dailyLimit) continue;
    if (rule.workLimit !== null && workCreditsCount >= rule.workLimit) continue;
    selected.push(id);
    remaining -= rule.credits;
  }
  return selected;
}
