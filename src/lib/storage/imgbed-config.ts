import "server-only";

import type { Prisma } from "@prisma/client";
import { z } from "zod";

import { db as database } from "@/lib/db";
import { getEnv, isManagedImageStorageConfigured } from "@/lib/env";
import { encryptProviderSecret } from "@/lib/providers/provider-secret";
import { ImageStorageError } from "@/lib/storage/image-contract";
import {
  canProbeImgBed, normalizeImgBedOrigin,
  type ImgBedConfiguration, type ImgBedProbe, type ImgBedRetryItem, type ImgBedSettings,
} from "@/lib/storage/imgbed-settings";

const scope = "default";
const pageSize = 10;
const heartbeatLimit = 90_000;
const version = z.iso.datetime({ precision: 3 });
const settingsSchema = z.strictObject({
  // A stale page from before the migration must not opt private images into public uploads.
  mode: z.literal("DIRECT"),
  isEnabled: z.boolean(),
  baseUrl: z.string().max(300),
  uploadToken: z.string().max(4096).default(""),
  clearToken: z.boolean().default(false),
  expectedUpdatedAt: version.nullable(),
});
const target = { expectedUpdatedAt: version.nullable(), expectedBaseUrl: z.string().min(1).max(300) };
const actionSchema = z.discriminatedUnion("action", [
  z.strictObject({ ...target, action: z.literal("probe"), requestId: z.uuid() }),
  z.strictObject({
    ...target, action: z.enum(["retry", "reconcile"]),
    imageId: z.string().min(1).max(128), expectedJobUpdatedAt: version,
  }),
]);

function invalid(message: string): never {
  throw new z.ZodError([{ code: "custom", path: [], message }]);
}

function conflict(): never {
  throw new ImageStorageError("IMAGE_POLICY_CONFLICT");
}

const reasons: Record<string, string> = {
  CONFIG_INVALID: "图床配置无效，请检查地址、令牌和受管理存储。",
  CONFIG_CHANGED: "配置已变更，请刷新后重试。",
  UPLOAD_REJECTED: "未能上传，请检查图床连接和上传权限。",
  UPLOAD_UNCERTAIN: "无法确认图床是否已写入，只核对原文件，不重复上传。",
  READBACK_FAILED: "未能回读完全一致的原图，请检查下载权限和压缩设置。",
  INVALID_RESPONSE: "图床未返回符合要求的永久文件标识，已停止重试。",
  SOURCE_UNAVAILABLE: "暂时无法读取受管理副本。",
  PROMOTION_FAILED: "尚未完成存储切换，已保留原副本。",
  TEST_INTERRUPTED: "验证中断，测试图可能已上传。",
  FORMAT_UNSUPPORTED: "原图格式不支持。",
};

// Never return a remote response, path, URL, or arbitrary worker error string.
function reason(code: string | null) {
  if (!code) return null;
  return Object.hasOwn(reasons, code) ? reasons[code] : "图床操作未完成，请检查服务状态。";
}

// The pg adapter normalizes timestamp offsets without shifting wall time. Keep
// the heartbeat, readback versions and retry CAS on UTC even on non-UTC hosts.
// SET LOCAL is scoped to this transaction and cannot leak into the pool.
function withImgBedSession(operation: (db: Prisma.TransactionClient) => Promise<ImgBedSettings>) {
  return database.$transaction(async (db) => {
    await db.$executeRaw`SET LOCAL TIME ZONE 'UTC'`;
    return operation(db);
  });
}

async function readConfiguration(db: Prisma.TransactionClient): Promise<ImgBedConfiguration> {
  // No seeding on GET. Environment credentials live only in the worker, which
  // may be a separate process with different environment variables from Web.
  const [config, runtime] = await Promise.all([
    db.imgBedConfig.findUnique({
      where: { scope },
      select: { baseUrl: true, directEnabled: true, uploadTokenEncrypted: true, updatedAt: true },
    }),
    db.imgBedRuntime.findUnique({
      where: { scope },
      select: {
        source: true, isEnabled: true, baseUrl: true, hasToken: true,
        configUpdatedAt: true, errorCode: true, updatedAt: true,
      },
    }),
  ]);
  const source = config ? "DATABASE" : "ENV";
  const updatedAt = config?.updatedAt.toISOString() ?? null;
  const managedEnabled = isManagedImageStorageConfigured();
  const current = runtime && runtime.source === source &&
    (runtime.configUpdatedAt?.toISOString() ?? null) === updatedAt &&
    Math.abs(Date.now() - runtime.updatedAt.getTime()) <= heartbeatLimit ? runtime : null;
  const rawOrigin = config ? config.baseUrl : current?.baseUrl;
  const origin = normalizeImgBedOrigin(rawOrigin ?? "");
  const baseUrl = origin && origin === rawOrigin ? origin : "";
  const hasToken = Boolean(config?.uploadTokenEncrypted && baseUrl);
  const isEnabled = config?.directEnabled ?? current?.isEnabled ?? false;
  let effectiveStatus: ImgBedConfiguration["effectiveStatus"] = "UNCONFIRMED";
  if (current) {
    if (current.errorCode || (isEnabled && (!baseUrl || !managedEnabled || !current.hasToken ||
        !current.isEnabled || (config && !hasToken)))) {
      effectiveStatus = "INVALID";
    } else if ((current.baseUrl ?? "") === baseUrl && current.isEnabled === isEnabled) {
      effectiveStatus = current.isEnabled ? "ACTIVE" : "DISABLED";
    }
  }
  return {
    source, managedEnabled, isEnabled, baseUrl, hasToken, updatedAt, effectiveStatus,
    reportedAt: current?.updatedAt.toISOString() ?? null,
  };
}

