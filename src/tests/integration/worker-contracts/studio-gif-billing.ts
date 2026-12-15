import { randomUUID } from "node:crypto";
import { expect, vi } from "vitest";
import { createPrismaClient } from "../../../../prisma/create-prisma-client";
import { encryptProviderSecret } from "@/lib/providers/provider-secret";

// Called only from the existing runner-owned disposable DB suite. Mock the
// session and policy gates, not the request parser, provider lookup, enqueue,
// conditional debit, duplicate detection, or cancellation transaction.
export async function exerciseStudioGifBilling(connectionString: string) {
  const db = createPrismaClient({ connectionString, log: [] });
  const userId = randomUUID();
  let sessionUserId = userId;
  const model = "gpt-image-2.6";
  const fixtureSecret = randomUUID();
  const channelId = randomUUID();
  vi.doMock("@/lib/db", () => ({ db }));
  vi.doMock("@/lib/env", () => ({ getEnv: () => ({
    AUTH_SECRET: fixtureSecret, WORKER_CONTRACTS_V1_ENABLED: true, IMAGE_STORAGE_MANAGED_ENABLED: false,
    APP_URL: "https://studio.invalid",
  }) }));
  vi.doMock("@/lib/server/current-user", () => ({
    requireCurrentUserRecord: () => db.user.findUniqueOrThrow({ where: { id: sessionUserId } }),
  }));
  vi.doMock("@/lib/auth/turnstile", () => ({ requireTurnstile: async () => {} }));
  vi.doMock("@/lib/moderation/check", () => ({ checkGenerationInput: async () => ({ allowed: true }) }));
  try {
    const { POST } = await import("@/app/api/generate/route");
    const { failGenerationJobAndRefund } = await import("@/lib/generation/job-refund");
    await db.user.create({ data: { id: userId, email: userId + "@example.test", credits: 30 } });
    const defaults = await db.providerChannel.create({ data: {
      id: channelId, name: "gif fixture", slug: "gif-" + channelId, defaultModel: model,
      apiKeyEncrypted: await encryptProviderSecret("no-network", fixtureSecret),
      baseUrl: "https://provider.invalid", creditCost: 10,
    } });
    expect(defaults).toMatchObject({ gifModels: [], gifFrameCount: 4, gifFrameCreditCost: 5 });
    const submit = (id: string, prompt = "looping landscape") => POST(new Request("https://studio.invalid/api/generate", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        outputFormat: "gif", model, channelId, prompt,
        gifQuotedFrameCount: 4, gifFrameDurationMs: 200, gifQuotedCredits: 30, gifRequestId: id,
      }),
    }));
    const balance = async () => (await db.user.findUniqueOrThrow({ where: { id: userId } })).credits;
    const requestId = randomUUID();
    expect((await submit(requestId)).status).toBe(409);
    await db.providerChannel.update({ where: { id: channelId }, data: { gifModels: [model], gifFrameCount: 6 } });
    const responses = await Promise.all(Array.from({ length: 4 }, () => submit(requestId)));
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200]);
    const ids = await Promise.all(responses.map(async (response) => (await response.json()).data.generation.id));
    expect(new Set(ids).size).toBe(1);
    expect(await balance()).toBe(0);
    expect((await submit(requestId, "different prompt")).status).toBe(409);
    expect(await db.generationJob.count({ where: { userId } })).toBe(1);
    const jobId = ids[0];
    await db.providerChannel.update({ where: { id: channelId }, data: { gifFrameCreditCost: 7 } });
    expect((await submit(requestId)).status).toBe(200);
    expect((await submit(randomUUID())).status).toBe(409);
    const outcomes = await Promise.all([
      failGenerationJobAndRefund({ jobId, errorMessage: "cancelled before handoff" }),
      failGenerationJobAndRefund({ jobId, errorMessage: "cancelled before handoff" }),
    ]);
    expect(outcomes.reduce((sum, outcome) => sum + outcome.refundedCredits, 0)).toBe(30);
    expect(await balance()).toBe(30);
    expect(await db.generationJob.findUniqueOrThrow({ where: { id: jobId } })).toMatchObject({
      gifFrameCount: 4, gifFrameDurationMs: 200, gifBaseCreditCost: 10, gifFrameCreditCost: 5, creditsSpent: 0, refundAppliedAt: expect.any(Date),
    });
    await db.providerChannel.update({ where: { id: channelId }, data: { gifFrameCreditCost: 5 } });
    const competing = await Promise.all([submit(randomUUID()), submit(randomUUID())]);
    expect(competing.map((r) => r.status).sort()).toEqual([200, 402]);
    expect(await balance()).toBe(0);
    expect(await db.generationJob.count({ where: { userId } })).toBe(2);

    // Another account can use the same client key but must never get the
    // first account's result or debit that account.
    sessionUserId = randomUUID();
    await db.user.create({ data: { id: sessionUserId, email: sessionUserId + "@example.test", credits: 40 } });
    const secondUser = await submit(requestId);
    expect(secondUser.status).toBe(200);
    expect((await secondUser.json()).data.generation.id).not.toBe(jobId);
    expect((await db.user.findUniqueOrThrow({ where: { id: sessionUserId } })).credits).toBe(10);
    expect(await balance()).toBe(0);
  } finally {
    vi.doUnmock("@/lib/db");
    vi.doUnmock("@/lib/env");
    vi.doUnmock("@/lib/server/current-user");
    vi.doUnmock("@/lib/auth/turnstile");
    vi.doUnmock("@/lib/moderation/check");
    await db.providerChannel.deleteMany({ where: { id: channelId } }).finally(() => db.$disconnect());
  }
}
