import "server-only";

import { createHash } from "node:crypto";
import { Prisma, ShowcaseStatus } from "@prisma/client";

import { db } from "@/lib/db";
import { getFeaturedMedia, mediaReference, resolveMediaReference, type MediaReference } from "@/lib/server/featured-media";
import { imageAvailabilityInclude } from "@/lib/storage/image-availability";
import {
  serializeAdminWork,
  serializeFeaturedVideo,
  serializeFeaturedWork,
  serializeWork,
  type SerializedWork,
} from "@/lib/prisma-mappers";

const FEATURED_WORKS_PAGE_SIZE = 24;
const USER_WORKS_PAGE_SIZE = 24;
const USER_WORKS_MAX_LIMIT = 60;

const workBaseInclude = Prisma.validator<Prisma.GenerationImageInclude>()({
  ...imageAvailabilityInclude,
  job: {
    select: {
      createdAt: true,
      id: true,
      model: true,
      negativePrompt: true,
      prompt: true,
      size: true,
      status: true,
      user: {
        select: {
          nickname: true,
        },
      },
      userId: true,
    },
  },
  reviewedBy: {
    select: {
      email: true,
      id: true,
    },
  },
});

const workAdminInclude = Prisma.validator<Prisma.GenerationImageInclude>()({
  ...imageAvailabilityInclude,
  job: {
    select: {
      createdAt: true,
      id: true,
      model: true,
      negativePrompt: true,
      prompt: true,
      size: true,
      status: true,
      user: {
        select: {
          email: true,
          id: true,
          nickname: true,
        },
      },
      userId: true,
    },
  },
  reviewedBy: {
    select: {
      email: true,
      id: true,
    },
  },
});

// 用户作品分页：cursor 复合排序 (createdAt desc, id desc) 保证稳定翻页
type UserWorksCursor = {
  createdAt: string;
  id: string;
  query?: string;
};

function encodeUserWorksCursor(cursor: UserWorksCursor) {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

function decodeUserWorksCursor(cursor?: string | null): UserWorksCursor | null {
  if (!cursor) {
    return null;
  }
  try {
    const decoded = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    ) as Partial<UserWorksCursor>;
    if (
      typeof decoded.createdAt !== "string" ||
      typeof decoded.id !== "string" ||
      !Number.isFinite(Date.parse(decoded.createdAt))
    ) {
      return null;
    }
    return { createdAt: decoded.createdAt, id: decoded.id, query: decoded.query };
  } catch {
    return null;
  }
}

export type WorkFilter = "all" | "private" | "pending" | "featured";

export class UserWorksCursorError extends Error {}

type ListUserWorksPageOptions = {
  userId: string;
  cursor?: string | null;
  limit?: number;
  keyword?: string;
  filter?: WorkFilter;
};

export type UserWorksPage = {
  hasMore: boolean;
  items: SerializedWork[];
  nextCursor: string | null;
};

