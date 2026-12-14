BEGIN;

-- CreateTable
CREATE TABLE "CreatorConfig" (
    "scope" TEXT NOT NULL DEFAULT 'default',
    "version" INTEGER NOT NULL,
    "settings" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CreatorConfig_pkey" PRIMARY KEY ("scope")
);

-- CreateTable
CREATE TABLE "CreatorPublication" (
    "workId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "promptShared" BOOLEAN NOT NULL DEFAULT false,
    "legacy" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreatorPublication_pkey" PRIMARY KEY ("workId")
);

-- CreateTable
CREATE TABLE "CreatorFirstPublication" (
    "authorId" TEXT NOT NULL,
    "workId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreatorFirstPublication_pkey" PRIMARY KEY ("authorId")
);

-- CreateTable
CREATE TABLE "CreatorLike" (
    "workId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "dateKey" TEXT NOT NULL,
    "valid" BOOLEAN NOT NULL DEFAULT false,
    "legacy" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreatorLike_pkey" PRIMARY KEY ("workId","actorId")
);

-- CreateTable
CREATE TABLE "CreatorMilestone" (
    "workId" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreatorMilestone_pkey" PRIMARY KEY ("workId","ruleId")
);

-- CreateTable
CREATE TABLE "CreatorLedger" (
    "id" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "workId" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "credits" INTEGER NOT NULL,
    "dateKey" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversalOfId" TEXT,

    CONSTRAINT "CreatorLedger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreatorSuspension" (
    "authorId" TEXT NOT NULL,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CreatorSuspension_pkey" PRIMARY KEY ("authorId")
);

-- CreateTable
CREATE TABLE "CreatorAudit" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "authorId" TEXT,
    "ledgerId" TEXT,
    "reason" TEXT,
    "before" JSONB,
    "after" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreatorAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CreatorPublication_authorId_createdAt_idx" ON "CreatorPublication"("authorId", "createdAt");

-- CreateIndex
CREATE INDEX "CreatorLike_workId_valid_idx" ON "CreatorLike"("workId", "valid");

-- CreateIndex
CREATE INDEX "CreatorLike_authorId_actorId_dateKey_valid_idx" ON "CreatorLike"("authorId", "actorId", "dateKey", "valid");

-- CreateIndex
CREATE INDEX "CreatorLike_authorId_dateKey_valid_idx" ON "CreatorLike"("authorId", "dateKey", "valid");

-- CreateIndex
CREATE UNIQUE INDEX "CreatorLedger_eventKey_key" ON "CreatorLedger"("eventKey");

-- CreateIndex
CREATE UNIQUE INDEX "CreatorLedger_reversalOfId_key" ON "CreatorLedger"("reversalOfId");

-- CreateIndex
CREATE INDEX "CreatorLedger_authorId_dateKey_ruleId_idx" ON "CreatorLedger"("authorId", "dateKey", "ruleId");

-- CreateIndex
CREATE INDEX "CreatorLedger_authorId_createdAt_idx" ON "CreatorLedger"("authorId", "createdAt");

-- CreateIndex
CREATE INDEX "CreatorLedger_workId_ruleId_createdAt_idx" ON "CreatorLedger"("workId", "ruleId", "createdAt");

-- CreateIndex
CREATE INDEX "CreatorLedger_ruleId_createdAt_idx" ON "CreatorLedger"("ruleId", "createdAt");

-- CreateIndex
CREATE INDEX "CreatorLedger_dateKey_ruleId_idx" ON "CreatorLedger"("dateKey", "ruleId");

-- CreateIndex
CREATE INDEX "CreatorLedger_createdAt_id_idx" ON "CreatorLedger"("createdAt", "id");

-- CreateIndex
CREATE INDEX "CreatorAudit_action_createdAt_idx" ON "CreatorAudit"("action", "createdAt");

-- CreateIndex
CREATE INDEX "CreatorAudit_authorId_createdAt_idx" ON "CreatorAudit"("authorId", "createdAt");

-- CreateIndex
CREATE INDEX "CreatorAudit_ledgerId_idx" ON "CreatorAudit"("ledgerId");

-- AddForeignKey
ALTER TABLE "CreatorLedger" ADD CONSTRAINT "CreatorLedger_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "CreatorLedger"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "CreatorConfig" ADD CONSTRAINT "CreatorConfig_version_check"
    CHECK ("version" > 0);
ALTER TABLE "CreatorLedger" ADD CONSTRAINT "CreatorLedger_signed_check"
    CHECK (("credits" > 0 AND "reversalOfId" IS NULL)
        OR ("credits" < 0 AND "reversalOfId" IS NOT NULL AND "reversalOfId" <> "id"));
ALTER TABLE "CreatorLike" ADD CONSTRAINT "CreatorLike_valid_check"
    CHECK (NOT "valid" OR (NOT "legacy" AND "actorId" <> "authorId"));

-- Only a deduplication baseline. An existing image like is evidence of past
-- publication, even on a work that has since been taken down. No historical
-- like contributes to a milestone. Deleted likes/events cannot be inferred.
INSERT INTO "CreatorLike" ("workId", "actorId", "authorId", "dateKey", "legacy", "createdAt")
SELECT i."id", l."userId", j."userId",
       to_char(l."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD'),
       true, l."createdAt"
FROM "WorkLike" l
JOIN "GenerationImage" i ON i."id" = l."workId"
JOIN "GenerationJob" j ON j."id" = i."jobId";

-- The earliest *known* evidence is not necessarily the original approval.
-- In particular do not infer consent from a current prompt setting.
INSERT INTO "CreatorPublication" ("workId", "authorId", "legacy", "createdAt")
SELECT i."id", j."userId", true,
       COALESCE(LEAST(i."featuredAt", likes."firstLike"), CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
FROM "GenerationImage" i
JOIN "GenerationJob" j ON j."id" = i."jobId"
LEFT JOIN (
    SELECT "workId", MIN("createdAt") AS "firstLike" FROM "CreatorLike" GROUP BY "workId"
) likes ON likes."workId" = i."id"
WHERE i."showcaseStatus" IN ('FEATURED', 'TAKEDOWN_PENDING') OR likes."workId" IS NOT NULL;

INSERT INTO "CreatorFirstPublication" ("authorId", "workId", "createdAt")
SELECT DISTINCT ON ("authorId") "authorId", "workId", "createdAt"
FROM "CreatorPublication"
ORDER BY "authorId", "createdAt", "workId";

-- Intentionally no config row: absence means every reward is disabled.
-- Do not write to User, BenefitConfig, or CreatorLedger during upgrade.
COMMIT;
