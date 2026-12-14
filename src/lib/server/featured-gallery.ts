import "server-only";

import { unstable_cache } from "next/cache";

import { serializeUser } from "@/lib/prisma-mappers";
import type { FeaturedWorksPage } from "@/lib/server/works";
import { featuredCursorResponseSchema } from "@/lib/validators";

const EMPTY_FEATURED_PAGE: FeaturedWorksPage = { hasMore: false, items: [], nextCursor: null };

// 只复用匿名首屏（按 limit 隔离首页与完整列表）；不为任意外部游标创建缓存条目。
const getAnonymousFeaturedPage = unstable_cache(
  async (limit: number) => {
    const { listFeaturedWorksPage } = await import("@/lib/server/works");
    return listFeaturedWorksPage({ limit });
  },
  ["featured-home-anonymous"],
  { revalidate: 60, tags: ["featured-works"] },
);

async function getViewer() {
  try {
    const { getCurrentUserRecord } = await import("@/lib/server/current-user");
    const user = await getCurrentUserRecord();
    return user ? serializeUser(user) : null;
  } catch (error) {
    console.error("[FeaturedGallery] Failed to load current user", error);
    return null;
  }
}

export async function getFeaturedGallery(limit: number, cursorParam?: string | string[]) {
  const currentUser = await getViewer();
  const start = { currentUser, page: EMPTY_FEATURED_PAGE, cursor: null, invalid: false, failed: false };
  const parsed = featuredCursorResponseSchema.optional().safeParse(cursorParam);
  if (!parsed.success) return { ...start, invalid: true };

  const cursor = parsed.data ?? null;
  try {
    const works = await import("@/lib/server/works");
    if (cursor && !works.isFeaturedWorksCursor(cursor)) return { ...start, invalid: true };
    const page = !currentUser && !cursor
      ? await getAnonymousFeaturedPage(limit)
      : await works.listFeaturedWorksPage({ limit, viewerId: currentUser?.id, cursor: cursor ?? undefined });
    return { ...start, cursor, page };
  } catch (error) {
    console.error("[FeaturedGallery] Failed to load featured works", error);
    return { ...start, cursor, failed: true };
  }
}
