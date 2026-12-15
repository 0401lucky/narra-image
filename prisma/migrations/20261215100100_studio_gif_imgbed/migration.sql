BEGIN;

-- Accept a validated original animation under the same random-file,
-- lease, provenance and byte-identity rules as static originals.
ALTER TABLE "ImgBedRetry"
  DROP CONSTRAINT "ImgBedRetry_fileId_check",
  ADD CONSTRAINT "ImgBedRetry_fileId_check" CHECK (
    "fileId" IS NULL OR "fileId" ~ '^narra/generated/[0-9a-f]{64}[.](png|jpg|webp|gif)$'
  );

ALTER TABLE "ImageObject"
  DROP CONSTRAINT "ImageObject_provenance_check",
  ADD CONSTRAINT "ImageObject_provenance_check" CHECK (
    (provenance = 'WRITE' AND "reservationId" IS NOT NULL AND slot IS NOT NULL AND "writeToken" IS NOT NULL AND "writeExpiresAt" IS NOT NULL AND "sourceObservationId" IS NULL AND "byteLength" <= 52428800 AND "putOutcome" <> 'NOT_APPLICABLE')
    OR (provenance = 'OBSERVED' AND "reservationId" IS NULL AND slot IS NULL AND "writeToken" IS NULL AND "writeExpiresAt" IS NULL AND "sourceObservationId" IS NOT NULL AND "reconciliationObservationId" IS NULL AND "putOutcome" IN ('NOT_APPLICABLE','UNKNOWN'))
    OR (provenance = 'IMGBED' AND state = 'READY' AND NOT accounted AND NOT "needsReconciliation"
      AND "reservationId" IS NULL AND slot IS NULL AND "writeToken" IS NULL AND "writeExpiresAt" IS NULL
      AND "sourceObservationId" IS NULL AND "reconciliationObservationId" IS NULL AND "versionId" IS NULL
      AND "putOutcome" = 'CONFIRMED' AND "byteLength" <= 52428800
      AND "deleteToken" IS NULL AND "deleteItemId" IS NULL AND "deleteExpiresAt" IS NULL
      AND "deleteOutcome" = 'NOT_STARTED' AND "deleteAttempts" = 0 AND "nextDeleteAt" IS NULL AND "deletedAt" IS NULL
      AND key ~ '^narra/generated/[0-9a-f]{64}[.](png|jpg|webp|gif)$'
      AND (("mimeType" = 'image/png' AND right(key,4) = '.png') OR ("mimeType" = 'image/jpeg' AND right(key,4) = '.jpg')
        OR ("mimeType" = 'image/webp' AND right(key,5) = '.webp')
        OR ("mimeType" = 'image/gif' AND right(key,4) = '.gif'))));

-- Frozen references must stay out of local inventory even after their
-- original GenerationImage is deleted. Nothing is backfilled here.
CREATE OR REPLACE FUNCTION image_scan_history(p JSONB) RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE v_scope TEXT := COALESCE(p->>'scope','ALL'); v_cursor TEXT := COALESCE(p->>'cursor','');
  v_limit INTEGER; v_upper TIMESTAMPTZ; v_rows JSONB; v_more BOOLEAN; v_next TEXT;
