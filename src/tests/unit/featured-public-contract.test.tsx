import { render } from "@testing-library/react";
import type { ComponentProps } from "react";

const mocks = vi.hoisted(() => ({
  currentUser: vi.fn(),
  findMany: vi.fn(),
  queryRaw: vi.fn(),
  gallery: vi.fn(),
}));

vi.mock("next/cache", () => ({
  unstable_cache: <T extends (...args: never[]) => unknown>(callback: T) => callback,
}));
vi.mock("@/lib/db", () => ({
  db: { $queryRaw: mocks.queryRaw, generationImage: { findMany: mocks.findMany } },
}));
vi.mock("@/lib/server/featured-viewer", () => ({ getFeaturedViewer: mocks.currentUser, getFeaturedViewerIdentity: mocks.currentUser }));
vi.mock("@/components/marketing/site-header", () => ({ SiteHeader: () => null }));
vi.mock("@/components/marketing/featured-gallery", () => ({ FeaturedGallery: mocks.gallery }));

import Home from "@/app/page";
import FeaturedPage from "@/app/featured/page";
import { GET } from "@/app/api/works/featured/route";
import type { FeaturedGallery } from "@/components/marketing/featured-gallery";

import {
  createPrivacyUser,
  createPrivacyWork,
  workPrivacySentinels,
} from "./helpers/work-privacy-fixtures";

const publicFeaturedKeys = [
  "availability",
  "authorAvatar",
  "authorName",
  "featuredAt",
  "id",
  "image",
  "likeCount",
  "likedByMe",
  "prompt",
  "showPromptPublic",
  "size",
  "title",
].sort();

beforeEach(() => {
  vi.resetAllMocks();
  mocks.currentUser.mockResolvedValue(null);
  mocks.gallery.mockReturnValue(null);
});

describe.each([
  { label: "anonymous", user: null },
  { label: "author visiting public feed", user: createPrivacyUser(workPrivacySentinels.ownerId) },
  { label: "other signed-in viewer", user: createPrivacyUser("other_viewer") },
])("featured transfer parity: $label", ({ user }) => {
  it.each([false, true])("keeps the same public allowlist and permission in Home and API: %s", async (showPromptPublic) => {
    mocks.currentUser.mockResolvedValue(user);
    const rawWork = createPrivacyWork({ showPromptPublic });
    mocks.findMany.mockResolvedValue([rawWork]);
    mocks.queryRaw.mockResolvedValue([
      { id: rawWork.job.user.id, kind: "avatar", media: { version: "a".repeat(64) } },
      { id: rawWork.id, kind: "image", media: { version: "b".repeat(64) } },
    ]);

    render(await Home());
    const galleryProps = mocks.gallery.mock.calls.at(-1)![0] as ComponentProps<typeof FeaturedGallery>;
    const initialWork = galleryProps.works[0];
    render(await FeaturedPage({ searchParams: Promise.resolve({}) }));
    const collection = mocks.gallery.mock.calls.at(-1)![0] as ComponentProps<typeof FeaturedGallery>;
    expect(collection.works).toEqual([initialWork]);
    const response = await GET(new Request("https://homepage.unit.invalid/api/works/featured?limit=16"));
    const apiPage = await response.json();

    expect(response.status).toBe(200);
    expect(apiPage.items).toEqual([initialWork]);
    expect(Object.keys(initialWork).sort()).toEqual(publicFeaturedKeys);
    expect(initialWork.authorAvatar).toBe(`/api/avatars/${rawWork.id}?v=${"a".repeat(64)}`);
    expect(initialWork.image).toBe(`/api/works/${rawWork.id}/image?v=${"b".repeat(64)}`);
    expect(initialWork).toHaveProperty("showPromptPublic", showPromptPublic);
    expect(initialWork.prompt).toBe(showPromptPublic ? workPrivacySentinels.prompt : "作者未公开提示词");
    const transferred = JSON.stringify({ initialWork, apiPage });
    for (const sentinel of [
      workPrivacySentinels.negativePrompt.split("\n")[0],
      workPrivacySentinels.reviewNote,
      workPrivacySentinels.reviewerEmail,
      workPrivacySentinels.reviewerId,
      workPrivacySentinels.authorEmail,
      workPrivacySentinels.jobId,
      workPrivacySentinels.ownerId,
    ]) {
      expect(transferred).not.toContain(sentinel);
    }
    if (!showPromptPublic) {
      expect(transferred).not.toContain(workPrivacySentinels.prompt.split("\n")[0]);
    }
    expect(response.headers.get("Cache-Control")).toBe(user
      ? "private, no-store"
      : "public, s-maxage=60, stale-while-revalidate=120");
    expect(mocks.findMany.mock.calls.map(([query]) => query.take)).toEqual([9, 17, 17]);
    for (const [query] of mocks.findMany.mock.calls) {
      expect(query.where.showcaseStatus).toBe("FEATURED");
      expect(query.include).toBeUndefined();
      expect(query.select.url).toBeUndefined();
      expect(query.select.reviewedBy).toBeUndefined();
      expect(query.select.mediaAsset.select).toEqual({ state: true, activeObjectId: true, publicToken: true });
      expect(query.select.job.select.user.select).toEqual({ id: true, nickname: true });
      expect(query.select.job.select.negativePrompt).toBeUndefined();
      expect(query.select.likes).toEqual(user
        ? { where: { userId: user.id }, select: { userId: true }, take: 1 }
        : undefined);
    }
  });
});
