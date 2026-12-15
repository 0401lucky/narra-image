import { formatCompletedImageGeneration } from "@/lib/external-api/images";
import {
  isImageJsonKeepAliveRequest,
  openAiError,
  openAiImageJsonResponse,
  unixSeconds,
} from "@/lib/external-api/http";
import {
  isGatewayEnabled,
  runExternalGenerationViaGateway,
} from "@/lib/generation/gateway-client";
import { runExternalGeneration } from "@/lib/generation/external-api";
import { checkGenerationInput } from "@/lib/moderation/check";
import { requireApiUser } from "@/lib/server/api-auth";
import { parseExternalImagesJson } from "@/lib/external-api/images-json";
import { externalImageGenerationSchema } from "@/lib/validators";

export async function POST(request: Request) {
  try {
    const auth = await requireApiUser(request);
    const body = externalImageGenerationSchema.parse(await parseExternalImagesJson(request));

    // 内容审核：敏感词 / AI 命中则阻断（与 WEB 相同策略，防绕过）
    const moderation = await checkGenerationInput({
      negativePrompt: body.negativePrompt,
      prompt: body.prompt,
      userId: auth.user.id,
    });
    if (!moderation.allowed) {
      return openAiError(new Error(moderation.message));
    }

    const { responseFormat, ...params } = body;
    const input = { ...params, generationType: "text_to_image" as const };

    if (isGatewayEnabled()) {
      const gatewayResponse = await runExternalGenerationViaGateway({
        apiKeyId: auth.apiKey.id,
        input,
        signal: request.signal,
        user: auth.user,
        endpoint: "images.generations",
        responseFormat,
      });
      if (isImageJsonKeepAliveRequest(request)) {
        return openAiImageJsonResponse(request, async () => gatewayResponse.json());
      }
      return gatewayResponse;
    }

    return await openAiImageJsonResponse(request, async () => {
      const job = await runExternalGeneration({
        apiKeyId: auth.apiKey.id,
        input,
        signal: request.signal,
        user: auth.user,
      });
      const data = await formatCompletedImageGeneration(job.id, job.images, responseFormat);

      return {
        created: unixSeconds(job.createdAt),
        data,
        generation_id: job.id,
      };
    });
  } catch (error) {
    return openAiError(error);
  }
}
