-- Explicit opt-in only. No existing channel starts accepting GIF automatically.
ALTER TABLE "ProviderChannel"
  ADD COLUMN "gifModels" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "gifFrameCount" INTEGER NOT NULL DEFAULT 4,
  ADD COLUMN "gifFrameCreditCost" INTEGER NOT NULL DEFAULT 5,
  ADD CONSTRAINT "ProviderChannel_gif_tariff_check" CHECK (
    "gifFrameCount" BETWEEN 2 AND 24 AND "gifFrameCreditCost" BETWEEN 0 AND 10000
  );

-- The original quote survives the existing single-refund path (which zeroes
-- creditsSpent). No changes to historical jobs, legacy writers or balances.
ALTER TABLE "GenerationJob"
  ADD COLUMN "gifFrameCount" INTEGER,
  ADD COLUMN "gifBaseCreditCost" INTEGER,
  ADD COLUMN "gifFrameCreditCost" INTEGER,
  ADD COLUMN "gifRequestId" TEXT,
  ADD COLUMN "gifRequestHash" TEXT,
  ADD CONSTRAINT "GenerationJob_gif_quote_check" CHECK (
    CASE WHEN "outputFormat" = 'gif' THEN
      "clientSource" = 'WEB' AND "providerMode" = 'BUILT_IN'
      AND "generationType" IN ('TEXT_TO_IMAGE', 'IMAGE_TO_IMAGE')
      AND "providerChannelId" IS NOT NULL AND "contractVersion" >= 1
      AND "count" = 1 AND "outputCompression" IS NULL
      AND "gifFrameCount" IS NOT NULL AND "gifFrameCount" BETWEEN 2 AND 24
      AND "gifBaseCreditCost" IS NOT NULL AND "gifBaseCreditCost" BETWEEN 0 AND 10000
      AND "gifFrameCreditCost" IS NOT NULL AND "gifFrameCreditCost" BETWEEN 0 AND 10000
      AND "gifRequestId" IS NOT NULL AND "gifRequestId" ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      AND "gifRequestHash" IS NOT NULL AND "gifRequestHash" ~ '^[0-9a-f]{64}$'
    ELSE
      "gifFrameCount" IS NULL AND "gifBaseCreditCost" IS NULL AND "gifFrameCreditCost" IS NULL
      AND "gifRequestId" IS NULL AND "gifRequestHash" IS NULL
    END
  );

-- PostgreSQL allows multiple NULLs, so non-GIF jobs remain unrestricted.
CREATE UNIQUE INDEX "GenerationJob_userId_gifRequestId_key"
  ON "GenerationJob" ("userId", "gifRequestId");
