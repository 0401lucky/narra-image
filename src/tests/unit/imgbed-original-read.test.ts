// @vitest-environment node

import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), fetch: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { $queryRaw: mocks.query } }));
vi.mock("@/lib/server/safe-remote-url", () => ({ fetchPublicHttpUrl: mocks.fetch }));

import { formatImageGenerationData } from "@/lib/external-api/images";
import { GET, HEAD } from "@/app/media/images/[token]/route";
import { imageLocationSchema, imageObjectSchema, managedImageSchema } from "@/lib/storage/image-contract";
import { readDirectImgBedImage, readManagedImage } from "@/lib/storage/managed-image-storage";
import { canvasJpeg, canvasPng, canvasWebp } from "./helpers/canvas-api-fixtures";

const origin = "https://imgbed.example.invalid";
const token = "a".repeat(64);
const originalAlias = "https://app.example.invalid/media/images/" + token;
const context = { params: Promise.resolve({ token }) };
const png = canvasPng();
// Two one-pixel frames encoded by image/gif.EncodeAll.
const gif = Buffer.from("R0lGODlhAQABAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAAQABAIAAAAD///8CAkQBACH5BAAKAAAALAAAAAABAAEAgAAAAP///wICTAEAOw==", "base64");

function promoted(bytes = png, mimeType = "image/png", ext = "png") {
  const assetId = "11111111-1111-4111-8111-111111111111";
  const objectId = "22222222-2222-4222-8222-222222222222";
  const createdAt = "2026-12-14T00:00:00.000Z";
  const locationId = "imgbed-v1:" + createHash("sha256").update(origin).digest("hex");
  const physicalNamespace = "imgbed:" + origin;
  const common = { createdAt, updatedAt: createdAt, deletedAt: null, byteLength: String(bytes.length), mimeType, sha256: createHash("sha256").update(bytes).digest("hex") };
  return {
    asset: { ...common, id: assetId, ownerId: "owner", purpose: "GENERATED", originId: "original-generation", publicToken: token,
      state: "AVAILABLE", activeObjectId: objectId, detachedAt: null, deleteReason: null },
    object: { ...common, id: objectId, assetId, provenance: "IMGBED", locationId, physicalNamespace,
      key: "narra/generated/" + "f".repeat(64) + "." + ext, state: "READY", putOutcome: "CONFIRMED",
      reservationId: null, slot: null, writeToken: null, writeExpiresAt: null, versionId: null,
      accounted: false, needsReconciliation: false, sourceObservationId: null, reconciliationObservationId: null,
      deleteToken: null, deleteExpiresAt: null, deleteOutcome: "NOT_STARTED", deleteAttempts: 0, nextDeleteAt: null, lastErrorCode: null },
    location: { id: locationId, provider: "IMGBED", physicalNamespace, createdAt, publicBaseUrl: origin, volumeId: null, endpoint: null, region: null, bucket: null },
  };
}

function useDescriptor(image: ReturnType<typeof promoted>) {
  mocks.query.mockImplementation(async (query: { text: string }) => [{
    result: query.text.includes("image_begin_read(") ? { image, readExpiresAt: new Date(Date.now() + 45_000).toISOString() } : image,
  }]);
}

beforeEach(() => {
  vi.resetAllMocks();
  useDescriptor(promoted());
});

