import { db } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { getCurrentUserRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk, parseJsonBody } from "@/lib/server/http";
import { passwordUpdateSchema } from "@/lib/validators";

export async function POST(request: Request) {
  try {
    const user = await getCurrentUserRecord();
    if (!user) {
      return jsonError("未登录", 401);
    }

    const body = await parseJsonBody<unknown>(request);
    const parsed = passwordUpdateSchema.parse(body);

    const target = await db.user.findUnique({
      where: { id: user.id },
      select: {
        id: true,
        passwordHash: true,
      },
    });

    if (!target) {
      return jsonError("用户不存在", 404);
    }

    const hadPassword = target.passwordHash != null;
    if (hadPassword) {
      if (!parsed.currentPassword) {
        return jsonError("请输入当前密码", 400);
      }

      const valid = await verifyPassword(parsed.currentPassword, target.passwordHash!);
      if (!valid) {
        return jsonError("当前密码不正确", 400);
      }

      if (parsed.currentPassword === parsed.newPassword) {
        return jsonError("新密码不能与当前密码相同", 400);
      }
    }

    const passwordHash = await hashPassword(parsed.newPassword);
    await db.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });

    return jsonOk({
      hasPassword: true,
      mode: hadPassword ? "updated" : "set",
    });
  } catch (error) {
    return jsonError(getErrorMessage(error), 400);
  }
}
