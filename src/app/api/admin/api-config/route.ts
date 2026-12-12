import { getApiConfig, serializeApiConfig, updateApiConfig } from "@/lib/api-config";
import { requireAdminRecord } from "@/lib/server/current-user";
import { jsonAdminError, jsonOk, parseJsonBody } from "@/lib/server/http";
import { apiConfigUpdateSchema } from "@/lib/validators";

export async function GET() {
  try {
    await requireAdminRecord("owner");
    const config = await getApiConfig();
    return jsonOk({ config: serializeApiConfig(config) });
  } catch (error) {
    return jsonAdminError(error, 403);
  }
}

export async function PATCH(request: Request) {
  try {
    await requireAdminRecord("owner");
    const body = apiConfigUpdateSchema.parse(await parseJsonBody(request));
    const config = await updateApiConfig(body);
    return jsonOk({ config: serializeApiConfig(config) });
  } catch (error) {
    return jsonAdminError(error);
  }
}
