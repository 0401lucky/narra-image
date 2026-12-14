BEGIN;

-- An opt-in to encrypted archives is not an opt-in to sending public originals.
-- Keep the old origin-bound encrypted token for a deliberate same-origin opt-in.
UPDATE "ImgBedConfig" SET "isEnabled" = false, "updatedAt" = clock_timestamp()
WHERE "isEnabled";
ALTER TABLE "ImgBedConfig"
  ADD COLUMN "directEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "ImgBedConfig_archive_retired_check" CHECK (NOT "isEnabled"),
  ADD CONSTRAINT "ImgBedConfig_direct_check" CHECK (
    NOT "directEnabled" OR (NULLIF("baseUrl",'') IS NOT NULL AND NULLIF("uploadTokenEncrypted",'') IS NOT NULL)
  );

-- Preserve decryptable legacy rows even if their former business row is deleted.
-- The retired application is not supported against this migrated schema.
DROP TRIGGER "ImgBedArchive_forget_deleted_asset" ON "ImageAsset";
DROP FUNCTION imgbed_forget_deleted_asset();
ALTER TABLE "ImgBedArchive"
  DROP CONSTRAINT "ImgBedArchive_assetId_fkey",
  DROP CONSTRAINT "ImgBedArchive_imageId_fkey";
DROP INDEX "ImgBedArchive_ready_idx";

