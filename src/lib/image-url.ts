import { FEATURED_IMAGE_WIDTHS } from "@/lib/featured-media-widths";
import { getPublicEnv } from "@/lib/public-env";

/**
 * 把远程原图 URL 包装成 Next.js Image Optimization 端点 URL。
 *
 * 调用 /_next/image 时，Next.js 会按 width 输出 AVIF/WebP，并按
 * Cache-Control 缓存。原图（OAuth 头像、S3 上传）原样下发会非常浪费带宽。
 *
 * @param src     原图 URL；data:/blob: 直接原样返回
 * @param width   目标宽度，必须命中 next.config 的 imageSizes/deviceSizes
 * @param quality 0-100，默认 75
 */
const LEGACY_IMAGE_HOST = "image.204152.xyz";
const DEFAULT_OPTIMIZER_BYPASS_HOSTS = [LEGACY_IMAGE_HOST];

/**
 * 与 next.config.ts 的 images.imageSizes ∪ images.deviceSizes 保持一致。
 * 调用 /_next/image?w=xxx 时，xxx 必须落在此白名单内，否则 Next.js 会直接返回 400。
 */
export const ALLOWED_IMAGE_WIDTHS = [
  16, 32, 48, 64, 96, 128, 192, 256, 384,
  640, 750, 828, 1080, 1200, 1920, 2048, 3840,
] as const;

export function resolveAllowedImageWidth(width: number): number {
  if (!Number.isFinite(width) || width <= ALLOWED_IMAGE_WIDTHS[0]) {
    return ALLOWED_IMAGE_WIDTHS[0];
  }
  for (const allowed of ALLOWED_IMAGE_WIDTHS) {
    if (allowed >= width) return allowed;
  }
  return ALLOWED_IMAGE_WIDTHS[ALLOWED_IMAGE_WIDTHS.length - 1];
}

export function normalizeImageUrl(src: string): string {
  // Only this verified CDN is upgraded; custom bypass hosts may be HTTP-only.
  const httpHost = /^http:\/\/([^/?#]+)/i.exec(src)?.[1];
  return httpHost?.toLowerCase() === LEGACY_IMAGE_HOST
    ? src.replace(/^http:/i, "https:")
    : src;
}

function getOptimizerBypassHosts() {
  const configured = getPublicEnv().NEXT_PUBLIC_IMAGE_OPTIMIZER_BYPASS_HOSTS
    ?.split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);

  return configured && configured.length > 0
    ? configured
    : DEFAULT_OPTIMIZER_BYPASS_HOSTS;
}

// Local media endpoints re-check visibility (or the caller's session)
// on each request. Do not put them behind the shared Next optimizer.
const FEATURED_IMAGE = /^\/api\/works\/[^/?]+\/image\?v=[a-f0-9]{64}$/;
const FEATURED_AVATAR = /^\/api\/(?:avatars\/[^/?]+|me\/avatar)\?v=[a-f0-9]{64}(?:&video=1)?$/;

// A legacy data URL already represented the original at zoom/detail size.
// Keep that fidelity, including animation, but only download it on demand.
export function getDetailImageUrl(src: string) {
  return FEATURED_IMAGE.test(src) ? src : getThumbUrl(src, 1920, 90);
}

function resolveThumbWidth(src: string, width: number) {
  if (!FEATURED_IMAGE.test(src)) return resolveAllowedImageWidth(width);
  return FEATURED_IMAGE_WIDTHS.find((candidate) => candidate >= width)
    ?? FEATURED_IMAGE_WIDTHS[FEATURED_IMAGE_WIDTHS.length - 1];
}

function shouldBypassOptimizer(src: string) {
  if (FEATURED_AVATAR.test(src)) return true;
  try {
    const url = new URL(src);
    return getOptimizerBypassHosts().includes(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function getThumbUrl(
  src: string | null | undefined,
  width: number,
  quality = 75,
): string {
  if (!src) return "";
  // 本地预览（用户刚选的文件）和 base64 不需要走优化
  if (src.startsWith("data:") || src.startsWith("blob:")) return src;
  // 已经是 /_next/image 的不要重复包
  if (src.startsWith("/_next/image")) return src;
  const imageSrc = normalizeImageUrl(src);
  // 部分自建 CDN 域名会解析到内网或保留地址，Next Image 会拒绝代理。
  // 对这些域名直接使用原图 URL，避免创作台结果图变成破图。
  if (shouldBypassOptimizer(imageSrc)) return imageSrc;

  const safeWidth = resolveThumbWidth(imageSrc, width);
  if (FEATURED_IMAGE.test(imageSrc)) return `${imageSrc}&thumb=${safeWidth}`;
  const params = new URLSearchParams({
    url: imageSrc,
    w: String(safeWidth),
    q: String(quality),
  });
  return `/_next/image?${params.toString()}`;
}

/**
 * 生成响应式 srcset 字符串，配合 <img sizes> 让浏览器根据视口和 DPR
 * 自己挑合适的档位，避免移动端高 DPR 屏拉糊、桌面大屏拉浪费。
 * Omit the srcset attribute when the result is empty.
 *
 * @param widths 会自动对齐到 next.config 的 imageSizes/deviceSizes
 */
export function getThumbSrcSet(
  src: string | null | undefined,
  widths: number[],
  quality = 75,
): string {
  if (!src) return "";
  if (src.startsWith("data:") || src.startsWith("blob:")) return "";
  if (shouldBypassOptimizer(src)) return "";
  const uniqueWidths = [...new Set(widths.map((width) => resolveThumbWidth(src, width)))];
  return uniqueWidths.map((w) => `${getThumbUrl(src, w, quality)} ${w}w`).join(", ");
}
