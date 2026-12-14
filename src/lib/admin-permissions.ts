// The owner is not a grantable permission. New capabilities must be explicitly
// added to a grant; do not interpret a missing list as unrestricted access.
export const ADMIN_PERMISSIONS = [
  "overview.read",
  "users.read",
  "users.ban",
  "users.credits",
  "generations.manage",
  "works.review",
  "moderation.read",
  "invites.manage",
  "redeemCodes.manage",
  "benefits.manage",
  "prompts.manage",
  "storage.cleanup",
] as const;

export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];
export type AdminAccess = {
  isSuperAdmin: boolean;
  adminPermissions: readonly string[];
};

export const ADMIN_PERMISSION_LABELS: Record<AdminPermission, string> = {
  "overview.read": "查看控制台概览",
  "users.read": "查看用户",
  "users.ban": "封禁与解封用户",
  "users.credits": "调整用户积分",
  "generations.manage": "管理生成流水",
  "works.review": "审核作品",
  "moderation.read": "查看内容风控",
  "invites.manage": "管理邀请码",
  "redeemCodes.manage": "管理兑换码",
  "benefits.manage": "管理积分与激励",
  "prompts.manage": "管理提示词库",
  "storage.cleanup": "图片清理",
};

export function normalizeAdminPermissions(keys: readonly string[]): AdminPermission[] {
  const selected = new Set(keys);
  if (selected.has("users.ban") || selected.has("users.credits")) {
    selected.add("users.read");
  }
  return ADMIN_PERMISSIONS.filter((key) => selected.has(key));
}

// Call only after authenticating an active ADMIN; never use a token role or
// client-supplied permission list as the source of authority on the server.
export function hasAdminPermission(
  access: AdminAccess,
  permission: AdminPermission | "owner",
): boolean {
  if (access.isSuperAdmin === true) return true;
  return permission !== "owner" && access.adminPermissions?.includes(permission) === true;
}

export class AdminAccessError extends Error {
  constructor(message = "没有该操作的管理员权限", readonly status = 403) {
    super(message);
    this.name = "AdminAccessError";
  }
}
