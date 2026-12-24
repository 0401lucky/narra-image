// @vitest-environment node
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), challenge: vi.fn(), env: vi.fn(), channel: vi.fn(),
  readJob: vi.fn(), readLockedJob: vi.fn(), readLockedChannel: vi.fn(),
  create: vi.fn(), charge: vi.fn(), transaction: vi.fn(), close: vi.fn(), reserve: vi.fn(),
  aliases: vi.fn(), resolveAsset: vi.fn(), persist: vi.fn(), refund: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: {
  imageUrlAlias: { findMany: mocks.aliases }, $transaction: mocks.transaction, generationJob: { findUnique: mocks.readJob },
} }));
vi.mock("@/lib/env", () => ({ getEnv: mocks.env }));
vi.mock("@/lib/auth/turnstile", () => ({ requireTurnstile: mocks.challenge }));
vi.mock("@/lib/server/current-user", () => ({ requireCurrentUserRecord: mocks.auth }));
vi.mock("@/lib/moderation/check", () => ({ checkGenerationInput: async () => ({ allowed: true }) }));
vi.mock("@/lib/providers/built-in-provider", () => ({
  getGenerationChannelById: mocks.channel,
  generationChannelModelSnapshot: (ch: {defaultModel: string}) => [ch.defaultModel],
}));
vi.mock("@/lib/storage/managed-image-storage", () => ({
  resolveManagedImageUrl: mocks.resolveAsset, reserveManagedImageOutputs: mocks.reserve, bindManagedImageOutputs: vi.fn(),
  closeManagedImageReservation: mocks.close,
}));
vi.mock("@/lib/storage/persist-generated-image", () => ({ persistGeneratedImage: mocks.persist }));
vi.mock("@/lib/generation/job-refund", () => ({ failGenerationJobAndRefund: mocks.refund }));

import { POST } from "@/app/api/generate/route";
import { calculateGifCreditCost } from "@/lib/credits";
import { parseGenerateRequest } from "@/lib/generation/parse-generate-request";
import { generationOutputFormatSchema, channelCreateSchema, channelUpdateSchema } from "@/lib/validators";

const model = "gpt-image-2.6";
const channel = {
  id: "channel-a", creditCost: 10, gifFrameCount: 4, gifFrameCreditCost: 5,
  gifModels: [model], defaultModel: model, models: [],
};
const base = {
  model, outputFormat: "gif", generationType: "text_to_image", count: 1, channelId: channel.id,
  prompt: "looping water", gifQuotedCredits: 30, gifQuotedFrameCount: 4, gifRequestId: randomUUID(),
};
const json = (overrides: Record<string, unknown> = {}) => new Request("https://app.invalid/api/generate", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...base, ...overrides }),
});

function edit(fileBytes = "source") {
  const data = new FormData();
  for (const [name, value] of Object.entries({ ...base, generationType: "image_to_image" })) data.set(name, String(value));
  data.set("referenceImages", new File([fileBytes], "demo.png", { type: "image/png" }));
  return new Request("https://app.invalid/api/generate", { method: "POST", body: data });
}

