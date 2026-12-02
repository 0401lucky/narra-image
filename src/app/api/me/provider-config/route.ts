import { db } from "@/lib/db";
import { getCurrentUserRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk } from "@/lib/server/http";

export async function DELETE() {
  try {
    const user = await getCurrentUserRecord();
    if (!user) {
      return jsonError("未登录", 401);
    }

    const result = await db.savedProviderConfig.deleteMany({
      where: { userId: user.id },
    });

    return jsonOk({
      cleared: true,
      removed: result.count > 0,
    });
  } catch (error) {
    return jsonError(getErrorMessage(error), 400);
  }
}
