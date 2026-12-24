import { render } from "@testing-library/react";
import type { ComponentProps } from "react";

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  studioGenerations: vi.fn(),
  provider: vi.fn(),
  studio: vi.fn(),
  remixWork: vi.fn(),
  remixLibrary: vi.fn(),
  stale: vi.fn(),
  redirect: vi.fn(),
  env: vi.fn(),
}));
vi.mock("@/lib/server/current-user", () => ({ getCurrentUserRecord: mocks.user }));
vi.mock("@/lib/server/studio-generations", () => ({
  listStudioGenerations: mocks.studioGenerations,
}));
vi.mock("@/lib/db", () => ({ db: { savedProviderConfig: { findUnique: mocks.provider }, generationImage: { findFirst: mocks.remixWork }, promptLibraryItem: { findFirst: mocks.remixLibrary } } }));
vi.mock("@/lib/env", () => ({ getEnv: mocks.env }));
vi.mock("@/lib/generation/job-refund", () => ({ failStalePendingGenerationJobs: mocks.stale }));
vi.mock("@/lib/benefits/config", () => ({ getCheckInSummary: async () => ({ checkInReward: 50, checkedInToday: false }) }));
vi.mock("@/lib/auth/turnstile", () => ({ getPublicTurnstileConfig: async () => ({ isEnabled: false, siteKey: null, protectGenerate: false }) }));
vi.mock("@/lib/providers/built-in-provider", () => ({ getActiveChannels: async () => [] }));
vi.mock("@/components/create/generator-studio", () => ({ GeneratorStudio: mocks.studio }));
vi.mock("@/components/marketing/site-header", () => ({ SiteHeader: () => null }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import CreatePage from "@/app/create/page";
import type { GeneratorStudio } from "@/components/create/generator-studio";
import { conversationGeneration } from "./helpers/conversation-fixtures";

const ownerId = "owner_fixture";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.env.mockReturnValue({ CANVAS_ENABLED: true });
  mocks.user.mockResolvedValue({
    id: ownerId,
    credits: 500,
    role: "USER",
    email: "fixture@unit.invalid",
    nickname: "Fixture",
    avatarUrl: null,
    oauthProvider: null,
  });
  mocks.provider.mockResolvedValue(null);
  mocks.remixWork.mockResolvedValue(null);
  mocks.remixLibrary.mockResolvedValue(null);
  mocks.studio.mockReturnValue(null);
  mocks.studioGenerations.mockResolvedValue({
    generations: [conversationGeneration("initial_job")],
    hasMore: true,
    nextCursor: "older_page_cursor",
  });
  mocks.redirect.mockImplementation(() => {
    throw new Error("redirected");
  });
});

function studioProps() {
  return mocks.studio.mock.calls.at(-1)![0] as ComponentProps<typeof GeneratorStudio>;
}

