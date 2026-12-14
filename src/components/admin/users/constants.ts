import type { AdminPermission } from "@/lib/admin-permissions";

export const PERMISSION_GROUPS = [
  { label: "用户与资产", keys: ["users.read", "users.ban", "users.credits"] },
  {
    label: "内容与风控",
    keys: ["works.review", "moderation.read", "generations.manage", "prompts.manage", "storage.cleanup"],
  },
  { label: "运营与增长", keys: ["overview.read", "invites.manage", "redeemCodes.manage", "benefits.manage"] },
] as const satisfies ReadonlyArray<{ label: string; keys: readonly AdminPermission[] }>;

export const PERMISSION_HELP: Record<AdminPermission, string> = {
  "overview.read": "查看全站汇总数据与趋势",
  "users.read": "搜索账号，查看基础档案与积分",
  "users.ban": "停用或恢复普通用户的登录",
  "users.credits": "增加或扣减普通用户的余额",
  "generations.manage": "查看任务详情、排障、导出与清理记录",
  "works.review": "审核投稿、精选与下架，不含自动审核设置",
  "moderation.read": "查看拦截记录，不含风控规则配置",
  "invites.manage": "发放、导出、停用或删除邀请码",
  "redeemCodes.manage": "发行兑换码并管理积分兑换活动",
  "benefits.manage": "配置签到与创作激励，核查流水、暂停或恢复资格；追回另需调整用户积分权限",
  "prompts.manage": "配置、同步或删除提示词来源",
  "storage.cleanup": "预览并手动清理全站可回收的历史图片，不含策略设置",
};
