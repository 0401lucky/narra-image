import { db } from "@/lib/db";
import { getPublicationHint } from "@/lib/server/creator-center";
import { getCurrentUserRecord } from "@/lib/server/current-user";
import { jsonError, jsonOk } from "@/lib/server/http";
import { creatorWorkIdSchema } from "@/lib/validators";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUserRecord();
  if (!user) return jsonError("未登录", 401);
  const id = creatorWorkIdSchema.safeParse((await context.params).id);
  if (!id.success) return jsonError("作品不存在", 404);
  const notice = await db.$transaction(
    (tx) => getPublicationHint(tx, user.id, id.data),
    { isolationLevel: "RepeatableRead" },
  );
  if (notice === undefined) return jsonError("作品不存在", 404);
  return jsonOk({ notice }, { headers: { "Cache-Control": "private, no-store" } });
}
