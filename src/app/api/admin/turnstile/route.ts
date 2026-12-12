import { z } from "zod";

import {
  getTurnstileConfig,
  updateTurnstileConfig,
} from "@/lib/auth/turnstile";
import { requireAdminRecord } from "@/lib/server/current-user";
import {
  jsonAdminError,
  jsonOk,
  parseJsonBody,
} from "@/lib/server/http";

const patchSchema = z.object({
  isEnabled: z.boolean().optional(),
  siteKey: z.string().nullable().optional(),
  secretKey: z.string().nullable().optional(),
  protectLogin: z.boolean().optional(),
  protectRegister: z.boolean().optional(),
  protectInviteRedeem: z.boolean().optional(),
  protectGenerate: z.boolean().optional(),
});

function serialize(cfg: Awaited<ReturnType<typeof getTurnstileConfig>>) {
  return {
    isEnabled: cfg.isEnabled,
    siteKey: cfg.siteKey ?? "",
    secretConfigured: Boolean(cfg.secretEncrypted),
    protectLogin: cfg.protectLogin,
    protectRegister: cfg.protectRegister,
    protectInviteRedeem: cfg.protectInviteRedeem,
    protectGenerate: cfg.protectGenerate,
    updatedAt: cfg.updatedAt.toISOString(),
  };
}

export async function GET() {
  try {
    await requireAdminRecord("owner");
    const cfg = await getTurnstileConfig();
    return jsonOk({ config: serialize(cfg) });
  } catch (error) {
    return jsonAdminError(error, 403);
  }
}

export async function PATCH(request: Request) {
  try {
    await requireAdminRecord("owner");
    const body = patchSchema.parse(await parseJsonBody(request));
    const cfg = await updateTurnstileConfig(body);
    return jsonOk({ config: serialize(cfg) });
  } catch (error) {
    return jsonAdminError(error);
  }
}
