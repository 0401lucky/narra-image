import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockCheckGenerationInput,
  mockDownloadExternalImage,
  mockFindGeneration,
  mockFindPrecharge,
  mockTransaction,
  mockGetActiveChannels,
  mockIsGatewayEnabled,
  mockRequireApiUser,
  mockRunExternalGeneration,
  mockRunViaGateway,
} = vi.hoisted(() => ({
  mockCheckGenerationInput: vi.fn(),
  mockDownloadExternalImage: vi.fn(),
  mockFindGeneration: vi.fn(),
  mockFindPrecharge: vi.fn(),
  mockTransaction: vi.fn(),
  mockGetActiveChannels: vi.fn(),
  mockIsGatewayEnabled: vi.fn(),
  mockRequireApiUser: vi.fn(),
  mockRunExternalGeneration: vi.fn(),
  mockRunViaGateway: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: { $transaction: mockTransaction } }));

vi.mock("@/lib/moderation/check", () => ({
  checkGenerationInput: mockCheckGenerationInput,
}));

vi.mock("@/lib/external-api/source-images", () => ({
  downloadExternalImage: mockDownloadExternalImage,
}));
vi.mock("@/lib/storage/managed-image-storage", () => ({
  resolveManagedImageUrl: vi.fn(async () => null),
  readManagedImage: vi.fn(),
}));

vi.mock("@/lib/server/api-auth", () => ({
  requireApiUser: mockRequireApiUser,
}));

vi.mock("@/lib/generation/external-api", () => ({
  runExternalGeneration: mockRunExternalGeneration,
}));