export async function listUserWorksPage({
  userId,
  cursor,
  limit,
  keyword: rawKeyword,
  filter = "all",
}: ListUserWorksPageOptions): Promise<UserWorksPage> {
  const take = Math.min(
    Math.max(limit ?? USER_WORKS_PAGE_SIZE, 1),
    USER_WORKS_MAX_LIMIT,
  );
  const keyword = rawKeyword?.trim() ?? "";
  const query = keyword || filter !== "all"
    ? createHash("sha256").update(JSON.stringify([userId, keyword, filter])).digest("base64url")
    : undefined;
  const decoded = decodeUserWorksCursor(cursor);
  // Keep old unfiltered GET tokens compatible, but never apply a filtered
  // cursor under another account or search condition.
  if (cursor && (query !== decoded?.query || (query !== undefined && !decoded))) {
    throw new UserWorksCursorError("搜索条件已变更，请重新加载");
  }
  const cursorDate = decoded ? new Date(decoded.createdAt) : null;
  const matchConditions: Prisma.GenerationImageWhereInput[] = [];
  if (filter === "private") matchConditions.push({ showcaseStatus: { in: ["PRIVATE", "TAKEDOWN_PENDING"] } });
  if (filter === "pending") matchConditions.push({ showcaseStatus: ShowcaseStatus.PENDING });
  if (filter === "featured") matchConditions.push({ showcaseStatus: ShowcaseStatus.FEATURED });
  if (keyword) {
    // PostgreSQL LIKE treats percent, underscore and backslash as special.
    // Escape them to implement literal substring search.
    const contains = keyword.replace(/[\\%_]/g, "\\$&");
    const match = { contains, mode: "insensitive" as const };
    matchConditions.push({ OR: [
      { id: match },
      { job: { OR: [{ prompt: match }, { negativePrompt: match }, { model: match }, { size: match }] } },
    ] });
  }

  const works = await db.generationImage.findMany({
    where: {
      job: { userId },
      ...(matchConditions.length ? { AND: matchConditions } : {}),
      ...(decoded && cursorDate
        ? {
            OR: [
              { createdAt: { lt: cursorDate } },
              {
                createdAt: cursorDate,
                id: { lt: decoded.id },
              },
            ],
          }
        : {}),
    },
    include: workBaseInclude,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
  });

  const hasMore = works.length > take;
  const visible = works.slice(0, take);
  const items = visible.map(serializeWork);
  const last = visible[visible.length - 1];
  const nextCursor =
    hasMore && last
      ? encodeUserWorksCursor({
          createdAt: last.createdAt.toISOString(),
          id: last.id,
          query,
        })
      : null;

  return { hasMore, items, nextCursor };
}

export type UserWorksCounts = {
  featured: number;
  pending: number;
  total: number;
};

export async function getUserWorksCounts(
  userId: string,
): Promise<UserWorksCounts> {
  const statusGroups = await db.generationImage.groupBy({
    by: ["showcaseStatus"],
    where: { job: { userId } },
    _count: { _all: true },
  });

  const counts: UserWorksCounts = { featured: 0, pending: 0, total: 0 };
  for (const group of statusGroups) {
    counts.total += group._count._all;
    if (group.showcaseStatus === ShowcaseStatus.PENDING) {
      counts.pending = group._count._all;
    } else if (group.showcaseStatus === ShowcaseStatus.FEATURED) {
      counts.featured = group._count._all;
    }
  }
  return counts;
}

type FeaturedWorksCursor = {
  featuredAt: string;
  id: string;
};

type ListFeaturedWorksPageOptions = {
  cursor?: string | null;
  limit?: number;
  viewerId?: string | null;
};

export type FeaturedWorksPage = {
  hasMore: boolean;
  items: ReturnType<typeof serializeFeaturedWork>[];
  nextCursor: string | null;
};

function encodeFeaturedWorksCursor(cursor: FeaturedWorksCursor) {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

function decodeFeaturedWorksCursor(cursor?: string | null) {
  if (!cursor) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as Partial<FeaturedWorksCursor>;
    if (typeof decoded.featuredAt !== "string" || typeof decoded.id !== "string") {
      return null;
    }
    return decoded as FeaturedWorksCursor;
  } catch {
    return null;
  }
}

// 页面链接不能像兼容旧版的 API 那样，把畸形游标悄悄当作第一页。
export function isFeaturedWorksCursor(value: string): boolean {
  const cursor = decodeFeaturedWorksCursor(value);
  if (!cursor?.id.trim() || !Number.isFinite(Date.parse(cursor.featuredAt))) return false;
  return encodeFeaturedWorksCursor({ featuredAt: new Date(cursor.featuredAt).toISOString(), id: cursor.id }) === value;
}

