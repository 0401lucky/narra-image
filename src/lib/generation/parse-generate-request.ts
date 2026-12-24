import { readCanvasJson } from "@/lib/canvas/body-limit";
import { CANVAS_LIMITS, CANVAS_RUN_OPT_IN_HEADER, CANVAS_RUN_OPT_IN_VALUE, CanvasContractError } from "@/lib/canvas/contracts";
import { canvasGenerateRequestSchema, generateSchema, studioGifQuoteSchema } from "@/lib/validators";

function toNullableString(value: FormDataEntryValue | null) {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function toBoolean(value: FormDataEntryValue | null) {
  return value === "true";
}

function toNullableNumber(value: FormDataEntryValue | null) {
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function firstString(...values: Array<FormDataEntryValue | null>) {
  for (const value of values) {
    const normalized = toNullableString(value);
    if (normalized) return normalized;
  }

  return null;
}

function getReferenceImages(formData: FormData) {
  const entries = [
    ...formData.getAll("referenceImages"),
    ...formData.getAll("images"),
    ...formData.getAll("image"),
  ];

  return entries.filter((entry): entry is File => entry instanceof File && entry.size > 0);
}

function getReferenceImageUrls(formData: FormData): string[] {
  return formData
    .getAll("referenceImageUrls")
    .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
}

type ReferenceKind = "file" | "url";

// Old clients have always submitted files first. Only opt in to a different
// ordering when there is a complete permutation of the supplied inputs.
function readReferenceOrder(data: FormData, files: number, urls: number): ReferenceKind[] | undefined {
  if (!data.has("referenceOrder")) return undefined;
  const raw = data.get("referenceOrder");
  if (typeof raw === "string" && raw.length < 90 && data.getAll("referenceOrder").length === 1) {
    const kinds = raw.split(",");
    if (kinds.length === files + urls && kinds.every((kind): kind is ReferenceKind => kind === "file" || kind === "url")
      && kinds.filter((kind) => kind === "file").length === files) {
      return kinds.some((kind, i) => kind !== (i < files ? "file" : "url")) ? kinds : undefined;
    }
  }
  throw new Error("参考图顺序与所选图片不一致，请调整后重试");
}

export function orderedReferenceUrls(uploaded: string[], fromLibrary: string[], order?: ReferenceKind[]) {
  if (!order) return [...uploaded, ...fromLibrary];
  let fileAt = 0, urlAt = 0;
  return order.map((kind) => kind === "file" ? uploaded[fileAt++] : fromLibrary[urlAt++]);
}

export async function parseGenerateRequest(request: Request | FormData) {
  const parseFormData = (formData: FormData) => {
    if (formData.has("canvasRun")) throw new CanvasContractError("CANVAS_RUN_OPT_IN_REQUIRED");
    const images = getReferenceImages(formData);
    const imageUrls = getReferenceImageUrls(formData);

    if (images.length === 0 && imageUrls.length === 0) {
      throw new Error("请先上传参考图");
    }

    if (images.length + imageUrls.length > 16) {
      throw new Error("参考图最多支持 16 张");
    }

    if (images.some((image) => !image.type.startsWith("image/"))) {
      throw new Error("参考图必须是图片文件");
    }

    const providerMode = toNullableString(formData.get("providerMode")) || "built_in";
    const customApiKey = toNullableString(formData.get("customApiKey"));
    const customModels = (() => {
      const raw = toNullableString(formData.get("customModels"));
      if (!raw) return [] as string[];
      try {
        const parsed = JSON.parse(raw) as unknown;
        return Array.isArray(parsed)
          ? parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
          : [];
      } catch {
        return [] as string[];
      }
    })();

    const body = generateSchema.parse({
      count: toNullableNumber(formData.get("count")) ?? 1,
      customProvider:
        providerMode === "custom" && customApiKey
          ? {
              apiKey: customApiKey,
              baseUrl: toNullableString(formData.get("customBaseUrl")),
              label: toNullableString(formData.get("customLabel")) || "我的渠道",
              model: toNullableString(formData.get("customModel")) || toNullableString(formData.get("model")),
              models: customModels,
              remember: toBoolean(formData.get("rememberProvider")),
            }
          : null,
      generationType: toNullableString(formData.get("generationType")) || "image_to_image",
      durationSeconds: toNullableNumber(formData.get("durationSeconds")),
      aspectRatio: toNullableString(formData.get("aspectRatio")),
      model: toNullableString(formData.get("model")),
      negativePrompt: null,
      outputCompression: toNullableNumber(formData.get("outputCompression"))
        ?? toNullableNumber(formData.get("output_compression")),
      outputFormat: firstString(formData.get("outputFormat"), formData.get("output_format")) || "png",
      prompt: toNullableString(formData.get("prompt")),
      providerMode,
      quality: toNullableString(formData.get("quality")) || "auto",
      moderation: toNullableString(formData.get("moderation")) || "auto",
      seed: null,
      size: toNullableString(formData.get("size")) || "auto",
    });

    if (body.outputFormat === "gif" && body.generationType !== "image_to_image") {
      throw new Error("带参考图的 GIF 请求需要选择图生图");
    }
    const gifQuote = body.outputFormat === "gif" ? studioGifQuoteSchema.parse({
      channelId: toNullableString(formData.get("channelId")),
      gifQuotedCredits: toNullableNumber(formData.get("gifQuotedCredits")),
      gifQuotedFrameCount: toNullableNumber(formData.get("gifQuotedFrameCount")),
      gifFrameDurationMs: formData.has("gifFrameDurationMs")
        ? toNullableNumber(formData.get("gifFrameDurationMs")) : undefined,
      gifRequestId: toNullableString(formData.get("gifRequestId")),
    }) : null;
    return {
      ...body,
      gifQuote,
      canvasRun: null,
      channelId: gifQuote?.channelId ?? toNullableString(formData.get("channelId")) ?? undefined,
      conversationId: toNullableString(formData.get("conversationId")) || undefined,
      count: body.count,
      image: images[0] ?? null,
      imageUrls,
      referenceOrder: readReferenceOrder(formData, images.length, imageUrls.length),
      images,
      replaceGenerationId: toNullableString(formData.get("replaceGenerationId")) || undefined,
      turnstileToken: toNullableString(formData.get("turnstileToken")) || undefined,
    };
  };

  if (request instanceof FormData) {
    return parseFormData(request);
  }

  const canvasHeader = request.headers.get(CANVAS_RUN_OPT_IN_HEADER);
  if (canvasHeader !== null) {
    if (canvasHeader !== CANVAS_RUN_OPT_IN_VALUE) throw new CanvasContractError("CANVAS_INVALID_INPUT");
    // Keep the legacy parser free of auth/database dependencies unless this
    // explicitly selected bounded transport is being parsed.
    const { parseCanvasInput } = await import("@/lib/canvas/http");
    const input = parseCanvasInput(canvasGenerateRequestSchema, await readCanvasJson(request, CANVAS_LIMITS.runBodyBytes));
    const body = generateSchema.parse({
      ...input.canvasRun.parameters,
      prompt: input.canvasRun.input.prompt.text,
      customProvider: input.canvasRun.parameters.providerMode === "custom" ? input.customProvider : null,
    });
    return {
      ...body,
      canvasRun: input.canvasRun,
      gifQuote: null,
      channelId: input.canvasRun.parameters.channelId ?? undefined,
      conversationId: undefined,
      image: null,
      images: [] as File[],
      imageUrls: [] as string[],
      referenceOrder: undefined,
      replaceGenerationId: undefined,
      turnstileToken: input.turnstileToken,
    };
  }

  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";

  if (contentType.includes("multipart/form-data")) {
    return parseFormData(await request.formData());
  }

  const json = await request.json() as Record<string, unknown>;
  if (json && typeof json === "object" && Object.hasOwn(json, "canvasRun")) throw new CanvasContractError("CANVAS_RUN_OPT_IN_REQUIRED");
  const body = generateSchema.parse({
    ...json,
    outputCompression: json.outputCompression ?? json.output_compression,
    outputFormat: json.outputFormat ?? json.output_format,
  });

  if (body.outputFormat === "gif" && body.generationType !== "text_to_image") {
    throw new Error("GIF 图生图需要提交参考图");
  }
  const gifQuote = body.outputFormat === "gif" ? studioGifQuoteSchema.parse(json) : null;
  return {
    ...body,
    gifQuote,
    canvasRun: null,
    channelId: gifQuote?.channelId ?? json.channelId as string | undefined,
    conversationId: typeof json.conversationId === "string" ? json.conversationId : undefined,
    image: null,
    imageUrls: [] as string[],
    referenceOrder: undefined,
    images: [],
    replaceGenerationId:
      typeof json.replaceGenerationId === "string" && json.replaceGenerationId.trim()
        ? json.replaceGenerationId.trim()
        : undefined,
    turnstileToken:
      typeof json.turnstileToken === "string" && json.turnstileToken.trim()
        ? json.turnstileToken.trim()
        : undefined,
  };
}
