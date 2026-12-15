import { getCurrentUserRecord } from "@/lib/server/current-user";
import { getErrorMessage } from "@/lib/server/http";
import { fetchPublicHttpUrl } from "@/lib/server/safe-remote-url";
import { MAX_IMAGE_BYTES } from "@/lib/storage/image-contract";

const PROXY_FETCH_TIMEOUT_MS = 15_000;
const PROXY_IMAGE_MAX_BYTES = 20 * 1024 * 1024;

type SupportedImage = {
  extension: "gif" | "jpg" | "png" | "webp";
  mediaType: "image/gif" | "image/jpeg" | "image/png" | "image/webp";
};

function proxyByteLimit(contentType: string | null) {
  return contentType?.split(";")[0].trim().toLowerCase() === "image/gif" ? MAX_IMAGE_BYTES : PROXY_IMAGE_MAX_BYTES;
}

async function readBodyWithLimit(body: ReadableStream<Uint8Array>, limit: number) {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  // Only a declared GIF with a matching signature may use the higher limit.
  // The first six bytes can arrive across multiple chunks.
  const signature = new Uint8Array(6);
  let maxBytes = limit;
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }

    if (value.byteLength === 0) continue;
    if (maxBytes > PROXY_IMAGE_MAX_BYTES && total < signature.length) {
      signature.set(value.subarray(0, signature.length - total), total);
      if (total + value.byteLength >= signature.length && detectImage(signature)?.mediaType !== "image/gif") {
        maxBytes = PROXY_IMAGE_MAX_BYTES;
      }
    }
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }

  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

function detectImage(bytes: Uint8Array): SupportedImage | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return { extension: "png", mediaType: "image/png" };
  }

  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { extension: "jpg", mediaType: "image/jpeg" };
  }

  const signature = new TextDecoder("ascii").decode(bytes.subarray(0, 12));
  if (signature.startsWith("GIF87a") || signature.startsWith("GIF89a")) {
    return { extension: "gif", mediaType: "image/gif" };
  }
  if (bytes.length >= 12 && signature.startsWith("RIFF") && signature.slice(8, 12) === "WEBP") {
    return { extension: "webp", mediaType: "image/webp" };
  }

  return null;
}

/**
 * GET /api/proxy-image?url=...
 * Server-side proxy to fetch images from external storage (S3/R2)
 * avoiding CORS restrictions when the client needs to read image data.
 */
export async function GET(request: Request) {
  try {
    const user = await getCurrentUserRecord();
    if (!user) {
      return new Response("请先登录", { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const imageUrl = searchParams.get("url");

    if (!imageUrl) {
      return new Response("Missing url parameter", { status: 400 });
    }

    let managedResponse: Response | null = null;
    const { resolveManagedImageUrl, readManagedImage } = await import("@/lib/storage/managed-image-storage");
    const managed = await resolveManagedImageUrl(imageUrl);
    if (managed && BigInt(managed.asset.byteLength) > BigInt(proxyByteLimit(managed.asset.mimeType))) {
      return new Response("Image is too large", { status: 413 });
    }
    if (managed) managedResponse = new Response(new Uint8Array(await readManagedImage(managed, AbortSignal.timeout(PROXY_FETCH_TIMEOUT_MS))), {
      headers: { "Content-Type": managed.asset.mimeType, "Content-Length": managed.asset.byteLength },
    });
    const upstream = managedResponse ?? await fetchPublicHttpUrl(imageUrl, { signal: AbortSignal.timeout(PROXY_FETCH_TIMEOUT_MS) });

    if (!upstream.ok || !upstream.body) {
      return new Response("Failed to fetch image", { status: upstream.status });
    }

    const contentLength = Number(upstream.headers.get("content-length") || "0");
    const limit = proxyByteLimit(upstream.headers.get("content-type"));
    if (contentLength > limit) {
      await upstream.body.cancel();
      return new Response("Image is too large", { status: 413 });
    }

    const imageBytes = await readBodyWithLimit(upstream.body, limit);
    if (!imageBytes) {
      return new Response("Image is too large", { status: 413 });
    }

    const image = detectImage(imageBytes);
    if (!image) {
      return new Response("Unsupported image content", { status: 415 });
    }

    const headers: Record<string, string> = {
      "Content-Type": image.mediaType,
      "Content-Disposition": `attachment; filename="image.${image.extension}"`,
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=86400, immutable",
      "Content-Length": String(imageBytes.byteLength),
    };

    return new Response(imageBytes, { headers });
  } catch (error) {
    return new Response(getErrorMessage(error), { status: 403 });
  }
}
