export type GenerationStatusFilter =
  | ""
  | "ALL"
  | "SUCCEEDED"
  | "ACTIVE"
  | "FAILED"
  | "COORDINATION";

export type GenerationTypeFilter =
  | ""
  | "TEXT_TO_IMAGE"
  | "IMAGE_TO_IMAGE"
  | "TEXT_TO_VIDEO"
  | "IMAGE_TO_VIDEO";

export type GenerationSourceFilter = "" | "WEB" | "API";
export type GenerationModeFilter = "" | "BUILT_IN" | "CUSTOM";
export type GenerationTimeRangeFilter =
  | ""
  | "today"
  | "24h"
  | "7d"
  | "30d"
  | "custom";
export type GenerationSortFilter =
  | "newest"
  | "oldest"
  | "credits_desc"
  | "retries_desc";
export type GenerationPageSize = 20 | 50 | 100;

export const DEFAULT_GENERATION_PAGE_SIZE: GenerationPageSize = 20;
export const GENERATION_PAGE_SIZE_OPTIONS: readonly GenerationPageSize[] = [
  20,
  50,
  100,
] as const;

export type GenerationsFilterState = {
  channelId: string;
  from: string;
  mode: GenerationModeFilter;
  model: string;
  page: number;
  pageSize: GenerationPageSize;
  q: string;
  range: GenerationTimeRangeFilter;
  sort: GenerationSortFilter;
  source: GenerationSourceFilter;
  status: GenerationStatusFilter;
  to: string;
  token: string;
  type: GenerationTypeFilter;
  user: string;
};

export type GenerationChannelOption = {
  id: string;
  isActive?: boolean;
  name: string;
  slug: string;
};

export const GENERATION_STATUS_LABELS: Record<GenerationStatusFilter, string> = {
  "": "默认视图（隐藏普通失败）",
  ALL: "全部日志",
  SUCCEEDED: "已完成",
  ACTIVE: "生成中",
  FAILED: "已失败",
  COORDINATION: "需协调",
};

export const GENERATION_TYPE_LABELS: Record<GenerationTypeFilter, string> = {
  "": "全部类型",
  TEXT_TO_IMAGE: "文生图",
  IMAGE_TO_IMAGE: "图生图",
  TEXT_TO_VIDEO: "文生视频",
  IMAGE_TO_VIDEO: "图生视频",
};

export const GENERATION_SOURCE_LABELS: Record<GenerationSourceFilter, string> = {
  "": "全部入口",
  WEB: "网页端",
  API: "API 密钥",
};

export const GENERATION_MODE_LABELS: Record<GenerationModeFilter, string> = {
  "": "全部模式",
  BUILT_IN: "系统内置",
  CUSTOM: "用户自填",
};

export const GENERATION_RANGE_LABELS: Record<GenerationTimeRangeFilter, string> =
  {
    "": "全部时间",
    today: "今天",
    "24h": "近 24 小时",
    "7d": "近 7 天",
    "30d": "近 30 天",
    custom: "自定义区间",
  };

export const GENERATION_SORT_LABELS: Record<GenerationSortFilter, string> = {
  newest: "时间倒序（最新）",
  oldest: "时间正序（最早）",
  credits_desc: "积分消耗最高",
  retries_desc: "重试次数最多",
};

function getParamValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function parseStatusFilter(
  raw: string | undefined,
): GenerationStatusFilter {
  if (
    raw === "ALL" ||
    raw === "SUCCEEDED" ||
    raw === "ACTIVE" ||
    raw === "FAILED" ||
    raw === "COORDINATION"
  ) {
    return raw;
  }
  return "";
}

export function parseTypeFilter(raw: string | undefined): GenerationTypeFilter {
  if (
    raw === "TEXT_TO_IMAGE" ||
    raw === "IMAGE_TO_IMAGE" ||
    raw === "TEXT_TO_VIDEO" ||
    raw === "IMAGE_TO_VIDEO"
  ) {
    return raw;
  }
  return "";
}

export function parseSourceFilter(
  raw: string | undefined,
): GenerationSourceFilter {
  if (raw === "WEB" || raw === "API") return raw;
  return "";
}

export function parseModeFilter(raw: string | undefined): GenerationModeFilter {
  if (raw === "BUILT_IN" || raw === "CUSTOM") return raw;
  return "";
}

export function parseTimeRangeFilter(
  raw: string | undefined,
): GenerationTimeRangeFilter {
  if (
    raw === "today" ||
    raw === "24h" ||
    raw === "7d" ||
    raw === "30d" ||
    raw === "custom"
  ) {
    return raw;
  }
  return "";
}

export function parseSortFilter(raw: string | undefined): GenerationSortFilter {
  if (
    raw === "oldest" ||
    raw === "credits_desc" ||
    raw === "retries_desc"
  ) {
    return raw;
  }
  return "newest";
}

export function parsePageSizeFilter(raw: string | undefined): GenerationPageSize {
  const num = Number(raw);
  if (num === 50 || num === 100) return num;
  return DEFAULT_GENERATION_PAGE_SIZE;
}

