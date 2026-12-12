import { db } from "@/lib/db";
import { requireAdminRecord } from "@/lib/server/current-user";
import { jsonAdminError, jsonError, jsonOk, parseJsonBody } from "@/lib/server/http";
import { creditUpdateSchema } from "@/lib/validators";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requireAdminRecord("users.credits");
    const body = creditUpdateSchema.parse(await parseJsonBody(request));
    const { id } = await context.params;

    const target = await db.user.findUnique({ where: { id }, select: { role: true } });
    if (!target) return jsonError("用户不存在", 404);
    if (!admin.isSuperAdmin && target.role === "ADMIN") {
      return jsonError("不能操作管理员账号", 403);
    }

    // 角色和扣减余额都在更新时再次校验，避免并发授权或扣减后仍按旧状态操作。
    const [user] = await db.user.updateManyAndReturn({
      where: {
        id,
        role: target.role,
        ...(body.amount < 0 ? { credits: { gte: -body.amount } } : {}),
      },
      data: { credits: { increment: body.amount } },
      select: { credits: true, email: true, id: true },
    });
    if (!user) {
      return body.amount < 0
        ? jsonError("扣减失败：用户状态已改变或积分余额不足", 400)
        : jsonError("用户状态已改变，请刷新后重试", 409);
    }

    return jsonOk({ user });
  } catch (error) {
    return jsonAdminError(error);
  }
}
