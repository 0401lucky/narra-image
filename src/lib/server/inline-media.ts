import "server-only";

import { Prisma } from "@prisma/client";
import sharp from "sharp";

import { db } from "@/lib/db";
import { getCurrentSession } from "@/lib/server/current-user";
import { inlineMediaVersion } from "@/lib/server/featured-media";
import { MAX_IMAGE_BYTES } from "@/lib/storage/image-contract";
import { detectManagedImageMime } from "@/lib/storage/managed-image-storage";
import {
  featuredAvatarQuerySchema,
  featuredImageQuerySchema,
  featuredMediaIdSchema,
  selfAvatarQuerySchema,
} from "@/lib/validators";

export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const AVATAR_WIDTH = 96;
const MAX_PIXELS = 64_000_000;
const MAX_QUEUE = 48;

type Resource = { kind: "self" } | { kind: "avatar" | "image"; id: string };
type Encoded = { bytes: Buffer; mime: string };

// Cache only small display derivatives (at most 64 × 256 KiB), never originals,
// account records or access decisions. A cache hit still has to pass the SQL gate.
const thumbnails = new Map<string, Encoded>();

// Bound the number of full database values and libvips jobs in memory together.
let active = 0;
const queue: Array<() => void> = [];

function unavailable(status = 404) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

async function workSource(resource: Exclude<Resource, { kind: "self" }>, video: boolean) {
  if (resource.kind === "image") {
    // Match canViewWorkDetail: FEATURED or the authenticated, unbanned owner.
    // A managed row's URL is provenance, not a shortcut around reader leases or GC.
    const session = await getCurrentSession();
    const owner = session ? Prisma.sql`OR EXISTS (
      SELECT 1 FROM "GenerationJob" j JOIN "User" u ON u.id = j."userId"
      WHERE j.id = w."jobId" AND u.id = ${session.userId} AND u."bannedAt" IS NULL
    )` : Prisma.empty;
    return Prisma.sql`SELECT w.url AS payload FROM "GenerationImage" w
      WHERE w.id = ${resource.id} AND w."mediaAssetId" IS NULL
        AND (w."mediaStorage" IS NULL OR w."mediaStorage" = 'B64')
        AND (w."showcaseStatus" = 'FEATURED' ${owner})`;
  }
  // The public identifier is a featured work, not a user ID.
  const table = video ? Prisma.sql`"GeneratedVideo"` : Prisma.sql`"GenerationImage"`;
  return Prisma.sql`SELECT u."avatarUrl" AS payload FROM ${table} w
    JOIN "GenerationJob" j ON j.id = w."jobId"
    JOIN "User" u ON u.id = j."userId"
    WHERE w.id = ${resource.id} AND w."showcaseStatus" = 'FEATURED' AND w."featuredAt" IS NOT NULL`;
}

function decode(raw: string, limit: number): Encoded | null {
  const input = raw.trim();
  const prefix = /^data:(image\/(?:png|jpe?g|webp|gif|avif));base64,/i.exec(input.slice(0, 64));
  if (!prefix) return null;
  const encoded = input.slice(prefix[0].length);
  if (encoded.length > Math.ceil(limit / 3) * 4 || encoded.length % 4 === 1 ||
    /[^A-Za-z0-9+/=]/.test(encoded)) return null;
  const padding = encoded.indexOf("=");
  if (padding >= 0 && (encoded.length % 4 !== 0 || !/^={1,2}$/.test(encoded.slice(padding)))) return null;
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length > limit) return null;
  const mime = detectManagedImageMime(bytes);
  return mime === prefix[1].toLowerCase().replace("image/jpg", "image/jpeg") ? { bytes, mime } : null;
}

async function thumbnail(original: Encoded, width: number): Promise<Encoded> {
  // Read all animation pages under a combined pixel limit, not just frame one.
  const image = sharp(original.bytes, { animated: true, limitInputPixels: MAX_PIXELS });
  const bytes = await image
    .autoOrient()
    .resize({ width, height: width, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 78 })
    .timeout({ seconds: 5 })
    .toBuffer();
  return { bytes, mime: "image/webp" };
}

async function serve(request: Request, resource: Resource) {
  const search = new URL(request.url).searchParams;
  const params = Object.fromEntries(search);
  if (search.size !== Object.keys(params).length) return unavailable();
  const schema = resource.kind === "image" ? featuredImageQuerySchema
    : resource.kind === "avatar" ? featuredAvatarQuerySchema : selfAvatarQuerySchema;
  const query = schema.safeParse(params);
  if (!query.success) return unavailable();
  const { v, thumb, video }: { v: string; thumb?: number; video?: string } = query.data;
  const width = resource.kind === "image" ? thumb : AVATAR_WIDTH;
  const limit = resource.kind === "image" ? MAX_IMAGE_BYTES : MAX_AVATAR_BYTES;
  let source: Prisma.Sql;
  if (resource.kind === "self") {
    const session = await getCurrentSession();
    if (!session) return unavailable(401);
    source = Prisma.sql`SELECT "avatarUrl" AS payload FROM "User"
      WHERE id = ${session.userId} AND "bannedAt" IS NULL`;
  } else {
    if (!featuredMediaIdSchema.safeParse(resource.id).success) return unavailable();
    source = await workSource(resource, video === "1");
  }

  const etag = `W/"${v}-${width ?? "original"}-v1"`;
  const revalidate = request.headers.get("if-none-match") === etag;
  const cached = width ? thumbnails.get(etag) : null;
  // In a single snapshot require the current version AND visibility. Do not
  // transfer the original across the DB boundary for warm or conditional reads.
  const [row] = await db.$queryRaw<{ payload: string | null }[]>(Prisma.sql`
    SELECT ${cached || revalidate ? Prisma.sql`NULL::text` : Prisma.sql`payload`} AS payload
    FROM (${source}) source
    WHERE octet_length(payload) <= ${Math.ceil(limit / 3) * 4 + 64}
      AND lower(left(ltrim(left(payload, 64), E' \\t\\r\\n'), 11)) = 'data:image/'
      AND ${inlineMediaVersion(Prisma.sql`payload`)} = ${v}
  `);
  if (!row) return unavailable();

  const headers = new Headers({
    "Cache-Control": "private, no-cache, must-revalidate",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "X-Content-Type-Options": "nosniff",
    ETag: etag,
  });
  if (resource.kind !== "avatar") headers.set("Vary", "Cookie");
  if (revalidate) return new Response(null, { status: 304, headers });

  let result = cached;
  if (!result) {
    if (!row.payload) return unavailable();
    try {
      const original = decode(row.payload, limit);
      if (!original) return unavailable();
      result = width ? await thumbnail(original, width) : original;
    } catch {
      // Never redirect an invalid data URL or expose decoder details.
      return unavailable();
    }
    if (width && result.bytes.length <= 256 * 1024) {
      if (thumbnails.size >= 64) thumbnails.delete(thumbnails.keys().next().value!);
      thumbnails.set(etag, result);
    }
  }
  headers.set("Content-Type", result.mime);
  headers.set("Content-Length", String(result.bytes.length));
  return new Response(new Uint8Array(result.bytes), { headers });
}

export async function serveInlineMedia(request: Request, resource: Resource) {
  if (queue.length >= MAX_QUEUE) return unavailable(503);
  if (active >= 2) await new Promise<void>((resolve) => queue.push(resolve));
  else active++;
  try {
    return request.signal.aborted ? unavailable(503) : await serve(request, resource);
  } catch {
    return unavailable(503);
  } finally {
    const next = queue.shift();
    if (next) next();
    else active--;
  }
}
