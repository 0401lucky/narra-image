import {
  Coins,
  Layers,
  ShieldCheck,
  UserRound,
  type LucideIcon,
} from "lucide-react";

import type { SettingsTab, UserCenterCreditActivityKind } from "./types";

export const NICKNAME_MIN_LENGTH = 2;
export const NICKNAME_MAX_LENGTH = 20;
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const AVATAR_ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export type SettingsTabItem = {
  id: SettingsTab;
  label: string;
  description: string;
  icon: LucideIcon;
};

export const SETTINGS_TABS: SettingsTabItem[] = [
  {
    description: "昵称、头像与界面偏好",
    icon: UserRound,
    id: "profile",
    label: "基本资料",
  },
  {
    description: "签到奖励、兑换与明细",
    icon: Coins,
    id: "credits",
    label: "积分与福利",
  },
  {
    description: "登录密码与第三方绑定",
    icon: ShieldCheck,
    id: "security",
    label: "账号与安全",
  },
  {
    description: "作品、API 与自定义渠道",
    icon: Layers,
    id: "workspace",
    label: "创作与开发者",
  },
];

export function resolveSettingsTab(raw: string | null | undefined): SettingsTab {
  if (
    raw === "profile" ||
    raw === "credits" ||
    raw === "security" ||
    raw === "workspace"
  ) {
    return raw;
  }
  return "profile";
}

export const CREDIT_ACTIVITY_STYLES: Record<
  UserCenterCreditActivityKind,
  {
    badgeClass: string;
    deltaClass: string;
    label: string;
  }
> = {
  check_in: {
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-700",
    deltaClass: "text-emerald-700",
    label: "签到",
  },
  creator_reward: {
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-700",
    deltaClass: "text-emerald-700",
    label: "创作",
  },
  creator_reversal: {
    badgeClass: "border-rose-200 bg-rose-50 text-rose-700",
    deltaClass: "text-rose-700",
    label: "追回",
  },
  generation: {
    badgeClass: "border-[var(--line)] bg-[var(--surface-strong)]/70 text-[var(--ink-soft)]",
    deltaClass: "text-[var(--ink)]",
    label: "消耗",
  },
  redeem: {
    badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
    deltaClass: "text-emerald-700",
    label: "兑换",
  },
  refund: {
    badgeClass: "border-sky-200 bg-sky-50 text-sky-700",
    deltaClass: "text-sky-700",
    label: "退款",
  },
};

export const ACTIVITY_FILTERS = [
  { id: "all", label: "全部" },
  { id: "income", label: "获取与退款" },
  { id: "spend", label: "生成消耗" },
  { id: "creator", label: "创作收支" },
] as const;
