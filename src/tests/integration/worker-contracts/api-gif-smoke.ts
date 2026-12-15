// @vitest-environment node
// Opt-in: fresh loopback PostgreSQL plus a real local Worker with managed storage.
import { createServer, type IncomingMessage } from "node:http";
import { once } from "node:events";
import { vi } from "vitest";

import { hashApiKey } from "@/lib/api-keys";
import { db } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { encryptProviderSecret } from "@/lib/providers/provider-secret";
import { POST as generate } from "@/app/v1/images/generations/route";
import { POST as edit } from "@/app/v1/images/edits/route";
import { GET as query } from "@/app/v1/generations/[id]/route";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGMMyBNhwAaYsIoOWgkAqbAA4qcoD58AAAAASUVORK5CYII=";
const GIF_2 = "R0lGODlhCAAIAIEAAAoUoAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAACAAIAAAIDwABCBxIsKDBgwgTKkwYEAAh+QQBDAABACwAAAAACAAIAIEyFKAAAAAAAAAAAAAIDwABCBxIsKDBgwgTKkwYEAA7";
const GIF_3 = "R0lGODlhCAAIAIEAADIUoAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAACAAIAAAIDwABCBxIsKDBgwgTKkwYEAAh+QQBDAABACwAAAAACAAIAIFaFKAAAAAAAAAAAAAIDwABCBxIsKDBgwgTKkwYEAAh+QQBDgABACwAAAAACAAIAIGCFKAAAAAAAAAAAAAIDwABCBxIsKDBgwgTKkwYEAA7";
const MODEL = "api-gif-smoke-model";

vi.mock("next/server", async (actual) => ({
  ...await actual<typeof import("next/server")>(),
  after: () => undefined,
}));
vi.mock("@/lib/external-api/source-images", () => ({
  downloadExternalImage: async (url: string) => {
    if (url !== "https://fixture.example.test/reference.png") throw new Error("Unknown synthetic reference");
    return { fileName: "reference.png", mimeType: "image/png", data: Buffer.from(PNG, "base64") };
  },
}));

if (process.env.WORKER_CONTRACTS_REQUIRE_DB !== "1" ||
    process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL ||
    !getEnv().DATABASE_URL ||
    new URL(getEnv().DATABASE_URL).hostname !== "127.0.0.1" ||
    !getEnv().WORKER_CONTRACTS_V1_ENABLED || !getEnv().IMAGE_STORAGE_MANAGED_ENABLED ||
    new URL(getEnv().WORKER_INTERNAL_URL).hostname !== "127.0.0.1") {
  throw new Error("Run API GIF smoke only against an isolated loopback DB and local Worker");
}

const owner = "api_gif_smoke_owner";
const token = "smoke-fixture-key-never-production";
const outsider = "smoke-other-fixture-key";
const requests: { format: unknown; frames: number; duration: number; ref: boolean; path: string }[] = [];
const MODE = getEnv().GATEWAY_ENABLED ? "gateway" : "direct";

async function capture(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const part of request) chunks.push(Buffer.from(part));
  const bytes = Buffer.concat(chunks);
  const contentType = request.headers["content-type"] ?? "";
  const ref = request.url?.endsWith("/edits") ?? false;
  const fields = ref
    ? await new Response(new Uint8Array(bytes), { headers: { "content-type": contentType } }).formData()
    : null;
  const json = fields ? null : JSON.parse(bytes.toString()) as Record<string, unknown>;
  const param = (key: string) => fields?.get(key) ?? json?.[key];
  const imageFile = fields ? [...fields.values()].find((entry): entry is File => entry instanceof File) : null;
  requests.push({
    format: param("output_format"), frames: Number(param("frame_count")), duration: Number(param("frame_duration_ms")),
    ref: imageFile != null && Buffer.from(await imageFile.arrayBuffer()).toString("base64") === PNG,
    path: request.url ?? "",
  });
  return String(param("prompt"));
}

const provider = createServer(async (incoming, response) => {
  try {
    const prompt = await capture(incoming);
    if (prompt === "late finish") await new Promise((resolve) => setTimeout(resolve, 1500));
    const data = (prompt === "all static" ? [PNG] :
      prompt === "too many" ? [GIF_2, PNG, GIF_3, PNG, GIF_2] :
      prompt === "bad and valid" ? ["R0lGODlh", GIF_3] :
      [GIF_2, PNG, GIF_3, PNG]).map((b64_json) => ({ b64_json }));
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ data }));
  } catch {
    response.writeHead(400).end();
  }
});

