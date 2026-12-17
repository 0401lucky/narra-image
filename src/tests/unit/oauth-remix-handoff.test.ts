import { beforeEach, describe, expect, it, vi } from "vitest";

const local = "https://narra.example.com";
const stored = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    set: (key: string, value: string) => stored.set(key, value),
    get: (key: string) => ({ value: stored.get(key) }),
    delete: (key: string) => stored.delete(key),
  }),
}));

vi.mock("@/lib/env", () => ({ getEnv: () => ({ APP_URL: local, NODE_ENV: "production" }) }));
vi.mock("@/lib/auth/session", () => ({ readSession: vi.fn(), attachSessionCookie: vi.fn() }));
vi.mock("@/lib/auth/linuxdo-oauth", () => ({
  getLinuxDoConfig: async () => ({ isEnabled: true, clientId: "narra", clientSecret: "fixture" }),
  getLinuxDoCallbackUrl: () => local + "/api/auth/oauth/linuxdo/callback",
  buildLinuxDoAuthorizeUrl: (_id: string, _redirect: string, state: string) =>
    `https://provider.example.com/auth?state=${state}`,
  exchangeLinuxDoToken: vi.fn(),
  fetchLinuxDoUser: async () => ({ active: true }),
  findOrCreateOAuthUser: vi.fn(),
  linkLinuxDoAccount: async () => ({ ok: true }),
}));

import { GET as start } from "@/app/api/auth/oauth/linuxdo/route";
import { GET as finish } from "@/app/api/auth/oauth/linuxdo/callback/route";
import { readSession, attachSessionCookie } from "@/lib/auth/session";
import { exchangeLinuxDoToken, findOrCreateOAuthUser } from "@/lib/auth/linuxdo-oauth";

async function loginStart(query: string) {
  const response = await start(new Request(local + "/api/auth/oauth/linuxdo" + query));
  const location = new URL(response.headers.get("location")!);
  expect(location.searchParams.size).toBe(1);
  return location.searchParams.get("state")!;
}

function callback(state: string) {
  return finish(new Request(local + `/api/auth/oauth/linuxdo/callback?code=test&state=${state}`));
}

beforeEach(() => {
  stored.clear();
  vi.clearAllMocks();
  vi.mocked(readSession).mockResolvedValue(null);
  vi.mocked(findOrCreateOAuthUser).mockResolvedValue({
    ok: true, user: { avatarUrl: null, credits: 500, email: "test@example.com", id: "user-1", nickname: null, role: "USER" },
  });
});

describe("LinuxDo login with an explicit public-work intent", () => {
  it("keeps the work ID on this site and consumes it only for its matching OAuth transaction", async () => {
    const state = await loginStart("?remix=work_42&inviteCode=ABCD");
    expect(state).not.toContain("work_42");
    expect(stored.get("linuxdo_oauth_state")).toBe(state + ":work_42");
    expect(stored.get("linuxdo_invite_code")).toBe("ABCD");
    const response = await callback(state);
    expect(response.headers.get("location")).toBe(local + "/create?remix=work_42");
    expect(attachSessionCookie).toHaveBeenCalledTimes(1);
    expect(stored.size).toBe(0);
  });

  it("discards expired or mismatched intent before identity exchange", async () => {
    await loginStart("?remix=work_42");
    const response = await callback("another-attempt");
    expect(new URL(response.headers.get("location")!).pathname).toBe("/login");
    expect(exchangeLinuxDoToken).not.toHaveBeenCalled();
    expect(attachSessionCookie).not.toHaveBeenCalled();
    expect(stored.size).toBe(0);
  });

  it.each(["", "?remix=one&remix=two", "?remix=bad/path"])(
    "keeps ordinary OAuth landing for invalid or absent intent: %s", async (query) => {
      const state = await loginStart(query);
      expect(stored.get("linuxdo_oauth_state")).toBe(state);
      expect((await callback(state)).headers.get("location")).toBe(local + "/create");
    },
  );

  it("allows a first-time user with a verified transaction to supply the required invitation and retry", async () => {
    vi.mocked(findOrCreateOAuthUser).mockResolvedValue({ ok: false, reason: "invite_required" });
    const state = await loginStart("?remix=work_42");
    const response = await callback(state);
    const destination = new URL(response.headers.get("location")!);
    expect(destination.pathname).toBe("/login");
    expect(destination.searchParams.get("remix")).toBe("work_42");
    expect(destination.searchParams.get("error")).toContain("邀请码");
    expect(attachSessionCookie).not.toHaveBeenCalled();
    expect(stored.size).toBe(0);
  });

  it("does not override settings when linking an existing account", async () => {
    vi.mocked(readSession).mockResolvedValue({ userId: "user-1", role: "user" });
    const state = await loginStart("?remix=work_42");
    expect((await callback(state)).headers.get("location")).toBe(local + "/settings?linked=linuxdo");
    expect(attachSessionCookie).not.toHaveBeenCalled();
  });
});
