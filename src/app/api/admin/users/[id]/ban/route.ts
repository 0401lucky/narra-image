import { db } from "@/lib/db";
import { requireAdminRecord } from "@/lib/server/current-user";
import { jsonAdminError, jsonError, jsonOk, parseJsonBody } from "@/lib/server/http";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requireAdminRecord("users.ban");
    const { id } = await context.params;
    const body = (await parseJsonBody(request)) as { banned?: unknown };

    if (id === admin.id) {
      return jsonError("不能封禁自己", 400);
    }

    if (typeof body.banned !== "boolean") {
      return jsonError("无效的封禁参数", 400);
    }

    const user = await db.user.findUnique({
      where: { id },
      select: { id: true, role: true },
    });
    if (!user) {
      return jsonError("用户不存在", 404);
    }

    if (!admin.isSuperAdmin && user.role === "ADMIN") {
      return jsonError("不能操作管理员账号", 403);
    }

    // Recheck the role in the write so a simultaneous promotion cannot be bypassed.
    const [updated] = await db.user.updateManyAndReturn({
      where: { id, role: user.role },
      data: { bannedAt: body.banned ? new Date() : null },
      select: { bannedAt: true, id: true },
    });

    if (!updated) return jsonError("用户状态已改变，请刷新后重试", 409);

    return jsonOk({
      user: {
        banned: updated.bannedAt !== null,
        id: updated.id,
      },
    });
  } catch (error) {
    return jsonAdminError(error);
  }
}