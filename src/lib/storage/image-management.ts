import "server-only";

import { ZodError } from "zod";

import { AdminAccessError, hasAdminPermission, type AdminAccess } from "@/lib/admin-permissions";
import { getEnv, isManagedImageStorageConfigured } from "@/lib/env";
import { requireAdminRecord } from "@/lib/server/current-user";
import { jsonError, jsonOk } from "@/lib/server/http";
import { ImageStorageError } from "@/lib/storage/image-contract";
import type { ImageMaintenanceJobInput, ImageStorageOverview } from "@/lib/storage/image-maintenance-types";
import type { ImageManagementOverview } from "@/lib/storage/image-management-types";
import { ImageRepository } from "@/lib/storage/image-repository";

type StorageAdmin = AdminAccess & { id: string };

function managementOverview(overview: ImageStorageOverview): ImageManagementOverview {
  return {
    ...overview,
    managedEnabled: isManagedImageStorageConfigured(),
    writeBackend: getEnv().IMAGE_STORAGE_BACKEND,
  };
}

export async function getStorageManagementOverview(): Promise<ImageManagementOverview> {
  return managementOverview(await new ImageRepository().getStorageOverview());
}

// Both the server-rendered page and API must use the same per-admin view.
export async function getStorageCleanupOverview(admin: StorageAdmin, repository = new ImageRepository()) {
  if (!hasAdminPermission(admin, "storage.cleanup")) throw new AdminAccessError();
  return managementOverview(admin.isSuperAdmin
    ? await repository.getStorageOverview()
    : await repository.getOwnCleanupOverview(admin.id));
}

export async function getStorageCleanupJob(admin: StorageAdmin, input: ImageMaintenanceJobInput, repository = new ImageRepository()) {
  if (!hasAdminPermission(admin, "storage.cleanup")) throw new AdminAccessError();
  return admin.isSuperAdmin ? repository.getMaintenanceJob(input) : repository.getOwnCleanupJob(admin.id, input);
}

export async function storageAdminResponse<T>(
  permission: "owner" | "storage.cleanup",
  action: (admin: StorageAdmin, repository: ImageRepository) => Promise<T>,
) {
  try {
    const admin = await requireAdminRecord(permission);
    const result = await action(admin, new ImageRepository());
    // Only job reads and cancellation can return null. Do not distinguish foreign jobs.
    if (result === null) return jsonError("清理任务不存在", 404, "IMAGE_MAINTENANCE_NOT_FOUND");
    return jsonOk(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof Error && error.message === "请先登录") {
      return jsonError("请先登录", 401, "STORAGE_UNAUTHENTICATED");
    }
    if (error instanceof AdminAccessError || (error instanceof Error && error.message === "没有管理员权限")) {
      return jsonError("没有管理员权限", 403, "STORAGE_FORBIDDEN");
    }
    if (error instanceof ImageStorageError) return jsonError(error.message, error.status, error.code);
    if (error instanceof ZodError) return jsonError(error.issues[0]?.message ?? "存储管理参数不正确", 400, "IMAGE_INVALID_INPUT");
    if (error instanceof SyntaxError) return jsonError("请求体不是合法 JSON", 400, "IMAGE_INVALID_INPUT");
    return jsonError("存储管理暂不可用，请稍后重试", 500, "IMAGE_STORAGE_UNAVAILABLE");
  }
}