export function parseGenerationsSearchParams(
  params: Record<string, string | string[] | undefined>,
): GenerationsFilterState {
  const rawFrom = (getParamValue(params.from) ?? "").trim();
  const rawTo = (getParamValue(params.to) ?? "").trim();
  let range = parseTimeRangeFilter(getParamValue(params.range));
  if (!range && (rawFrom || rawTo)) {
    range = "custom";
  }

  return {
    channelId: (getParamValue(params.channelId) ?? "").trim(),
    from: range === "custom" ? rawFrom : "",
    mode: parseModeFilter(getParamValue(params.mode)),
    model: (getParamValue(params.model) ?? "").trim(),
    page: Math.max(1, Number(getParamValue(params.page)) || 1),
    pageSize: parsePageSizeFilter(getParamValue(params.pageSize)),
    q: (getParamValue(params.q) ?? "").trim(),
    range,
    sort: parseSortFilter(getParamValue(params.sort)),
    source: parseSourceFilter(getParamValue(params.source)),
    status: parseStatusFilter(getParamValue(params.status)),
    to: range === "custom" ? rawTo : "",
    token: (getParamValue(params.token) ?? "").trim(),
    type: parseTypeFilter(getParamValue(params.type)),
    user: (getParamValue(params.user) ?? "").trim(),
  };
}

export function hasActiveExtraFilters(
  filters: Pick<
    GenerationsFilterState,
    | "channelId"
    | "from"
    | "mode"
    | "model"
    | "range"
    | "source"
    | "status"
    | "to"
    | "token"
    | "type"
    | "user"
  >,
): boolean {
  return Boolean(
    filters.status ||
      filters.type ||
      filters.source ||
      filters.mode ||
      filters.channelId ||
      filters.model ||
      filters.user ||
      filters.token ||
      filters.range ||
      filters.from ||
      filters.to,
  );
}

export function hasAnyGenerationsFilter(
  filters: Partial<GenerationsFilterState>,
): boolean {
  return Boolean(
    filters.q?.trim() ||
      filters.status ||
      filters.type ||
      filters.source ||
      filters.mode ||
      filters.channelId?.trim() ||
      filters.model?.trim() ||
      filters.user?.trim() ||
      filters.token?.trim() ||
      filters.range ||
      filters.from?.trim() ||
      filters.to?.trim() ||
      (filters.sort && filters.sort !== "newest"),
  );
}

export function buildGenerationsExtraParams(
  filters: Partial<GenerationsFilterState>,
): Record<string, string> {
  const extra: Record<string, string> = {};
  if (filters.q?.trim()) extra.q = filters.q.trim();
  if (filters.status) extra.status = filters.status;
  if (filters.type) extra.type = filters.type;
  if (filters.source) extra.source = filters.source;
  if (filters.mode) extra.mode = filters.mode;
  if (filters.channelId?.trim()) extra.channelId = filters.channelId.trim();
  if (filters.model?.trim()) extra.model = filters.model.trim();
  if (filters.user?.trim()) extra.user = filters.user.trim();
  if (filters.token?.trim()) extra.token = filters.token.trim();
  if (filters.range) extra.range = filters.range;
  if (filters.range === "custom" || (!filters.range && (filters.from || filters.to))) {
    if (filters.from?.trim()) extra.from = filters.from.trim();
    if (filters.to?.trim()) extra.to = filters.to.trim();
  }
  if (filters.sort && filters.sort !== "newest") extra.sort = filters.sort;
  if (filters.pageSize && filters.pageSize !== DEFAULT_GENERATION_PAGE_SIZE) {
    extra.pageSize = String(filters.pageSize);
  }
  return extra;
}

export function buildGenerationsFilterUrl(
  params: Partial<GenerationsFilterState>,
): string {
  const sp = new URLSearchParams();
  if (params.page && params.page > 1) sp.set("page", String(params.page));

  const extra = buildGenerationsExtraParams(params);
  for (const [key, value] of Object.entries(extra)) {
    sp.set(key, value);
  }

  const query = sp.toString();
  return query ? `/admin/generations?${query}` : "/admin/generations";
}

function parseBoundaryDate(raw: string, bound: "start" | "end"): Date | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [year, month, day] = trimmed.split("-").map(Number);
    if (!year || !month || !day) return null;
    return bound === "start"
      ? new Date(year, month - 1, day, 0, 0, 0, 0)
      : new Date(year, month - 1, day, 23, 59, 59, 999);
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function resolveTimeRangeBounds(
  filters: Pick<GenerationsFilterState, "range" | "from" | "to">,
  now: Date = new Date(),
): { gte?: Date; lte?: Date } | null {
  if (filters.range === "today") {
    const start = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      0,
      0,
      0,
      0,
    );
    return { gte: start };
  }
  if (filters.range === "24h") {
    return { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) };
  }
  if (filters.range === "7d") {
    return { gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) };
  }
  if (filters.range === "30d") {
    return { gte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) };
  }

  const gte = filters.from ? parseBoundaryDate(filters.from, "start") : null;
  const lte = filters.to ? parseBoundaryDate(filters.to, "end") : null;
  if (!gte && !lte) return null;
  if (gte && lte && gte.getTime() > lte.getTime()) {
    return { gte: lte, lte: gte };
  }
  return {
    ...(gte ? { gte } : {}),
    ...(lte ? { lte } : {}),
  };
}