describe("studio GIF quote and admission", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.env.mockReturnValue({ WORKER_CONTRACTS_V1_ENABLED: true, APP_URL: "https://app.invalid" });
    mocks.auth.mockResolvedValue({ id: "creator", credits: 30 });
    mocks.channel.mockResolvedValue(channel);
    mocks.readLockedChannel.mockResolvedValue([channel]);
    mocks.aliases.mockResolvedValue([]);
    mocks.readJob.mockResolvedValue(null);
    mocks.readLockedJob.mockResolvedValue(null);
    mocks.persist.mockResolvedValue("data:image/png;base64,ZXhhbXBsZQ==");
    mocks.reserve.mockResolvedValue(null);
    mocks.close.mockResolvedValue(undefined);
    mocks.create.mockImplementation(({ data }) => ({
      clientSource: "WEB", ...data, id: "job-a", images: [], videos: [], createdAt: new Date(), updatedAt: new Date(),
    }));
    mocks.charge.mockResolvedValue({ count: 1 });
    mocks.transaction.mockImplementation((fn) => fn({
      imageUrlAlias: { findMany: mocks.aliases }, $executeRaw: vi.fn(), $queryRaw: mocks.readLockedChannel,
      generationJob: { findUnique: mocks.readLockedJob, create: mocks.create },
      user: { updateMany: mocks.charge },
    }));
  });

  it("quotes exactly one animation and keeps the shared static enum closed", async () => {
    expect(calculateGifCreditCost(channel)).toBe(30);
    expect(calculateGifCreditCost({ ...channel, gifFrameCreditCost: 2 })).toBe(18);
    expect(generationOutputFormatSchema.safeParse("gif").success).toBe(false);
    for (const input of [json({ outputCompression: 60 }), edit()]) {
      const parsed = await parseGenerateRequest(input);
      expect(parsed).toMatchObject({
        outputFormat: "gif", outputCompression: null, count: 1,
        gifQuote: { gifQuotedCredits: 30, gifQuotedFrameCount: 4, gifRequestId: base.gifRequestId },
      });
    }
  });

  function mixedEdit(order?: string, repeatedOrder?: string) {
    const data = new FormData();
    for (const [name, value] of Object.entries({ ...base, generationType: "image_to_image" })) data.set(name, String(value));
    for (const name of ["first", "last"]) data.append("referenceImages", new File([name], name + ".png", { type: "image/png" }));
    data.append("referenceImageUrls", "https://library.invalid/middle");
    if (order !== undefined) data.set("referenceOrder", order);
    if (repeatedOrder !== undefined) data.append("referenceOrder", repeatedOrder);
    return new Request("https://app.invalid/api/generate", { method: "POST", body: data });
  }

  it.each([
    { order: "file,url,file", expected: ["first", "https://library.invalid/middle", "last"] },
    { order: undefined, expected: ["first", "last", "https://library.invalid/middle"] },
  ])("queues files and validated URLs in the declared order (legacy: files first): $order", async ({ order, expected }) => {
    mocks.resolveAsset.mockResolvedValue({ asset: { state: "AVAILABLE" }, object: { state: "READY" } });
    mocks.persist.mockImplementation(({buffer}: {buffer: Buffer}) => buffer.toString());
    const response = await POST(mixedEdit(order));
    expect(response.status).toBe(200);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      sourceImageUrls: expected, creditsSpent: 30,
    }) }));
    mocks.readJob.mockResolvedValue(mocks.create.mock.results[0].value);
    expect((await POST(mixedEdit(order ?? "file,file,url"))).status).toBe(200);
    const changed = await POST(mixedEdit("url,file,file"));
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ code: "GIF_REQUEST_CONFLICT" });
    expect(mocks.charge).toHaveBeenCalledOnce();
    expect(mocks.persist).toHaveBeenCalledTimes(2);
  });

  it.each([["url,file"], ["file,url,url"], ["file,word,file"], ["file,url,file", "file,url,file"]])(
    "rejects an ambiguous or incomplete order before side effects: %s", async (order: string, second?: string) => {
      const response = await POST(mixedEdit(order, second));
      expect(response.status).toBe(400);
      expect(mocks.persist).not.toHaveBeenCalled();
      expect(mocks.resolveAsset).not.toHaveBeenCalled();
      expect(mocks.reserve).not.toHaveBeenCalled();
      expect(mocks.charge).not.toHaveBeenCalled();
    },
  );

  it("validates admin defaults, bounds and explicit model opt-in", () => {
    const config = { apiKey: "fixture", baseUrl: "https://test.invalid", name: "test", slug: "test", defaultModel: model };
    expect(channelCreateSchema.parse(config)).toMatchObject({ gifModels: [], gifFrameCount: 4, gifFrameCreditCost: 5 });
    expect(channelCreateSchema.safeParse({ ...config, gifModels: ["not-configured"] }).success).toBe(false);
    for (const invalid of [{ gifFrameCount: 1 }, { gifFrameCount: 25 }, { gifFrameCreditCost: -1 },
      { gifFrameCreditCost: 1.1 }, { gifFrameCreditCost: 10001 }, { gifModels: [model, model] }]) {
      expect(channelUpdateSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it.each([
    { count: 2 }, { providerMode: "custom" }, { channelId: "__env__" }, { channelId: undefined },
    { generationType: "text_to_video" }, { generationType: "image_to_image" }, { gifRequestId: "bad" },
    { gifQuotedCredits: undefined }, { gifQuotedFrameCount: 1 }, { gifQuotedFrameCount: 25 },
    { gifFrameDurationMs: 49 }, { gifFrameDurationMs: 151 }, { gifFrameDurationMs: 1010 },
  ])("rejects unsupported or invalid request %o before charging", async (input) => {
    expect((await POST(json(input))).status).toBe(400);
    expect(mocks.charge).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it("does not admit GIF to a legacy worker queue", async () => {
    mocks.env.mockReturnValue({ WORKER_CONTRACTS_V1_ENABLED: false });
    expect((await POST(json())).status).toBe(409);
    expect(mocks.charge).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it("rejects unauthorised model or changed price before reserving or uploading", async () => {
    mocks.channel.mockResolvedValueOnce({ ...channel, gifModels: [] });
    for (const request of [edit(), json({ gifQuotedCredits: 10 }), json({ gifQuotedFrameCount: 6 })]) {
      const response = await POST(request);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: "GIF_QUOTE_CHANGED" });
    }
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(mocks.charge).not.toHaveBeenCalled();
  });

  it.each([{ rows: [] }, { rows: [{ ...channel, gifFrameCreditCost: 6 }] }, { rows: [{ ...channel, gifModels: [] }] }])(
    "a price or capability change while preparing cannot reach create/debit (%#)", async ({ rows }) => {
      mocks.readLockedChannel.mockResolvedValue(rows);
      const response = await POST(json());
      expect(response.status).toBe(409);
      expect(mocks.create).not.toHaveBeenCalled();
      expect(mocks.charge).not.toHaveBeenCalled();
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it.each([
    { baseCredits: 0, frames: 2, perFrame: 0, total: 0 },
    { baseCredits: 10000, frames: 24, perFrame: 10000, total: 250000 },
  ])("uses the stored quote at the pricing boundaries: $total", async ({ baseCredits, frames, perFrame, total }) => {
    const configured = { ...channel, creditCost: baseCredits, gifFrameCount: frames, gifFrameCreditCost: perFrame };
    mocks.channel.mockResolvedValue(configured);
    mocks.readLockedChannel.mockResolvedValue([configured]);
    mocks.auth.mockResolvedValue({ id: "creator", credits: total });
    const response = await POST(json({ gifQuotedFrameCount: frames, gifQuotedCredits: total }));
    expect(response.status).toBe(200);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      creditsSpent: total, gifFrameCount: frames, gifFrameCreditCost: perFrame, gifBaseCreditCost: baseCredits,
    }) }));
    if (total === 0) expect(mocks.charge).not.toHaveBeenCalled();
    else expect(mocks.charge).toHaveBeenCalledWith({
      where: { id: "creator", credits: { gte: total } }, data: { credits: { decrement: total } },
    });
  });

  it("charges selected frames at the locked rate and binds duration to the replay key", async () => {
    const selected = { gifQuotedFrameCount: 8, gifQuotedCredits: 50, gifFrameDurationMs: 250 };
    mocks.auth.mockResolvedValue({ id: "creator", credits: 50 });
    expect((await POST(json(selected))).status).toBe(200);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      creditsSpent: 50, gifFrameCount: 8, gifFrameDurationMs: 250,
    }) }));
    mocks.readJob.mockResolvedValue(mocks.create.mock.results[0].value);
    expect((await POST(json(selected))).status).toBe(200);
    expect((await POST(json({ ...selected, gifFrameDurationMs: 200 }))).status).toBe(409);
    expect(mocks.charge).toHaveBeenCalledOnce();
  });

  it("never replays a job owned by the Images API, even with the same digest", async () => {
    expect((await POST(json())).status).toBe(200);
    mocks.readJob.mockResolvedValue({ ...mocks.create.mock.results[0].value, clientSource: "API" });
    const response = await POST(json());
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "GIF_REQUEST_CONFLICT" });
    expect(mocks.charge).toHaveBeenCalledOnce();
  });

  it("checks both balance and transactional concurrent debit", async () => {
    mocks.auth.mockResolvedValueOnce({ id: "creator", credits: 29 });
    expect((await POST(json())).status).toBe(402);
    expect(mocks.transaction).not.toHaveBeenCalled();
    mocks.charge.mockResolvedValueOnce({ count: 0 });
    expect((await POST(json())).status).toBe(402);
    expect(mocks.refund).not.toHaveBeenCalled();
  });

  it("stores the quote, binds replay to user and reference bytes, and does not charge twice", async () => {
    const response = await POST(edit());
    expect(response.status).toBe(200);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      gifFrameCount: 4, gifBaseCreditCost: 10, gifFrameCreditCost: 5, gifRequestId: base.gifRequestId,
      gifRequestHash: expect.stringMatching(/^[a-f0-9]{64}$/), outputCompression: null,
      creditsSpent: 30, count: 1, contractVersion: 1, handoffState: "NOT_STARTED",
    }) }));
    expect(mocks.charge).toHaveBeenCalledWith({
      where: { id: "creator", credits: { gte: 30 } }, data: { credits: { decrement: 30 } },
    });
    const stored = mocks.create.mock.results[0].value;
    mocks.auth.mockResolvedValue({ id: "creator", credits: 0 });
    mocks.readJob.mockResolvedValue(stored);
    expect((await POST(edit())).status).toBe(200);
    const conflict = await POST(edit("different-reference"));
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ code: "GIF_REQUEST_CONFLICT" });
    expect(mocks.readJob).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId_gifRequestId: { userId: "creator", gifRequestId: base.gifRequestId } },
    }));
    expect(mocks.persist).toHaveBeenCalledOnce();
    expect(mocks.challenge).toHaveBeenCalledOnce();
    expect(mocks.charge).toHaveBeenCalledOnce();
  });

  it("replays an overlapping transaction and recovers an ambiguous COMMIT without touching its reservation", async () => {
    expect((await POST(json())).status).toBe(200);
    const stored = mocks.create.mock.results[0].value;
    mocks.readLockedJob.mockResolvedValueOnce(stored);
    expect((await POST(json())).status).toBe(200);
    expect(mocks.close).toHaveBeenCalledOnce();
    mocks.transaction.mockRejectedValueOnce(new Error("lost acknowledgement"));
    mocks.readJob.mockResolvedValueOnce(null).mockResolvedValueOnce(stored);
    expect((await POST(json())).status).toBe(200);
    mocks.transaction.mockRejectedValueOnce(new Error("timeout"));
    expect((await POST(json())).status).toBe(503);
    expect(mocks.charge).toHaveBeenCalledOnce();
    expect(mocks.refund).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
