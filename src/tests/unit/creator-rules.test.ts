import { describe, expect, it } from "vitest";

import {
  CREATOR_RULE_IDS,
  DEFAULT_CREATOR_CONFIG,
  MAX_CREATOR_INT,
  PUBLICATION_IDS,
  creatorConfigSchema,
  isCreatorRuleActive,
  selectCreatorRewards,
} from "@/lib/benefits/creator-rules";

const now = new Date("2026-12-14T07:00:00Z");

describe("创作者激励配置及发放顺序", () => {
  it("默认七个独立开关全部关闭，改价不自动开启", () => {
    const config = structuredClone(DEFAULT_CREATOR_CONFIG);
    config.rules.IMAGE_PUBLIC.credits = 11;
    expect(creatorConfigSchema.parse(config)).toEqual(config);
    expect(Object.keys(config.rules)).toHaveLength(7);
    expect(Object.values(config.rules).some((rule) => isCreatorRuleActive(rule, now))).toBe(false);
    expect(selectCreatorRewards({
      config, day: { credits: 0, counts: {} }, candidates: CREATOR_RULE_IDS, now,
    })).toEqual([]);
  });

  it("精确校验所有键和适用参数，不接受遗漏、类型强转、溢出或非法区间", () => {
    const config = structuredClone(DEFAULT_CREATOR_CONFIG);
    const invalid = (patch: Record<string, unknown>) =>
      expect(creatorConfigSchema.safeParse({ ...config, ...patch }).success).toBe(false);
    const invalidRule = (patch: Record<string, unknown>) =>
      invalid({ rules: { ...config.rules, IMAGE_PUBLIC: { ...config.rules.IMAGE_PUBLIC, ...patch } } });

    invalid({ extra: true });
    invalid({ version: -1 });
    invalid({ rules: { ...config.rules, UNLISTED: config.rules.IMAGE_PUBLIC } });
    invalid({ rules: { ...config.rules, PROMPT_SHARED: undefined } });
    for (const bad of [0, -10, 1.25, "7", MAX_CREATOR_INT + 1, NaN, Infinity]) {
      invalid({ dailyCreditLimit: bad });
      invalid({ dailyContributionLimit: bad });
      invalidRule({ credits: bad });
      invalidRule({ dailyLimit: bad });
    }
    invalidRule({ enabled: "true" });
    invalidRule({ description: "a".repeat(301) });
    invalidRule({ actorId: "not-allowed" });
    invalidRule({ threshold: 1 });
    invalidRule({ workLimit: 1 });
    invalidRule({ startsAt: "2026-02-30T00:00:00Z" });
    invalidRule({ startsAt: "2026-12-14T20:00:00" });
    invalidRule({ startsAt: "2026-12-14T15:00:00+08:00", endsAt: "2026-12-14T07:00:00Z" });
    invalidRule({ startsAt: "2026-12-14T15:01:00+08:00", endsAt: "2026-12-14T07:00:00Z" });
    for (const threshold of [null, 0, 9, 10, 100, 101]) {
      invalid({ rules: { ...config.rules, LIKE_MILESTONE_2: { ...config.rules.LIKE_MILESTONE_2, threshold } } });
    }
    invalid({ rules: { ...config.rules, AUTHOR_FIRST_IMAGE: { ...config.rules.AUTHOR_FIRST_IMAGE, dailyLimit: 1 } } });
  });

  it("按绝对时间判断：含起点不含终点", () => {
    const rule = {
      ...DEFAULT_CREATOR_CONFIG.rules.IMAGE_PUBLIC,
      enabled: true,
      startsAt: "2026-12-14T15:00:00+08:00",
      endsAt: "2026-12-14T15:01:00+08:00",
    };
    expect(isCreatorRuleActive(rule, new Date(now.getTime() - 1))).toBe(false);
    expect(isCreatorRuleActive(rule, now)).toBe(true);
    expect(isCreatorRuleActive(rule, new Date(now.getTime() + 59_999))).toBe(true);
    expect(isCreatorRuleActive(rule, new Date(now.getTime() + 60_000))).toBe(false);
  });

  it("按候选顺序逐项发放，不拆分、不重复，检查分类、单图和余额边界", () => {
    const config = structuredClone(DEFAULT_CREATOR_CONFIG);
    for (const id of CREATOR_RULE_IDS) config.rules[id].enabled = true;
    const select = (credits: number) => selectCreatorRewards({
      config, candidates: [...PUBLICATION_IDS, ...PUBLICATION_IDS], day: { credits, counts: {} }, now,
    });
    expect(select(73)).toEqual(PUBLICATION_IDS);
    expect(select(74)).toEqual(["IMAGE_PUBLIC", "PROMPT_SHARED"]);
    expect(select(97)).toEqual(["PROMPT_SHARED"]);
    expect(select(99)).toEqual([]);
    expect(selectCreatorRewards({
      config, candidates: PUBLICATION_IDS, day: { credits: 0, counts: { IMAGE_PUBLIC: 3 } }, now,
    })).toEqual(["PROMPT_SHARED", "AUTHOR_FIRST_IMAGE"]);
    expect(selectCreatorRewards({
      config, candidates: PUBLICATION_IDS, day: { credits: 0, counts: {} }, now, balance: MAX_CREATOR_INT - 2,
    })).toEqual(["PROMPT_SHARED"]);
    config.rules.IMAGE_LIKED.workLimit = 2;
    expect(selectCreatorRewards({
      config, candidates: ["IMAGE_LIKED", "LIKE_MILESTONE_1"], day: { credits: 0, counts: {} }, now, workCreditsCount: 2,
    })).toEqual(["LIKE_MILESTONE_1"]);
  });
});