describe("ImgBed verified fallback reader", () => {
  it.each([
    ["image/png", "png", png], ["image/jpeg", "jpg", canvasJpeg], ["image/webp", "webp", canvasWebp], ["image/gif", "gif", gif],
  ] as const)("serves old aliases and buffered consumers with the complete original (%s), without credentials", async (mime, ext, bytes) => {
    const image = promoted(bytes, mime, ext);
    useDescriptor(image);
    mocks.fetch.mockImplementation(async () => new Response(new Uint8Array(bytes), { headers: { "Content-Type": mime, "Content-Length": String(bytes.length) } }));
    expect(await readManagedImage(managedImageSchema.parse(image))).toEqual(bytes);
    const result = await GET(new Request(originalAlias), context);
    expect(result.status).toBe(200);
    expect(result.headers.get("content-type")).toBe(mime);
    expect(Buffer.from(await result.arrayBuffer())).toEqual(bytes);
    expect((await HEAD(new Request(originalAlias), context)).status).toBe(200);
    const cached = new Request(originalAlias, { headers: { "If-None-Match": '"' + image.asset.sha256 + '"' } });
    expect((await GET(cached, context)).status).toBe(304);
    expect(mocks.fetch).toHaveBeenCalledTimes(4);
    for (const [url, init] of mocks.fetch.mock.calls) {
      expect(url).toBe(origin + "/file/" + image.object.key);
      expect(init.headers).toEqual({ Accept: mime, "Accept-Encoding": "identity", "Cache-Control": "no-cache" });
      expect(init.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it("matches a direct GIF to its canonical random key and MIME, rejecting changed promoted bytes", async () => {
    const descriptor = promoted(gif, "image/gif", "gif");
    const { key } = descriptor.object;
    const url = origin + "/file/" + key;
    const original = () => new Response(new Uint8Array(gif), { headers: { "Content-Type": "image/gif" } });
    mocks.fetch.mockResolvedValueOnce(original());
    expect(await readDirectImgBedImage(url, key, gif.length)).toEqual(gif);
    expect(mocks.fetch).toHaveBeenCalledWith(url, expect.objectContaining({
      headers: { Accept: "image/gif", "Accept-Encoding": "identity", "Cache-Control": "no-cache" },
    }));
    await expect(readDirectImgBedImage(url, key + "\n", gif.length)).rejects.toMatchObject({ code: "IMAGE_UNAVAILABLE" });
    expect(mocks.fetch).toHaveBeenCalledOnce();
    mocks.fetch.mockResolvedValueOnce(original());
    await expect(readDirectImgBedImage(url, key, gif.length - 1)).rejects.toMatchObject({ code: "IMAGE_STORAGE_UNAVAILABLE" });
    mocks.fetch.mockResolvedValueOnce(new Response(new Uint8Array(gif), { headers: { "Content-Type": "image/webp" } }));
    await expect(readDirectImgBedImage(url, key, gif.length)).rejects.toMatchObject({ code: "IMAGE_STORAGE_UNAVAILABLE" });
    const changed = Uint8Array.from(gif);
    changed[44] ^= 1;
    mocks.fetch.mockResolvedValueOnce(new Response(changed, { headers: { "Content-Type": "image/gif" } }));
    useDescriptor(descriptor);
    expect((await GET(new Request(originalAlias), context)).status).toBe(503);
    expect(managedImageSchema.safeParse(promoted(gif, "image/gif", "webp")).success).toBe(false);
  });

  it("bounds direct b64_json reads without falling through to the legacy public fetch", async () => {
    const key = promoted().object.key;
    const url = origin + "/file/" + key;
    const row = { url, mediaStorage: "IMGBED", storageKey: key, width: null, height: null };
    mocks.fetch.mockResolvedValueOnce(new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png" } }));
    expect(await formatImageGenerationData([row], "b64_json")).toEqual([{ url, b64_json: png.toString("base64"), width: null, height: null }]);
    expect(mocks.query).not.toHaveBeenCalled();
    for (const invalid of [{ storageKey: null }, { url: url + "?variant" }, { url: url.replace("https:", "http:") }]) {
      await expect(formatImageGenerationData([{ ...row, ...invalid }], "b64_json")).rejects.toMatchObject({ code: "IMAGE_UNAVAILABLE" });
    }
    expect(mocks.fetch).toHaveBeenCalledOnce();
    const invalidHeaders: Record<string, string>[] = [
      { "Content-Length": String(26 * 1024 * 1024) }, { "Content-Length": "2" }, { ETag: '"exp-tomorrow"' }, { "Content-Type": "image/jpeg" },
    ];
    for (const headers of invalidHeaders) {
      mocks.fetch.mockResolvedValueOnce(new Response(new Uint8Array(png), { headers: { "Content-Type": "image/png", ...headers } }));
      await expect(formatImageGenerationData([row], "b64_json")).rejects.toMatchObject({ code: "IMAGE_STORAGE_UNAVAILABLE" });
    }
  });

  it("accepts the promoted descriptor for reading only, with canonical origin, namespace and fingerprint", () => {
    const row = promoted();
    expect(managedImageSchema.safeParse(row).success).toBe(true);
    expect(imageObjectSchema.safeParse(row.object).success).toBe(false);
    expect(imageLocationSchema.safeParse(row.location).success).toBe(false);
    for (const changes of [{ physicalNamespace: "unknown" }, { key: row.object.key + "/extra" }, { key: row.object.key.replace(".png", ".jpg") },
      { accounted: true }, { needsReconciliation: true }, { state: "DELETING" }, { deleteAttempts: 1 }, { sha256: "b".repeat(64) }]) {
      expect(managedImageSchema.safeParse({ ...row, object: { ...row.object, ...changes } }).success).toBe(false);
    }
    for (const publicBaseUrl of [origin + "/", "https://changed.example.invalid", "http://imgbed.example.invalid"]) {
      expect(managedImageSchema.safeParse({ ...row, location: { ...row.location, publicBaseUrl } }).success).toBe(false);
    }
  });

  it("fails closed on malformed descriptors before network access", async () => {
    const image = promoted();
    image.object.key += "?unexpected";
    useDescriptor(image);
    expect((await GET(new Request(originalAlias), context)).status).toBe(503);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("rejects partial bodies, MIME/size/hash mismatch, redirects and encoded variants before returning any bytes", async () => {
    const changed = Buffer.from(png); changed[changed.length - 1] ^= 1;
    for (const [body, status, headers] of [
      [png.subarray(0, -1), 200, {}], [Buffer.concat([png, png]), 200, {}], [changed, 200, {}],
      [png, 200, { "Content-Type": "image/jpeg" }], [png, 200, { "Content-Length": "1" }],
      [png, 200, { "Content-Range": "bytes 0-2/10" }], [png, 200, { "Content-Encoding": "gzip" }],
      [png, 206, {}], [png, 302, {}],
    ] as const) {
      mocks.fetch.mockResolvedValueOnce(new Response(new Uint8Array(body), { status, headers: { "Content-Type": "image/png", ...headers } }));
      const result = await GET(new Request(originalAlias), context);
      expect(result.status).toBe(503);
      expect(result.body).toBeNull();
    }
    mocks.fetch.mockResolvedValueOnce(new Response(changed, { headers: { "Content-Type": "image/png" } }));
    expect((await HEAD(new Request(originalAlias), context)).status).toBe(503);
  });

  it("cancels a stalled original download with its reader lease", async () => {
    const controller = new AbortController();
    const cancel = vi.fn();
    mocks.fetch.mockResolvedValueOnce(new Response(new ReadableStream({ cancel }), { headers: { "Content-Type": "image/png" } }));
    const result = readManagedImage(managedImageSchema.parse(promoted()), controller.signal);
    const assertion = expect(result).rejects.toMatchObject({ code: "IMAGE_STORAGE_UNAVAILABLE" });
    await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalledOnce());
    controller.abort();
    await assertion;
    expect(cancel).toHaveBeenCalledOnce();
  });
});