CREATE TABLE "ImgBedRuntime" (
  scope TEXT PRIMARY KEY DEFAULT 'default' CHECK (scope = 'default'),
  source TEXT NOT NULL CHECK (source IN ('ENV','DATABASE')),
  "isEnabled" BOOLEAN NOT NULL DEFAULT false,
  "baseUrl" TEXT,
  "hasToken" BOOLEAN NOT NULL DEFAULT false,
  "configUpdatedAt" TIMESTAMP(3),
  "errorCode" TEXT,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE "ImgBedProbe" (
  id UUID PRIMARY KEY,
  "baseUrl" TEXT NOT NULL,
  "configUpdatedAt" TIMESTAMP(3),
  state VARCHAR(16) NOT NULL DEFAULT 'PENDING'
    CHECK (state IN ('PENDING','RUNNING','SUCCEEDED','FAILED','UNCERTAIN')),
  "errorCode" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX "ImgBedProbe_one_active_idx" ON "ImgBedProbe" ((true))
  WHERE state IN ('PENDING','RUNNING');

CREATE TABLE "ImgBedRetry" (
  "imageId" TEXT PRIMARY KEY,
  "assetId" UUID NOT NULL,
  state VARCHAR(16) NOT NULL DEFAULT 'PENDING'
    CHECK (state IN ('PENDING','RUNNING','UNCERTAIN','FAILED','VERIFIED')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  "readyAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
  "lastErrorCode" TEXT,
  origin TEXT,
  "fileId" TEXT,
  "reconcileOnly" BOOLEAN NOT NULL DEFAULT false,
  "leaseToken" UUID,
  "leaseUntil" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "ImgBedRetry_imageId_fkey" FOREIGN KEY ("imageId")
    REFERENCES "GenerationImage"(id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT "ImgBedRetry_assetId_fkey" FOREIGN KEY ("assetId")
    REFERENCES "ImageAsset"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CHECK (("leaseToken" IS NOT NULL) = (state = 'RUNNING') AND ("leaseUntil" IS NOT NULL) = (state = 'RUNNING')),
  CHECK ("reconcileOnly" = (origin IS NOT NULL AND "fileId" IS NOT NULL)),
  CHECK ("fileId" IS NULL OR "fileId" ~ '^narra/generated/[0-9a-f]{64}[.](png|jpg|webp)$')
);
CREATE INDEX "ImgBedRetry_ready_idx" ON "ImgBedRetry" (state,"readyAt","imageId");
CREATE INDEX "ImgBedRetry_asset_idx" ON "ImgBedRetry" ("assetId");

CREATE OR REPLACE FUNCTION image_begin_object(p JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE v_res "ImageWriteReservation"; v_asset "ImageAsset"; v_object "ImageObject"; v_location "ImageStorageLocation";
  v_id UUID; v_token UUID; v_asset_id UUID; v_slot INTEGER; v_size BIGINT; v_purpose TEXT; v_key TEXT; v_sha TEXT; v_mime TEXT;
BEGIN
  v_id := image_uuid(p->>'reservationId'); v_token := image_uuid(p->>'token');
  IF p->>'slot' IS NULL OR p->>'slot' !~ '^[0-3]$' THEN PERFORM image_raise('IMAGE_INVALID_INPUT'); END IF;
  v_slot := (p->>'slot')::integer; v_size := image_bytes(p->>'byteLength'); v_purpose := p->>'purpose';
  v_key := image_required_text(p->>'key',512); v_sha := p->>'sha256'; v_mime := p->>'mimeType';
  IF v_purpose IS NULL OR v_purpose NOT IN ('GENERATED','REFERENCE','CANVAS_IMPORT') OR v_sha IS NULL OR length(v_sha) <> 64 OR v_sha !~ '^[0-9a-f]{64}$'
    OR v_mime IS NULL OR v_mime NOT IN ('image/png','image/jpeg','image/webp','image/gif','image/avif') THEN PERFORM image_raise('IMAGE_INVALID_INPUT'); END IF;
  IF p->>'assetId' IS NOT NULL THEN v_asset_id := image_uuid(p->>'assetId'); END IF;
  PERFORM image_lock_quota();
  SELECT * INTO v_res FROM "ImageWriteReservation" WHERE id = v_id FOR UPDATE;
  IF v_res.id IS NULL OR v_res.token <> v_token OR v_slot >= cardinality(v_res."slotBytes") OR v_size > v_res."slotBytes"[v_slot+1] THEN PERFORM image_raise('IMAGE_RESERVATION_CONFLICT'); END IF;
  SELECT * INTO v_object FROM "ImageObject" WHERE "reservationId" = v_id AND slot = v_slot;
  IF FOUND THEN
    SELECT * INTO v_asset FROM "ImageAsset" WHERE id = v_object."assetId";
    IF v_object.key <> v_key OR v_object."locationId" IS DISTINCT FROM p->>'locationId' OR v_object."byteLength" <> v_size OR v_object.sha256 <> v_sha
      OR v_object."mimeType" <> v_mime OR v_asset.purpose <> v_purpose OR (v_asset_id IS NOT NULL AND v_asset.id <> v_asset_id) THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
    RETURN jsonb_build_object('asset',image_asset_json(v_asset),'object',image_object_json(v_object),'writeGranted',false);
  END IF;
  IF v_res.state <> 'ACTIVE' THEN PERFORM image_raise('IMAGE_RESERVATION_CONFLICT'); END IF;
  IF v_res."leaseExpiresAt" <= clock_timestamp() THEN PERFORM image_raise('IMAGE_RESERVATION_EXPIRED'); END IF;
  IF v_res.kind = 'OUTPUT' AND (v_purpose <> 'GENERATED' OR v_res."outputJobId" IS NULL OR v_res."workerId" IS NULL OR NOT EXISTS (
    SELECT 1 FROM "GenerationJob" WHERE id = v_res."outputJobId" AND "workerId" = v_res."workerId" AND status::text = 'PROCESSING')) THEN PERFORM image_raise('IMAGE_RESERVATION_CONFLICT'); END IF;
  -- Existing legacy backfill creates a new physical copy, with the same quota
  -- gate as any input. It must prove the original unassociated image identity;
  -- this is not adoption of an already-existing physical object.
  IF v_res.kind = 'INPUT' AND v_purpose = 'GENERATED' THEN
    IF p->>'fallbackJobId' IS NOT NULL THEN
      IF v_slot <> 0 OR v_size <> v_res."slotBytes"[1] OR p->>'originId' IS NULL
        OR p->>'originId' ~ '[:]' OR p->>'fallbackJobId' ~ '[:]'
        OR v_res."intentKey" IS DISTINCT FROM 'imgbed-fallback:' || (p->>'fallbackJobId') || ':' || (p->>'originId')
        OR NOT EXISTS (SELECT 1 FROM "GenerationJob" j WHERE j.id=p->>'fallbackJobId'
          AND j."workerId"=p->>'fallbackWorkerId' AND j."userId"=v_res."ownerId"
          AND j.status::text='PROCESSING' AND j."generationType"::text IN ('TEXT_TO_IMAGE','IMAGE_TO_IMAGE'))
      THEN PERFORM image_raise('IMAGE_INVALID_INPUT'); END IF;
    ELSIF p->>'originId' IS NULL OR v_res."intentKey" IS DISTINCT FROM 'backfill-image:' || (p->>'originId') OR NOT EXISTS (
      SELECT 1 FROM "GenerationImage" i JOIN "GenerationJob" j ON j.id = i."jobId"
      WHERE i.id = p->>'originId' AND i."mediaAssetId" IS NULL AND i."mediaStorage" IS NULL
        AND j."userId" = v_res."ownerId" AND j."generationType"::text IN ('TEXT_TO_IMAGE','IMAGE_TO_IMAGE')
    ) THEN PERFORM image_raise('IMAGE_INVALID_INPUT'); END IF;
  END IF;
  SELECT * INTO v_location FROM "ImageStorageLocation" WHERE id = p->>'locationId';
  IF NOT FOUND OR v_location.provider NOT IN ('LOCAL','S3') THEN PERFORM image_raise('IMAGE_LOCATION_CONFLICT'); END IF;
  IF v_asset_id IS NOT NULL THEN SELECT * INTO v_asset FROM "ImageAsset" WHERE id = v_asset_id FOR UPDATE; END IF;
  IF v_asset.id IS NULL THEN
    IF v_res.kind = 'COPY' THEN PERFORM image_raise('IMAGE_UNAVAILABLE'); END IF;
    INSERT INTO "ImageAsset" (id,"ownerId",purpose,"originId","byteLength","mimeType",sha256)
      VALUES (COALESCE(v_asset_id,gen_random_uuid()),v_res."ownerId",v_purpose,p->>'originId',v_size,v_mime,v_sha) RETURNING * INTO v_asset;
  ELSE
    IF v_res.kind <> 'COPY' OR v_asset.state <> 'AVAILABLE' OR v_asset."ownerId" <> v_res."ownerId" OR v_asset.purpose <> v_purpose OR v_asset."byteLength" <> v_size
      OR v_asset.sha256 <> v_sha OR v_asset."mimeType" <> v_mime THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
  END IF;
  UPDATE "ImageWriteReservation" SET "remainingBytes" = "remainingBytes" - "slotBytes"[v_slot+1] WHERE id = v_id;
  INSERT INTO "ImageObject" ("assetId","reservationId",slot,"locationId","physicalNamespace",key,"byteLength","mimeType",sha256,"writeToken","writeExpiresAt")
    VALUES (v_asset.id,v_id,v_slot,v_location.id,v_location."physicalNamespace",v_key,v_size,v_mime,v_sha,v_token,v_res."leaseExpiresAt") RETURNING * INTO v_object;
  RETURN jsonb_build_object('asset',image_asset_json(v_asset),'object',image_object_json(v_object),'writeGranted',true);
EXCEPTION WHEN unique_violation THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT');
END;
$$;

-- An original verified by the retry worker is a read-only, unmetered
-- replica, not a local PUT and not a history observation. Only fallbacks
-- that already have a logical asset need this representation.
ALTER TABLE "ImageStorageLocation"
  DROP CONSTRAINT "ImageStorageLocation_provider_kind_check",
  ADD CONSTRAINT "ImageStorageLocation_provider_kind_check" CHECK (provider IN ('S3','LOCAL','IMGBED')),
  DROP CONSTRAINT "ImageStorageLocation_provider_check",
  ADD CONSTRAINT "ImageStorageLocation_provider_check" CHECK (
    (provider = 'LOCAL' AND endpoint IS NULL AND region IS NULL AND bucket IS NULL AND "volumeId" IS NOT NULL
      AND "publicBaseUrl" IS NULL AND id = 'local-v1:' || "volumeId"::text
      AND "physicalNamespace" = 'local:' || "volumeId"::text)
    OR (provider = 'S3' AND endpoint IS NOT NULL AND region IS NOT NULL AND bucket IS NOT NULL AND "volumeId" IS NULL
      AND endpoint ~ '^https?://([a-z0-9.-]+|\[[a-f0-9:]+\])(:[1-9][0-9]{0,4})?$'
      AND region ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$' AND bucket ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$'
      AND id = 's3-v1:' || encode(sha256(convert_to('["' || endpoint || '","' || region || '","' || bucket || '"]','UTF8')),'hex')
      AND "physicalNamespace" = 's3:' || endpoint || '/' || bucket)
    OR (provider = 'IMGBED' AND endpoint IS NULL AND region IS NULL AND bucket IS NULL AND "volumeId" IS NULL
      AND "publicBaseUrl" IS NOT NULL AND octet_length("publicBaseUrl") <= 261
      AND "publicBaseUrl" ~ '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'
      AND id = 'imgbed-v1:' || encode(sha256(convert_to("publicBaseUrl",'UTF8')),'hex')
      AND "physicalNamespace" = 'imgbed:' || "publicBaseUrl")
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
      AND key ~ '^narra/generated/[0-9a-f]{64}[.](png|jpg|webp)$'
      AND (("mimeType" = 'image/png' AND right(key,4) = '.png') OR ("mimeType" = 'image/jpeg' AND right(key,4) = '.jpg')
        OR ("mimeType" = 'image/webp' AND right(key,5) = '.webp')))),
  DROP CONSTRAINT "ImageObject_ready_check", ADD CONSTRAINT "ImageObject_ready_check" CHECK (state <> 'READY' OR provenance = 'IMGBED' OR
    (accounted AND NOT "needsReconciliation" AND "byteLength" <= 52428800 AND
      ((provenance = 'OBSERVED' AND "putOutcome" = 'NOT_APPLICABLE' AND "versionId" IS NULL)
        OR (provenance = 'WRITE' AND ("putOutcome" = 'CONFIRMED' OR ("reconciliationObservationId" IS NOT NULL AND "versionId" IS NULL)))))),
  DROP CONSTRAINT "ImageObject_accounted_check", ADD CONSTRAINT "ImageObject_accounted_check" CHECK (accounted OR provenance = 'IMGBED' OR
    (state = 'DELETED' AND ("putOutcome" <> 'UNKNOWN' OR "reconciliationObservationId" IS NOT NULL) AND NOT "needsReconciliation" AND "deleteOutcome" IN ('DELETED','MISSING')));

CREATE OR REPLACE FUNCTION image_assert_reservation_balance() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE v_id UUID; v_res "ImageWriteReservation"; v_expected BIGINT;
BEGIN
  IF TG_TABLE_NAME = 'ImageObject' THEN
    IF NEW.provenance IN ('OBSERVED','IMGBED') THEN RETURN NULL; END IF;
    v_id := NEW."reservationId";
  ELSE v_id := NEW.id; END IF;
  SELECT * INTO v_res FROM "ImageWriteReservation" WHERE id = v_id;
  SELECT COALESCE(sum(amount),0) INTO v_expected FROM unnest(v_res."slotBytes") WITH ORDINALITY AS slots(amount,n)
    WHERE NOT EXISTS (SELECT 1 FROM "ImageObject" WHERE "reservationId" = v_id AND slot = slots.n - 1);
  IF v_res.state = 'CLOSED' THEN v_expected := 0; END IF;
  IF v_res.id IS NULL OR v_res."remainingBytes" <> v_expected THEN PERFORM image_raise('IMAGE_RESERVATION_CONFLICT'); END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION image_guard_object() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE v_asset "ImageAsset"; v_res "ImageWriteReservation"; v_provider TEXT; v_observation "ImageObjectObservation"; v_item "ImageHistoryItem"; v_reconciled BOOLEAN := false;
BEGIN
  IF TG_OP = 'DELETE' THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
  SELECT * INTO v_asset FROM "ImageAsset" WHERE id = NEW."assetId";
  IF v_asset.id IS NULL OR NEW."byteLength" <> v_asset."byteLength" OR NEW.sha256 <> v_asset.sha256 OR NEW."mimeType" <> v_asset."mimeType" THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
  SELECT provider INTO v_provider FROM "ImageStorageLocation" WHERE id = NEW."locationId";
  IF (v_provider = 'IMGBED') IS DISTINCT FROM (NEW.provenance = 'IMGBED') THEN PERFORM image_raise('IMAGE_LOCATION_CONFLICT'); END IF;
  IF NEW.provenance = 'IMGBED' THEN
    IF TG_OP = 'INSERT' THEN
      IF v_asset.purpose <> 'GENERATED' OR v_asset.state <> 'AVAILABLE' OR NOT EXISTS (
        SELECT 1 FROM "ImgBedRetry" q JOIN "ImageStorageLocation" l ON l.id = NEW."locationId"
        WHERE q."assetId" = NEW."assetId" AND q."imageId" = v_asset."originId"
          AND q.state = 'RUNNING' AND q."leaseUntil" > clock_timestamp()
          AND q."reconcileOnly" AND q.origin = l."publicBaseUrl" AND q."fileId" = NEW.key
      ) THEN PERFORM image_raise('IMAGE_OBSERVATION_REQUIRED'); END IF;
    ELSIF to_jsonb(NEW) - ARRAY['readProtectedUntil','updatedAt'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['readProtectedUntil','updatedAt'] THEN
      PERFORM image_raise('IMAGE_WRITE_CONFLICT');
    END IF;
    NEW."updatedAt" := clock_timestamp(); RETURN NEW;
  END IF;
  IF v_provider = 'LOCAL' AND NEW."versionId" IS NOT NULL THEN PERFORM image_raise('IMAGE_LOCATION_CONFLICT'); END IF;
  IF TG_OP = 'INSERT' AND NEW.provenance = 'OBSERVED' THEN
    SELECT * INTO v_observation FROM "ImageObjectObservation" WHERE id = NEW."sourceObservationId";
    SELECT * INTO v_item FROM "ImageHistoryItem" WHERE id = v_observation."itemId";
    IF v_observation.id IS NULL OR v_observation.kind <> 'SOURCE' OR v_observation."readResult" NOT IN ('FULL','DECLARED')
      OR v_item."sourceObservationId" IS DISTINCT FROM v_observation.id OR v_item."assetId" IS DISTINCT FROM NEW."assetId"
      OR v_item."leaseExpiresAt" <= clock_timestamp() OR NOT EXISTS (SELECT 1 FROM "ImageHistoryHold" WHERE "itemId" = v_item.id AND "assetId" = NEW."assetId" AND "releasedAt" IS NULL)
      OR NEW."byteLength" IS DISTINCT FROM v_observation."byteLength" OR NEW.sha256 IS DISTINCT FROM v_observation.sha256 OR NEW."mimeType" IS DISTINCT FROM v_observation."mimeType"
      OR NEW."locationId" IS DISTINCT FROM v_observation."locationId" OR NEW."physicalNamespace" IS DISTINCT FROM v_observation."physicalNamespace" OR NEW.key IS DISTINCT FROM v_observation.key
      OR NEW."versionId" IS DISTINCT FROM v_observation."versionId" OR NEW.state NOT IN ('READY','UNKNOWN') OR NOT NEW.accounted
      OR NEW."deleteToken" IS NOT NULL OR NEW."deleteOutcome" <> 'NOT_STARTED' OR NEW."reconciliationObservationId" IS NOT NULL
      OR (NEW.state = 'READY' AND (v_observation."readResult" <> 'FULL' OR v_observation."versionEvidence" <> 'UNVERSIONED' OR NEW."needsReconciliation" OR NEW."putOutcome" <> 'NOT_APPLICABLE'))
      OR (NEW.state = 'UNKNOWN' AND NOT NEW."needsReconciliation") THEN PERFORM image_raise('IMAGE_OBSERVATION_REQUIRED'); END IF;
    NEW."updatedAt" := clock_timestamp(); RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.provenance <> 'WRITE' OR NEW."sourceObservationId" IS NOT NULL OR NEW."reconciliationObservationId" IS NOT NULL THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
    SELECT * INTO v_res FROM "ImageWriteReservation" WHERE id = NEW."reservationId";
    IF v_res.id IS NULL OR v_res.state <> 'ACTIVE' OR v_res.token <> NEW."writeToken" OR v_res."leaseExpiresAt" <= clock_timestamp()
      OR NEW.slot >= cardinality(v_res."slotBytes") OR NEW."byteLength" > v_res."slotBytes"[NEW.slot + 1] OR v_res."ownerId" <> v_asset."ownerId"
      OR NEW.state <> 'WRITING' OR NEW."putOutcome" <> 'NOT_STARTED' OR NOT NEW.accounted OR NEW."writeExpiresAt" IS DISTINCT FROM v_res."leaseExpiresAt" THEN PERFORM image_raise('IMAGE_RESERVATION_CONFLICT'); END IF;
  ELSE
    IF NEW."reconciliationObservationId" IS DISTINCT FROM OLD."reconciliationObservationId" THEN
      SELECT * INTO v_observation FROM "ImageObjectObservation" WHERE id = NEW."reconciliationObservationId";
      SELECT * INTO v_item FROM "ImageHistoryItem" WHERE id = v_observation."itemId";
      IF OLD.provenance <> 'WRITE' OR OLD."reconciliationObservationId" IS NOT NULL OR OLD.state NOT IN ('WRITING','UNKNOWN')
        OR v_item."targetObjectId" IS DISTINCT FROM OLD.id OR v_item.state <> 'RECONCILING' OR v_item."leaseExpiresAt" <= clock_timestamp()
        OR v_observation.kind IS DISTINCT FROM 'WRITE_RECONCILIATION' OR v_observation."readResult" IS DISTINCT FROM 'FULL'
        OR v_observation."writerEvidence" IS DISTINCT FROM 'QUIESCED' OR v_observation."originalWriteToken" IS DISTINCT FROM OLD."writeToken"
        OR v_observation."versionEvidence" IS DISTINCT FROM 'UNVERSIONED' OR v_observation."byteLength" IS DISTINCT FROM OLD."byteLength"
        OR v_observation.sha256 IS DISTINCT FROM OLD.sha256 OR v_observation."mimeType" IS DISTINCT FROM OLD."mimeType"
        OR v_observation."locationId" IS DISTINCT FROM OLD."locationId" OR v_observation.key IS DISTINCT FROM OLD.key
        OR NEW.state <> 'READY' OR NOT NEW.accounted OR NEW."needsReconciliation" OR NEW."putOutcome" IS DISTINCT FROM OLD."putOutcome" THEN PERFORM image_raise('IMAGE_OBSERVATION_REQUIRED'); END IF;
      v_reconciled := true;
    END IF;
    IF NEW.provenance IS DISTINCT FROM OLD.provenance OR NEW."sourceObservationId" IS DISTINCT FROM OLD."sourceObservationId" THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
    IF NEW.id <> OLD.id OR NEW."assetId" <> OLD."assetId" OR NEW."reservationId" IS DISTINCT FROM OLD."reservationId" OR NEW.slot IS DISTINCT FROM OLD.slot OR NEW."locationId" <> OLD."locationId"
      OR NEW."physicalNamespace" <> OLD."physicalNamespace" OR NEW.key <> OLD.key OR NEW."byteLength" <> OLD."byteLength" OR NEW.sha256 <> OLD.sha256 OR NEW."mimeType" <> OLD."mimeType"
      OR NEW."writeToken" IS DISTINCT FROM OLD."writeToken" OR NEW."writeExpiresAt" IS DISTINCT FROM OLD."writeExpiresAt" OR NEW."createdAt" <> OLD."createdAt"
      OR (OLD."versionId" IS NOT NULL AND NEW."versionId" IS DISTINCT FROM OLD."versionId") OR (NOT OLD.accounted AND NEW.accounted) THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
    IF OLD."putOutcome" = 'UNKNOWN' AND (NEW."putOutcome" <> 'UNKNOWN' OR ((NOT NEW.accounted OR NOT NEW."needsReconciliation") AND NOT (v_reconciled OR (OLD."reconciliationObservationId" IS NOT NULL AND image_object_verified(OLD))))) THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
    IF OLD."putOutcome" IN ('CONFIRMED','NOT_APPLICABLE') AND NEW."putOutcome" IS DISTINCT FROM OLD."putOutcome" THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
    IF NEW.state <> OLD.state AND NOT v_reconciled AND NOT ((OLD.state = 'WRITING' AND NEW.state IN ('READY','UNKNOWN','DELETED')) OR (OLD.state IN ('READY','UNKNOWN') AND NEW.state = 'DELETING') OR (OLD.state = 'DELETING' AND NEW.state = 'DELETED')) THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
    IF NEW.state <> 'READY' AND OLD.state = 'READY' AND v_asset."activeObjectId" = OLD.id AND v_asset.state = 'AVAILABLE' THEN PERFORM image_raise('IMAGE_REFERENCE_CONFLICT'); END IF;
    IF NEW.state = 'READY' AND OLD.state <> 'READY' AND NOT v_reconciled AND (OLD."writeExpiresAt" <= clock_timestamp() OR OLD."putOutcome" = 'UNKNOWN') THEN PERFORM image_raise('IMAGE_RESERVATION_EXPIRED'); END IF;
    IF OLD.accounted AND NOT NEW.accounted AND NEW."putOutcome" = 'NOT_STARTED' AND OLD."reconciliationObservationId" IS NULL
      AND (OLD.state <> 'WRITING' OR OLD."writeExpiresAt" <= clock_timestamp()) THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
  END IF;
  NEW."updatedAt" := clock_timestamp(); RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION image_object_verified(o "ImageObject") RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
  SELECT o."versionId" IS NULL AND NOT o."needsReconciliation" AND o."byteLength" <= 52428800 AND
    ((o.provenance = 'IMGBED' AND o.state = 'READY' AND o."putOutcome" = 'CONFIRMED' AND NOT o.accounted)
    OR (o.provenance = 'WRITE' AND (o."putOutcome" = 'CONFIRMED' OR EXISTS (
      SELECT 1 FROM "ImageObjectObservation" x WHERE x.id = o."reconciliationObservationId" AND x.kind = 'WRITE_RECONCILIATION'
        AND x."readResult" = 'FULL' AND x."writerEvidence" = 'QUIESCED' AND x."originalWriteToken" = o."writeToken"
        AND x."versionEvidence" = 'UNVERSIONED' AND x."byteLength" = o."byteLength" AND x.sha256 = o.sha256
        AND x."locationId" = o."locationId" AND x.key = o.key)))
    OR (o.provenance = 'OBSERVED' AND o."putOutcome" = 'NOT_APPLICABLE' AND EXISTS (
      SELECT 1 FROM "ImageObjectObservation" x WHERE x.id = o."sourceObservationId" AND x.kind = 'SOURCE'
        AND x."readResult" = 'FULL' AND x."versionEvidence" = 'UNVERSIONED' AND x."byteLength" = o."byteLength"
        AND x.sha256 = o.sha256 AND x."locationId" = o."locationId" AND x.key = o.key)))
$$;

CREATE OR REPLACE FUNCTION image_begin_read(p JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE v_id UUID; a "ImageAsset"; o "ImageObject"; v_expiry TIMESTAMPTZ;
BEGIN
  PERFORM image_lock_reference_epoch();
  IF (CASE WHEN p->>'assetId' IS NOT NULL THEN 1 ELSE 0 END + CASE WHEN p->>'publicToken' IS NOT NULL THEN 1 ELSE 0 END + CASE WHEN p->>'url' IS NOT NULL THEN 1 ELSE 0 END) <> 1 THEN PERFORM image_raise('IMAGE_INVALID_INPUT'); END IF;
  IF p->>'assetId' IS NOT NULL THEN v_id := image_uuid(p->>'assetId');
  ELSIF p->>'publicToken' IS NOT NULL THEN
    IF length(p->>'publicToken') <> 64 OR p->>'publicToken' !~ '^[0-9a-f]{64}$' THEN PERFORM image_raise('IMAGE_INVALID_INPUT'); END IF;
    SELECT id INTO v_id FROM "ImageAsset" WHERE "publicToken" = p->>'publicToken';
  ELSE SELECT "assetId" INTO v_id FROM "ImageUrlAlias" WHERE url = p->>'url'; END IF;
  SELECT * INTO a FROM "ImageAsset" WHERE id = v_id AND (p->>'ownerId' IS NULL OR "ownerId" = p->>'ownerId') FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF a.state <> 'AVAILABLE' OR a."activeObjectId" IS NULL THEN PERFORM image_raise('IMAGE_UNAVAILABLE'); END IF;
  SELECT * INTO o FROM "ImageObject" WHERE id = a."activeObjectId" FOR UPDATE;
  IF o.state <> 'READY' OR (NOT o.accounted AND o.provenance <> 'IMGBED') OR o."needsReconciliation" THEN PERFORM image_raise('IMAGE_UNAVAILABLE'); END IF;
  v_expiry := clock_timestamp() + interval '45 seconds';
  UPDATE "ImageObject" SET "readProtectedUntil" = GREATEST("readProtectedUntil",v_expiry) WHERE id = o.id;
  RETURN jsonb_build_object('image',image_get_asset(a.id,NULL),'readExpiresAt',v_expiry);
END;
$$;

CREATE OR REPLACE FUNCTION image_cleanup_reason(p_asset UUID) RETURNS TEXT LANGUAGE plpgsql STABLE AS $$
DECLARE a "ImageAsset"; c "CanvasImportAsset"; v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  SELECT * INTO a FROM "ImageAsset" WHERE id = p_asset;
  IF a.id IS NULL OR a.state NOT IN ('AVAILABLE','QUARANTINED') THEN RETURN 'UNAVAILABLE'; END IF;
  -- Protect failed/uncertain as well as queued and active uploads. The
  -- read-only target survives business deletion and its retry-row cascade.
  -- Fallback uses exact-length INPUT reservations; quota protection must
  -- span the interval between closing that slot and binding the retry row.
  IF EXISTS (SELECT 1 FROM "ImageObject" o JOIN "ImageWriteReservation" r ON r.id = o."reservationId"
      JOIN "GenerationJob" j ON j.id = split_part(r."intentKey",':',2)
      WHERE o."assetId" = a.id AND r.kind = 'INPUT' AND r."intentKey" LIKE 'imgbed-fallback:%'
        AND j.status::text IN ('PENDING','PROCESSING')) THEN RETURN 'ACTIVE_JOB'; END IF;
  IF EXISTS (SELECT 1 FROM "ImgBedRetry" WHERE "assetId" = a.id) THEN RETURN 'IMGBED_RETRY_OR_VERIFIED'; END IF;
  IF EXISTS (SELECT 1 FROM "ImageObject" WHERE "assetId" = a.id AND provenance = 'IMGBED') THEN RETURN 'IMGBED_VERIFIED'; END IF;
  IF EXISTS (SELECT 1 FROM "ImageHistoryHold" WHERE "assetId" = a.id AND "releasedAt" IS NULL) THEN RETURN 'ADOPTION_PENDING'; END IF;
  IF a."byteLength" > 52428800 THEN RETURN 'UNSUPPORTED_SIZE'; END IF;
  IF image_has_historical_reference(a.id) THEN RETURN 'REFERENCED'; END IF;
  IF a."copyProtectedUntil" > v_now THEN RETURN 'COPYING'; END IF;
  IF NOT EXISTS (SELECT 1 FROM "ImageObject" WHERE "assetId" = a.id AND accounted) THEN RETURN 'NO_OBJECTS'; END IF;
  IF EXISTS (SELECT 1 FROM "ImageObject" WHERE "assetId" = a.id AND accounted AND "versionId" IS NOT NULL) THEN RETURN 'VERSIONED'; END IF;
  IF EXISTS (SELECT 1 FROM "ImageObject" WHERE "assetId" = a.id AND accounted AND (NOT image_object_verified("ImageObject") OR state = 'UNKNOWN')) THEN RETURN 'UNKNOWN_PUT'; END IF;
  IF EXISTS (SELECT 1 FROM "ImageObject" o LEFT JOIN "ImageWriteReservation" r ON r.id = o."reservationId" WHERE o."assetId" = a.id AND o.accounted AND (o.state <> 'READY' OR (o.provenance = 'WRITE' AND (o."writeExpiresAt" > v_now OR r.id IS NULL OR r.state <> 'CLOSED')) )) THEN RETURN 'ACTIVE_WRITE'; END IF;
  IF EXISTS (SELECT 1 FROM "ImageObject" WHERE "assetId" = a.id AND accounted AND "readProtectedUntil" > v_now) THEN RETURN 'READING'; END IF;
  IF EXISTS (SELECT 1 FROM "ImageGenerationBinding" b JOIN "GenerationJob" j ON j.id = b."jobId" WHERE b."assetId" = a.id AND j.status::text IN ('PENDING','PROCESSING'))
    OR EXISTS (SELECT 1 FROM "ImageObject" o JOIN "ImageWriteReservation" r ON r.id = o."reservationId" JOIN "GenerationJob" j ON j.id = r."outputJobId" WHERE o."assetId" = a.id AND j.status::text IN ('PENDING','PROCESSING')) THEN RETURN 'ACTIVE_JOB'; END IF;
  IF a.purpose = 'CANVAS_IMPORT' THEN
    SELECT * INTO c FROM "CanvasImportAsset" WHERE "mediaAssetId" = a.id;
    IF c.id IS NULL OR c.state NOT IN ('READY','QUARANTINED') OR c."putOutcome" <> 'CONFIRMED' OR c."needsReconciliation" OR c."storageVersionId" IS NOT NULL THEN RETURN 'CANVAS_UNVERIFIED'; END IF;
    IF EXISTS (SELECT 1 FROM "CanvasSavedAssetUse" WHERE "assetId" = c.id) OR EXISTS (SELECT 1 FROM "CanvasJobAssetUse" WHERE "assetId" = c.id) THEN RETURN 'REFERENCED'; END IF;
    IF c."detachedAt" IS NULL OR a."detachedAt" IS NULL OR GREATEST(c."detachedAt",a."detachedAt") + interval '604800 seconds' > v_now
      OR c."uploadExpiresAt" > v_now OR c."preparationExpiresAt" > v_now THEN RETURN 'CANVAS_GRACE'; END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION image_guard_maintenance_asset() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE j "ImageMaintenanceJob"; r "ImageWriteReservation";
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."deleteJobId" IS NOT NULL OR NEW."copyReservationId" IS NOT NULL OR NEW."copyProtectedUntil" IS NOT NULL THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
    RETURN NEW;
  END IF;
  -- No reverse activation or new migration copy can race source retirement.
  IF (NEW."activeObjectId" IS DISTINCT FROM OLD."activeObjectId" OR NEW."copyReservationId" IS DISTINCT FROM OLD."copyReservationId")
      AND EXISTS (SELECT 1 FROM "ImageObject" WHERE id = OLD."activeObjectId" AND provenance = 'IMGBED') THEN
    PERFORM image_raise('IMAGE_WRITE_CONFLICT');
  END IF;
  IF OLD."deleteJobId" IS NOT NULL AND NEW."deleteJobId" IS DISTINCT FROM OLD."deleteJobId" THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
  IF NEW.state = 'DELETING' AND OLD.state <> 'DELETING' THEN
    SELECT * INTO j FROM "ImageMaintenanceJob" WHERE id = NEW."deleteJobId";
    IF j.id IS NULL OR j.mode = 'SOURCE_RETIREMENT' OR j.state <> 'RUNNING' OR image_cleanup_reason(OLD.id) IS NOT NULL THEN PERFORM image_raise('IMAGE_REFERENCE_CONFLICT'); END IF;
    IF EXISTS (SELECT 1 FROM "ImageObject" o WHERE o."assetId" = OLD.id AND o.accounted AND NOT EXISTS (SELECT 1 FROM "ImageMaintenanceItem" i WHERE i."jobId" = j.id AND i."objectId" = o.id)) THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
  END IF;
  IF NEW."activeObjectId" IS DISTINCT FROM OLD."activeObjectId" AND NEW.state = 'AVAILABLE'
    AND EXISTS (SELECT 1 FROM "ImageObject" WHERE "assetId" = OLD.id AND accounted AND state = 'DELETING') THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
  IF NEW."copyReservationId" IS DISTINCT FROM OLD."copyReservationId" OR NEW."copyProtectedUntil" IS DISTINCT FROM OLD."copyProtectedUntil" THEN
    IF NEW."copyReservationId" IS NOT NULL THEN
      SELECT * INTO r FROM "ImageWriteReservation" WHERE id = NEW."copyReservationId";
      IF NEW.state <> 'AVAILABLE' OR r.id IS NULL OR r.kind <> 'COPY' OR r.state <> 'ACTIVE' OR r."ownerId" <> NEW."ownerId" OR NEW."copyProtectedUntil" IS DISTINCT FROM r."leaseExpiresAt"
        OR (OLD."copyProtectedUntil" > clock_timestamp() AND OLD."copyReservationId" IS DISTINCT FROM NEW."copyReservationId") THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
    ELSIF NEW."copyProtectedUntil" IS NOT NULL OR EXISTS (SELECT 1 FROM "ImageWriteReservation" WHERE id = OLD."copyReservationId" AND state <> 'CLOSED') THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION image_retirement_reason(p_verification UUID) RETURNS TEXT LANGUAGE plpgsql STABLE AS $$
DECLARE v "ImageReplicaVerification"; a "ImageAsset"; s "ImageObject"; t "ImageObject"; v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  SELECT * INTO v FROM "ImageReplicaVerification" WHERE id = p_verification;
  IF v.id IS NULL OR v.revoked OR v."readerProtocolRevision" <> 3 THEN RETURN 'VERIFICATION_REQUIRED'; END IF;
  SELECT * INTO a FROM "ImageAsset" WHERE id = v."assetId";
  SELECT * INTO s FROM "ImageObject" WHERE id = v."sourceObjectId";
  SELECT * INTO t FROM "ImageObject" WHERE id = v."targetObjectId";
  IF a.state <> 'AVAILABLE' OR a."activeObjectId" IS DISTINCT FROM t.id OR s.id = t.id OR s."assetId" <> a.id OR t."assetId" <> a.id OR t.id IS NULL OR s.id IS NULL OR t.state <> 'READY' OR (NOT t.accounted AND t.provenance <> 'IMGBED')
    OR s.state NOT IN ('READY','DELETING') OR NOT s.accounted OR s."byteLength" <> v."byteLength" OR t."byteLength" <> v."byteLength" OR s.sha256 <> v.sha256 OR t.sha256 <> v.sha256 OR s."mimeType" <> t."mimeType" THEN RETURN 'VERIFICATION_REQUIRED'; END IF;
  IF s."versionId" IS NOT NULL OR t."versionId" IS NOT NULL THEN RETURN 'VERSIONED'; END IF;
  IF NOT image_object_verified(s) OR NOT image_object_verified(t) THEN RETURN 'UNKNOWN_PUT'; END IF;
  IF EXISTS (SELECT 1 FROM "ImageHistoryHold" WHERE "assetId" = a.id AND "releasedAt" IS NULL) THEN RETURN 'ADOPTION_PENDING'; END IF;
  IF t.provenance = 'IMGBED' AND NOT EXISTS (
      SELECT 1 FROM "ImageWriteReservation" WHERE id = s."reservationId" AND state = 'CLOSED'
    ) THEN RETURN 'COPYING'; END IF;
  IF s."writeExpiresAt" > v_now OR a."copyProtectedUntil" > v_now OR EXISTS (SELECT 1 FROM "ImageObject" WHERE "assetId" = a.id AND accounted AND state IN ('WRITING','UNKNOWN')) THEN RETURN 'COPYING'; END IF;
  IF s."readProtectedUntil" > v_now THEN RETURN 'READING'; END IF;
  IF image_alias_manifest(a.id) <> v."aliasManifest" THEN
    -- New input URLs may be registered while the writer/reader leases drain.
    -- Existing aliases cannot move. For this pinned target only, verify the
    -- original complete set is still bound; additions resolve via the same ID.
    IF t.provenance <> 'IMGBED' OR EXISTS (
      SELECT 1 FROM unnest(v."aliasUrls") u WHERE NOT EXISTS (
        SELECT 1 FROM "ImageUrlAlias" WHERE "assetId" = a.id AND url = u)
    ) THEN RETURN 'ALIASES_CHANGED'; END IF;
  END IF;
  RETURN NULL;
END;
$$;

-- This exception is identified by the immutable physical proof, not a
-- client-supplied flag. Normal retention and history retirements still
-- require the administrator's explicit cleanup policy.
CREATE FUNCTION image_is_imgbed_retirement(p_verification UUID) RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM "ImageReplicaVerification" v
    JOIN "ImageObject" t ON t.id = v."targetObjectId" AND t."assetId" = v."assetId"
    JOIN "ImageObject" s ON s.id = v."sourceObjectId" AND s."assetId" = v."assetId"
    WHERE v.id = p_verification AND t.provenance = 'IMGBED' AND s.provenance = 'WRITE'
      AND s."versionId" IS NULL AND s."putOutcome" = 'CONFIRMED'
  )
$$;

CREATE OR REPLACE FUNCTION image_request_source_retirement(p JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE v "ImageReplicaVerification"; a "ImageAsset"; s "ImageObject"; j "ImageMaintenanceJob"; v_policy "ImageStoragePolicy"; v_key TEXT; v_intent JSONB; v_reason TEXT;
BEGIN
  v_key := 'retire:' || image_uuid(p->>'requestId')::text;
  PERFORM image_lock_quota(); SELECT * INTO v_policy FROM "ImageStoragePolicy" WHERE scope = 'images' FOR UPDATE;
  SELECT * INTO v FROM "ImageReplicaVerification" WHERE id = image_uuid(p->>'verificationId');
  IF v.id IS NULL OR v."assetId" <> image_uuid(p->>'assetId') OR v."sourceObjectId" <> image_uuid(p->>'sourceObjectId') OR v."targetObjectId" <> image_uuid(p->>'targetObjectId') THEN PERFORM image_raise('IMAGE_MAINTENANCE_CONFLICT'); END IF;
  v_intent := jsonb_build_object('assetId',v."assetId",'sourceObjectId',v."sourceObjectId",'targetObjectId',v."targetObjectId",'verificationId',v.id);
  SELECT * INTO j FROM "ImageMaintenanceJob" WHERE "requestKey" = v_key FOR UPDATE;
  IF FOUND THEN IF j.intent <> v_intent THEN PERFORM image_raise('IMAGE_MAINTENANCE_CONFLICT'); END IF; RETURN image_maintenance_job_json(j.id); END IF;
  IF NOT v_policy.enabled AND NOT image_is_imgbed_retirement(v.id) THEN PERFORM image_raise('IMAGE_POLICY_DISABLED'); END IF;
  SELECT * INTO a FROM "ImageAsset" WHERE id = v."assetId" FOR UPDATE;
  SELECT * INTO s FROM "ImageObject" WHERE id = v."sourceObjectId" FOR UPDATE;
  v_reason := image_retirement_reason(v.id);
  IF v_reason IS NOT NULL AND v_reason NOT IN ('READING','COPYING') THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
  INSERT INTO "ImageMaintenanceJob" ("requesterId","requestKey",intent,mode,state,"policyVersion","verificationId","confirmedAt")
    VALUES (a."ownerId",v_key,v_intent,'SOURCE_RETIREMENT','QUEUED',v_policy.version,v.id,clock_timestamp()) RETURNING * INTO j;
  INSERT INTO "ImageMaintenanceItem" ("jobId","assetId","objectId","byteLength","assetCreatedAt","expectedActiveObjectId",manifest)
    VALUES (j.id,a.id,s.id,s."byteLength",a."createdAt",a."activeObjectId",image_asset_manifest(a.id));
  IF image_is_imgbed_retirement(v.id) AND v_reason IN ('READING','COPYING') THEN
    UPDATE "ImageMaintenanceJob" SET state = 'WAITING',
      "nextAttemptAt" = GREATEST(clock_timestamp() + interval '1 second', s."writeExpiresAt", s."readProtectedUntil") WHERE id = j.id;
  END IF;
  RETURN image_maintenance_job_json(j.id);
END;
$$;

CREATE OR REPLACE FUNCTION image_list_maintenance_locations() RETURNS JSONB LANGUAGE SQL STABLE AS $$
  SELECT COALESCE(jsonb_agg(to_jsonb(l) ORDER BY l.id),'[]'::jsonb) FROM (
    SELECT x.* FROM "ImageStorageLocation" x WHERE x.provider IN ('LOCAL','S3') AND EXISTS (
      SELECT 1 FROM "ImageObject" o JOIN "ImageMaintenanceItem" i ON i."objectId" = o.id JOIN "ImageMaintenanceJob" j ON j.id = i."jobId"
      WHERE o."locationId" = x.id AND o.accounted AND i.state IN ('CANDIDATE','CLAIMED','RETRY') AND j.state IN ('QUEUED','RUNNING','WAITING')
        AND (EXISTS (SELECT 1 FROM "ImageStoragePolicy" WHERE scope = 'images' AND enabled)
          OR (j.mode = 'SOURCE_RETIREMENT' AND image_is_imgbed_retirement(j."verificationId")))
        AND (j."nextAttemptAt" IS NULL OR j."nextAttemptAt" <= clock_timestamp())
    ) ORDER BY x.id LIMIT 1000
  ) l
$$;

CREATE OR REPLACE FUNCTION image_claim_maintenance(p JSONB) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE v_token UUID; v_locations TEXT[]; v_policy "ImageStoragePolicy"; j "ImageMaintenanceJob"; i "ImageMaintenanceItem"; first_item "ImageMaintenanceItem";
  v_imgbed BOOLEAN; a "ImageAsset"; o "ImageObject"; l "ImageStorageLocation"; v_reason TEXT; v_result JSONB := '[]'::jsonb; v_released BIGINT; v_deficit BIGINT; v_now TIMESTAMPTZ;
BEGIN
  v_token := image_uuid(p->>'executorToken');
  IF jsonb_typeof(p->'verifiedLocationIds') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'verifiedLocationIds') > 1000 THEN PERFORM image_raise('IMAGE_INVALID_INPUT'); END IF;
  SELECT COALESCE(array_agg(image_required_text(value,128)),ARRAY[]::text[]) INTO v_locations FROM jsonb_array_elements_text(p->'verifiedLocationIds');
  PERFORM image_lock_quota(); SELECT * INTO v_policy FROM "ImageStoragePolicy" WHERE scope = 'images' FOR UPDATE;
  PERFORM 1 FROM "ImageMaintenanceLease" WHERE scope = 'images' AND token = v_token AND "expiresAt" > clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN PERFORM image_raise('IMAGE_MAINTENANCE_CONFLICT'); END IF;
  FOR j IN SELECT * FROM "ImageMaintenanceJob" WHERE state IN ('QUEUED','RUNNING','WAITING') AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= clock_timestamp())
      AND (v_policy.enabled OR (mode = 'SOURCE_RETIREMENT' AND image_is_imgbed_retirement("verificationId")))
      ORDER BY "createdAt",id LIMIT 20 FOR UPDATE SKIP LOCKED LOOP
    v_imgbed := j.mode = 'SOURCE_RETIREMENT' AND image_is_imgbed_retirement(j."verificationId");
    IF (NOT v_imgbed AND j."policyVersion" <> v_policy.version) OR j."cancelRequested" OR (j.mode = 'QUOTA' AND NOT v_policy."quotaCleanupEnabled") THEN
      UPDATE "ImageMaintenanceItem" SET state = 'SKIPPED',reason = CASE WHEN j."cancelRequested" THEN 'CANCELLED' ELSE 'POLICY_CHANGED' END,"completedAt" = clock_timestamp() WHERE "jobId" = j.id AND state = 'CANDIDATE';
    END IF;
    SELECT * INTO first_item FROM "ImageMaintenanceItem" WHERE "jobId" = j.id AND state IN ('CANDIDATE','CLAIMED','RETRY')
      ORDER BY CASE WHEN state = 'CANDIDATE' THEN 1 ELSE 0 END,"assetCreatedAt","assetId",id LIMIT 1 FOR UPDATE;
    IF NOT FOUND THEN PERFORM image_refresh_maintenance_job(j.id); CONTINUE; END IF;
    IF v_imgbed AND EXISTS (
      SELECT 1 FROM "ImageMaintenanceItem" x JOIN "ImageReplicaVerification" v ON v.id = j."verificationId"
      WHERE x."jobId" = j.id AND (x."assetId" <> v."assetId" OR x."objectId" <> v."sourceObjectId" OR x."expectedActiveObjectId" IS DISTINCT FROM v."targetObjectId")
    ) THEN PERFORM image_raise('IMAGE_MAINTENANCE_CONFLICT'); END IF;
    IF j.mode = 'QUOTA' AND first_item.state = 'CANDIDATE' THEN
      SELECT COALESCE(sum("releasedBytes"),0) INTO v_released FROM "ImageMaintenanceItem" WHERE "jobId" = j.id;
      SELECT GREATEST(0,"usedBytes" + "reservedBytes" + j."neededBytes" - v_policy."limitBytes") INTO v_deficit FROM "ImageQuota" WHERE scope = 'images';
      IF v_deficit = 0 OR v_released >= j."reclaimTargetBytes" THEN
        UPDATE "ImageMaintenanceItem" SET state = 'SKIPPED',reason = 'QUOTA_MET',"completedAt" = clock_timestamp() WHERE "jobId" = j.id AND state = 'CANDIDATE';
        PERFORM image_refresh_maintenance_job(j.id); CONTINUE;
      END IF;
    END IF;
    -- Match existing writer and Canvas order; never lock a Canvas document or
    -- owner while holding the global quota. Every I/O happens after this returns.
    PERFORM id FROM "ImageMaintenanceItem" WHERE "jobId" = j.id AND "assetId" = first_item."assetId" ORDER BY id FOR UPDATE;
    PERFORM r.id FROM "ImageWriteReservation" r WHERE EXISTS (SELECT 1 FROM "ImageObject" x WHERE x."assetId" = first_item."assetId" AND x."reservationId" = r.id) ORDER BY r.id FOR UPDATE;
    PERFORM id FROM "CanvasImportAsset" WHERE "mediaAssetId" = first_item."assetId" ORDER BY id FOR UPDATE;
    SELECT * INTO a FROM "ImageAsset" WHERE id = first_item."assetId" FOR UPDATE;
    PERFORM id FROM "ImageObject" WHERE "assetId" = a.id ORDER BY id FOR UPDATE;
    v_now := clock_timestamp(); v_reason := NULL;
    IF first_item.state = 'CANDIDATE' THEN
      v_reason := CASE WHEN j.mode = 'SOURCE_RETIREMENT' THEN image_retirement_reason(j."verificationId") ELSE image_cleanup_reason(a.id) END;
      IF v_reason IS NULL AND (a."activeObjectId" IS DISTINCT FROM first_item."expectedActiveObjectId" OR image_asset_manifest(a.id) <> first_item.manifest) THEN v_reason := 'SNAPSHOT_CHANGED'; END IF;
      IF v_reason IS NULL AND EXISTS (SELECT 1 FROM "ImageMaintenanceItem" x JOIN "ImageObject" y ON y.id = x."objectId" WHERE x."jobId" = j.id AND x."assetId" = a.id AND NOT y."locationId" = ANY(v_locations)) THEN v_reason := 'STORAGE_UNAVAILABLE'; END IF;
      IF v_imgbed AND v_reason = 'STORAGE_UNAVAILABLE' THEN
        UPDATE "ImageMaintenanceJob" SET state = 'WAITING',"nextAttemptAt" = v_now + interval '10 seconds' WHERE id = j.id; CONTINUE;
      END IF;
      IF j.mode = 'SOURCE_RETIREMENT' AND v_reason IN ('READING','COPYING') THEN
        UPDATE "ImageMaintenanceJob" SET state = 'WAITING',"nextAttemptAt" = v_now + interval '1 second' WHERE id = j.id; CONTINUE;
      END IF;
      IF v_reason IS NOT NULL THEN
        UPDATE "ImageMaintenanceItem" SET state = 'SKIPPED',reason = v_reason,"completedAt" = v_now WHERE "jobId" = j.id AND "assetId" = a.id AND state = 'CANDIDATE';
        PERFORM image_refresh_maintenance_job(j.id); CONTINUE;
      END IF;
      UPDATE "ImageMaintenanceJob" SET state = 'RUNNING',"nextAttemptAt" = NULL WHERE id = j.id;
      IF j.mode <> 'SOURCE_RETIREMENT' THEN
        UPDATE "ImageAsset" SET state = 'DELETING',"deleteJobId" = j.id WHERE id = a.id;
        UPDATE "CanvasImportAsset" SET state = 'DELETING' WHERE "mediaAssetId" = a.id;
      END IF;
    ELSE
      IF j.mode <> 'SOURCE_RETIREMENT' AND (a.state <> 'DELETING' OR a."deleteJobId" IS DISTINCT FROM j.id) THEN PERFORM image_raise('IMAGE_MAINTENANCE_CONFLICT'); END IF;
      IF j.mode = 'SOURCE_RETIREMENT' AND image_retirement_reason(j."verificationId") IS NOT NULL THEN
        UPDATE "ImageMaintenanceJob" SET state = 'WAITING',"nextAttemptAt" = v_now + interval '10 seconds' WHERE id = j.id; CONTINUE;
      END IF;
      IF EXISTS (SELECT 1 FROM "ImageMaintenanceItem" x JOIN "ImageObject" y ON y.id = x."objectId" WHERE x."jobId" = j.id AND x."assetId" = a.id AND x.state IN ('CLAIMED','RETRY')
        AND (y."deleteExpiresAt" > v_now OR y."nextDeleteAt" > v_now)) THEN
        PERFORM image_refresh_maintenance_job(j.id); CONTINUE;
      END IF;
      IF EXISTS (SELECT 1 FROM "ImageMaintenanceItem" x JOIN "ImageObject" y ON y.id = x."objectId" WHERE x."jobId" = j.id AND x."assetId" = a.id AND x.state IN ('CLAIMED','RETRY') AND NOT y."locationId" = ANY(v_locations)) THEN
        UPDATE "ImageObject" SET "nextDeleteAt" = v_now + interval '10 seconds' WHERE id IN (SELECT "objectId" FROM "ImageMaintenanceItem" WHERE "jobId" = j.id AND "assetId" = a.id AND state IN ('CLAIMED','RETRY'));
        UPDATE "ImageMaintenanceItem" SET state = 'RETRY',reason = 'STORAGE_UNAVAILABLE' WHERE "jobId" = j.id AND "assetId" = a.id AND state IN ('CLAIMED','RETRY');
        PERFORM image_refresh_maintenance_job(j.id); CONTINUE;
      END IF;
    END IF;
    FOR i IN SELECT * FROM "ImageMaintenanceItem" WHERE "jobId" = j.id AND "assetId" = a.id AND state IN ('CANDIDATE','CLAIMED','RETRY') ORDER BY id LOOP
      UPDATE "ImageMaintenanceItem" SET state = 'CLAIMED',reason = NULL WHERE id = i.id;
      UPDATE "ImageObject" SET state = 'DELETING',"deleteItemId" = i.id,"deleteToken" = gen_random_uuid(),"deleteExpiresAt" = clock_timestamp() + interval '90 seconds',
        "deleteAttempts" = "deleteAttempts" + 1,"nextDeleteAt" = NULL,"lastErrorCode" = NULL WHERE id = i."objectId" RETURNING * INTO o;
      SELECT * INTO l FROM "ImageStorageLocation" WHERE id = o."locationId";
      v_result := v_result || jsonb_build_array(jsonb_build_object('jobId',j.id,'itemId',i.id,'mode',j.mode,'object',image_object_json(o),'location',to_jsonb(l),'deleteToken',o."deleteToken",'deleteExpiresAt',o."deleteExpiresAt"));
    END LOOP;
    PERFORM image_refresh_maintenance_job(j.id); RETURN v_result;
  END LOOP;
  RETURN v_result;
END;
$$;

-- Worker must first verify the complete read-back and lock its own live
-- lease token after image_lock_quota(). No network IO in this transaction.
-- A single commit publishes the new read pointer, all aliases and the
-- retirement job. Only the existing maintenance worker can remove the
-- old physical object and release its charge, after all source fences.
CREATE FUNCTION imgbed_promote_original(
  p_image_id TEXT, p_asset_id UUID, p_source_id UUID, p_origin TEXT,
  p_file_id TEXT, p_byte_length BIGINT, p_digest TEXT, p_mime TEXT
) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE
  q "ImgBedRetry"; g "GenerationImage"; a "ImageAsset"; s "ImageObject"; t "ImageObject";
  v_location TEXT; v_url TEXT; v_aliases JSONB; v_proof UUID; v_job UUID;
BEGIN
  PERFORM image_lock_quota();
  PERFORM 1 FROM "ImageStoragePolicy" WHERE scope = 'images' FOR UPDATE;
  SELECT * INTO q FROM "ImgBedRetry" WHERE "imageId" = p_image_id AND "assetId" = p_asset_id FOR UPDATE;
  IF NOT FOUND OR NOT q."reconcileOnly" OR q.origin IS DISTINCT FROM p_origin OR q."fileId" IS DISTINCT FROM p_file_id THEN
    PERFORM image_raise('IMAGE_WRITE_CONFLICT');
  END IF;
  SELECT i.* INTO g FROM "GenerationImage" i JOIN "ImageGenerationBinding" b
      ON b."imageId" = i.id AND b."jobId" = i."jobId" AND b."assetId" = i."mediaAssetId"
    WHERE i.id = p_image_id AND i."mediaAssetId" = p_asset_id FOR UPDATE OF i;
  IF NOT FOUND THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
  PERFORM r.id FROM "ImageWriteReservation" r JOIN "ImageObject" o ON o."reservationId" = r.id WHERE o.id = p_source_id FOR UPDATE OF r;
  SELECT * INTO a FROM "ImageAsset" WHERE id = p_asset_id FOR UPDATE;
  PERFORM id FROM "ImageObject" WHERE "assetId" = p_asset_id ORDER BY id FOR UPDATE;
  SELECT * INTO s FROM "ImageObject" WHERE id = p_source_id AND "assetId" = a.id;
  IF a.id IS NULL OR a.state <> 'AVAILABLE' OR a.purpose <> 'GENERATED' OR a."originId" IS DISTINCT FROM p_image_id
    OR a."byteLength" IS DISTINCT FROM p_byte_length OR a.sha256 IS DISTINCT FROM p_digest OR a."mimeType" IS DISTINCT FROM p_mime
    OR s.id IS NULL OR s.provenance <> 'WRITE' OR s."putOutcome" <> 'CONFIRMED' OR NOT image_object_verified(s) THEN
    PERFORM image_raise('IMAGE_WRITE_CONFLICT');
  END IF;
  v_location := 'imgbed-v1:' || encode(sha256(convert_to(p_origin,'UTF8')),'hex');
  v_url := p_origin || '/file/' || p_file_id;
  IF g."mediaStorage" = 'IMGBED' THEN
    -- Replaying an exact ACK cannot enqueue an extra retirement or create
    -- another object. A different source, destination or proof conflicts.
    SELECT j.id INTO v_job FROM "ImageReplicaVerification" v
      JOIN "ImageMaintenanceJob" j ON j."verificationId" = v.id AND j."requestKey" = 'retire:' || s.id::text
      JOIN "ImageObject" o ON o.id = v."targetObjectId" AND o."assetId" = a.id
      WHERE v."sourceObjectId" = s.id AND v."assetId" = a.id AND o.id = a."activeObjectId"
        AND o."locationId" = v_location AND o.key = p_file_id AND g.url = v_url AND g."storageKey" = p_file_id;
    IF v_job IS NULL THEN PERFORM image_raise('IMAGE_WRITE_CONFLICT'); END IF;
    RETURN v_job;
  END IF;
  IF q.state <> 'RUNNING' OR q."leaseUntil" <= clock_timestamp()
    OR a."activeObjectId" IS DISTINCT FROM s.id OR s.state <> 'READY' OR NOT s.accounted
    OR g."storageKey" IS DISTINCT FROM s.key OR a."copyReservationId" IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM "ImageStorageLocation" WHERE id = s."locationId" AND provider IN ('LOCAL','S3') AND provider = g."mediaStorage")
    OR EXISTS (SELECT 1 FROM "ImageObject" WHERE "assetId" = a.id AND id <> s.id AND state <> 'DELETED')
    OR EXISTS (SELECT 1 FROM "ImageHistoryHold" WHERE "assetId" = a.id AND "releasedAt" IS NULL) THEN
    PERFORM image_raise('IMAGE_WRITE_CONFLICT');
  END IF;
  INSERT INTO "ImageStorageLocation" (id,provider,"publicBaseUrl","physicalNamespace")
    VALUES (v_location,'IMGBED',p_origin,'imgbed:' || p_origin) ON CONFLICT (id) DO NOTHING;
  INSERT INTO "ImageObject" ("assetId","locationId","physicalNamespace",key,"byteLength","mimeType",sha256,provenance,state,accounted,"putOutcome")
    VALUES (a.id,v_location,'imgbed:' || p_origin,p_file_id,a."byteLength",a."mimeType",a.sha256,'IMGBED','READY',false,'CONFIRMED') RETURNING * INTO t;
  IF NOT image_activate_object(jsonb_build_object('assetId',a.id,'objectId',t.id,'expectedObjectId',s.id))::boolean THEN
    PERFORM image_raise('IMAGE_WRITE_CONFLICT');
  END IF;
  PERFORM image_register_alias(jsonb_build_object('assetId',a.id,'url',g.url));
  PERFORM image_register_alias(jsonb_build_object('assetId',a.id,'url',v_url));
  UPDATE "GenerationImage" SET url = v_url,"mediaStorage" = 'IMGBED',"storageKey" = p_file_id WHERE id = g.id;
  SELECT jsonb_agg(url ORDER BY url) INTO v_aliases FROM "ImageUrlAlias" WHERE "assetId" = a.id;
  v_proof := (image_record_replica_verification(jsonb_build_object(
    'assetId',a.id,'sourceObjectId',s.id,'targetObjectId',t.id,'byteLength',a."byteLength"::text,
    'sha256',a.sha256,'aliasUrls',v_aliases,'readerProtocolRevision',3
  ))->>'id')::uuid;
  v_job := (image_request_source_retirement(jsonb_build_object(
    'requestId',s.id,'assetId',a.id,'sourceObjectId',s.id,'targetObjectId',t.id,'verificationId',v_proof
  ))->>'id')::uuid;
  RETURN v_job;
END;
$$;
-- A direct original is not an unmanaged legacy image. Pending and promoted
-- fallback assets (including their aliases) belong to the transfer workflow,
-- not to historical adoption/COPY. Exclude before pagination and application.
CREATE OR REPLACE FUNCTION image_get_storage_overview() RETURNS JSONB LANGUAGE SQL STABLE AS $$
  WITH eligible AS (SELECT id FROM "ImageAsset" WHERE image_cleanup_reason(id) IS NULL), totals AS (
    SELECT COALESCE(sum(o."byteLength"),0) AS bytes,count(DISTINCT e.id) AS assets,count(o.id) AS objects FROM eligible e JOIN "ImageObject" o ON o."assetId" = e.id AND o.accounted
  ) SELECT image_get_usage() || jsonb_build_object('cleanableBytes',t.bytes::text,'cleanableAssetCount',t.assets::text,'cleanableObjectCount',t.objects::text,
    'protectedBytes',GREATEST(0,q."usedBytes"-t.bytes)::text,
    'localImageCount',(SELECT count(DISTINCT o."assetId")::text FROM "ImageObject" o JOIN "ImageStorageLocation" l ON l.id = o."locationId"
      WHERE o.accounted AND l.provider = 'LOCAL'),
    'unmanagedImageCount',((SELECT count(*) FROM "GenerationImage" i JOIN "GenerationJob" j ON j.id = i."jobId" WHERE i."mediaAssetId" IS NULL
      AND i."mediaStorage" IS DISTINCT FROM 'IMGBED' AND j."generationType"::text IN ('TEXT_TO_IMAGE','IMAGE_TO_IMAGE')) + (SELECT count(*) FROM "CanvasImportAsset" WHERE "mediaAssetId" IS NULL))::text,
    'locations',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',x.id,'provider',x.provider,'objectCount',x.objects::text,'usedBytes',x.bytes::text) ORDER BY x.id) FROM
      (SELECT l.id,l.provider,count(o.id) FILTER (WHERE o.accounted) AS objects,COALESCE(sum(o."byteLength") FILTER (WHERE o.accounted),0) AS bytes FROM "ImageStorageLocation" l LEFT JOIN "ImageObject" o ON o."locationId" = l.id
        WHERE l.provider IN ('LOCAL','S3') GROUP BY l.id) x),'[]'::jsonb),
    'recentJobs',COALESCE((SELECT jsonb_agg(image_maintenance_job_json(x.id) ORDER BY x."createdAt" DESC,x.id DESC) FROM
      (SELECT id,"createdAt" FROM "ImageMaintenanceJob" WHERE state <> 'PREVIEW' ORDER BY "createdAt" DESC,id DESC LIMIT 10) x),'[]'::jsonb))
  FROM totals t CROSS JOIN "ImageQuota" q WHERE q.scope = 'images'
$$;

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
        AND r."exactUrl" !~ '^https://[a-z0-9.-]+/file/narra/generated/[0-9a-f]{64}[.](png|jpg|webp)$'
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