// Limit both the DB read and the DTO. No raw avatar, review metadata,
// negative prompt or storage fields belong in a gallery-card query.
function featuredSelect(viewerId?: string | null) {
  return {
    id: true,
    featuredAt: true,
    showPromptPublic: true,
    job: {
      select: {
        model: true,
        prompt: true,
        size: true,
        user: { select: { id: true, nickname: true } },
      },
    },
    _count: { select: { likes: true } },
    ...(viewerId
      ? { likes: { where: { userId: viewerId }, select: { userId: true }, take: 1 } }
      : {}),
  } as const;
}

export async function listFeaturedWorksPage(
  options: ListFeaturedWorksPageOptions = {},
): Promise<FeaturedWorksPage> {
  const limit = Math.min(
    Math.max(options.limit ?? FEATURED_WORKS_PAGE_SIZE, 1),
    FEATURED_WORKS_PAGE_SIZE,
  );
  const cursor = decodeFeaturedWorksCursor(options.cursor);
  const cursorFeaturedAt = cursor ? new Date(cursor.featuredAt) : null;
  const hasValidCursor =
    cursor && cursorFeaturedAt && !Number.isNaN(cursorFeaturedAt.getTime());

  const works = await db.generationImage.findMany({
    where: {
      showcaseStatus: ShowcaseStatus.FEATURED,
      featuredAt: {
        not: null,
      },
      ...(hasValidCursor
        ? {
            OR: [
              { featuredAt: { lt: cursorFeaturedAt } },
              {
                featuredAt: cursorFeaturedAt,
                id: { lt: cursor.id },
              },
            ],
          }
        : {}),
    },
    select: {
      ...featuredSelect(options.viewerId),
      mediaAssetId: true,
      ...imageAvailabilityInclude,
    },
    orderBy: [
      {
        featuredAt: "desc",
      },
      {
        id: "desc",
      },
    ],
    take: limit + 1,
  });

  const hasMore = works.length > limit;
  const pageItems = hasMore ? works.slice(0, limit) : works;
  const last = pageItems[pageItems.length - 1];
  const nextCursor =
    hasMore && last && last.featuredAt
      ? encodeFeaturedWorksCursor({
          featuredAt: last.featuredAt.toISOString(),
          id: last.id,
        })
      : null;

  const { avatars, images } = await getFeaturedMedia(db, pageItems, "image");
  return {
    hasMore,
    items: pageItems.flatMap((work) => {
      const url = images.get(work.id);
      // An unmanaged row may have been removed, withdrawn or migrated
      // between the two reads. Never fall back to a stale URL in that case.
      if (!work.mediaAssetId && url === undefined) return [];
      const { user } = work.job;
      return serializeFeaturedWork({
        ...work,
        url: url ?? "",
        job: { ...work.job, user: { ...user, avatarUrl: avatars.get(user.id) ?? null } },
      });
    }),
    nextCursor,
  };
}

// Keep the existing author mutation DTO untouched. The detail page checks
// canViewWorkDetail on metadata before asking for a legacy media reference.
export async function getWorkDetailMetadata(id: string) {
  return db.generationImage.findUnique({
    where: { id },
    include: workBaseInclude,
    omit: { url: true },
  });
}

export async function presentWorkDetail(work: NonNullable<Awaited<ReturnType<typeof getWorkDetailMetadata>>>) {
  if (work.mediaAssetId) return serializeWork({ ...work, url: "" });
  const [row] = await db.$queryRaw<{ media: MediaReference }[]>(Prisma.sql`
    SELECT ${mediaReference(Prisma.sql`url`)} AS media FROM "GenerationImage"
    WHERE id = ${work.id} AND "mediaAssetId" IS NULL
      AND "showcaseStatus" = ${work.showcaseStatus}::"ShowcaseStatus"
      AND "showPromptPublic" = ${work.showPromptPublic}
  `);
  if (!row) return null;
  const url = resolveMediaReference(row.media, `/api/works/${encodeURIComponent(work.id)}/image`);
  const detail = serializeWork({ ...work, url: url ?? "" });
  return url ? detail : { ...detail, availability: "unavailable" as const };
}

export async function getWorkById(id: string) {
  const work = await db.generationImage.findUnique({
    where: { id },
    include: workBaseInclude,
  });

  return work ? serializeWork(work) : null;
}

