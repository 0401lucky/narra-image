BEGIN;

-- Do not seed this row. Only an unsaved installation may use the worker env.
CREATE TABLE "ImgBedConfig" (
    "scope" TEXT NOT NULL DEFAULT 'default',
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "baseUrl" TEXT,
    "uploadTokenEncrypted" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ImgBedConfig_pkey" PRIMARY KEY ("scope"),
    CONSTRAINT "ImgBedConfig_scope_check" CHECK ("scope" = 'default'),
    CONSTRAINT "ImgBedConfig_enabled_check" CHECK (
        NOT "isEnabled" OR (
            NULLIF("baseUrl", '') IS NOT NULL AND NULLIF("uploadTokenEncrypted", '') IS NOT NULL
        )
    )
);

-- New managed results only. The worker creates rows in the generation
-- transaction; neither migration nor startup scans historical assets.
CREATE TABLE "ImgBedArchive" (
    "assetId" UUID NOT NULL,
    "imageId" TEXT NOT NULL,
    "state" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "readyAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "baseUrl" TEXT,
    "fileId" TEXT,
    "dataKey" BYTEA,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT "ImgBedArchive_pkey" PRIMARY KEY ("assetId"),
    CONSTRAINT "ImgBedArchive_assetId_fkey" FOREIGN KEY ("assetId")
        REFERENCES "ImageAsset" ("id") ON DELETE CASCADE ON UPDATE RESTRICT,
    CONSTRAINT "ImgBedArchive_imageId_fkey" FOREIGN KEY ("imageId")
        REFERENCES "GenerationImage" ("id") ON DELETE CASCADE ON UPDATE RESTRICT,
    CONSTRAINT "ImgBedArchive_state_check" CHECK (
        "state" IN ('PENDING', 'CLAIMED', 'FAILED', 'UNCERTAIN', 'VERIFIED')
        AND "attempts" BETWEEN 0 AND 3
        AND ("state" = 'PENDING' OR "attempts" > 0)
    ),
    CONSTRAINT "ImgBedArchive_recovery_check" CHECK (
        ("state" = 'VERIFIED' AND NULLIF("baseUrl", '') IS NOT NULL
            AND "fileId" IS NOT NULL AND "dataKey" IS NOT NULL
            AND "fileId" ~ '^narra/generated/[0-9a-f]{64}[.]bin$'
            AND octet_length("dataKey") = 32)
        OR ("state" <> 'VERIFIED' AND "baseUrl" IS NULL AND "fileId" IS NULL AND "dataKey" IS NULL)
    )
);
CREATE UNIQUE INDEX "ImgBedArchive_imageId_key" ON "ImgBedArchive" ("imageId");
CREATE INDEX "ImgBedArchive_ready_idx" ON "ImgBedArchive" ("state", "readyAt", "assetId");

-- Managed GC retains the ImageAsset tombstone. Forget the archive key as
-- soon as deletion begins, without adding an ImageReference or remote I/O.
CREATE FUNCTION imgbed_forget_deleted_asset() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM "ImgBedArchive" WHERE "assetId" = NEW.id;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "ImgBedArchive_forget_deleted_asset"
    AFTER UPDATE OF state ON "ImageAsset" FOR EACH ROW
    WHEN (NEW.state IN ('DELETING', 'DELETED') AND OLD.state IS DISTINCT FROM NEW.state)
    EXECUTE FUNCTION imgbed_forget_deleted_asset();

-- Rollback: disable archiving in admin settings and worker environments.
-- Retain the additive tables and trigger. Dropping the archive destroys recovery keys.
COMMIT;
