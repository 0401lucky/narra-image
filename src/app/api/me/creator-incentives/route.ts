import { getCreatorProgress } from "@/lib/benefits/creator-progress";
import { db } from "@/lib/db";
import { getCreatorMilestonePage, getCreatorReceiptPage } from "@/lib/server/creator-center";
import { getCurrentUserRecord } from "@/lib/server/current-user";
import { jsonError, jsonOk } from "@/lib/server/http";
import { creatorPageSchema } from "@/lib/validators";

export async function GET(request: Request) {
  const user = await getCurrentUserRecord();
  if (!user) return jsonError("未登录", 401);
  const params = new URL(request.url).searchParams;
  const parsed = creatorPageSchema.safeParse(Object.fromEntries(params));
  if (!parsed.success || params.size !== 3) return jsonError("分页参数无效", 400);
  const { view, ...cursor } = parsed.data;
  const page = await db.$transaction(async (tx) => {
    if (view === "history") return getCreatorReceiptPage(tx, user.id, cursor);
    const now = new Date();
    const progress = await getCreatorProgress(tx, user.id, now);
    return getCreatorMilestonePage(tx, user.id, progress, now, cursor);
  }, { isolationLevel: "RepeatableRead" });
  return jsonOk({ view, page }, { headers: { "Cache-Control": "private, no-store" } });
}