BEGIN
  IF v_scope NOT IN ('ALL','GENERATED','CANVAS_IMPORT','REFERENCE_URL') OR length(v_cursor) > 160 THEN PERFORM image_raise('IMAGE_INVALID_INPUT'); END IF;
  v_limit := image_management_integer(COALESCE(p->>'limit','100'),1,1000);
  BEGIN v_upper := COALESCE((p->>'upperBound')::timestamptz,date_trunc('milliseconds',clock_timestamp()));
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN PERFORM image_raise('IMAGE_INVALID_INPUT'); END;
  WITH subjects AS (
    SELECT 'GENERATED'::text AS kind,i.id::text AS id,j."userId"::text AS owner,
      CASE WHEN i.url ~ '^https?://' AND octet_length(i.url) <= 2048 THEN i.url ELSE NULL END AS url,i."createdAt" AS created,
      CASE WHEN j."generationType"::text NOT IN ('TEXT_TO_IMAGE','IMAGE_TO_IMAGE') THEN 'VIDEO_EXCLUDED'
        WHEN i."mediaAssetId" IS NOT NULL THEN 'ALREADY_MANAGED' WHEN i.url LIKE 'data:%' THEN 'DATA_URL'
        WHEN i."mediaStorage" = 'S3' AND i."storageKey" IS NOT NULL THEN 'SOURCE_BINDING_REQUIRED' ELSE 'THIRD_PARTY_OR_UNKNOWN' END AS classification
      FROM "GenerationImage" i JOIN "GenerationJob" j ON j.id = i."jobId" WHERE v_scope IN ('ALL','GENERATED') AND i."createdAt" <= v_upper
        AND i."mediaStorage" IS DISTINCT FROM 'IMGBED'
        AND NOT EXISTS (SELECT 1 FROM "ImgBedRetry" t WHERE t."imageId" = i.id)
    UNION ALL SELECT 'CANVAS_IMPORT',c.id,c."ownerId",NULL,c."createdAt",
      CASE WHEN c."mediaAssetId" IS NOT NULL THEN 'ALREADY_MANAGED' WHEN c.state = 'READY' AND c."putOutcome" = 'CONFIRMED' AND c."storageVersionId" IS NULL AND NOT c."needsReconciliation" AND c."deleteToken" IS NULL
        THEN 'SOURCE_BINDING_REQUIRED' ELSE 'CANVAS_UNCERTAIN' END
      FROM "CanvasImportAsset" c WHERE v_scope IN ('ALL','CANVAS_IMPORT') AND c."createdAt" <= v_upper
    UNION ALL SELECT 'REFERENCE_URL',r."urlHash",NULL,min(r."exactUrl"),min(r."createdAt"),
      CASE WHEN EXISTS (SELECT 1 FROM "ImageUrlAlias" a WHERE a.url = min(r."exactUrl")) THEN 'ALREADY_MANAGED' ELSE 'THIRD_PARTY_OR_UNKNOWN' END
      FROM "ImageHistoryReference" r WHERE v_scope IN ('ALL','REFERENCE_URL') AND r."createdAt" <= v_upper AND octet_length(r."exactUrl") <= 2048
        AND NOT EXISTS (SELECT 1 FROM "GeneratedVideo" v WHERE v.url = r."exactUrl" OR v."posterUrl" = r."exactUrl")
        -- An immutable input can outlive its GenerationImage. The canonical
        -- public filename is an exclusion only, never evidence of ownership.
        AND r."exactUrl" !~ '^https://[a-z0-9.-]+/file/narra/generated/[0-9a-f]{64}[.](png|jpg|webp|gif)$'
        AND NOT EXISTS (SELECT 1 FROM "GenerationImage" i WHERE i."mediaStorage" = 'IMGBED' AND i.url = r."exactUrl")
        AND NOT EXISTS (SELECT 1 FROM "ImageUrlAlias" a WHERE a.url = r."exactUrl" AND (
          EXISTS (SELECT 1 FROM "ImgBedRetry" t WHERE t."assetId" = a."assetId")
          OR EXISTS (SELECT 1 FROM "ImageObject" o WHERE o."assetId" = a."assetId" AND o.provenance = 'IMGBED')))
      GROUP BY r."urlHash"
    UNION ALL SELECT 'VIDEO',v.id,NULL,NULL,v."createdAt",'VIDEO_EXCLUDED' FROM "GeneratedVideo" v WHERE v_scope = 'ALL' AND v."createdAt" <= v_upper
  ), page AS (SELECT *,kind||':'||id AS cursor FROM subjects WHERE kind||':'||id > v_cursor ORDER BY kind,id LIMIT v_limit+1),
  numbered AS (SELECT *,row_number() OVER (ORDER BY kind,id) AS n FROM page),
  payload AS (SELECT *,image_history_subject_snapshot(kind,id) AS snapshot FROM numbered WHERE n <= v_limit)
  SELECT COALESCE(jsonb_agg(jsonb_build_object('subjectKind',kind,'subjectId',id,'ownerId',owner,'exactUrl',url,'snapshot',snapshot,
      'snapshotHash',image_history_digest(snapshot),'createdAt',created,'classification',classification) ORDER BY kind,id),'[]'::jsonb),
    (SELECT count(*) > v_limit FROM page),max(cursor) INTO v_rows,v_more,v_next FROM payload;
  RETURN jsonb_build_object('candidates',v_rows,'nextCursor',CASE WHEN v_more THEN v_next ELSE NULL END,'upperBound',v_upper);
END;
$$;

COMMIT;