function jsonRequest(route: string, input: Record<string, unknown>) {
  return new Request(`http://127.0.0.1${route}`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, prompt: "animate a star", output_format: "gif", response_format: "b64_json", ...input }),
  });
}

async function get(id: string, key = token) {
  return query(new Request("http://127.0.0.1/v1/generations/" + id, { headers: { authorization: `Bearer ${key}` } }),
    { params: Promise.resolve({ id }) });
}

async function checkResult(response: Response, frames: number, duration: number, ref = false, outputs = [GIF_2, PNG, GIF_3, PNG]) {
  const result = await response.json();
  expect(response.status, JSON.stringify(result).slice(0, 500)).toBe(200);
  expect(result.data.map((item: { b64_json: string }) => item.b64_json)).toEqual(outputs);
  const job = await db.generationJob.findUniqueOrThrow({ where: { id: result.generation_id }, include: { attempts: true } });
  expect(job).toMatchObject({ clientSource: "API", gifFrameCount: frames, gifFrameDurationMs: duration,
    creditsSpent: 10 + frames * 5, gifRequestId: result.generation_id });
  expect(job.attempts).toHaveLength(1);
  expect(requests.at(-1)).toMatchObject({ format: "gif", frames, duration, ref });
  const again = await get(result.generation_id);
  expect(again.status).toBe(200);
  expect((await again.json()).images.map((item: { url: string }) => item.url))
    .toEqual(result.data.map((item: { url: string }) => item.url));
  expect((await get(result.generation_id, outsider)).status).toBe(404);
}