function retryItem(row: {
  state: string; imageId: string; attempts: number; updatedAt: Date; reconcileOnly: boolean; lastErrorCode: string | null;
}): ImgBedRetryItem {
  const { state, imageId, attempts, lastErrorCode, reconcileOnly, updatedAt } = row;
  if (state !== "PENDING" && state !== "RUNNING" && state !== "FAILED" && state !== "UNCERTAIN") {
    throw new ImageStorageError("IMAGE_STORAGE_UNAVAILABLE");
  }
  const item: ImgBedRetryItem = {
    imageId, state, attempts, updatedAt: updatedAt.toISOString(), reason: reason(lastErrorCode), action: null,
  };
  if (lastErrorCode !== "INVALID_RESPONSE") {
    if (state === "FAILED" && !reconcileOnly) item.action = "retry";
    if (state === "UNCERTAIN" && reconcileOnly && attempts >= 5) item.action = "reconcile";
  }
  return item;
}

function probeResult(row: { state: string; updatedAt: Date; errorCode: string | null } | null): ImgBedProbe | null {
  if (!row) return null;
  const { state, errorCode, updatedAt } = row;
  if (state !== "PENDING" && state !== "RUNNING" && state !== "SUCCEEDED" &&
      state !== "FAILED" && state !== "UNCERTAIN") return null;
  return { state, reason: reason(errorCode), updatedAt: updatedAt.toISOString() };
}

async function withActivity(db: Prisma.TransactionClient, config: ImgBedConfiguration, page: number): Promise<ImgBedSettings> {
  const outstanding = { state: { in: ["FAILED", "UNCERTAIN", "PENDING", "RUNNING"] } };
  const [stored, totals, jobs, probe] = await Promise.all([
    db.generationImage.count({ where: { mediaStorage: "IMGBED" } }),
    db.imgBedRetry.groupBy({ by: ["state"], where: outstanding, _count: true }),
    db.imgBedRetry.findMany({
      where: outstanding, orderBy: [{ state: "asc" }, { updatedAt: "desc" }, { imageId: "asc" }],
      skip: (page - 1) * pageSize, take: pageSize + 1,
      select: { imageId: true, state: true, attempts: true, updatedAt: true, lastErrorCode: true, reconcileOnly: true },
    }),
    config.baseUrl ? db.imgBedProbe.findFirst({
      where: { baseUrl: config.baseUrl, configUpdatedAt: config.updatedAt },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { state: true, updatedAt: true, errorCode: true },
    }) : null,
  ]);
  const count = (state: string) => totals.find((item) => item.state === state)?._count ?? 0;
  return {
    ...config, page, hasMore: jobs.length > pageSize,
    counts: { stored, pending: count("PENDING") + count("RUNNING"), failed: count("FAILED"), uncertain: count("UNCERTAIN") },
    jobs: jobs.slice(0, pageSize).map(retryItem), probe: probeResult(probe),
  };
}

export async function getImgBedSettings(rawPage: string | null = null): Promise<ImgBedSettings> {
  if (rawPage !== null && !/^[1-9][0-9]{0,5}$/.test(rawPage)) invalid("图床任务页码不正确。");
  return withImgBedSession(async (db) => withActivity(db, await readConfiguration(db), rawPage ? Number(rawPage) : 1));
}

export async function saveImgBedSettings(body: unknown): Promise<ImgBedSettings> {
  const parsed = settingsSchema.safeParse(body);
  if (!parsed.success) invalid("图床设置格式不正确，请刷新后重试。");
  return withImgBedSession((db) => writeSettings(db, parsed.data));
}

