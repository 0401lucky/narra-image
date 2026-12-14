import "server-only";

import { z } from "zod";

import { db } from "@/lib/db";
import { getEnv, isManagedImageStorageConfigured } from "@/lib/env";
import { encryptProviderSecret } from "@/lib/providers/provider-secret";
import { ImageStorageError } from "@/lib/storage/image-contract";
import { normalizeImgBedOrigin, type ImgBedSettings } from "@/lib/storage/imgbed-settings";

const scope = "default";
const settingsSchema = z.strictObject({
  isEnabled: z.boolean(),
  baseUrl: z.string().max(300),
  uploadToken: z.string().max(4096).default(""),
  clearToken: z.boolean().default(false),
  expectedUpdatedAt: z.iso.datetime().nullable(),
});

function invalid(message: string): never {
  throw new z.ZodError([{ code: "custom", path: [], message }]);
}

export async function getImgBedSettings(): Promise<ImgBedSettings> {
  // A missing row is meaningful: only the worker knows its process's env.
  // Do not seed a disabled row just because the owner viewed this page.
  const config = await db.imgBedConfig.findUnique({
    where: { scope },
    select: { baseUrl: true, isEnabled: true, uploadTokenEncrypted: true, updatedAt: true },
  });
  const baseUrl = normalizeImgBedOrigin(config?.baseUrl ?? "");
  return {
    configured: config !== null,
    managedEnabled: isManagedImageStorageConfigured(),
    isEnabled: config?.isEnabled ?? false,
    baseUrl: baseUrl ?? "",
    hasToken: Boolean(baseUrl && baseUrl === config?.baseUrl && config.uploadTokenEncrypted),
    updatedAt: config?.updatedAt.toISOString() ?? null,
  };
}

export async function saveImgBedSettings(body: unknown): Promise<ImgBedSettings> {
  const parsed = settingsSchema.safeParse(body);
  if (!parsed.success) invalid("图床设置格式不正确，请刷新后重试。");
  const { isEnabled, uploadToken, clearToken, expectedUpdatedAt } = parsed.data;
  const baseUrl = normalizeImgBedOrigin(parsed.data.baseUrl);
  if (baseUrl === null) invalid("请填写图床域名或 HTTPS 地址，不要带路径、参数或账号。");
  if (/[^\x21-\x7e]/.test(uploadToken)) invalid("上传令牌不能包含空格、换行或非英文字符。");
  if (clearToken && (uploadToken || isEnabled)) invalid("请先关闭归档，再清除已保存的令牌。");
  if ((uploadToken || isEnabled) && !baseUrl) invalid("请填写图床地址。");

  const current = await getImgBedSettings();
  if (current.updatedAt !== expectedUpdatedAt) throw new ImageStorageError("IMAGE_POLICY_CONFLICT");
  if (isEnabled && !current.managedEnabled) invalid("请先启用受管理图片存储，再开启图床归档。");
  if (current.hasToken && current.baseUrl !== baseUrl && !uploadToken && !clearToken) {
    invalid("更换图床地址时，请重新填写上传令牌，或关闭归档并清除原令牌。");
  }
  const retain = !clearToken && current.hasToken && current.baseUrl === baseUrl;
  if (isEnabled && !uploadToken && !retain) invalid("请填写图床上传令牌。");

  // Never decrypt or resubmit a retained secret. Both the DB compare-and-set
  // and the origin-bound encryption key prevent a token crossing domains.
  const encrypted = uploadToken
    ? await encryptProviderSecret(uploadToken, getEnv().AUTH_SECRET + "\0narra:imgbed:v1\0" + baseUrl)
    : null;
  const previous = expectedUpdatedAt ? new Date(expectedUpdatedAt) : null;
  const updatedAt = new Date(Math.max(Date.now(), (previous?.getTime() ?? 0) + 1));
  const data = { baseUrl: baseUrl || null, isEnabled, updatedAt };
  const result = previous
    ? await db.imgBedConfig.updateMany({
        where: { scope, updatedAt: previous, ...(retain ? { baseUrl } : {}) },
        data: { ...data, ...(retain && !uploadToken ? {} : { uploadTokenEncrypted: encrypted }) },
      })
    : await db.imgBedConfig.createMany({
        data: [{ scope, ...data, uploadTokenEncrypted: encrypted }],
        skipDuplicates: true,
      });
  if (result.count !== 1) throw new ImageStorageError("IMAGE_POLICY_CONFLICT");
  return {
    configured: true,
    managedEnabled: current.managedEnabled,
    isEnabled,
    baseUrl,
    hasToken: Boolean(encrypted || retain),
    updatedAt: updatedAt.toISOString(),
  };
}