export async function getAdminWorkById(id: string) {
  const work = await db.generationImage.findUnique({
    where: { id },
    include: workAdminInclude,
  });

  return work ? serializeAdminWork(work) : null;
}

export async function getWorkMutationTarget(id: string) {
  return db.generationImage.findUnique({
    where: { id },
    select: {
      featuredAt: true,
      job: {
        select: {
          userId: true,
        },
      },
      showcaseStatus: true,
    },
  });
}

export type FeaturedVideosPage = {
  hasMore: boolean;
  items: ReturnType<typeof serializeFeaturedVideo>[];
  nextCursor: string | null;
};

export async function listFeaturedVideosPage(
  options: { cursor?: string | null; limit?: number; viewerId?: string | null } = {},
): Promise<FeaturedVideosPage> {
  const limit = Math.min(Math.max(options.limit ?? FEATURED_WORKS_PAGE_SIZE, 1), FEATURED_WORKS_PAGE_SIZE);
  const cursor = decodeFeaturedWorksCursor(options.cursor);
  const cursorFeaturedAt = cursor ? new Date(cursor.featuredAt) : null;
  const hasValidCursor = cursor && cursorFeaturedAt && !Number.isNaN(cursorFeaturedAt.getTime());

  const videos = await db.generatedVideo.findMany({
    where: {
      showcaseStatus: ShowcaseStatus.FEATURED,
      featuredAt: { not: null },
      ...(hasValidCursor
        ? {
            OR: [
              { featuredAt: { lt: cursorFeaturedAt } },
              { featuredAt: cursorFeaturedAt, id: { lt: cursor.id } },
            ],
          }
        : {}),
    },
    select: {
      ...featuredSelect(options.viewerId),
      durationSeconds: true,
      posterUrl: true,
      url: true,
    },
    orderBy: [{ featuredAt: "desc" }, { id: "desc" }],
    take: limit + 1,
  });

  const hasMore = videos.length > limit;
  const pageItems = hasMore ? videos.slice(0, limit) : videos;
  const last = pageItems[pageItems.length - 1];
  const nextCursor =
    hasMore && last && last.featuredAt
      ? encodeFeaturedWorksCursor({ featuredAt: last.featuredAt.toISOString(), id: last.id })
      : null;

  const { avatars } = await getFeaturedMedia(db, pageItems, "video");
  return {
    hasMore,
    items: pageItems.map((video) => {
      const { user } = video.job;
      return serializeFeaturedVideo({
        ...video,
        job: { ...video.job, user: { ...user, avatarUrl: avatars.get(user.id) ?? null } },
      });
    }),
    nextCursor,
  };
}

export async function getVideoMutationTarget(id: string) {
  return db.generatedVideo.findUnique({
    where: { id },
    select: {
      featuredAt: true,
      job: { select: { userId: true } },
      showcaseStatus: true,
    },
  });
}

export type AdminReviewMediaFilter = "all" | "image" | "video";

export type AdminReviewCounts = {
  featured: number;
  pending: number;
  takedownPending: number;
};

export async function getAdminReviewCounts(): Promise<AdminReviewCounts> {
  const countImg =
    typeof db.generationImage?.count === "function"
      ? (status: ShowcaseStatus) =>
          db.generationImage.count({ where: { showcaseStatus: status } })
      : async () => 0;
  const countVid =
    typeof db.generatedVideo?.count === "function"
      ? (status: ShowcaseStatus) =>
          db.generatedVideo.count({ where: { showcaseStatus: status } })
      : async () => 0;

  const [
    imgPending,
    vidPending,
    imgTakedown,
    vidTakedown,
    imgFeatured,
    vidFeatured,
  ] = await Promise.all([
    countImg(ShowcaseStatus.PENDING),
    countVid(ShowcaseStatus.PENDING),
    countImg(ShowcaseStatus.TAKEDOWN_PENDING),
    countVid(ShowcaseStatus.TAKEDOWN_PENDING),
    countImg(ShowcaseStatus.FEATURED),
    countVid(ShowcaseStatus.FEATURED),
  ]);

  return {
    featured: imgFeatured + vidFeatured,
    pending: imgPending + vidPending,
    takedownPending: imgTakedown + vidTakedown,
  };
}

