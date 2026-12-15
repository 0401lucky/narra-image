import "server-only";

import { ApiImageResponseError } from "@/lib/api-errors";
import type { ImageAvailabilitySource } from "@/lib/storage/image-availability";
import { ImageStorageError } from "@/lib/storage/image-contract";
import { presentGenerationImage } from "@/lib/storage/image-presentation";

const MAX_B64_RESPONSE_IMAGE_BYTES = 25 * 1024 * 1024;

type ExternalImageResponseFormat = "url" | "b64_json";

type GeneratedImageForResponse = ImageAvailabilitySource & {
  height: number | null;
  mediaStorage?: string | null;
  storageKey?: string | null;
  url: string;
  width: number | null;
};

function readDataUrlBase64(url: string) {
  const match = url.match(/^data:([^;,]+)?(;base64)?,(.*)$/i);
  if (!match) return null;

  const isBase64 = Boolean(match[2]);
  const payload = match[3] ?? "";
  const bytes = isBase64 ? Buffer.from(payload, "base64") : Buffer.from(decodeURIComponent(payload), "utf8");
  if (bytes.byteLength > MAX_B64_RESPONSE_IMAGE_BYTES) throw new Error("生成图片超过 b64_json 响应大小限制");
  return bytes.toString("base64");
}

async function imageUrlToBase64(image: GeneratedImageForResponse) {
  const { url } = image;
  if (image.mediaAssetId) {
    const [{ ImageRepository }, { readManagedImage }] = await Promise.all([
      import("@/lib/storage/image-repository"), import("@/lib/storage/managed-image-storage"),
    ]);
    const managed = await new ImageRepository().getByAssetId(image.mediaAssetId);
    if (!managed) throw new ImageStorageError("IMAGE_UNAVAILABLE");
    if (BigInt(managed.asset.byteLength) > BigInt(MAX_B64_RESPONSE_IMAGE_BYTES)) throw new Error("生成图片超过 b64_json 响应大小限制");
    return (await readManagedImage(managed)).toString("base64");
  }
  if (image.mediaStorage === "IMGBED") {
    const { readDirectImgBedImage } = await import("@/lib/storage/managed-image-storage");
    return (await readDirectImgBedImage(url, image.storageKey, MAX_B64_RESPONSE_IMAGE_BYTES)).toString("base64");
  }
  const dataUrlBase64 = readDataUrlBase64(url);
  if (dataUrlBase64) return dataUrlBase64;

  const { resolveManagedImageUrl, readManagedImage } = await import("@/lib/storage/managed-image-storage");
  const managed = await resolveManagedImageUrl(url);
  if (managed) {
    if (BigInt(managed.asset.byteLength) > BigInt(MAX_B64_RESPONSE_IMAGE_BYTES)) throw new Error("生成图片超过 b64_json 响应大小限制");
    return (await readManagedImage(managed)).toString("base64");
  }

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`读取生成图片失败，无法返回 b64_json（HTTP ${response.status}）`);
  }

  const contentLength = Number(response.headers.get("content-length") ?? 0);
  if (contentLength > MAX_B64_RESPONSE_IMAGE_BYTES) {
    throw new Error("生成图片超过 b64_json 响应大小限制");
  }

  if (!response.body) throw new Error("生成图片响应为空");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_B64_RESPONSE_IMAGE_BYTES) {
        await reader.cancel();
        throw new Error("生成图片超过 b64_json 响应大小限制");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, received).toString("base64");
}

export async function formatImageGenerationData(
  images: GeneratedImageForResponse[],
  responseFormat: ExternalImageResponseFormat,
) {
  const presentations = images.map((image) => presentGenerationImage(image));
  if (presentations.some((image) => image.availability !== "available" || !image.url)) throw new ImageStorageError("IMAGE_UNAVAILABLE");
  if (responseFormat === "url") {
    return images.map((image, index) => ({
      height: image.height,
      url: presentations[index].url,
      width: image.width,
    }));
  }

  return Promise.all(
    images.map(async (image, index) => ({
      b64_json: await imageUrlToBase64(image),
      height: image.height,
      url: presentations[index].url,
      width: image.width,
    })),
  );
}

export async function formatCompletedImageGeneration(
  jobId: string, images: GeneratedImageForResponse[], responseFormat: ExternalImageResponseFormat,
) {
  try {
    return await formatImageGenerationData(images, responseFormat);
  } catch (error) {
    if (images.some((image) => {
      const presentation = presentGenerationImage(image);
      return presentation.availability !== "available" || !presentation.url;
    })) throw new ApiImageResponseError(jobId, "IMAGE_UNAVAILABLE");
    if (responseFormat === "b64_json") throw new ApiImageResponseError(jobId, "GENERATION_IMAGE_B64_FAILED");
    throw error;
  }
}
