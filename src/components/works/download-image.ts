const imageExtensions: Record<string, string> = {
  "image/gif": "gif",
  "image/png": "png",
  "image/webp": "webp",
  "image/jpeg": "jpg",
  "image/avif": "avif",
};

// 受管链接可能没有后缀，原图也可能经代理转发。优先采用响应类型，不把 GIF 改名为 PNG。
export function imageDownloadName(url: string, mediaType: string | null, prefix: string) {
  const ext = imageExtensions[mediaType?.split(";")[0].trim().toLowerCase() ?? ""];
  const source = new URL(url, window.location.href);
  const name = /^https?:$/.test(source.protocol) ? source.pathname.split("/").pop() : null;
  const parts = name?.match(/^(.+)\.(gif|png|webp|jpe?g|avif)$/i);
  if (parts && (!ext || parts[2].toLowerCase().replace("jpeg", "jpg") === ext)) return parts[0];
  return `${parts?.[1] ?? prefix}.${ext ?? "png"}`;
}

export async function downloadImage(url: string, filenamePrefix = "narra-work") {
  let blobUrl: string | null = null;
  try {
    // 图床允许页面展示但可能未开放跨域读取，此时使用原有鉴权图片代理。
    const response = await fetch(url).catch((error: unknown) => {
      if (!/^https?:\/\//i.test(url)) throw error;
      return fetch(`/api/proxy-image?url=${encodeURIComponent(url)}`);
    });
    if (!response.ok) {
      throw new Error("图片下载失败");
    }
    const blob = await response.blob();
    blobUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = imageDownloadName(url, blob.type || response.headers.get("content-type"), filenamePrefix);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  } finally {
    if (blobUrl) URL.revokeObjectURL(blobUrl);
  }
}