vi.mock("@/lib/generation/gateway-client", () => ({
  forwardGenerationQuery: vi.fn(async ({ jobId }: { jobId: string }) =>
    new Response(JSON.stringify({ id: jobId, status: "succeeded", object: "image.generation" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  ),
  isGatewayEnabled: mockIsGatewayEnabled,
  runExternalGenerationViaGateway: mockRunViaGateway,
}));

vi.mock("@/lib/providers/built-in-provider", () => ({
  getActiveChannels: mockGetActiveChannels,
}));

import { POST as chatPost } from "@/app/v1/chat/completions/route";
import { GET as generationGet } from "@/app/v1/generations/[id]/route";
import { POST as imageEditPost } from "@/app/v1/images/edits/route";
import { POST as imagePost } from "@/app/v1/images/generations/route";
import { GET as modelsGet } from "@/app/v1/models/route";
import { POST as responsesPost } from "@/app/v1/responses/route";
import { GET as rootModelsGet } from "@/app/models/route";
import { POST as rootImageEditPost } from "@/app/images/edits/route";
import { POST as rootImagePost } from "@/app/images/generations/route";
import { POST as rootResponsesPost } from "@/app/responses/route";

const auth = {
  apiKey: {
    id: "key_1",
    keyPrefix: "narra_sk_test",
    name: "测试 Key",
  },
  user: {
    avatarUrl: null,
    credits: 500,
    email: "user@example.com",
    id: "user_1",
    nickname: null,
    role: "user" as const,
  },
};

const completedJob = {
  createdAt: new Date("2026-05-05T12:00:00.000Z"),
  id: "job_1",
  images: [
    {
      height: 1024,
      url: "https://example.com/out.png",
      width: 1024,
    },
  ],
  model: "gpt-image-2",
};
const imageBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function jsonRequest(path: string, body: unknown, method = "POST") {
  return new Request(`http://localhost${path}`, {
    body: method === "GET" ? null : JSON.stringify(body),
    headers: {
      Authorization: "Bearer narra_sk_test",
      "Content-Type": "application/json",
    },
    method,
  });
}

function kelivoJsonRequest(path: string, body: unknown) {
  return new Request(`http://localhost${path}`, {
    body: JSON.stringify(body),
    headers: {
      Authorization: "Bearer narra_sk_test",
      "Content-Type": "application/json",
      "User-Agent": "Kelivo",
    },
    method: "POST",
  });
}

function multipartRequest(path: string, formData: FormData) {
  const req = new Request(`http://localhost${path}`, {
    body: formData,
    headers: {
      Authorization: "Bearer narra_sk_test",
    },
    method: "POST",
  });
  req.formData = async () => formData;
  return req;
}

describe("OpenAI 兼容外部 API", () => {
  beforeEach(() => {
    process.env.AUTH_SECRET = "unit-test-secret";
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/test";
    process.env.GATEWAY_ENABLED = "false";

    mockDownloadExternalImage.mockReset();
    mockFindGeneration.mockReset();
    mockFindPrecharge.mockReset().mockResolvedValue(null);
    mockTransaction.mockReset().mockImplementation((read) => read({
      generationJob: { findFirst: mockFindGeneration },
      gatewayGifPrecharge: { findFirst: mockFindPrecharge },
    }));
    mockGetActiveChannels.mockReset();
    mockRequireApiUser.mockReset();
    mockRunExternalGeneration.mockReset();
    mockIsGatewayEnabled.mockReset().mockReturnValue(false);
    mockRunViaGateway.mockReset().mockResolvedValue(
      new Response(JSON.stringify({ created: 1777982400, data: [], generation_id: "job_1" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    mockDownloadExternalImage.mockResolvedValue({
      data: Buffer.from([1, 2, 3]),
      fileName: "source-1.png",
      mimeType: "image/png",
    });
    mockRequireApiUser.mockResolvedValue(auth);
    mockRunExternalGeneration.mockResolvedValue(completedJob);
    mockCheckGenerationInput.mockReset().mockResolvedValue({ allowed: true });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(imageBytes, {
          headers: {
            "content-length": String(imageBytes.length),
            "content-type": "image/png",
          },
        }),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each([false, true])("GIF 生成和两种参考图编辑保留动画参数（网关 %s）", async (gateway) => {
    mockIsGatewayEnabled.mockReturnValue(gateway);
    const downstream = gateway ? mockRunViaGateway : mockRunExternalGeneration;
    if (gateway) downstream.mockImplementation(async () => Response.json({ data: [], generation_id: "job_1" }));
    const generation = await rootImagePost(jsonRequest("/images/generations", { prompt: "做动图", output_format: "gif" }));
    expect(generation.status).toBe(200);
    expect(downstream.mock.calls.at(-1)?.[0].input).toMatchObject({
      outputFormat: "gif", count: 1, outputCompression: null, gifFrameCount: undefined, gifFrameDurationMs: 150,
    });
    const edit = await imageEditPost(jsonRequest("/v1/images/edits", {
      prompt: "动起来", outputFormat: "gif", frame_count: 8, frame_duration_ms: 100, image: "https://example.test/in.png",
    }));
    expect(edit.status).toBe(200);
    expect(downstream.mock.calls.at(-1)?.[0].input).toMatchObject({
      gifFrameCount: 8, gifFrameDurationMs: 100, generationType: "image_to_image",
      sourceImages: [{ fileName: "source-1.png" }],
    });
    const form = new FormData();
    form.set("prompt", "动起来");
    form.set("output_format", "gif");
    form.set("frame_count", "8");
    form.set("frame_duration_ms", "100");
    form.set("image", new File([imageBytes], "test.png", { type: "image/png" }));
    const uploaded = await rootImageEditPost(multipartRequest("/images/edits", form));
    expect(uploaded.status).toBe(200);
    expect(downstream.mock.calls.at(-1)?.[0].input).toMatchObject({
      gifFrameCount: 8, gifFrameDurationMs: 100, sourceImages: [{ fileName: "test.png", data: imageBytes }],
    });
  });

  it.each([
    { frame_count: 1 }, { frame_count: 25 }, { frame_count: null }, { frame_count: "8" },
    { frame_duration_ms: 40 }, { frame_duration_ms: 55 }, { frame_duration_ms: 1010 },
    { n: 2 }, { count: 1, n: 2 }, { output_compression: null }, { outputCompression: 0 },
    { outputFormat: "png" }, { frame_count: 2.5 }, { frame_duration_ms: "" },
  ])("GIF 非法参数在审核或扣费前拒绝：%j", async (invalid) => {
    const resp = await imagePost(jsonRequest("/v1/images/generations", {
      prompt: "测试动画", output_format: "gif", ...invalid,
    }));
    expect(resp.status).toBe(400);
    expect(mockRunExternalGeneration).not.toHaveBeenCalled();
    expect(mockCheckGenerationInput).not.toHaveBeenCalled();
  });

  it.each([[2, 50], [24, 1000]])("接受 GIF 边界帧数和时长 %i / %i", async (frames, ms) => {
    const resp = await imagePost(jsonRequest("/v1/images/generations", {
      prompt: "测试动画", output_format: "gif", frame_count: frames, frame_duration_ms: ms,
    }));
    expect(resp.status).toBe(200);
  });

  it("拒绝重复 JSON 字段及 multipart 的浮点/重复字段", async () => {
    const response = await imagePost(new Request("http://localhost/v1/images/generations", {
      method: "POST", body: '{"prompt":"测试动画","output_format":"gif","frame_count":2,"frame_count":8}',
    }));
    expect(response.status).toBe(400);
    const form = new FormData();
    form.set("prompt", "动起来");
    form.set("output_format", "gif");
    form.set("frame_duration_ms", "1e2");
    expect((await imageEditPost(multipartRequest("/v1/images/edits", form))).status).toBe(400);
    form.set("frame_duration_ms", "100");
    form.append("frame_duration_ms", "120");
    expect((await imageEditPost(multipartRequest("/v1/images/edits", form))).status).toBe(400);
    expect(mockRunExternalGeneration).not.toHaveBeenCalled();
  });

  it("静态格式拒绝动画参数, GIF 编辑缺参考图不提交", async () => {
    const resp = await imagePost(jsonRequest("/v1/images/generations", { prompt: "测试动画", frame_count: 4 }));
    expect(resp.status).toBe(400);
    const edit = await imageEditPost(jsonRequest("/v1/images/edits", { prompt: "测试动画", output_format: "gif" }));
    expect(edit.status).toBe(400);
    expect(mockRunExternalGeneration).not.toHaveBeenCalled();
  });

  it("Base64 超限保留原成功任务 ID，查不到的任务返回 404", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { headers: { "content-length": "26214401" } })));
    const resp = await imagePost(jsonRequest("/v1/images/generations", {
      prompt: "测试动画", output_format: "gif", response_format: "b64_json",
    }));
    await expect(resp.json()).resolves.toMatchObject({ generation_id: "job_1", error: { code: "GENERATION_IMAGE_B64_FAILED" } });
    mockFindGeneration.mockResolvedValueOnce(null);
    const result = await generationGet(jsonRequest("/v1/generations/nope", null, "GET"), { params: Promise.resolve({ id: "nope" }) });
    expect(result.status).toBe(404);
  });

  it("/v1/images/generations 返回图片生成结果", async () => {
    const response = await imagePost(
      jsonRequest("/v1/images/generations", {
        prompt: "测试提示词",
        size: "1024x1024",
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      created: 1777982400,
      data: [
        {
          height: 1024,
          url: "https://example.com/out.png",
          width: 1024,
        },
      ],
      generation_id: "job_1",
    });
    expect(mockRunExternalGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKeyId: "key_1",
        input: expect.objectContaining({
          generationType: "text_to_image",
          prompt: "测试提示词",
        }),
      }),
    );
  });

  it("/v1/images/generations 内容审核命中时返回 OpenAI 错误且不生成", async () => {
    mockCheckGenerationInput.mockReset();
    mockCheckGenerationInput.mockResolvedValueOnce({
      allowed: false,
      message: "提交内容包含违规描述，已拒绝生成",
    });

    const response = await imagePost(
      jsonRequest("/v1/images/generations", {
        prompt: "违规描述",
        size: "1024x1024",
      }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: expect.objectContaining({
        message: "提交内容包含违规描述，已拒绝生成",
      }),
    });
    expect(mockRunExternalGeneration).not.toHaveBeenCalled();
    expect(mockRunViaGateway).not.toHaveBeenCalled();
  });

  it("/v1/images/generations 支持 Cherry Studio 常用的 b64_json 返回", async () => {
    const response = await imagePost(
      jsonRequest("/v1/images/generations", {
        prompt: "测试提示词",
        response_format: "b64_json",
        size: "1024x1024",
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      created: 1777982400,
      data: [
        {
          b64_json: imageBytes.toString("base64"),
          height: 1024,
          url: "https://example.com/out.png",
          width: 1024,
        },
      ],
      generation_id: "job_1",
    });
    expect(fetch).toHaveBeenCalledWith("https://example.com/out.png");
  });

  it("/v1/images/edits 支持 Kelivo 的远程参考图 JSON 请求", async () => {
    const response = await imageEditPost(
      jsonRequest("/v1/images/edits", {
        images: [{ image_url: "https://example.com/source.png" }],
        model: "gpt-image-2",
        prompt: "把背景改成蓝色",
        response_format: "url",
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      created: 1777982400,
      data: [
        {
          height: 1024,
          url: "https://example.com/out.png",
          width: 1024,
        },
      ],
      generation_id: "job_1",
    });
    expect(mockDownloadExternalImage).toHaveBeenCalledWith(
      "https://example.com/source.png",
      0,
    );
    expect(mockRunExternalGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          generationType: "image_to_image",
          prompt: "把背景改成蓝色",
          sourceImages: [
            {
              data: Buffer.from([1, 2, 3]),
              fileName: "source-1.png",
              mimeType: "image/png",
            },
          ],
        }),
      }),
    );
  });

  it("/v1/images/edits 对 Kelivo 请求提前发送 JSON 保活", async () => {
    let finishGeneration: (job: typeof completedJob) => void = () => {};
    mockRunExternalGeneration.mockReturnValue(
      new Promise<typeof completedJob>((resolve) => {
        finishGeneration = resolve;
      }),
    );

    const response = await imageEditPost(
      kelivoJsonRequest("/v1/images/edits", {
        images: [{ image_url: "https://example.com/source.png" }],
        model: "gpt-image-2",
        prompt: "改成赛博朋克色调",
        response_format: "url",
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");

    const reader = response.body?.getReader();
    expect(reader).toBeTruthy();
    const decoder = new TextDecoder();
    const firstChunk = await reader!.read();
    expect(decoder.decode(firstChunk.value)).toBe(" \n");

    finishGeneration(completedJob);

    let rest = "";
    while (true) {
      const chunk = await reader!.read();
      if (chunk.done) break;
      rest += decoder.decode(chunk.value);
    }

    expect(JSON.parse(rest.trim())).toEqual({
      created: 1777982400,
      data: [
        {
          height: 1024,
          url: "https://example.com/out.png",
          width: 1024,
        },
      ],
      generation_id: "job_1",
    });
  });

  it("/v1/images/edits 支持 Kelivo 的 multipart image[] 上传", async () => {
    const formData = new FormData();
    formData.append("model", "gpt-image-2");
    formData.append("prompt", "改成胶片质感");
    formData.append("image[]", new File([new Uint8Array([7, 8, 9])], "source.png", {
      type: "image/png",
    }));

    const response = await imageEditPost(
      multipartRequest("/v1/images/edits", formData),
    );

    expect(response.status).toBe(200);
    expect(mockRunExternalGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          generationType: "image_to_image",
          prompt: "改成胶片质感",
          sourceImages: [
            {
              data: Buffer.from([7, 8, 9]),
              fileName: "source.png",
              mimeType: "image/png",
            },
          ],
        }),
      }),
    );
  });

  it("根路径别名兼容未填写 /v1 的客户端", async () => {
    const imageResponse = await rootImagePost(
      jsonRequest("/images/generations", {
        prompt: "根路径文生图",
      }),
    );

    expect(imageResponse.status).toBe(200);

    mockGetActiveChannels.mockResolvedValue([
      {
        defaultModel: "gpt-image-2",
        models: ["gpt-image-2"],
      },
    ]);

    const modelsResponse = await rootModelsGet(
      new Request("http://localhost/models", {
        headers: { Authorization: "Bearer narra_sk_test" },
      }),
    );

    expect(modelsResponse.status).toBe(200);
    await expect(modelsResponse.json()).resolves.toEqual({
      data: [
        { id: "gpt-image-2", object: "model", owned_by: "narra-image" },
      ],
      object: "list",
    });
  });

  it("/v1/chat/completions 将最后一条 user 消息转成生图请求", async () => {
    const response = await chatPost(
      jsonRequest("/v1/chat/completions", {
        messages: [
          { role: "system", content: "你是图片生成器" },
          { role: "user", content: "画一张海报" },
        ],
        model: "narra-image",
      }),
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.object).toBe("chat.completion");
    expect(json.choices[0].message.content).toContain("https://example.com/out.png");
    expect(json.usage).toEqual({
      completion_tokens: 0,
      prompt_tokens: 0,
      total_tokens: 0,
    });
    expect(mockRunExternalGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          generationType: "text_to_image",
          prompt: "画一张海报",
        }),
      }),
    );
  });

  it("/v1/chat/completions 兼容 stream=true 的客户端", async () => {
    const response = await chatPost(
      jsonRequest("/v1/chat/completions", {
        messages: [{ role: "user", content: "画一张流式兼容测试图" }],
        model: "narra-image",
        stream: true,
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const text = await response.text();
    expect(text).toContain('"object":"chat.completion.chunk"');
    expect(text).toContain("https://example.com/out.png");
    expect(text).toContain("data: [DONE]");
    expect(mockRunExternalGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          prompt: "画一张流式兼容测试图",
        }),
      }),
    );
  });

  it.each([
    { state: "DELETED", stream: false },
    { state: "DELETED", stream: true },
    { state: "DELETING", stream: false },
    { state: "DELETING", stream: true },
  ])("/v1/chat/completions 拒绝 $state 图片，stream=$stream 不输出失效地址", async ({ state, stream }) => {
    mockRunExternalGeneration.mockResolvedValue({
      ...completedJob,
      images: [{ ...completedJob.images[0], mediaAssetId: "managed_asset", mediaAsset: { state, activeObjectId: null } }],
    });
    const response = await chatPost(jsonRequest("/v1/chat/completions", {
      messages: [{ role: "user", content: "画一张海报" }], stream,
    }));

    expect(response.status).toBe(410);
    expect(response.headers.get("content-type")).toContain("application/json");
    const result = await response.json();
    expect(result).toMatchObject({ error: { code: "IMAGE_UNAVAILABLE" } });
    expect(JSON.stringify(result)).not.toContain(completedJob.images[0].url);
  });

  it("/v1/chat/completions 支持 image_url 参考图并转为图生图", async () => {
    const response = await chatPost(
      jsonRequest("/v1/chat/completions", {
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "按这张图改成手绘风" },
              { type: "image_url", image_url: { url: "https://example.com/source.png" } },
            ],
          },
        ],
      }),
    );

    expect(response.status).toBe(200);
    expect(mockDownloadExternalImage).toHaveBeenCalledWith(
      "https://example.com/source.png",
      0,
    );
    expect(mockRunExternalGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          generationType: "image_to_image",
          sourceImages: [
            {
              data: Buffer.from([1, 2, 3]),
              fileName: "source-1.png",
              mimeType: "image/png",
            },
          ],
        }),
      }),
    );
  });

  it("/v1/responses 支持 OpenAI image_generation 工具生图", async () => {
    const response = await responsesPost(
      jsonRequest("/v1/responses", {
        input: "创建一个风和日丽的日漫街景",
        model: "gpt-5.5",
        tools: [
          {
            output_format: "jpeg",
            quality: "high",
            size: "1024x1024",
            type: "image_generation",
          },
        ],
      }),
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json).toMatchObject({
      created_at: 1777982400,
      id: "resp_job_1",
      model: "gpt-5.5",
      object: "response",
      output_text: "",
      status: "completed",
    });
    expect(json.output).toEqual([
      {
        id: "ig_job_1_1",
        result: imageBytes.toString("base64"),
        status: "completed",
        type: "image_generation_call",
      },
    ]);
    expect(mockRunExternalGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          generationType: "text_to_image",
          model: "gpt-5.5",
          outputCompression: 100,
          outputFormat: "jpeg",
          prompt: "创建一个风和日丽的日漫街景",
          quality: "high",
          size: "1024x1024",
        }),
      }),
    );
  });

  it("/v1/responses 兼容 stream=true 的 Responses 生图客户端", async () => {
    const response = await responsesPost(
      jsonRequest("/v1/responses", {
        input: [
          {
            content: "请生成以下描述的图片：流式测试图",
            role: "user",
          },
        ],
        model: "gpt-5.4",
        stream: true,
        tools: [{ output_format: "png", type: "image_generation" }],
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const text = await response.text();
    expect(text).toContain("event: response.output_item.done");
    expect(text).toContain("event: response.completed");
    expect(text).toContain(imageBytes.toString("base64"));
    expect(text).toContain("data: [DONE]");
    expect(mockRunExternalGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          model: "gpt-5.4",
          outputFormat: "png",
          prompt: "请生成以下描述的图片：流式测试图",
        }),
      }),
    );
  });

  it("根路径 /responses 兼容未填写 /v1 的客户端", async () => {
    const response = await rootResponsesPost(
      jsonRequest("/responses", {
        input: "根路径 responses 生图",
        model: "gpt-5.4",
        tools: [{ type: "image_generation" }],
      }),
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.model).toBe("gpt-5.4");
    expect(json.output[0].type).toBe("image_generation_call");
  });

  it("/v1/models 返回内置渠道模型列表", async () => {
    mockGetActiveChannels.mockResolvedValue([
      {
        defaultModel: "gpt-image-2",
        models: ["gpt-image-2", "seedream"],
      },
    ]);

    const response = await modelsGet(
      new Request("http://localhost/v1/models", {
        headers: { Authorization: "Bearer narra_sk_test" },
      }),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      data: [
        { id: "gpt-image-2", object: "model", owned_by: "narra-image" },
        { id: "seedream", object: "model", owned_by: "narra-image" },
      ],
      object: "list",
    });
  });

  it("回查缺失任务与待认领预扣共享同一个快照，只返回当前 Key 的待办", async () => {
    mockFindGeneration.mockResolvedValue(null);
    mockFindPrecharge.mockResolvedValueOnce({ model: "gif", createdAt: completedJob.createdAt });
    const read = () => generationGet(jsonRequest("/v1/generations/job_1", undefined, "GET"), {
      params: Promise.resolve({ id: "job_1" }),
    });
    const pending = await read();
    expect(pending.status).toBe(200);
    expect(await pending.json()).toMatchObject({ id: "job_1", status: "pending", images: [], model: "gif" });
    expect(mockTransaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "RepeatableRead" });
    expect(mockFindPrecharge).toHaveBeenCalledWith(expect.objectContaining({
      where: { jobId: "job_1", apiKeyId: auth.apiKey.id, userId: auth.user.id },
    }));
    const missing = await read();
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: { code: "GENERATION_NOT_FOUND" } });
  });

  it("/v1/generations/:id 只查询当前 API Key 创建的任务", async () => {
    mockFindGeneration.mockResolvedValue({
      createdAt: new Date("2026-05-05T12:00:00.000Z"),
      errorMessage: null,
      id: "job_1",
      images: [
        {
          height: 1024,
          id: "img_1",
          url: "https://example.com/out.png",
          width: 1024,
        },
      ],
      model: "gpt-image-2",
      status: "SUCCEEDED",
    });

    const response = await generationGet(
      new Request("http://localhost/v1/generations/job_1", {
        headers: { Authorization: "Bearer narra_sk_test" },
      }),
      { params: Promise.resolve({ id: "job_1" }) },
    );

    expect(response.status).toBe(200);
    expect(mockFindPrecharge).not.toHaveBeenCalled();
    expect(mockFindGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          apiKeyId: "key_1",
          clientSource: "API",
          id: "job_1",
        }),
      }),
    );
    await expect(response.json()).resolves.toEqual({
      created: 1777982400,
      error: null,
      id: "job_1",
      images: [
        {
          availability: "available",
          height: 1024,
          id: "img_1",
          url: "https://example.com/out.png",
          width: 1024,
        },
      ],
      model: "gpt-image-2",
      object: "image.generation",
      status: "succeeded",
    });
  });

  it.each([
    { state: "DELETED", availability: "cleaned" },
    { state: "DELETING", availability: "unavailable" },
    { state: "QUARANTINED", availability: "unavailable" },
  ])("/v1/generations/:id 保留 $state 任务终态且不公开失效图片地址", async ({ state, availability }) => {
    mockFindGeneration.mockResolvedValue({
      createdAt: completedJob.createdAt, errorMessage: null, id: "job_1", model: completedJob.model, status: "SUCCEEDED",
      images: [{ ...completedJob.images[0], id: "img_1", mediaAssetId: "managed_asset", mediaAsset: { state, activeObjectId: null } }],
    });
    const response = await generationGet(jsonRequest("/v1/generations/job_1", undefined, "GET"), { params: Promise.resolve({ id: "job_1" }) });
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result).toMatchObject({ id: "job_1", status: "succeeded", error: null, images: [{ id: "img_1", url: null, availability }] });
    expect(JSON.stringify(result)).not.toContain(completedJob.images[0].url);
    expect(JSON.stringify(result)).not.toMatch(/mediaAssetId|activeObjectId/);
  });
  it("/v1/generations/:id projects an adopted result to its stable public URL", async () => {
    vi.stubEnv("APP_URL", "https://app.unit.invalid");
    const publicToken = "c".repeat(64);
    const rawImage = { ...completedJob.images[0], id: "img_1", mediaAssetId: "asset", mediaAsset: { state: "AVAILABLE", activeObjectId: "local-copy", publicToken } };
    mockFindGeneration.mockResolvedValue({ ...completedJob, errorMessage: null, status: "SUCCEEDED", images: [rawImage] });
    const response = await generationGet(jsonRequest("/v1/generations/job_1", undefined, "GET"), { params: Promise.resolve({ id: "job_1" }) });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.images).toEqual([{ id: "img_1", height: 1024, width: 1024, availability: "available", url: `https://app.unit.invalid/media/images/${publicToken}` }]);
    expect(rawImage.url).toBe(completedJob.images[0].url);
    expect(JSON.stringify(payload)).not.toMatch(/mediaAsset|publicToken|local-copy/);
  });

  it("/v1/images/generations 网关开启时转发并透传 Go 响应", async () => {
    mockIsGatewayEnabled.mockReturnValue(true);
    const gatewayResponse = new Response(
      JSON.stringify({ created: 1, data: [{ url: "https://go.test/a.png" }], generation_id: "job_1" }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
    mockRunViaGateway.mockResolvedValue(gatewayResponse);

    const response = await imagePost(
      jsonRequest("/v1/images/generations", {
        prompt: "测试提示词",
        size: "1024x1024",
      }),
    );

    expect(response.status).toBe(200);
    expect(mockRunViaGateway).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKeyId: "key_1",
        endpoint: "images.generations",
        input: expect.objectContaining({ prompt: "测试提示词" }),
      }),
    );
    await expect(response.json()).resolves.toEqual({
      created: 1,
      data: [{ url: "https://go.test/a.png" }],
      generation_id: "job_1",
    });
    expect(mockRunExternalGeneration).not.toHaveBeenCalled();
  });

  it("/v1/chat/completions 网关开启时透传 SSE 响应", async () => {
    mockIsGatewayEnabled.mockReturnValue(true);
    const sseBody = "data: {\"choices\":[]}\n\ndata: [DONE]\n\n";
    mockRunViaGateway.mockResolvedValue(
      new Response(sseBody, {
        status: 200,
        headers: { "content-type": "text/event-stream; charset=utf-8" },
      }),
    );

    const response = await chatPost(
      jsonRequest("/v1/chat/completions", {
        messages: [{ content: "画一只猫", role: "user" }],
        stream: true,
      }),
    );

    expect(response.status).toBe(200);
    expect(mockRunViaGateway).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: "chat.completions", stream: true }),
    );
    await expect(response.text()).resolves.toBe(sseBody);
    expect(mockRunExternalGeneration).not.toHaveBeenCalled();
  });

  it("/v1/generations/:id 网关开启时转发查询", async () => {
    mockIsGatewayEnabled.mockReturnValue(true);
    const response = await generationGet(
      jsonRequest("/v1/generations/job_1", undefined, "GET"),
      { params: Promise.resolve({ id: "job_1" }) },
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      id: "job_1",
      object: "image.generation",
      status: "succeeded",
    });
    expect(mockFindGeneration).not.toHaveBeenCalled();
  });

  it("/v1/responses 网关开启时转发并透传 Go 响应", async () => {
    mockIsGatewayEnabled.mockReturnValue(true);
    mockRunViaGateway.mockResolvedValue(
      new Response(JSON.stringify({ id: "resp_1", object: "response", status: "completed" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const response = await responsesPost(
      jsonRequest("/v1/responses", {
        input: "创建一个风和日丽的日漫街景",
        model: "gpt-5.5",
        tool_choice: { type: "image_generation" },
        tools: [
          {
            output_format: "jpeg",
            quality: "high",
            size: "1024x1024",
            type: "image_generation",
          },
        ],
      }),
    );

    expect(response.status).toBe(200);
    expect(mockRunViaGateway).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: "responses",
        toolChoice: { type: "image_generation" },
        tools: [expect.objectContaining({ type: "image_generation" })],
      }),
    );
    await expect(response.json()).resolves.toEqual({
      id: "resp_1",
      object: "response",
      status: "completed",
    });
    expect(mockRunExternalGeneration).not.toHaveBeenCalled();
  });

  it("/v1/images/generations 网关开启时对 Kelivo 提前发送 JSON 保活", async () => {
    mockIsGatewayEnabled.mockReturnValue(true);
    mockRunViaGateway.mockResolvedValue(
      new Response(JSON.stringify({ created: 1, data: [{ url: "https://go.test/a.png" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const response = await imagePost(
      kelivoJsonRequest("/v1/images/generations", {
        prompt: "测试提示词",
        size: "1024x1024",
      }),
    );

    expect(response.status).toBe(200);
    expect(mockRunViaGateway).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: "images.generations" }),
    );
    const text = await response.text();
    expect(text).toContain("https://go.test/a.png");
    expect(mockRunExternalGeneration).not.toHaveBeenCalled();
  });
});
