// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";

import { GET, PATCH } from "@/app/api/admin/benefits/creator/route";
import { GET as getLedger } from "@/app/api/admin/benefits/creator/ledger/route";
import { GET as getAudit } from "@/app/api/admin/benefits/creator/audit/route";
import { PATCH as setAutoApprove } from "@/app/api/admin/benefits/showcase-config/route";
import { DEFAULT_CREATOR_CONFIG, type CreatorConfig } from "@/lib/benefits/creator-rules";
import { settleImagePublication } from "@/lib/benefits/creator-settlement";
import { db } from "@/lib/db";

// The disposable runner verifies the database and owner. Only the session is synthetic.
vi.hoisted(() => vi.stubEnv("AUTH_SECRET", "synthetic-test-creator-admin-secret"));
const actorId = randomUUID();
vi.mock("@/lib/auth/session", () => ({ readSession: async () => ({ userId: actorId, role: "admin" }) }));

const url = "https://example.test/api/admin/benefits/creator";
function request(body: unknown) {
  return new Request(url, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

async function config() {
  const response = await GET();
  expect(response.status).toBe(200);
  return (await response.json()).data.config as CreatorConfig;
}

afterAll(async () => {
  await db.$disconnect();
  vi.unstubAllEnvs();
});

describe("后台激励配置：PostgreSQL 事务、撤权与审计", () => {
  it("同一版本只有一个写入者，配置重连保留；停用、撤权不影响已入账记录", async () => {
    const authorId = randomUUID();
    await db.user.createMany({ data: [
      { id: actorId, email: `${actorId}@example.test`, role: "ADMIN", adminPermissions: ["benefits.manage"] },
      { id: authorId, email: `${authorId}@example.test`, credits: 100 },
    ] });
    const original = await config();
    expect(original).toEqual(DEFAULT_CREATOR_CONFIG);
    const signup = await db.benefitConfig.findUnique({ where: { scope: "default" } });
    expect((await setAutoApprove(request({ autoApproveShowcase: true }))).status).toBe(403);
    const edit = structuredClone(original);
    edit.rules.PROMPT_SHARED.credits = 6;
    const first = await Promise.all([PATCH(request(edit)), PATCH(request(edit))]);
    expect(first.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await config()).toEqual({ ...edit, version: 1 });
    expect(await db.creatorAudit.count()).toBe(1);
    const next = await config();
    next.rules.PROMPT_SHARED.enabled = true;
    const saves = await Promise.all([PATCH(request(next)), PATCH(request(next))]);
    expect(saves.map((r) => r.status).sort()).toEqual([200, 409]);
    await db.$disconnect();
    const active = await config();
    expect(active).toEqual({ ...next, version: 2 });
    const publish = (workId: string) => db.$transaction((tx) => settleImagePublication(tx, {
      workId, authorId, promptShared: true,
    }));
    const id = randomUUID();
    await publish(id);
    active.rules.PROMPT_SHARED.enabled = false;
    expect((await PATCH(request(active))).status).toBe(200);
    await publish(randomUUID());
    expect((await db.user.findUniqueOrThrow({ where: { id: authorId } })).credits).toBe(106);
    const ledger = await getLedger(new Request(`${url}/ledger?authorId=${authorId}&workId=${id}&ruleId=PROMPT_SHARED`));
    expect((await ledger.json()).data).toMatchObject({
      total: 1, rows: [{ workId: id, workDeleted: true, credits: 6, version: 2, ruleId: "PROMPT_SHARED" }],
    });
    const audit = await getAudit(new Request(`${url}/audit?actorId=${actorId}`));
    const history = (await audit.json()).data;
    expect(history.total).toBe(3);
    expect(history.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ actorId, before: original, after: { ...edit, version: 1 } }),
      expect.objectContaining({ actorId, before: { ...edit, version: 1 }, after: { ...next, version: 2 } }),
    ]));
    expect(await db.benefitConfig.findUnique({ where: { scope: "default" } })).toEqual(signup);
    const pending = await config();
    await db.user.update({ where: { id: actorId }, data: { adminPermissions: [] } });
    expect((await GET()).status).toBe(403);
    expect((await PATCH(request(pending))).status).toBe(403);
    expect((await getLedger(new Request(url))).status).toBe(403);
    expect((await getAudit(new Request(url))).status).toBe(403);
    expect(await db.creatorAudit.count()).toBe(3);
    expect(await db.creatorLedger.count()).toBe(1);
  });
});
