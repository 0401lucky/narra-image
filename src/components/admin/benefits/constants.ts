import type { CreatorRule, CreatorRuleId } from "@/lib/benefits/creator-rules";

export const BENEFITS_TABS = [
  { value: "rules", label: "激励规则", href: "/admin/benefits" },
  { value: "ledger", label: "发放流水", href: "/admin/benefits?tab=ledger" },
  { value: "audit", label: "修改记录", href: "/admin/benefits?tab=audit" },
  { value: "risk", label: "统计与风控", href: "/admin/benefits?tab=risk" },
  { value: "check-in", label: "每日签到", href: "/admin/benefits?tab=check-in" },
];

export const RULE_HINTS: Record<CreatorRuleId, string> = {
  IMAGE_PUBLIC: "图片首次通过审核并正式公开时发放，下架重投不再发放。",
  PROMPT_SHARED: "首次公开时，作者须主动共享完整且非空的提示词。之后补充公开不补发。",
  AUTHOR_FIRST_IMAGE: "作者的第一张正式公开图片，每位作者仅一次。",
  IMAGE_LIKED: "只奖励作者。自赞和取消后重赞不算有效赞，取消不会扣回已发积分。",
  LIKE_MILESTONE_1: "每张作品首次达到该档有效赞数时发放一次。",
  LIKE_MILESTONE_2: "每张作品首次达到该档有效赞数时发放一次。",
  LIKE_MILESTONE_3: "每张作品首次达到该档有效赞数时发放一次。",
};

export const RULE_FIELDS = {
  enabled: "开关",
  credits: "奖励积分",
  dailyLimit: "每位作者每日次数",
  workLimit: "单张作品累计次数",
  threshold: "有效赞门槛",
  startsAt: "开始时间",
  endsAt: "结束时间",
  description: "规则说明",
} satisfies Record<keyof CreatorRule, string>;

export const BENEFIT_INPUT =
  "min-w-0 w-full rounded-xl border border-[var(--line)] bg-white px-3 py-2.5 text-sm text-[var(--ink)] outline-none focus:border-[#c25934] focus:ring-2 focus:ring-[#c25934]/15";
