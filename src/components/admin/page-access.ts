import {
  hasAdminPermission,
  type AdminAccess,
  type AdminPermission,
} from "@/lib/admin-permissions";

// The same allowlist drives server page access, the sidebar and quick jumps.
const ADMIN_PAGES = {
  "/admin": "overview.read",
  "/admin/generations": "generations.manage",
  "/admin/works": "works.review",
  "/admin/moderation": "moderation.read",
  "/admin/users": "users.read",
  "/admin/invites": "invites.manage",
  "/admin/redeem-codes": "redeemCodes.manage",
  "/admin/benefits": "benefits.manage",
  "/admin/prompts": "prompts.manage",
  "/admin/storage-cleanup": "storage.cleanup",
  "/admin/api": "owner",
  "/admin/settings": "owner",
  "/admin/settings/channels": "owner",
  "/admin/settings/login-cover": "owner",
  "/admin/settings/moderation": "owner",
  "/admin/settings/oauth": "owner",
  "/admin/settings/storage": "owner",
  "/admin/settings/turnstile": "owner",
} as const satisfies Record<string, AdminPermission | "owner">;

export type AdminPagePath = keyof typeof ADMIN_PAGES;

export function canOpenAdminPage(access: AdminAccess, href: string): boolean {
  const path = href.split("?")[0];
  return Object.hasOwn(ADMIN_PAGES, path)
    && hasAdminPermission(access, ADMIN_PAGES[path as AdminPagePath]);
}

export function firstAdminPage(access: AdminAccess): string {
  return Object.keys(ADMIN_PAGES).find((href) => canOpenAdminPage(access, href)) ?? "/";
}
