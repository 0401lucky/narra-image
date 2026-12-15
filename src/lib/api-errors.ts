export class ApiAuthError extends Error {
  status = 401;

  constructor(message: string) {
    super(message);
  }
}

export class ApiRateLimitError extends Error {
  status = 429;

  constructor(message: string) {
    super(message);
  }
}

export class ApiTimeoutError extends Error {
  status = 504;
  code?: string;
  jobId?: string;

  constructor(message: string, options: { code?: string; jobId?: string } = {}) {
    super(message);
    this.code = options.code;
    this.jobId = options.jobId;
  }
}

export class ApiImageResponseError extends Error {
  readonly status = 400;

  constructor(readonly jobId: string, readonly code: "GENERATION_IMAGE_B64_FAILED" | "IMAGE_UNAVAILABLE") {
    super(code === "GENERATION_IMAGE_B64_FAILED"
      ? "无法返回 b64_json，请用 generation_id 查询原图 URL"
      : "生成图片暂不可用，请用 generation_id 查询");
  }
}
