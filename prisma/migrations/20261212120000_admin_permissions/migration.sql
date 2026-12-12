BEGIN;

ALTER TABLE "User"
    ADD COLUMN "isSuperAdmin" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "adminPermissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "adminAccessVersion" INTEGER NOT NULL DEFAULT 0,
    ADD CONSTRAINT "User_admin_role_check" CHECK (
        ("role" = 'ADMIN' OR cardinality("adminPermissions") = 0)
        AND (NOT "isSuperAdmin" OR ("role" = 'ADMIN' AND "bannedAt" IS NULL))
    );

-- One owner at most, including during simultaneous initializations.
CREATE UNIQUE INDEX "User_single_owner" ON "User" ("isSuperAdmin") WHERE "isSuperAdmin";

CREATE TABLE "AdminAccessLog" (
    "id" TEXT NOT NULL,
    "actorId" TEXT,
    "targetId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "previousRole" "Role",
    "newRole" "Role" NOT NULL,
    "previousPermissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "newPermissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "accessVersion" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AdminAccessLog_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AdminAccessLog_targetId_accessVersion_key" ON "AdminAccessLog" ("targetId", "accessVersion");
CREATE INDEX "AdminAccessLog_createdAt_idx" ON "AdminAccessLog" ("createdAt");

-- Snapshot existing business rights, not future ones. Authorization, system
-- settings, keys and account deletion are never delegable. If there are
-- multiple administrators the operator must explicitly initialize an owner.
UPDATE "User"
SET "adminPermissions" = ARRAY[
        'overview.read', 'users.read', 'users.ban', 'users.credits',
        'generations.manage', 'works.review', 'moderation.read', 'invites.manage',
        'redeemCodes.manage', 'benefits.manage', 'prompts.manage'
    ],
    "isSuperAdmin" = ("bannedAt" IS NULL AND
        (SELECT count(*) FROM "User" WHERE "role" = 'ADMIN') = 1)
WHERE "role" = 'ADMIN';

INSERT INTO "AdminAccessLog" (
    "id", "targetId", "action", "previousRole", "newRole", "newPermissions", "accessVersion"
)
SELECT 'migration:' || "id", "id", CASE WHEN "isSuperAdmin" THEN 'INITIALIZE_OWNER' ELSE 'MIGRATE' END,
       "role", "role", "adminPermissions", "adminAccessVersion"
FROM "User" WHERE "role" = 'ADMIN';

COMMIT;
