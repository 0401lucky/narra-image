import "server-only";

import { ZodError } from "zod";

import { AdminAccessError, hasAdminPermission, type AdminAccess } from "@/lib/admin-permissions";
import { CreatorRiskError } from "@/lib/benefits/creator-risk";
import { requireAdminRecord } from "@/lib/server/current-user";
import { jsonAdminError, jsonError, jsonOk } from "@/lib/server/http";

export async function creatorRiskResponse<T>(
  operation: "read" | "suspension" | "reversal",
  run: (actor: AdminAccess & { id: string }) => Promise<T>,
) {
  try {
    const actor = await requireAdminRecord("benefits.manage");
    if (operation === "reversal" && !hasAdminPermission(actor, "users.credits")) {
      throw new AdminAccessError("追回还需要调整用户积分权限。");
    }
    const result = await run(actor);
    return jsonOk(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof AdminAccessError) return jsonAdminError(error);
    if (error instanceof CreatorRiskError) return jsonError(error.message, error.status);
    if (error instanceof ZodError || error instanceof SyntaxError) {
      return jsonError("请检查筛选条件、操作原因和确认信息。", 400);
    }
    return jsonError("激励风控暂不可用，请刷新后核对操作结果。", 500);
  }
}

export async function parseCreatorRiskBody(request: Request): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new SyntaxError();
  }
  return request.json();
}
