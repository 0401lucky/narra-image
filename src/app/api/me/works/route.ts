import { getCurrentUserRecord } from "@/lib/server/current-user";
import { getErrorMessage, jsonError, jsonOk } from "@/lib/server/http";
import { z } from "zod";
import { UserWorksCursorError, listUserWorksPage } from "@/lib/server/works";

const worksSearchSchema = z.object({
  keyword: z.string().max(512).optional(),
  filter: z.enum(["all", "private", "pending", "featured"]).optional(),
  cursor: z.string().max(4096).nullable().optional(),
  limit: z.number().int().min(1).max(60).optional(),
});

export async function GET(request: Request) {
  try {
    const user = await getCurrentUserRecord();
    if (!user) {
      return jsonError("未登录", 401);
    }

    const { searchParams } = new URL(request.url);
    const cursor = searchParams.get("cursor");
    const limitRaw = searchParams.get("limit");
    let limit: number | undefined;
    if (limitRaw !== null) {
      const parsed = Number(limitRaw);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        return jsonError("limit 参数无效", 400);
      }
      limit = parsed;
    }

    const page = await listUserWorksPage({
      userId: user.id,
      cursor,
      limit,
    });
    return jsonOk(page, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof UserWorksCursorError) return jsonError(error.message, 400);
    return jsonError(getErrorMessage(error), 500);
  }
}

// Search terms can contain portions of private prompts. Use a request body
// rather than putting them in a URL, browser history, or referrer.
export async function POST(request: Request) {
  try {
    const user = await getCurrentUserRecord();
    if (!user) return jsonError("未登录", 401);
    const parsed = worksSearchSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return jsonError("筛选参数无效", 400);
    const page = await listUserWorksPage({ userId: user.id, ...parsed.data });
    return jsonOk(page, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof UserWorksCursorError) return jsonError(error.message, 400);
    return jsonError(getErrorMessage(error), 500);
  }
}
