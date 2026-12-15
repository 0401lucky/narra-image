import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockFetchPublicHttpUrl, mockGetCurrentUserRecord } = vi.hoisted(() => ({
  mockFetchPublicHttpUrl: vi.fn(),
  mockGetCurrentUserRecord: vi.fn(),
}));

vi.mock("@/lib/server/current-user", () => ({
  getCurrentUserRecord: mockGetCurrentUserRecord,
}));

vi.mock("@/lib/server/safe-remote-url", () => ({
  fetchPublicHttpUrl: mockFetchPublicHttpUrl,
}));
vi.mock("@/lib/storage/managed-image-storage", () => ({ resolveManagedImageUrl: vi.fn(async () => null), readManagedImage: vi.fn() }));

import { GET } from "@/app/api/proxy-image/route";

function proxyRequest() {
  return new Request(
    "http://localhost/api/proxy-image?url=https%3A%2F%2Fcdn.example.com%2Fimage",
  );
}

describe("图片代理接口", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockGetCurrentUserRecord.mockResolvedValue({ id: "user_1" });
    mockFetchPublicHttpUrl.mockReset();
  });

  it("只按文件签名返回图片并附加下载与防嗅探响应头", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    mockFetchPublicHttpUrl.mockResolvedValue(
      new Response(png, { headers: { "content-type": "text/html" } }),
    );

    const response = await GET(proxyRequest());

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("content-disposition")).toContain("attachment");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(mockFetchPublicHttpUrl).toHaveBeenCalledWith(
      "https://cdn.example.com/image",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("拒绝伪装成图片的 HTML", async () => {
    mockFetchPublicHttpUrl.mockResolvedValue(
      new Response("<script>alert(1)</script>", {
        headers: { "content-type": "image/png" },
      }),
    );

    const response = await GET(proxyRequest());

    expect(response.status).toBe(415);
  });

  it.each([
    ["image/gif; charset=binary", "GIF89a", 200],
    ["image/png", "GIF89a", 413],
    ["image/gif", "\x89PNG\r\n", 413],
  ] as const)("仅在 MIME 和签名都为 GIF 时允许超过静态图上限：%s / %s", async (mimeType, signature, status) => {
    const bytes = Buffer.from(signature, "latin1");
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.subarray(0, 2));
        controller.enqueue(bytes.subarray(2));
        controller.enqueue(new Uint8Array(20 * 1024 * 1024));
        controller.close();
      },
    });
    mockFetchPublicHttpUrl.mockResolvedValue(new Response(body, { headers: { "Content-Type": mimeType } }));
    const result = await GET(proxyRequest());
    expect(result.status).toBe(status);
    if (result.ok) {
      expect(result.headers.get("content-type")).toBe("image/gif");
      expect(result.headers.get("content-disposition")).toContain("image.gif");
      expect(result.headers.get("content-length")).toBe(String(20 * 1024 * 1024 + bytes.length));
    }
    await result.body?.cancel();
  });

  it("GIF 超过受管理图片字节上限时直接拒绝", async () => {
    mockFetchPublicHttpUrl.mockResolvedValue(new Response("GIF89a", {
      headers: { "Content-Type": "image/gif", "Content-Length": String(50 * 1024 * 1024 + 1) },
    }));
    expect((await GET(proxyRequest())).status).toBe(413);
  });

  it("根据 Content-Length 提前拒绝超大响应", async () => {
    mockFetchPublicHttpUrl.mockResolvedValue(
      new Response("x", { headers: { "content-length": String(21 * 1024 * 1024) } }),
    );

    const response = await GET(proxyRequest());

    expect(response.status).toBe(413);
  });
});