async function writeSettings(db: Prisma.TransactionClient, input: z.infer<typeof settingsSchema>) {
  const { isEnabled, uploadToken, clearToken, expectedUpdatedAt } = input;
  const baseUrl = normalizeImgBedOrigin(input.baseUrl);
  if (baseUrl === null) invalid("请填写图床域名或 HTTPS 地址，不要带路径、参数或账号。");
  if (/[^\x21-\x7e]/.test(uploadToken)) invalid("上传令牌不能包含空格、换行或非英文字符。");
  if (clearToken && (uploadToken || isEnabled)) invalid("请先关闭直传，再清除已保存的令牌。");
  if ((uploadToken || isEnabled) && !baseUrl) invalid("请填写图床地址。");

  const current = await readConfiguration(db);
  if (current.updatedAt !== expectedUpdatedAt) conflict();
  if (isEnabled && !current.managedEnabled) invalid("请先启用受管理图片存储，再开启图床直传。");
  if (current.hasToken && current.baseUrl !== baseUrl && !uploadToken && !clearToken) {
    invalid("更换图床地址时，请重新填写上传令牌，或关闭直传并清除原令牌。");
  }
  const retain = !clearToken && current.hasToken && current.baseUrl === baseUrl;
  if (isEnabled && !uploadToken && !retain) invalid("请填写图床上传令牌。");

  // A retained secret stays encrypted in the DB. Bind both CAS and the
  // encryption key to the exact origin. Never write the legacy isEnabled flag.
  const encrypted = uploadToken
    ? await encryptProviderSecret(uploadToken, getEnv().AUTH_SECRET + "\0narra:imgbed:v1\0" + baseUrl)
    : null;
  const previous = expectedUpdatedAt ? new Date(expectedUpdatedAt) : null;
  const updatedAt = new Date(Math.max(Date.now(), (previous?.getTime() ?? 0) + 1));
  const data = { baseUrl: baseUrl || null, directEnabled: isEnabled, updatedAt };
  const result = previous
    ? await db.imgBedConfig.updateMany({
        where: { scope, updatedAt: previous, ...(retain ? { baseUrl } : {}) },
        data: { ...data, ...(retain && !uploadToken ? {} : { uploadTokenEncrypted: encrypted }) },
      })
    : await db.imgBedConfig.createMany({
        data: [{ scope, ...data, uploadTokenEncrypted: encrypted }],
        skipDuplicates: true,
      });
  if (result.count !== 1) conflict();
  return withActivity(db, {
    source: "DATABASE", managedEnabled: current.managedEnabled, isEnabled, baseUrl,
    hasToken: Boolean(encrypted || retain), updatedAt: updatedAt.toISOString(),
    effectiveStatus: "UNCONFIRMED", reportedAt: null,
  }, 1);
}

export async function runImgBedAction(body: unknown): Promise<ImgBedSettings> {
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) invalid("图床操作参数不正确，请刷新后重试。");
  return withImgBedSession((db) => enqueue(db, parsed.data));
}

async function enqueue(db: Prisma.TransactionClient, input: z.infer<typeof actionSchema>) {
  const current = await readConfiguration(db);
  if (current.updatedAt !== input.expectedUpdatedAt || current.baseUrl !== input.expectedBaseUrl) conflict();

  if (input.action === "probe") {
    if (!canProbeImgBed(current)) invalid("请先保存有效的图床地址和上传令牌，并等待服务确认。");
    // The worker rechecks both origin and revision before uploading a synthetic
    // image. The partial unique index limits all owners/tabs to one active test.
    const grant = { id: input.requestId, baseUrl: current.baseUrl, configUpdatedAt: current.updatedAt };
    const created = await db.imgBedProbe.createMany({ data: [grant], skipDuplicates: true });
    if (!created.count) {
      const existing = await db.imgBedProbe.findUnique({
        where: { id: grant.id }, select: { baseUrl: true, configUpdatedAt: true },
      });
      if (existing?.baseUrl !== grant.baseUrl || (existing.configUpdatedAt?.toISOString() ?? null) !== grant.configUpdatedAt) {
        conflict();
      }
    }
  } else {
    if (current.effectiveStatus !== "ACTIVE") invalid("请先开启图床直传并等待服务确认。");
    const readOnly = input.action === "reconcile";
    const now = new Date(Math.max(Date.now(), Date.parse(input.expectedJobUpdatedAt) + 1));
    // Never turn an unknown remote write into a new upload. Read-only retries
    // keep the original origin, file ID and reconcileOnly fence intact.
    const updated = await db.imgBedRetry.updateMany({
      where: {
        imageId: input.imageId, updatedAt: input.expectedJobUpdatedAt, leaseUntil: null, leaseToken: null,
        OR: [{ lastErrorCode: null }, { lastErrorCode: { not: "INVALID_RESPONSE" } }],
        ...(readOnly
          ? { state: "UNCERTAIN", reconcileOnly: true, attempts: 5, origin: { not: null }, fileId: { not: null } }
          : { state: "FAILED", reconcileOnly: false, origin: null, fileId: null }),
      },
      data: { state: readOnly ? "UNCERTAIN" : "PENDING", attempts: 0, readyAt: now, updatedAt: now },
    });
    if (updated.count !== 1) conflict();
  }
  return withActivity(db, current, 1);
}
