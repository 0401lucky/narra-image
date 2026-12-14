import "server-only";

import type { Prisma } from "@prisma/client";

import {
  creatorConfigSchema,
  DEFAULT_CREATOR_CONFIG,
  MAX_CREATOR_INT,
  type CreatorConfig,
} from "./creator-rules";

const scope = "default";

export async function getCreatorConfig(tx: Prisma.TransactionClient): Promise<CreatorConfig> {
  const row = await tx.creatorConfig.findUnique({ where: { scope } });
  if (!row) return structuredClone(DEFAULT_CREATOR_CONFIG);

  const settings = row.settings;
  if (settings && typeof settings === "object" && !Array.isArray(settings)) {
    const rules = settings.rules;
    if (rules && typeof rules === "object" && !Array.isArray(rules)) {
      // Future additions to the catalog stay off until an explicit edit.
      const parsed = creatorConfigSchema.safeParse({
        ...settings,
        version: row.version,
        rules: { ...DEFAULT_CREATOR_CONFIG.rules, ...rules },
      });
      if (parsed.success) return parsed.data;
    }
  }
  // Even a malformed stored policy cannot issue points or break normal work.
  return { ...structuredClone(DEFAULT_CREATOR_CONFIG), version: row.version };
}

/** Call inside the same interactive transaction as the authorization check.
 * Version 0 is create-only. A conflicting editor cannot write an audit entry. */
export async function saveCreatorConfig(
  tx: Prisma.TransactionClient,
  input: CreatorConfig,
  actorId: string,
): Promise<CreatorConfig | null> {
  const { version, ...settings } = creatorConfigSchema.parse(input);
  const before = await getCreatorConfig(tx);
  if (before.version !== version || version >= MAX_CREATOR_INT) return null;

  const data = { settings, version: version + 1 };
  const write = version === 0
    ? await tx.creatorConfig.createMany({ data: [{ scope, ...data }], skipDuplicates: true })
    : await tx.creatorConfig.updateMany({ where: { scope, version }, data });
  if (write.count !== 1) return null;

  const after = { ...settings, version: data.version };
  await tx.creatorAudit.create({ data: { actorId, action: "CONFIG", before, after } });
  return after;
}
