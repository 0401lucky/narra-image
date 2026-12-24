import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPrivacyUser, createPrivacyWork } from "./helpers/work-privacy-fixtures";

const { findMany, current } = vi.hoisted(() => ({ findMany: vi.fn(), current: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { generationImage: { findMany } } }));
vi.mock("@/lib/server/current-user", () => ({ getCurrentUserRecord: current }));

import { POST } from "@/app/api/me/works/route";
import { listUserWorksPage, UserWorksCursorError } from "@/lib/server/works";

function request(body: unknown) {
  return new Request("https://unit.invalid/api/me/works", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

beforeEach(() => {
  current.mockReset().mockResolvedValue(createPrivacyUser("alice"));
  findMany.mockReset().mockResolvedValue([]);
});

describe("private artwork search", () => {
  it("requires authentication and ignores forged owner ID", async () => {
    current.mockResolvedValueOnce(null);
    expect((await POST(request({ keyword: "test" }))).status).toBe(401);
    expect(findMany).not.toHaveBeenCalled();
    const response = await POST(request({ userId: "bob", keyword: "100%_art", filter: "featured" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(findMany.mock.lastCall?.[0].where).toMatchObject({
      job: { userId: "alice" },
      AND: [
        { showcaseStatus: "FEATURED" },
        { OR: [
          { id: { contains: "100\\%\\_art", mode: "insensitive" } },
          { job: { OR: [
            { prompt: { contains: "100\\%\\_art", mode: "insensitive" } },
            { negativePrompt: { contains: "100\\%\\_art", mode: "insensitive" } },
            { model: { contains: "100\\%\\_art", mode: "insensitive" } },
            { size: { contains: "100\\%\\_art", mode: "insensitive" } },
          ] } },
        ] },
      ],
    });
  });

  it("applies both query conditions and compound paging before limiting; never accepts a mismatched cursor", async () => {
    findMany.mockResolvedValueOnce([createPrivacyWork({ id: "older_25" }), createPrivacyWork({ id: "older_26" })]);
    const first = await listUserWorksPage({ userId: "alice", keyword: "old work", filter: "featured", limit: 1 });
    expect(first.items.map((work) => work.id)).toEqual(["older_25"]);
    expect(first.nextCursor).toBeTruthy();
    const decoded = Buffer.from(first.nextCursor!, "base64url").toString();
    expect(decoded).not.toContain("old work");
    const before = findMany.mock.calls.length;
    await expect(listUserWorksPage({ userId: "bob", keyword: "old work", filter: "featured", cursor: first.nextCursor })).rejects.toBeInstanceOf(UserWorksCursorError);
    await expect(listUserWorksPage({ userId: "alice", keyword: "other", filter: "featured", cursor: first.nextCursor })).rejects.toBeInstanceOf(UserWorksCursorError);
    expect(findMany.mock.calls.length).toBe(before);
    await listUserWorksPage({ userId: "alice", keyword: "old work", filter: "featured", cursor: first.nextCursor, limit: 1 });
    expect(findMany.mock.lastCall?.[0]).toMatchObject({
      take: 2,
      where: {
        job: { userId: "alice" },
        AND: [{ showcaseStatus: "FEATURED" }, { OR: expect.any(Array) }],
        OR: [{ createdAt: { lt: expect.any(Date) } }, { createdAt: expect.any(Date), id: { lt: "older_25" } }],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
  });
});
