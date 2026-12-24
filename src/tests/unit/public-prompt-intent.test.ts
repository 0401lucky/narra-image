import { beforeEach, describe, expect, it, vi } from "vitest";

const { findWork, findPrompt } = vi.hoisted(() => ({ findWork: vi.fn(), findPrompt: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { generationImage: { findFirst: findWork }, promptLibraryItem: { findFirst: findPrompt } } }));
import { resolvePublicPromptIntent } from "@/lib/server/public-prompt-intent";
import { publicPromptIntentHref, readPublicPromptIntent } from "@/lib/public-prompt-intent";
import { loginRemixHref, postLoginHref } from "@/lib/remix-intent";

beforeEach(() => { findWork.mockReset(); findPrompt.mockReset(); });

describe("public prompt re-use", () => {
  it("preserves both kinds of opaque identifiers across login", () => {
    expect(publicPromptIntentHref({ source: "work", id: "work_1" }, true)).toBe("/create?remix=work_1");
    expect(publicPromptIntentHref({ source: "library", id: "prompt_1" }, false)).toBe("/login?remix=library.prompt_1");
    expect(loginRemixHref("library.prompt_1")).toBe("/login?remix=library.prompt_1");
    expect(postLoginHref("admin", "library.prompt_1")).toBe("/create?remix=library.prompt_1");
  });

  it.each(["library.", "library./private", "x?prompt=raw", "library:old", ["x"], "x".repeat(129)])("rejects invalid targets %j", async (value) => {
    expect(readPublicPromptIntent(value)).toBeNull();
    expect(await resolvePublicPromptIntent(value)).toBeNull();
    expect(findPrompt).not.toHaveBeenCalled();
    expect(findWork).not.toHaveBeenCalled();
  });

  it("rechecks featured state and current prompt visibility; no negative prompt or private data", async () => {
    findWork.mockResolvedValueOnce(null).mockResolvedValueOnce({ job: { prompt: "public" } });
    expect(await resolvePublicPromptIntent("work_1")).toBeNull();
    expect(await resolvePublicPromptIntent("work_1")).toBe("public");
    expect(findWork).toHaveBeenLastCalledWith({ where: { id: "work_1", showcaseStatus: "FEATURED", featuredAt: { not: null }, showPromptPublic: true }, select: { job: { select: { prompt: true } } } });
  });

  it("rechecks that the source library is still enabled", async () => {
    findPrompt.mockResolvedValueOnce(null).mockResolvedValueOnce({ prompt: "open" });
    expect(await resolvePublicPromptIntent("library.prompt_1")).toBeNull();
    expect(await resolvePublicPromptIntent("library.prompt_1")).toBe("open");
    expect(findPrompt).toHaveBeenLastCalledWith({ where: { id: "prompt_1", source: { isEnabled: true } }, select: { prompt: true } });
    expect(findWork).not.toHaveBeenCalled();
  });
});
