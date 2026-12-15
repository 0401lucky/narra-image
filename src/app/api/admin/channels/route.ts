import { db } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { getChannelsForAdmin } from "@/lib/providers/built-in-provider";
import { encryptProviderSecret } from "@/lib/providers/provider-secret";
import { requireAdminRecord } from "@/lib/server/current-user";
import {
  jsonAdminError,
  jsonOk,
  parseJsonBody,
} from "@/lib/server/http";
import { channelCreateSchema } from "@/lib/validators";

/**
 * GET /api/admin/channels — list all channels for admin
 */
export async function GET() {
  try {
    await requireAdminRecord("owner");
    return jsonOk({ channels: await getChannelsForAdmin() });
  } catch (error) {
    return jsonAdminError(error, 403);
  }
}

/**
 * POST /api/admin/channels — create a new channel
 */
export async function POST(request: Request) {
  try {
    await requireAdminRecord("owner");
    const body = channelCreateSchema.parse(await parseJsonBody(request));
    const env = getEnv();

    await db.providerChannel.create({
      data: {
        apiKeyEncrypted: await encryptProviderSecret(body.apiKey, env.AUTH_SECRET),
        baseUrl: body.baseUrl,
        creditCost: body.creditCost,
        gifModels: body.gifModels,
        gifFrameCount: body.gifFrameCount,
        gifFrameCreditCost: body.gifFrameCreditCost,
        defaultModel: body.defaultModel,
        isActive: body.isActive,
        models: body.models,
        name: body.name,
        slug: body.slug,
        sortOrder: body.sortOrder,
        videoCreditCost: body.videoCreditCost,
      },
    });

    return jsonOk({ channels: await getChannelsForAdmin() });
  } catch (error) {
    return jsonAdminError(error);
  }
}
