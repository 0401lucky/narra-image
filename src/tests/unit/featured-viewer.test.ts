import { Role } from "@prisma/client";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  queryRaw: vi.fn(),
  session: vi.fn(),
}));
vi.mock("@/lib/server/current-user", () => ({ getCurrentSession: mocks.session }));
vi.mock("@/lib/db", () => ({ db: { $queryRaw: mocks.queryRaw, user: { findUnique: mocks.findUnique } } }));

import { getFeaturedViewer, getFeaturedViewerIdentity } from "@/lib/server/featured-viewer";
import { resolveMediaReference } from "@/lib/server/featured-media";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ userId: "viewer", role: "admin" });
});

it("does not read user data for guests", async () => {
  mocks.session.mockResolvedValue(null);
  expect(await getFeaturedViewer()).toBeNull();
  expect(await getFeaturedViewerIdentity()).toBeNull();
  expect(mocks.queryRaw).not.toHaveBeenCalled();
  expect(mocks.findUnique).not.toHaveBeenCalled();
});

it("reads only active users and only requests the identity for viewer-qualified API data", async () => {
  mocks.queryRaw.mockResolvedValue([]);
  mocks.findUnique.mockResolvedValue(null);
  expect(await getFeaturedViewer()).toBeNull();
  expect(await getFeaturedViewerIdentity()).toBeNull();
  const [statement] = mocks.queryRaw.mock.calls[0];
  expect(statement.text).toContain('"bannedAt" IS NULL');
  expect(statement.values).toEqual(["viewer"]);
  expect(mocks.findUnique).toHaveBeenCalledWith({
    where: { id: "viewer", bannedAt: null }, select: { id: true },
  });
});

it("uses the stored role, compact own-avatar URL and only the header fields", async () => {
  const version = "c".repeat(64);
  mocks.queryRaw.mockResolvedValue([{
    id: "viewer", role: Role.USER, credits: 15, nickname: "Ada", avatar: { version },
    avatarUrl: "data:image/jpeg;base64,AA==", email: "private@example.invalid",
  }]);
  expect(await getFeaturedViewer()).toEqual({
    id: "viewer", role: "user", credits: 15, nickname: "Ada", avatarUrl: `/api/me/avatar?v=${version}`,
  });
});

it.each(["https://cdn.unit.invalid/avatar?w=192&sig=%2B", "/uploads/avatar.webp", null])(
  "preserves stored remote and historical local URLs: %s",
  (url) => expect(resolveMediaReference({ url }, "/api/me/avatar")).toBe(url),
);

it.each(["data:image/png;base64,dGVzdA==", "", "not a URL"])("does not pass invalid references through: %s",
  (url) => expect(resolveMediaReference({ url }, "/api/me/avatar")).toBeNull(),
);
