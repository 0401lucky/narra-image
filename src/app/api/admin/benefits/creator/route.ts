import { AdminAccessError, hasAdminPermission, type AdminAccess } from "@/lib/admin-permissions";
import { getCreatorConfig, saveCreatorConfig } from "@/lib/benefits/creator-config";
import { db } from "@/lib/db";
import { creatorAdminResponse } from "@/lib/server/admin-creator-benefits";
import { creatorConfigSchema } from "@/lib/validators";

export async function GET() {
  return creatorAdminResponse(async () => ({ config: await getCreatorConfig(db) }));
}

export async function PATCH(request: Request) {
  return creatorAdminResponse(async (actorId) => {
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      throw new SyntaxError();
    }
    const input = creatorConfigSchema.parse(await request.json());
    const config = await db.$transaction(async (tx) => {
      // Serialize the actual write with revocation, not just the initial session check.
      const [current] = await tx.$queryRaw<AdminAccess[]>`
        SELECT "isSuperAdmin", "adminPermissions" FROM "User"
        WHERE "id" = ${actorId} AND "role" = 'ADMIN' AND "bannedAt" IS NULL FOR SHARE
      `;
      if (!current || !hasAdminPermission(current, "benefits.manage")) throw new AdminAccessError();
      return saveCreatorConfig(tx, input, actorId);
    });
    return config ? { config } : null;
  });
}
