-- Older GIF jobs have no explicit frame duration. Preserve their original request.
ALTER TABLE "GenerationJob"
  ADD COLUMN "gifFrameDurationMs" INTEGER,
  ADD CONSTRAINT "GenerationJob_gif_duration_check" CHECK (
    "gifFrameDurationMs" IS NULL OR (
      "outputFormat" = 'gif' AND "gifFrameDurationMs" BETWEEN 50 AND 1000
      AND "gifFrameDurationMs" % 10 = 0
    )
  );
