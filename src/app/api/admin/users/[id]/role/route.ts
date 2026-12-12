import { Role } from "@prisma/client";

import { AdminAccessError, normalizeAdminPermissions } from "@/lib/admin-permissions";
import { db } from "@/lib/db";
import { requireAdminRecord } from "@/lib/server/current-user";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/server/http";
import { adminRoleSchema } from "@/lib/validators";

const staleGrant = "账号状态或权限已变化，请刷新后重试";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requireAdminRecord("owner");
    const { id } = await context.params;
    if (id === admin.id) {
      return jsonError("不能修改自己的角色或权限", 403);
    }

    const parsed = adminRoleSchema.safeParse(await parseJsonBody(request).catch(() => null));
    if (!parsed.success) {
      return jsonError("请检查角色、权限列表及版本；授予管理员时至少选择一项权限", 400);
    }
    const { role, permissions, version } = parsed.data;
    const nextPermissions = normalizeAdminPermissions(permissions ?? []);

    const user = await db.$transaction(async (tx) => {
      const owner = await tx.user.findUnique({
        where: { id: admin.id, role: Role.ADMIN, isSuperAdmin: true, bannedAt: null },
        select: { id: true },
      });
      if (!owner) throw new AdminAccessError();

      const target = await tx.user.findUnique({
        where: { id },
        select: {
          role: true,
          bannedAt: true,
          isSuperAdmin: true,
          adminPermissions: true,
          adminAccessVersion: true,
        },
      });
      if (!target) throw new AdminAccessError("用户不存在", 404);
      if (target.isSuperAdmin) throw new AdminAccessError("不能修改最高管理员的权限");
      if (target.adminAccessVersion !== version || (role === Role.USER && target.role !== Role.ADMIN)) {
        throw new AdminAccessError(staleGrant, 409);
      }
      if (target.bannedAt && role === Role.ADMIN) {
        throw new AdminAccessError("不能授予或修改已封禁账号的管理员权限", 409);
      }

      // Compare-and-set and the matching audit entry must commit together.
      const [updated] = await tx.user.updateManyAndReturn({
        where: {
          id, role: target.role, isSuperAdmin: false,
          bannedAt: target.bannedAt, adminAccessVersion: version,
        },
        data: {
          role,
          adminPermissions: nextPermissions,
          adminAccessVersion: { increment: 1 },
        },
        select: {
          id: true, email: true, role: true, isSuperAdmin: true,
          adminPermissions: true, adminAccessVersion: true,
        },
      });
      if (!updated) throw new AdminAccessError(staleGrant, 409);

      await tx.adminAccessLog.create({
        data: {
          actorId: admin.id,
          targetId: id,
          action: role === Role.USER ? "REVOKE" : target.role === Role.USER ? "GRANT" : "EDIT",
          previousRole: target.role,
          newRole: role,
          previousPermissions: target.adminPermissions,
          newPermissions: updated.adminPermissions,
          accessVersion: updated.adminAccessVersion,
        },
      });
      return updated;
    });

    return jsonOk({ user });
  } catch (error) {
    if (error instanceof AdminAccessError) return jsonError(error.message, error.status);
    return jsonError("更新管理员权限失败，请稍后重试", 500);
  }
}
