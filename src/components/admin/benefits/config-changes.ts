import {
  CREATOR_RULE_IDS,
  CREATOR_RULE_LABELS,
  type CreatorConfig,
  type CreatorRule,
} from "@/lib/benefits/creator-rules";
import { formatAppDateTime } from "@/lib/timezone";

import { RULE_FIELDS } from "./constants";

function displayValue(key: keyof CreatorRule, value: CreatorRule[keyof CreatorRule]) {
  if (typeof value === "boolean") return value ? "开启" : "关闭";
  if (value === null) return "不限";
  if (key === "startsAt" || key === "endsAt") return formatAppDateTime(String(value));
  return String(value) || "未填写";
}

export function describeCreatorChanges(before: CreatorConfig, after: CreatorConfig) {
  const changes: string[] = [];
  if (before.dailyCreditLimit !== after.dailyCreditLimit) {
    changes.push(`每日激励上限：${before.dailyCreditLimit} → ${after.dailyCreditLimit} 积分`);
  }
  if (before.dailyContributionLimit !== after.dailyContributionLimit) {
    changes.push(`同人每日贡献上限：${before.dailyContributionLimit} → ${after.dailyContributionLimit} 次`);
  }
  for (const id of CREATOR_RULE_IDS) {
    for (const key of Object.keys(RULE_FIELDS) as (keyof CreatorRule)[]) {
      const previous = before.rules[id][key];
      const next = after.rules[id][key];
      if (previous === next) continue;
      changes.push(`${CREATOR_RULE_LABELS[id]} · ${RULE_FIELDS[key]}：${displayValue(key, previous)} → ${displayValue(key, next)}`);
    }
  }
  return changes;
}