describe(`API GIF smoke: ${MODE}`, () => {
  beforeAll(async () => {
    provider.listen(0, "127.0.0.1");
    await once(provider, "listening");
    const address = provider.address();
    if (!address || typeof address === "string") throw new Error("Invalid fixture address");
    await db.user.create({ data: { id: owner, email: "api-gif-smoke@example.test", credits: 1000 } });
    for (const raw of [token, outsider]) await db.apiKey.create({
      data: { userId: owner, name: "local synthetic", keyHash: hashApiKey(raw), keyPrefix: "fixture" },
    });
    const apiKeyEncrypted = await encryptProviderSecret("fixture", getEnv().AUTH_SECRET);
    const data = { baseUrl: `http://127.0.0.1:${address.port}/v1`, defaultModel: MODEL, apiKeyEncrypted, creditCost: 10 };
    await db.providerChannel.create({ data: { ...data, name: "Disabled first", slug: "api-gif-disabled", sortOrder: 0 } });
    await db.providerChannel.create({ data: { ...data, name: "GIF enabled second", slug: "api-gif-enabled", sortOrder: 1, gifModels: [MODEL] } });
    await db.apiConfig.upsert({ where: { scope: "default" },
      create: { scope: "default", isEnabled: true, requestsPerMinute: 100 },
      update: { isEnabled: true, requestsPerMinute: 100 } });
  });

  afterAll(async () => {
    provider.closeAllConnections();
    provider.close();
    await db.user.deleteMany({ where: { id: owner } });
    await db.providerChannel.deleteMany({ where: { slug: { in: ["api-gif-disabled", "api-gif-enabled"] } } });
    await db.$disconnect();
  });

  it("A1/A4: uses GIF channel defaults and keeps ordered GIF/PNG bytes", async () => {
    await checkResult(await generate(jsonRequest("/v1/images/generations", {})), 4, 150);
    await db.providerChannel.update({ where: { slug: "api-gif-enabled" }, data: { gifFrameCount: 6 } });
    await checkResult(await generate(jsonRequest("/v1/images/generations", {})), 6, 150);
  }, 15000);

  it("A2: URL and multipart edits use the same quote and preserve their reference", async () => {
    await checkResult(await edit(jsonRequest("/v1/images/edits", {
      image: "https://fixture.example.test/reference.png", frame_count: 8, frame_duration_ms: 100,
    })), 8, 100, true);
    const form = new FormData();
    for (const [key, value] of Object.entries({
      model: MODEL, prompt: "animate the reference", output_format: "gif", frame_count: "8",
      frame_duration_ms: "120", response_format: "b64_json",
    })) form.set(key, value);
    form.set("image", new File([Buffer.from(PNG, "base64")], "reference.png", { type: "image/png" }));
    await checkResult(await edit(new Request("http://127.0.0.1/v1/images/edits", {
      method: "POST", body: form, headers: { authorization: `Bearer ${token}` },
    })), 8, 120, true);
  }, 15000);

  it("A2/A3: rejects unconfigured models, insufficient balance and failed uploads without net debit", async () => {
    const count = requests.length;
    const balance = (await db.user.findUniqueOrThrow({ where: { id: owner } })).credits;
    const wrongModel = await generate(jsonRequest("/v1/images/generations", { model: "unknown-model" }));
    expect(wrongModel.ok).toBe(false);

    await db.user.update({ where: { id: owner }, data: { credits: 1 } });
    try {
      const short = await generate(jsonRequest("/v1/images/generations", {}));
      expect(short.ok).toBe(false);
      expect((await db.user.findUniqueOrThrow({ where: { id: owner } })).credits).toBe(1);
    } finally {
      await db.user.update({ where: { id: owner }, data: { credits: balance } });
    }

    const broken = new FormData();
    for (const [key, value] of Object.entries({ model: MODEL, prompt: "broken upload", output_format: "gif" })) {
      broken.set(key, value);
    }
    broken.set("image", new File(["not PNG"], "broken.png", { type: "image/png" }));
    const upload = await edit(new Request("http://127.0.0.1/v1/images/edits", {
      method: "POST", body: broken, headers: { authorization: `Bearer ${token}` },
    }));
    expect(upload.ok).toBe(false);
    expect((await db.user.findUniqueOrThrow({ where: { id: owner } })).credits).toBe(balance);
    const abort = new AbortController();
    abort.abort();
    const cancelled = await generate(new Request(jsonRequest("/v1/images/generations", {}), { signal: abort.signal }));
    expect(cancelled.status).toBe(504);
    expect((await db.user.findUniqueOrThrow({ where: { id: owner } })).credits).toBe(balance);
    expect(await db.gatewayGifPrecharge.count({ where: { userId: owner } })).toBe(0);
    expect(requests).toHaveLength(count);
  }, 15000);

  it("A2: zero per-frame surcharge charges only the base price", async () => {
    const balance = (await db.user.findUniqueOrThrow({ where: { id: owner } })).credits;
    await db.providerChannel.update({ where: { slug: "api-gif-enabled" }, data: { gifFrameCreditCost: 0 } });
    try {
      const response = await generate(jsonRequest("/v1/images/generations", { frame_count: 24, response_format: "url" }));
      expect(response.status).toBe(200);
      const payload = await response.json();
      expect(payload.data).toHaveLength(4);
      expect(payload.data[0]).not.toHaveProperty("b64_json");
      expect((await db.user.findUniqueOrThrow({ where: { id: owner } })).credits).toBe(balance - 10);
    } finally {
      await db.providerChannel.update({ where: { slug: "api-gif-enabled" }, data: { gifFrameCreditCost: 5 } });
    }
  }, 15000);

  it("A3/A4: deterministic bad output refunds and mixed valid output succeeds", async () => {
    const count = requests.length;
    const balance = (await db.user.findUniqueOrThrow({ where: { id: owner } })).credits;
    const result = await generate(jsonRequest("/v1/images/generations", { prompt: "all static" }));
    expect((await result.json()).error.code).toBe("GIF_RESULT_INVALID");
    expect(requests).toHaveLength(count + 1);
    expect((await db.user.findUniqueOrThrow({ where: { id: owner } })).credits).toBe(balance);
    await checkResult(await generate(jsonRequest("/v1/images/generations", { prompt: "bad and valid" })), 6, 150, false, [GIF_3]);
    const tooMany = await generate(jsonRequest("/v1/images/generations", { prompt: "too many" }));
    expect(tooMany.ok).toBe(false);
  }, 15000);

  it("A5: waiting timeout leaves the original job queryable to its own key", async () => {
    const count = requests.length;
    const response = await generate(jsonRequest("/v1/images/generations", { prompt: "late finish" }));
    expect(response.status).toBe(504);
    const result = await response.json();
    expect(result.generation_id).toBeTruthy();
    await vi.waitFor(async () => {
      const recovered = await get(result.generation_id);
      const data = await recovered.json();
      expect(data.status).toBe("succeeded");
      expect(data.images).toHaveLength(4);
    }, { timeout: 8000 });
    expect(requests).toHaveLength(count + 1);
    const env = getEnv();
    const originalMode = env.GATEWAY_ENABLED;
    env.GATEWAY_ENABLED = !originalMode;
    try {
      const recovered = await get(result.generation_id);
      expect(await recovered.json()).toMatchObject({ id: result.generation_id, status: "succeeded" });
    } finally {
      env.GATEWAY_ENABLED = originalMode;
    }
  }, 15000);
});
