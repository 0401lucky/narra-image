-- Extend the quote check without editing historical migrations.
ALTER TABLE "GenerationJob"
  DROP CONSTRAINT "GenerationJob_gif_quote_check",
  ADD CONSTRAINT "GenerationJob_gif_quote_check" CHECK (
    CASE WHEN "outputFormat" = 'gif' THEN
      "clientSource" IN ('WEB', 'API') AND "providerMode" = 'BUILT_IN'
      AND "generationType" IN ('TEXT_TO_IMAGE', 'IMAGE_TO_IMAGE')
      AND "providerChannelId" IS NOT NULL AND "contractVersion" >= 1
      AND "count" = 1 AND "outputCompression" IS NULL
      AND "gifFrameCount" IS NOT NULL AND "gifFrameCount" BETWEEN 2 AND 24
      AND "gifBaseCreditCost" IS NOT NULL AND "gifBaseCreditCost" BETWEEN 0 AND 10000
      AND "gifFrameCreditCost" IS NOT NULL AND "gifFrameCreditCost" BETWEEN 0 AND 10000
      AND "gifRequestId" IS NOT NULL AND "gifRequestId" ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      AND ("clientSource" <> 'API' OR (
        "gifFrameDurationMs" IS NOT NULL AND "gifRequestId" = id
      ))
      AND "gifRequestHash" IS NOT NULL AND "gifRequestHash" ~ '^[0-9a-f]{64}$'
    ELSE
      "gifFrameCount" IS NULL AND "gifBaseCreditCost" IS NULL AND "gifFrameCreditCost" IS NULL
      AND "gifRequestId" IS NULL AND "gifRequestHash" IS NULL
    END
  );

-- Pending debits only. Go consumes this record atomically with job creation;
-- Next can refund only by consuming the very same record instead.
-- Key ID is a snapshot: deleting a key must not erase an unresolved debit.
CREATE TABLE "GatewayGifPrecharge" (
  "jobId" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "apiKeyId" TEXT NOT NULL,
  "credits" INTEGER NOT NULL CHECK ("credits" BETWEEN 0 AND 250000),
  model TEXT NOT NULL,
  "requestHash" TEXT NOT NULL CHECK ("requestHash" ~ '^[0-9a-f]{64}$'),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "GatewayGifPrecharge_userId_idx" ON "GatewayGifPrecharge" ("userId");
