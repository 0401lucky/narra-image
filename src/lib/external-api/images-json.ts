import "server-only";

const GIF_CONTROL_FIELDS = new Set([
  "output_format", "outputFormat", "frame_count", "frame_duration_ms",
  "n", "count", "output_compression", "outputCompression",
]);

// JSON.parse uses the last of duplicate keys. For Images controls, reject
// repeated top-level keys rather than silently accepting a different format,
// frame count, compression, or price. Nested image URL objects are unchanged.
export async function parseExternalImagesJson(request: Request): Promise<unknown> {
  const raw = await request.text();
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("请求体不是合法 JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;

  const tokens = raw.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}[\],:]/g);
  const seen = new Set<string>();
  let depth = 0;
  let previous = "";
  for (const [token] of tokens) {
    if (depth === 1 && (previous === "{" || previous === ",") && token.startsWith('"')) {
      const key = JSON.parse(token) as string;
      if (GIF_CONTROL_FIELDS.has(key)) {
        if (seen.has(key)) throw new Error(`${key} 不能重复设置`);
        seen.add(key);
      }
    }
    if (token === "{" || token === "[") depth++;
    if (token === "}" || token === "]") depth--;
    previous = token;
  }
  return value;
}
