export const APP_TIME_ZONE = "Asia/Shanghai";

const APP_UTC_OFFSET_MS = 8 * 60 * 60 * 1000;

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

function getAppCalendarParts(date: Date) {
  const shifted = new Date(date.getTime() + APP_UTC_OFFSET_MS);
  return {
    day: shifted.getUTCDate(),
    month: shifted.getUTCMonth() + 1,
    year: shifted.getUTCFullYear(),
  };
}

/**
 * 返回指定时刻在站点时区（北京时间）对应自然日（可按天偏移）的 00:00:00.000。
 */
export function getAppDayStart(date: Date = new Date(), dayOffset = 0): Date {
  const { day, month, year } = getAppCalendarParts(date);
  return new Date(
    Date.UTC(year, month - 1, day + dayOffset, 0, 0, 0, 0) - APP_UTC_OFFSET_MS,
  );
}

/**
 * 返回站点时区（北京时间）的自然日日期键，格式为 YYYY-MM-DD。
 */
export function formatAppDateKey(date: Date = new Date()): string {
  const { day, month, year } = getAppCalendarParts(date);
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/**
 * 返回站点时区（北京时间）的简短日期标签，格式为 MM/DD。
 */
export function formatAppShortDayLabel(date: Date): string {
  const { day, month } = getAppCalendarParts(date);
  return `${pad2(month)}/${pad2(day)}`;
}

/**
 * 按站点时区（北京时间）解析筛选日期边界：
 * - YYYY-MM-DD 转为当天北京时间 00:00:00.000 或 23:59:59.999；
 * - 其它合法日期时间字符串按标准 Date 解析。
 */
export function parseAppDateBoundary(
  raw: string,
  bound: "start" | "end",
): Date | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [year, month, day] = trimmed.split("-").map(Number);
    if (!year || !month || !day) return null;

    const probe = new Date(Date.UTC(year, month - 1, day));
    if (
      probe.getUTCFullYear() !== year ||
      probe.getUTCMonth() !== month - 1 ||
      probe.getUTCDate() !== day
    ) {
      return null;
    }

    const utcMs =
      bound === "start"
        ? Date.UTC(year, month - 1, day, 0, 0, 0, 0)
        : Date.UTC(year, month - 1, day, 23, 59, 59, 999);
    return new Date(utcMs - APP_UTC_OFFSET_MS);
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * 按站点时区（北京时间）格式化展示时间，避免服务端渲染受容器 UTC 时区影响。
 */
export function formatAppDateTime(
  input: Date | string,
  options?: Intl.DateTimeFormatOptions,
): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("zh-CN", {
    ...options,
    timeZone: APP_TIME_ZONE,
  });
}
