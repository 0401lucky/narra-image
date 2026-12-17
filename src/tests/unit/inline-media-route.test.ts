// @vitest-environment node

import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { query, session } = vi.hoisted(() => ({ query: vi.fn(), session: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { $queryRaw: query } }));
vi.mock("@/lib/server/current-user", () => ({ getCurrentSession: session }));

import { GET as avatar } from "@/app/api/avatars/[id]/route";
import { GET as ownAvatar } from "@/app/api/me/avatar/route";
import { GET as image } from "@/app/api/works/[id]/image/route";
import { proxy } from "@/proxy";

const gif = "R0lGODlhCAAIAIEAAAoUoAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAACAAIAAAIDwABCBxIsKDBgwgTKkwYEAAh+QQBDAABACwAAAAACAAIAIEyFKAAAAAAAAAAAAAIDwABCBxIsKDBgwgTKkwYEAA7";
const work = { params: Promise.resolve({ id: "work-id" }) };
const origin = "https://app.test";
const version = (raw: string) => createHash("sha256").update(raw).digest("hex");

function request(raw: string, options = "", etag?: string) {
  return new Request(`${origin}/media?v=${version(raw)}${options}`,
    { headers: etag ? { "If-None-Match": etag } : {} });
}

beforeEach(() => {
  session.mockReset().mockResolvedValue(null);
  query.mockReset().mockResolvedValue([]);
});

describe("legacy display media", () => {
  it("renders a small WebP, rechecks visibility on warm and conditional reads, never caches a denial", async () => {
    const png = await sharp({ create: { width: 512, height: 256, channels: 3, background: "#ffffff" } }).png().toBuffer();
    const raw = `data:image/png;base64,${png.toString("base64")}`;
    query.mockResolvedValueOnce([{ payload: raw }]);
    const first = await avatar(request(raw), work);
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toBe("image/webp");
    expect(first.headers.get("x-content-type-options")).toBe("nosniff");
    expect(first.headers.get("cache-control")).toMatch(/private, no-cache/);
    expect(await sharp(Buffer.from(await first.arrayBuffer())).metadata()).toMatchObject({ width: 96, height: 48 });
    const sql = query.mock.calls[0][0];
    expect(sql.text).toContain('w."showcaseStatus" = \'FEATURED\' AND w."featuredAt" IS NOT NULL');
    expect(sql.text).toContain("sha256(convert_to(payload, 'UTF8'))");
    expect(sql.values).toEqual(expect.arrayContaining(["work-id", version(raw)]));

    query.mockResolvedValueOnce([{ payload: null }]).mockResolvedValueOnce([{ payload: null }]);
    expect((await avatar(request(raw), work)).status).toBe(200);
    expect(query.mock.calls[1][0].text).toContain("NULL::text AS payload");
    const conditional = () => avatar(request(raw, "", first.headers.get("etag")!), work);
    expect((await conditional()).status).toBe(304);
    const revoked = await conditional();
    expect(revoked.status).toBe(404);
    expect(revoked.headers.get("cache-control")).toBe("no-store");
    expect((await avatar(request(raw), work)).status).toBe(404);
  });

  it("keeps avatar scope separate between own session and featured video", async () => {
    const req = request("old");
    expect((await ownAvatar(req)).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
    session.mockResolvedValue({ userId: "viewer" });
    expect((await ownAvatar(req)).status).toBe(404);
    expect(query.mock.calls[0][0].text).toContain('"bannedAt" IS NULL');
    expect(query.mock.calls[0][0].values).toContain("viewer");
    await avatar(request("old", "&video=1"), work);
    expect(query.mock.calls[1][0].text).toContain('"GeneratedVideo"');
    expect(query.mock.calls[1][0].values).not.toContain("viewer");
  });

  it("preserves every original GIF byte and animation timing on its display derivative", async () => {
    const raw = `data:image/gif;base64,${gif}`;
    query.mockResolvedValue([{ payload: raw }]);
    const original = await image(request(raw), work);
    expect(original.headers.get("content-type")).toBe("image/gif");
    expect(Buffer.from(await original.arrayBuffer())).toEqual(Buffer.from(gif, "base64"));
    expect(query.mock.calls[0][0].text).not.toContain("OR EXISTS");
    expect(query.mock.calls[0][0].text).toContain('w."mediaAssetId" IS NULL');

    session.mockResolvedValue({ userId: "owner" });
    const thumbnail = await image(request(raw, "&thumb=384"), work);
    expect(query.mock.calls[1][0].text).toContain('u."bannedAt" IS NULL');
    expect(query.mock.calls[1][0].values).toContain("owner");
    expect(thumbnail.headers.get("vary")).toBe("Cookie");
    expect(thumbnail.headers.get("etag")).not.toBe(original.headers.get("etag"));
    const bytes = Buffer.from(await thumbnail.arrayBuffer());
    expect(await sharp(bytes, { animated: true }).metadata()).toMatchObject({
      format: "webp", pages: 2, delay: [100, 120],
    });
    query.mockResolvedValue([]);
    expect((await image(request(raw, "&thumb=384", thumbnail.headers.get("etag")!), work)).status).toBe(404);
  });

  it.each(["&thumb=80", "&thumb=384&thumb=640", "&v=old", "&video=1", "&url=https://example.com"])(
    "rejects invalid work options before reading the DB: %s", async (queryString) => {
      expect((await image(request("old", queryString), work)).status).toBe(404);
      expect(query).not.toHaveBeenCalled();
    },
  );

  it.each([
    "data:image/svg+xml;base64,PHN2Zy8+",
    "data:image/png;base64,not-valid!",
    `data:image/jpeg;base64,${gif}`,
    "https://example.com/logo.png",
  ])("rejects invalid or remote input %s", async (raw) => {
    query.mockResolvedValue([{ payload: raw }]);
    const result = await image(request(raw), work);
    expect(result.status).toBe(404);
    expect(result.headers.has("location")).toBe(false);
    expect(await result.text()).toBe("");
  });

  it("rejects an oversized avatar and fails closed on DB errors", async () => {
    const raw = `data:image/png;base64,${"A".repeat(3_000_000)}`;
    query.mockResolvedValueOnce([{ payload: raw }]).mockRejectedValueOnce(new Error("db detail"));
    expect((await avatar(request(raw), work)).status).toBe(404);
    const failed = await image(request("old"), work);
    expect(failed.status).toBe(503);
    expect(await failed.text()).toBe("");
  });

  it.each(["/api/me/avatar", "/api/avatars/work", "/%61pi/works/id/image", `${origin}/api/works/id/image/`])(
    "blocks a second, shared optimizer cache for %s", (source) => {
      const url = new URL("/_next/image?w=384&q=75", origin);
      url.searchParams.set("url", source + "?v=" + version("old"));
      expect(proxy(new NextRequest(url)).status).toBe(400);
    },
  );
});
