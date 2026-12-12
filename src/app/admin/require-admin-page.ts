import "server-only";

import { redirect } from "next/navigation";

import {
  canOpenAdminPage,
  firstAdminPage,
  type AdminPagePath,
} from "@/components/admin/page-access";
import { requireAdminRecord } from "@/lib/server/current-user";

// Page loaders can run in parallel with the layout. Validate before any reads.
export async function requireAdminPage(path: AdminPagePath) {
  const admin = await requireAdminRecord().catch(() => redirect("/login"));
  if (!canOpenAdminPage(admin, path)) redirect(firstAdminPage(admin));
  return admin;
}
