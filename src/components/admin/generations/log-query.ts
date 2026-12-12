import {
  GenerationClientSource,
  GenerationStatus,
  GenerationType,
  ProviderMode,
  type Prisma,
} from "@prisma/client";

import {
  hasActiveExtraFilters,
  resolveTimeRangeBounds,
  type GenerationSortFilter,
  type GenerationsFilterState,
} from "./filter-url";

// Never spread a full GenerationJob into client props: it holds provider secrets.
export const ADMIN_LOG_FIELDS = {
  aspectRatio: true,
  attemptCount: true,
  clientSource: true,
  completedAt: true,
  contractVersion: true,
  count: true,
  createdAt: true,
  creditsSpent: true,
  durationSeconds: true,
  errorCode: true,
  errorMessage: true,
  generationType: true,
  handoffState: true,
  id: true,
  model: true,
  negativePrompt: true,
  outputFormat: true,
  prompt: true,
  providerChannelId: true,
  providerLabel: true,
  providerMode: true,
  quality: true,
  refundAppliedAt: true,
  seed: true,
  size: true,
  sourceImageUrls: true,
  startedAt: true,
  status: true,
  userId: true,
} as const satisfies Prisma.GenerationJobSelect;

export const DEFAULT_GENERATION_STATUS_WHERE: Prisma.GenerationJobWhereInput = {
  OR: [
    {
      status: {
        in: [
          GenerationStatus.SUCCEEDED,
          GenerationStatus.PENDING,
          GenerationStatus.PROCESSING,
        ],
      },
    },
    {
      contractVersion: { gte: 1 },
      handoffState: "UNKNOWN",
      status: GenerationStatus.FAILED,
    },
  ],
};

export const COORDINATION_STATUS_WHERE: Prisma.GenerationJobWhereInput = {
  contractVersion: { gte: 1 },
  handoffState: "UNKNOWN",
  status: GenerationStatus.FAILED,
};

export const ACTIVE_STATUS_WHERE: Prisma.GenerationJobWhereInput = {
  status: { in: [GenerationStatus.PENDING, GenerationStatus.PROCESSING] },
};

export function buildGenerationSearchWhere(
  search: string,
): Prisma.GenerationJobWhereInput {
  const trimmed = search.trim();
  if (!trimmed) return {};
  return {
    OR: [
      { id: { contains: trimmed, mode: "insensitive" } },
      { model: { contains: trimmed, mode: "insensitive" } },
      { prompt: { contains: trimmed, mode: "insensitive" } },
      { userId: { contains: trimmed, mode: "insensitive" } },
      {
        user: {
          is: {
            OR: [
              { email: { contains: trimmed, mode: "insensitive" } },
              { nickname: { contains: trimmed, mode: "insensitive" } },
            ],
          },
        },
      },
    ],
  };
}

export function combineGenerationWhere(
  base: Prisma.GenerationJobWhereInput,
  extra: Prisma.GenerationJobWhereInput,
): Prisma.GenerationJobWhereInput {
  const baseKeys = Object.keys(base);
  const extraKeys = Object.keys(extra);
  if (baseKeys.length === 0) return extra;
  if (extraKeys.length === 0) return base;
  return { AND: [base, extra] };
}

export function buildGenerationsWhere(
  filters: GenerationsFilterState,
  now?: Date,
): {
  hasExtraFilters: boolean;
  searchWhere: Prisma.GenerationJobWhereInput;
  visibleWhere: Prisma.GenerationJobWhereInput;
} {
  const search = filters.q.trim();
  const searchWhere = buildGenerationSearchWhere(search);
  const hasExtra = hasActiveExtraFilters(filters);

  if (!hasExtra) {
    // 无扩展筛选参数时严格保持历史默认查询形状（隐藏普通 FAILED，保留 HANDOFF_UNKNOWN）
    const visibleWhere: Prisma.GenerationJobWhereInput = search
      ? { AND: [searchWhere, DEFAULT_GENERATION_STATUS_WHERE] }
      : DEFAULT_GENERATION_STATUS_WHERE;
    return {
      hasExtraFilters: false,
      searchWhere,
      visibleWhere,
    };
  }

  const andClauses: Prisma.GenerationJobWhereInput[] = [];
  if (search) andClauses.push(searchWhere);

  if (filters.status === "") {
    andClauses.push(DEFAULT_GENERATION_STATUS_WHERE);
  } else if (filters.status === "SUCCEEDED") {
    andClauses.push({ status: GenerationStatus.SUCCEEDED });
  } else if (filters.status === "ACTIVE") {
    andClauses.push(ACTIVE_STATUS_WHERE);
  } else if (filters.status === "FAILED") {
    andClauses.push({ status: GenerationStatus.FAILED });
  } else if (filters.status === "COORDINATION") {
    andClauses.push(COORDINATION_STATUS_WHERE);
  }

  if (filters.type) {
    andClauses.push({ generationType: filters.type as GenerationType });
  }
  if (filters.source) {
    andClauses.push({ clientSource: filters.source as GenerationClientSource });
  }
  if (filters.mode) {
    andClauses.push({ providerMode: filters.mode as ProviderMode });
  }
  if (filters.channelId) {
    andClauses.push({ providerChannelId: filters.channelId });
  }
  if (filters.model) {
    andClauses.push({
      model: { contains: filters.model, mode: "insensitive" },
    });
  }
  if (filters.user) {
    andClauses.push({
      OR: [
        { userId: { contains: filters.user, mode: "insensitive" } },
        {
          user: {
            is: {
              OR: [
                { email: { contains: filters.user, mode: "insensitive" } },
                { nickname: { contains: filters.user, mode: "insensitive" } },
              ],
            },
          },
        },
      ],
    });
  }
  if (filters.token) {
    andClauses.push({
      apiKey: {
        is: {
          OR: [
            { name: { contains: filters.token, mode: "insensitive" } },
            { keyPrefix: { contains: filters.token, mode: "insensitive" } },
          ],
        },
      },
    });
  }

  const timeBounds = resolveTimeRangeBounds(filters, now);
  if (timeBounds) {
    andClauses.push({ createdAt: timeBounds });
  }

  const visibleWhere: Prisma.GenerationJobWhereInput =
    andClauses.length === 0
      ? {}
      : andClauses.length === 1
        ? andClauses[0]!
        : { AND: andClauses };

  return {
    hasExtraFilters: true,
    searchWhere,
    visibleWhere,
  };
}

export function buildGenerationsOrderBy(
  sort: GenerationSortFilter,
):
  | Prisma.GenerationJobOrderByWithRelationInput
  | Prisma.GenerationJobOrderByWithRelationInput[] {
  switch (sort) {
    case "oldest":
      return { createdAt: "asc" };
    case "credits_desc":
      return [{ creditsSpent: "desc" }, { createdAt: "desc" }];
    case "retries_desc":
      return [{ attemptCount: "desc" }, { createdAt: "desc" }];
    default:
      return { createdAt: "desc" };
  }
}
