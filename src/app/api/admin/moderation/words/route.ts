import { getSensitiveWordsSnapshot } from "@/lib/moderation/sensitive-words";
import { requireAdminRecord } from "@/lib/server/current-user";
import { jsonAdminError, jsonOk } from "@/lib/server/http";

export async function GET() {
  try {
    await requireAdminRecord("moderation.read");
    return jsonOk({ categories: getSensitiveWordsSnapshot() });
  } catch (error) {
    return jsonAdminError(error, 403);
  }
}