describe("create page workbench bootstrap", () => {
  it("loads bounded flat image generation records for the current owner", async () => {
    render(await CreatePage({ searchParams: { prompt: "Seed workbench prompt" } }));
    expect(mocks.studioGenerations).toHaveBeenCalledExactlyOnceWith({ ownerId });
    const props = studioProps();
    expect(props.ownerId).toBe(ownerId);
    expect(props.canvasEnabled).toBe(true);
    expect(props.initialPrompt).toBe("Seed workbench prompt");
    expect(props.initialGenerations).toEqual([conversationGeneration("initial_job")]);
    expect(props.initialHasMore).toBe(true);
    expect(props.initialNextCursor).toBe("older_page_cursor");
    expect(mocks.stale).toHaveBeenCalledWith({ userId: ownerId });
  });

  it("passes the staged-off canvas flag without changing workbench bootstrap", async () => {
    mocks.env.mockReturnValue({ CANVAS_ENABLED: false });
    render(await CreatePage({}));
    expect(studioProps().canvasEnabled).toBe(false);
    expect(studioProps().initialGenerations).toHaveLength(1);
  });

  it("passes empty initial list when user has no visible image records", async () => {
    mocks.studioGenerations.mockResolvedValue({ generations: [], hasMore: false, nextCursor: null });
    render(await CreatePage({}));
    expect(studioProps().initialGenerations).toEqual([]);
    expect(studioProps().initialHasMore).toBe(false);
    expect(studioProps().initialNextCursor).toBeNull();
  });

  it("offers only the currently public prompt fetched by ID, never the incoming draft query", async () => {
    mocks.remixWork.mockResolvedValue({ job: { prompt: "  新的公开版本  " } });
    render(await CreatePage({ searchParams: { remix: "work_1", prompt: "ignored" } }));
    expect(mocks.remixWork).toHaveBeenCalledExactlyOnceWith({
      where: { id: "work_1", showcaseStatus: "FEATURED", featuredAt: { not: null }, showPromptPublic: true },
      select: { job: { select: { prompt: true } } },
    });
    expect(studioProps().initialPrompt).toBe("");
    expect(studioProps().remixOffer).toEqual({ id: "work_1", prompt: "  新的公开版本  ", truncated: false });
  });

  it.each([null, { job: { prompt: "   " } }])("keeps unavailable and empty public prompts out of the editor", async (work) => {
    mocks.remixWork.mockResolvedValue(work);
    render(await CreatePage({ searchParams: { remix: "work_1" } }));
    expect(studioProps().remixOffer).toEqual({ id: "work_1", prompt: null, truncated: false });
    expect(studioProps().initialPrompt).toBe("");
  });

  it("resolves a library item by its opaque intent after login", async () => {
    mocks.remixLibrary.mockResolvedValue({ prompt: "  允许使用的模板  " });
    render(await CreatePage({ searchParams: { remix: "library.example_42", prompt: "ignored" } }));
    expect(mocks.remixLibrary).toHaveBeenCalledTimes(1);
    expect(mocks.remixLibrary.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "example_42", source: { isEnabled: true } },
      select: { prompt: true },
    });
    expect(mocks.remixWork).not.toHaveBeenCalled();
    expect(studioProps().remixOffer).toEqual({ id: "library.example_42", prompt: "  允许使用的模板  ", truncated: false });
    expect(studioProps().initialPrompt).toBe("");
  });

  it("does not expose disabled library items and retains the source token across login", async () => {
    render(await CreatePage({ searchParams: { remix: "library.hidden" } }));
    expect(studioProps().remixOffer).toEqual({ id: "library.hidden", prompt: null, truncated: false });
    mocks.user.mockResolvedValue(null);
    mocks.remixLibrary.mockClear();
    await expect(CreatePage({ searchParams: { remix: "library.hidden" } })).rejects.toThrow("redirected");
    expect(mocks.redirect).toHaveBeenCalledWith("/login?remix=library.hidden");
    expect(mocks.remixLibrary).not.toHaveBeenCalled();
  });

  it("offers bounded text with a warning without prepopulating the draft", async () => {
    mocks.remixWork.mockResolvedValue({ job: { prompt: "a".repeat(8001) } });
    render(await CreatePage({ searchParams: { remix: "work_1" } }));
    expect(studioProps().remixOffer).toEqual({ id: "work_1", prompt: "a".repeat(8000), truncated: true });
    expect(studioProps().initialPrompt).toBe("");
  });

  it("ignores malformed and duplicate intents without querying the work", async () => {
    for (const remix of ["bad/id", ["a", "b"]]) {
      render(await CreatePage({ searchParams: { remix, prompt: "ignored" } }));
      expect(studioProps().initialPrompt).toBe("");
      expect(studioProps().remixOffer).toBeUndefined();
    }
    expect(mocks.remixWork).not.toHaveBeenCalled();
  });

  it("preserves just the ID when a create intent requires authentication", async () => {
    mocks.user.mockResolvedValue(null);
    await expect(CreatePage({ searchParams: { remix: "work_1", prompt: "ignored" } })).rejects.toThrow("redirected");
    expect(mocks.redirect).toHaveBeenCalledWith("/login?remix=work_1");
    expect(mocks.remixWork).not.toHaveBeenCalled();
  });

  it("does not mask loader failures as an empty bootstrap", async () => {
    mocks.studioGenerations.mockRejectedValue(new Error("unavailable"));
    await expect(CreatePage({})).rejects.toThrow("unavailable");
    expect(mocks.studio).not.toHaveBeenCalled();
  });

  it("redirects unauthenticated visitors before any content load", async () => {
    mocks.user.mockResolvedValue(null);
    await expect(CreatePage({})).rejects.toThrow("redirected");
    expect(mocks.redirect).toHaveBeenCalledWith("/login");
    expect(mocks.studioGenerations).not.toHaveBeenCalled();
  });
});