const videoAdminInclude = Prisma.validator<Prisma.GeneratedVideoInclude>()({
  job: {
    select: {
      createdAt: true,
      id: true,
      model: true,
      negativePrompt: true,
      prompt: true,
      size: true,
      status: true,
      user: {
        select: {
          email: true,
          id: true,
          nickname: true,
        },
      },
      userId: true,
    },
  },
  reviewedBy: {
    select: {
      email: true,
      id: true,
    },
  },
});

export type SerializedAdminReviewItem = ReturnType<typeof serializeAdminWork> & {
  durationSeconds?: number | null;
  mediaType?: "image" | "video";
  posterUrl?: string | null;
};

export async function listAdminReviewPage(options: {
  mediaType?: AdminReviewMediaFilter;
  page?: number;
  pageSize?: number;
  q?: string;
  status: ShowcaseStatus;
}): Promise<{
  items: SerializedAdminReviewItem[];
  totalCount: number;
}> {
  const mediaType = options.mediaType ?? "all";
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.min(Math.max(options.pageSize ?? 20, 1), 60);
  const q = (options.q ?? "").trim();

  const jobSearchWhere: Prisma.GenerationJobWhereInput | undefined = q
    ? {
        OR: [
          { prompt: { contains: q, mode: "insensitive" } },
          { model: { contains: q, mode: "insensitive" } },
          {
            user: {
              is: {
                OR: [
                  { email: { contains: q, mode: "insensitive" } },
                  { nickname: { contains: q, mode: "insensitive" } },
                ],
              },
            },
          },
        ],
      }
    : undefined;

  const imageWhere: Prisma.GenerationImageWhereInput = {
    showcaseStatus: options.status,
    ...(jobSearchWhere ? { job: { is: jobSearchWhere } } : {}),
  };

  const videoWhere: Prisma.GeneratedVideoWhereInput = {
    showcaseStatus: options.status,
    ...(jobSearchWhere ? { job: { is: jobSearchWhere } } : {}),
  };

  const canCountImage = typeof db.generationImage?.count === "function";
  const canQueryVideo = typeof db.generatedVideo?.findMany === "function";
  const canCountVideo = typeof db.generatedVideo?.count === "function";

  if (mediaType === "image") {
    const rows = await db.generationImage.findMany({
      include: workAdminInclude,
      orderBy: [
        { submittedAt: "desc" },
        { featuredAt: "desc" },
        { createdAt: "desc" },
      ],
      skip: (page - 1) * pageSize,
      take: pageSize,
      where: imageWhere,
    });
    const totalCount = canCountImage
      ? await db.generationImage.count({ where: imageWhere })
      : rows.length;
    return {
      items: rows.map(serializeAdminWork),
      totalCount,
    };
  }

  if (mediaType === "video") {
    const rows = canQueryVideo
      ? await db.generatedVideo.findMany({
          include: videoAdminInclude,
          orderBy: [
            { submittedAt: "desc" },
            { featuredAt: "desc" },
            { createdAt: "desc" },
          ],
          skip: (page - 1) * pageSize,
          take: pageSize,
          where: videoWhere,
        })
      : [];
    const totalCount = canCountVideo
      ? await db.generatedVideo.count({ where: videoWhere })
      : rows.length;
    return {
      items: rows.map((row) => ({
        author: row.job.user,
        authorNickname: row.job.user.nickname ?? null,
        availability: "available" as const,
        createdAt: row.createdAt.toISOString(),
        durationSeconds: row.durationSeconds,
        featuredAt: row.featuredAt?.toISOString() ?? null,
        generationCreatedAt: row.job.createdAt.toISOString(),
        generationStatus:
          row.job.status === "SUCCEEDED"
            ? ("succeeded" as const)
            : row.job.status === "FAILED"
              ? ("failed" as const)
              : ("pending" as const),
        id: row.id,
        jobId: row.jobId,
        mediaType: "video" as const,
        model: row.job.model,
        negativePrompt: row.job.negativePrompt,
        ownerId: row.job.userId,
        posterUrl: row.posterUrl,
        prompt: row.job.prompt,
        reviewNote: row.reviewNote,
        reviewedAt: row.reviewedAt?.toISOString() ?? null,
        reviewedById: row.reviewedById,
        reviewer: row.reviewedBy
          ? { email: row.reviewedBy.email, id: row.reviewedBy.id }
          : null,
        showPromptPublic: row.showPromptPublic,
        showcaseStatus: row.showcaseStatus,
        size: row.job.size,
        submittedAt: row.submittedAt?.toISOString() ?? null,
        url: row.url,
      })),
      totalCount,
    };
  }

  // mediaType === "all": fetch up to page * pageSize from each and merge-sort accurately
  const windowLimit = page * pageSize;
  const [imgRows, vidRows] = await Promise.all([
    db.generationImage.findMany({
      include: workAdminInclude,
      orderBy: [
        { submittedAt: "desc" },
        { featuredAt: "desc" },
        { createdAt: "desc" },
      ],
      take: windowLimit,
      where: imageWhere,
    }),
    canQueryVideo
      ? db.generatedVideo.findMany({
          include: videoAdminInclude,
          orderBy: [
            { submittedAt: "desc" },
            { featuredAt: "desc" },
            { createdAt: "desc" },
          ],
          take: windowLimit,
          where: videoWhere,
        })
      : Promise.resolve([]),
  ]);

  const [imgCount, vidCount] = await Promise.all([
    canCountImage
      ? db.generationImage.count({ where: imageWhere })
      : Promise.resolve(imgRows.length),
    canCountVideo
      ? db.generatedVideo.count({ where: videoWhere })
      : Promise.resolve(vidRows.length),
  ]);

  const mappedImages: SerializedAdminReviewItem[] = imgRows.map(serializeAdminWork);

  const mappedVideos: SerializedAdminReviewItem[] = vidRows.map((row) => ({
    author: row.job.user,
    authorNickname: row.job.user.nickname ?? null,
    availability: "available",
    createdAt: row.createdAt.toISOString(),
    durationSeconds: row.durationSeconds,
    featuredAt: row.featuredAt?.toISOString() ?? null,
    generationCreatedAt: row.job.createdAt.toISOString(),
    generationStatus:
      row.job.status === "SUCCEEDED"
        ? "succeeded"
        : row.job.status === "FAILED"
          ? "failed"
          : "pending",
    id: row.id,
    jobId: row.jobId,
    mediaType: "video",
    model: row.job.model,
    negativePrompt: row.job.negativePrompt,
    ownerId: row.job.userId,
    posterUrl: row.posterUrl,
    prompt: row.job.prompt,
    reviewNote: row.reviewNote,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    reviewedById: row.reviewedById,
    reviewer: row.reviewedBy
      ? { email: row.reviewedBy.email, id: row.reviewedBy.id }
      : null,
    showPromptPublic: row.showPromptPublic,
    showcaseStatus: row.showcaseStatus,
    size: row.job.size,
    submittedAt: row.submittedAt?.toISOString() ?? null,
    url: row.url,
  }));

  const combined = [...mappedImages, ...mappedVideos].sort((a, b) => {
    const timeA = Date.parse(a.submittedAt ?? a.featuredAt ?? a.createdAt);
    const timeB = Date.parse(b.submittedAt ?? b.featuredAt ?? b.createdAt);
    return timeB - timeA;
  });

  return {
    items: combined.slice((page - 1) * pageSize, page * pageSize),
    totalCount: imgCount + vidCount,
  };
}
