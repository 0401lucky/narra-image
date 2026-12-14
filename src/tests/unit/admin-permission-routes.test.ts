// @vitest-environment node
import { readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AdminAccessError, type AdminPermission } from "@/lib/admin-permissions";

const { requireAdminRecord } = vi.hoisted(() => ({ requireAdminRecord: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/server/current-user", () => ({ requireAdminRecord }));

type Scope = AdminPermission | "owner" | "scoped-summary" | "retired";

// The public API contract, independent of the check inside each handler. Adding
// a new route requires deciding who may use it, even if the UI has no links yet.
const routes: Record<string, Scope | Record<string, Scope>> = {
  "api-config": "owner",
  "api-keys/[id]": "owner",
  "benefits/check-in": "benefits.manage",
  "benefits/creator": "benefits.manage",
  "benefits/creator/audit": "benefits.manage",
  "benefits/creator/ledger": "benefits.manage",
  "benefits/creator/reversal": "benefits.manage", // also users.credits; see creator-risk-routes
  "benefits/creator/risk": "benefits.manage",
  "benefits/creator/suspension": "benefits.manage",
  "benefits/showcase-config": "owner",
  channels: "owner",
  "channels/[id]": "owner",
  generations: "generations.manage",
  "generations/[id]": "generations.manage",
  "generations/[id]/feature": "works.review",
  "generations/cleanup-failed": "generations.manage",
  invites: "invites.manage",
  "invites/[id]": "invites.manage",
  "invites/batches/[id]": "invites.manage",
  "invites/batches/[id]/export": "invites.manage",
  "invites/used": "invites.manage",
  "login-cover": "owner",
  "moderation/config": "owner",
  "moderation/reviews": "moderation.read",
  "moderation/summary": "moderation.read",
  "moderation/words": "moderation.read",
  oauth: "owner",
  "prompt-sources": "prompts.manage",
  "prompt-sources/sync": "prompts.manage",
  "provider-config": { GET: "owner", PATCH: "retired" },
  "redeem-codes": "redeemCodes.manage",
  "redeem-codes/batches/[id]": "redeemCodes.manage",
  "redeem-codes/batches/[id]/export": "redeemCodes.manage",
  storage: "storage.cleanup",
  "storage/cleanup": "storage.cleanup",
  "storage/cleanup/preview": "storage.cleanup",
  "storage/imgbed": "owner",
  "storage/jobs/[id]": "storage.cleanup",
  "storage/jobs/[id]/cancel": "storage.cleanup",
  "storage/policy": "owner",
  "system-status": "scoped-summary",
  turnstile: "owner",
  users: "users.read",
  "users/[id]": { DELETE: "owner", GET: "users.read" },
  "users/[id]/ban": "users.ban",
  "users/[id]/credits": "users.credits",
  "users/[id]/role": "owner",
  "works/[id]/review": "works.review",
  "works/batch-review": "works.review",
};

const apiRoot = path.resolve("src/app/api/admin");

describe("后台业务 API 授权契约", () => {
  beforeEach(() => {
    vi.stubEnv("AUTH_SECRET", "synthetic-admin-permissions-unit-test-secret");
    vi.stubEnv("DATABASE_URL", "postgres://unit:unit@127.0.0.1:1/test");
    requireAdminRecord.mockRejectedValue(new AdminAccessError());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("覆盖全部后台路由", () => {
    const handlers = readdirSync(apiRoot, { encoding: "utf8", recursive: true })
      .map(String)
      .filter((file) => path.basename(file) === "route.ts")
      .map((file) => path.dirname(file).split(path.sep).join("/"));
    expect(handlers.sort()).toEqual(Object.keys(routes).sort());
  });

  it.each(Object.entries(routes))("%s 每个业务方法必须验证对应权限", async (name, scope) => {
    const file = pathToFileURL(path.join(apiRoot, name, "route.ts")).href;
    const route = await import(/* @vite-ignore */ file);
    const methods = Object.keys(route).filter((key) => /^(GET|POST|PATCH|DELETE|PUT|OPTIONS|HEAD)$/.test(key));
    expect(methods.length).toBeGreaterThan(0);
    for (const method of methods) {
      requireAdminRecord.mockClear();
      const expected = typeof scope === "string" ? scope : scope[method];
      expect(expected).toBeDefined();
      const result = await route[method](
        new Request("https://unit.example.com/api/admin/" + name, { method }),
        { params: Promise.resolve({ id: "example" }) },
      );
      if (expected === "retired") {
        expect(result.status).toBe(410);
        continue;
      }
      expect(result.status, method).toBe(403);
      expect(requireAdminRecord.mock.calls[0], method).toEqual(
        expected === "scoped-summary" ? [] : [expected],
      );
    }
  });
});
