import { getAdminShellSummary } from "@/lib/server/admin-overview";
import { requireAdminRecord } from "@/lib/server/current-user";
import { jsonAdminError, jsonOk } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const admin = await requireAdminRecord();
    const summary = await getAdminShellSummary(admin);
    return jsonOk({ summary });
  } catch (error) {
    return jsonAdminError(error, 403);
  }
}
