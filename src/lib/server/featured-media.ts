import "server-only";

import { Prisma } from "@prisma/client";

export function inlineMediaVersion(column: Prisma.Sql) {
  return Prisma.sql`encode(sha256(convert_to(${column}, 'UTF8')), 'hex')`;
}

// No data URL crosses the database boundary. Hash the stored string exactly
// (including its prefix); the media reader must check both version and access.
export type MediaReference = { url: string | null } | { version: string };

export function mediaReference(column: Prisma.Sql) {
  return Prisma.sql`CASE
    WHEN lower(left(ltrim(${column}, E' \\t\\r\\n'), 5)) = 'data:'
      THEN json_build_object('version', ${inlineMediaVersion(column)})
    ELSE json_build_object('url', ${column})
  END`;
}

export function resolveMediaReference(media: MediaReference, path: string) {
  if ("version" in media) return `${path}?v=${media.version}`;
  if (!media.url) return null;
  // Keep signed URLs byte-for-byte, and support historical local paths.
  if (media.url.startsWith("/") && !media.url.startsWith("//")) return media.url;
  try {
    const { protocol } = new URL(media.url);
    return protocol === "https:" || protocol === "http:" ? media.url : null;
  } catch {
    return null;
  }
}

type MediaRow = { kind: "avatar" | "image"; id: string; media: MediaReference };
type FeaturedItem = { id: string; mediaAssetId?: string | null; job: { user: { id: string } } };

// A single bounded lookup for the visible page (not the limit+1 sentinel).
// Use public work IDs, not account IDs, in browser URLs. Reuse one avatar
// per author even if several of their works appear on the same page.
export async function getFeaturedMedia(
  reader: Pick<Prisma.TransactionClient, "$queryRaw">,
  items: readonly FeaturedItem[],
  kind: "image" | "video",
) {
  const avatars = new Map<string, string | null>();
  const images = new Map<string, string>();
  if (!items.length) return { avatars, images };

  const representatives = new Map<string, string>();
  const legacyIds: string[] = [];
  for (const item of items) {
    const authorId = item.job.user.id;
    if (!representatives.has(authorId)) representatives.set(authorId, item.id);
    // Managed media is always presented by its logical public token; never
    // return (or even select) the underlying replica's address.
    if (kind === "image" && !item.mediaAssetId) legacyIds.push(item.id);
  }

  const media = await reader.$queryRaw<MediaRow[]>(Prisma.sql`
    SELECT 'avatar' AS kind, id, ${mediaReference(Prisma.sql`"avatarUrl"`)} AS media
    FROM "User" WHERE id IN (${Prisma.join([...representatives.keys()])})
    ${legacyIds.length ? Prisma.sql`
      UNION ALL
      SELECT 'image' AS kind, id, ${mediaReference(Prisma.sql`url`)} AS media
      FROM "GenerationImage"
      WHERE id IN (${Prisma.join(legacyIds)})
        AND "mediaAssetId" IS NULL AND "showcaseStatus" = 'FEATURED' AND "featuredAt" IS NOT NULL
    ` : Prisma.empty}
  `);

  for (const row of media) {
    if (row.kind === "avatar") {
      const workId = representatives.get(row.id);
      if (!workId) continue;
      const avatar = resolveMediaReference(row.media, `/api/avatars/${encodeURIComponent(workId)}`);
      avatars.set(row.id, avatar && kind === "video" && "version" in row.media ? `${avatar}&video=1` : avatar);
    } else {
      const image = resolveMediaReference(row.media, `/api/works/${encodeURIComponent(row.id)}/image`);
      images.set(row.id, image ?? "");
    }
  }
  return { avatars, images };
}
