import { randomUUID } from "node:crypto";
import { expect, vi } from "vitest";
import { createPrismaClient } from "../../../../prisma/create-prisma-client";
import { hashApiKey } from "@/lib/api-keys";

// Runner-owned disposable PostgreSQL only. A separate connection commits the
// same atomic precharge → job handoff as Go, exactly after the first read.
export async function exerciseGifResultConsistency(connectionString: string) {
  vi.resetModules();
  const writer = createPrismaClient({ connectionString, log: [] });
  const userId = randomUUID();
  const jobId = randomUUID();
  const apiKeyId = randomUUID();
  const token = randomUUID();
  const otherToken = randomUUID();
  const model = "gif-test";
  const requestHash = "a".repeat(64);
  let transfer = false;
  const db = writer.$extends({
    query: {
      generationJob: {
        async findFirst({ args, query }) {
          const job = await query(args);
          if (transfer && !job) {
            transfer = false;
            await writer.$transaction([
              writer.gatewayGifPrecharge.delete({ where: { jobId } }),
              writer.generationJob.create({ data: {
                id: jobId, apiKeyId, userId, model, clientSource: "API", workerManaged: true,
                providerMode: "BUILT_IN", providerChannelId: "fixture", contractVersion: 1,
                handoffState: "NOT_STARTED", count: 1, outputFormat: "gif", prompt: "fixture", size: "auto",
                gifRequestId: jobId, gifRequestHash: requestHash, gifFrameCount: 4, gifFrameDurationMs: 120,
                gifBaseCreditCost: 10, gifFrameCreditCost: 5, creditsSpent: 30,
              } }),
            ]);
          }
          return job;
        },
      },
    },
  });
  vi.doMock("@/lib/db", () => ({ db }));
  vi.doMock("@/lib/server/current-user", () => ({ getCurrentUserRecord: async () => ({ id: userId }) }));
  vi.doMock("next/server", async (actual) => ({ ...await actual<typeof import("next/server")>(), after: () => undefined }));
  try {
    const { GET: apiGet } = await import("@/app/v1/generations/[id]/route");
    const { GET: poll } = await import("@/app/api/me/generations/[id]/route");
    const { GET: history } = await import("@/app/api/me/generations/route");
    const context = { params: Promise.resolve({ id: jobId }) };
    const api = (key: string) => apiGet(new Request("https://test.invalid/v1/generations/" + jobId, {
      headers: { Authorization: "Bearer " + key },
    }), context);
    await writer.user.create({ data: { id: userId, email: userId + "@example.test", credits: 70 } });
    await writer.apiKey.createMany({ data: [token, otherToken].map((key, index) => ({
      id: index ? randomUUID() : apiKeyId, userId, keyHash: hashApiKey(key), keyPrefix: "test", name: "fixture",
    })) });
    await writer.gatewayGifPrecharge.create({ data: { jobId, apiKeyId, userId, credits: 30, requestHash, model } });
    expect((await api(otherToken)).status).toBe(404);
    transfer = true;
    const during = await api(token);
    expect(transfer).toBe(false);
    expect(during.status).toBe(200);
    expect(await during.json()).toMatchObject({ id: jobId, status: "pending", images: [] });
    expect(await writer.gatewayGifPrecharge.count({ where: { jobId } })).toBe(0);

    const createdAt = new Date();
    const outputs = ["png", "gif", "webp", "gif"].map((extension, index) => ({
      id: "c" + index, jobId, createdAt, url: "https://media.invalid/" + index + "." + extension,
    }));
    await writer.generationJob.update({
      where: { id: jobId },
      data: { status: "SUCCEEDED", handoffState: "RESOLVED", images: { createMany: {
        data: [...outputs].reverse().map(({ id, createdAt, url }) => ({ id, createdAt, url })),
      } } },
    });
    expect((await api(otherToken)).status).toBe(404);
    const completed = await (await api(token)).json();
    expect(completed.status).toBe("succeeded");
    const detail = await (await poll(new Request("https://test.invalid/api/me/generations/" + jobId), context)).json();
    const regular = await (await history()).json();
    const studio = await (await history(new Request("https://test.invalid/api/me/generations?scope=studio"))).json();
    for (const job of [completed, detail.data.generation, regular.data.generations[0], studio.data.generations[0]]) {
      expect(job.images.map((image: { url: string }) => image.url)).toEqual(outputs.map((image) => image.url));
    }
    expect((await writer.user.findUniqueOrThrow({ where: { id: userId } })).credits).toBe(70);
  } finally {
    vi.doUnmock("@/lib/db");
    vi.doUnmock("@/lib/server/current-user");
    vi.doUnmock("next/server");
    vi.resetModules();
    await writer.$disconnect();
  }
}
