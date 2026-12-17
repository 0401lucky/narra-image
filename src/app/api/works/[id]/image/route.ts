import { serveInlineMedia } from "@/lib/server/inline-media";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return serveInlineMedia(request, { kind: "image", id: (await context.params).id });
}
