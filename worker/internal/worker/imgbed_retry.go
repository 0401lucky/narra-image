package worker

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/color"
	"image/png"
	"time"

	"github.com/jackc/pgx/v5"
)

const imgBedRetryLimit = 5

type imgBedRetryClaim struct {
	image, asset, lease, origin, fileID string
	attempts                            int
	reconcile                           bool
}

func (w *Worker) runImgBedRuntime(ctx context.Context) {
	pulseCtx, stop := context.WithCancel(ctx)
	pulseDone := make(chan struct{})
	go func() {
		defer close(pulseDone)
		tick := time.NewTicker(5 * time.Second)
		defer tick.Stop()
		for {
			w.reportImgBedRuntime(pulseCtx)
			select {
			case <-pulseCtx.Done():
				return
			case <-tick.C:
			}
		}
	}()
	defer func() { stop(); <-pulseDone }()
	tick := time.NewTicker(5 * time.Second)
	defer tick.Stop()
	for {
		w.runImgBedProbe(ctx)
		if w.cfg.ImageStorageManagedEnabled {
			w.runImgBedRetry(ctx)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

func imgBedRevisionTime(revision string) *time.Time {
	if revision == "" {
		return nil
	}
	t, err := time.Parse(time.RFC3339Nano, revision)
	if err != nil {
		return nil
	}
	return &t
}

// No credentials leave this process. Only the worker can report whether its
// actual configuration (including a worker-only environment) was resolved.
func (w *Worker) reportImgBedRuntime(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	var savedAt *time.Time
	var savedOrigin string
	var savedToken bool
	err := w.pool.QueryRow(ctx, `SELECT "updatedAt",COALESCE("baseUrl",''),"uploadTokenEncrypted" IS NOT NULL
FROM "ImgBedConfig" WHERE scope='default'`).Scan(&savedAt, &savedOrigin, &savedToken)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return
	}
	source, origin, hasToken := "ENV", canonicalImgBedOrigin(w.cfg.ImgBedBaseURL), w.cfg.ImgBedUploadToken != ""
	if savedAt != nil {
		source, origin, hasToken = "DATABASE", canonicalImgBedOrigin(savedOrigin), savedToken
	}
	dst, cfgErr := resolveImgBedDestination(ctx, w.pool, w.cfg)
	enabled := dst.origin != ""
	if enabled && (dst.origin != origin || (savedAt == nil) != (dst.revision == "") || (savedAt != nil && savedAt.UTC().Format("2006-01-02T15:04:05.000Z") != dst.revision)) {
		// Two reads saw different revisions. Retry the heartbeat, not a write.
		return
	}
	code := ""
	if cfgErr != nil {
		code = "CONFIG_INVALID"
	}
	_, _ = w.pool.Exec(ctx, `INSERT INTO "ImgBedRuntime"(scope,source,"isEnabled","baseUrl","hasToken","configUpdatedAt","errorCode")
VALUES ('default',$1,$2,$3,$4,$5,$6) ON CONFLICT(scope) DO UPDATE SET source=EXCLUDED.source,
"isEnabled"=EXCLUDED."isEnabled","baseUrl"=EXCLUDED."baseUrl","hasToken"=EXCLUDED."hasToken",
"configUpdatedAt"=EXCLUDED."configUpdatedAt","errorCode"=EXCLUDED."errorCode","updatedAt"=clock_timestamp()`,
		source, enabled, nullableStringFromString(origin), hasToken, savedAt, nullableStringFromString(code))
}

// Claim commits before any network I/O. A crash after recording a potential
// POST intent can only be followed by a GET against that same path.
func (w *Worker) claimImgBedRetry(ctx context.Context) (imgBedRetryClaim, error) {
	var claim imgBedRetryClaim
	_, err := w.pool.Exec(ctx, `UPDATE "ImgBedRetry" SET state=CASE WHEN "reconcileOnly" THEN 'UNCERTAIN' ELSE 'FAILED' END,
"leaseToken"=NULL,"leaseUntil"=NULL,"updatedAt"=clock_timestamp()
WHERE state='RUNNING' AND "leaseUntil"<=clock_timestamp() AND attempts>=5`)
	if err != nil {
		return claim, err
	}
	err = w.pool.QueryRow(ctx, `
WITH task AS (
 SELECT "imageId" FROM "ImgBedRetry" WHERE attempts<5 AND (
  (state IN ('PENDING','UNCERTAIN') AND "readyAt"<=clock_timestamp()) OR
  (state='RUNNING' AND "leaseUntil"<=clock_timestamp())
 ) ORDER BY "readyAt","imageId" LIMIT 1 FOR UPDATE SKIP LOCKED
)
UPDATE "ImgBedRetry" r SET state='RUNNING',attempts=r.attempts+1,
 "leaseToken"=gen_random_uuid(),"leaseUntil"=clock_timestamp()+interval '120 seconds',"updatedAt"=clock_timestamp()
FROM task WHERE r."imageId"=task."imageId"
RETURNING r."imageId",r."assetId"::text,r."leaseToken"::text,COALESCE(r.origin,''),COALESCE(r."fileId",''),r.attempts,r."reconcileOnly"`).
		Scan(&claim.image, &claim.asset, &claim.lease, &claim.origin, &claim.fileID, &claim.attempts, &claim.reconcile)
	return claim, err
}

func (w *Worker) finishImgBedRetry(parent context.Context, claim imgBedRetryClaim, outcome imgBedFallback) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(parent), 5*time.Second)
	defer cancel()
	state := outcome.state
	if state == "PENDING" && claim.attempts >= imgBedRetryLimit {
		state = "FAILED"
	}
	delay := 15 * (1 << min(claim.attempts, imgBedRetryLimit))
	_, _ = w.pool.Exec(ctx, `
UPDATE "ImgBedRetry" SET state=$3, "readyAt"=clock_timestamp()+make_interval(secs=>$4::integer),
 "lastErrorCode"=$5,origin=$6,"fileId"=$7,"reconcileOnly"=($6::text IS NOT NULL),
 "leaseToken"=NULL,"leaseUntil"=NULL,"updatedAt"=clock_timestamp()
WHERE "imageId"=$1 AND state='RUNNING' AND "leaseToken"=$2::uuid AND "leaseUntil">clock_timestamp()
`, claim.image, claim.lease, state, delay, outcome.code, nullableStringFromString(outcome.origin), nullableStringFromString(outcome.fileID))
}

func (w *Worker) runImgBedRetry(parent context.Context) {
	ctx, cancel := context.WithTimeout(parent, 90*time.Second)
	defer cancel()
	dst, err := resolveImgBedDestination(ctx, w.pool, w.cfg)
	if err != nil || dst.origin == "" {
		return // paused; do not consume retries or upload after disable
	}
	claim, err := w.claimImgBedRetry(ctx)
	if err != nil {
		return
	}
	source, err := w.storage.imageRepository.GetByAssetID(ctx, claim.asset, "")
	if err != nil || source == nil || source.Object == nil || source.Location == nil ||
		(source.Location.Provider != "LOCAL" && source.Location.Provider != "S3") {
		result := imgBedFallback{state: "PENDING", code: "SOURCE_UNAVAILABLE"}
		if claim.reconcile {
			result = imgBedFallback{state: "UNCERTAIN", code: result.code, origin: claim.origin, fileID: claim.fileID}
		}
		w.finishImgBedRetry(ctx, claim, result)
		return
	}
	data, err := w.storage.readManagedImage(ctx, *source)
	if err != nil {
		result := imgBedFallback{state: "PENDING", code: "SOURCE_UNAVAILABLE"}
		if claim.reconcile {
			result = imgBedFallback{state: "UNCERTAIN", code: result.code, origin: claim.origin, fileID: claim.fileID}
		}
		w.finishImgBedRetry(ctx, claim, result)
		return
	}
	client := w.storage.imgBedHTTP()
	var verified PersistedMedia
	if claim.reconcile {
		verified, err = client.verifyOriginal(ctx, claim.origin, claim.fileID, data)
		if err != nil {
			w.finishImgBedRetry(ctx, claim, imgBedOutcome(err, claim.origin, claim.fileID))
			return
		}
	} else {
		fileID, idErr := newImgBedFileID(data)
		if idErr != nil {
			w.finishImgBedRetry(ctx, claim, imgBedFallback{state: "FAILED", code: "FORMAT_UNSUPPORTED"})
			return
		}
		current, lookupErr := resolveImgBedDestination(ctx, w.pool, w.cfg)
		if lookupErr != nil || current != dst {
			w.finishImgBedRetry(ctx, claim, imgBedFallback{state: "PENDING", code: "CONFIG_CHANGED"})
			return
		}
		tag, recordErr := w.pool.Exec(ctx, `UPDATE "ImgBedRetry"
SET origin=$3,"fileId"=$4,"reconcileOnly"=true,"lastErrorCode"='UPLOAD_UNCERTAIN',"updatedAt"=clock_timestamp()
WHERE "imageId"=$1 AND state='RUNNING' AND "leaseToken"=$2::uuid AND "leaseUntil">clock_timestamp() AND NOT "reconcileOnly"`,
			claim.image, claim.lease, dst.origin, fileID)
		if recordErr != nil || tag.RowsAffected() != 1 {
			return
		}
		claim.origin, claim.fileID = dst.origin, fileID
		// A version change between recording the intent and starting POST is
		// still known not to have written anything.
		current, lookupErr = resolveImgBedDestination(ctx, w.pool, w.cfg)
		if lookupErr != nil || current != dst {
			w.finishImgBedRetry(ctx, claim, imgBedFallback{state: "PENDING", code: "CONFIG_CHANGED"})
			return
		}
		verified, err = client.uploadOriginalFile(ctx, dst, fileID, data)
		if err != nil {
			w.finishImgBedRetry(ctx, claim, imgBedOutcome(err, dst.origin, fileID))
			return
		}
	}
	if verified.StorageKey != claim.fileID || w.promoteImgBedRetry(ctx, claim, *source) != nil {
		w.finishImgBedRetry(ctx, claim, imgBedFallback{state: "UNCERTAIN", code: "PROMOTION_FAILED", origin: claim.origin, fileID: claim.fileID})
	}
}

func (w *Worker) promoteImgBedRetry(parent context.Context, claim imgBedRetryClaim, source ManagedImage) error {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(parent), 8*time.Second)
	defer cancel()
	tx, err := w.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer rollbackSilently(ctx, tx)
	if err = lockImageReferenceEpoch(ctx, tx); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, `SELECT image_lock_quota()`); err != nil {
		return err
	}
	var id string
	if err = tx.QueryRow(ctx, `SELECT "imageId" FROM "ImgBedRetry"
WHERE "imageId"=$1 AND state='RUNNING' AND "leaseToken"=$2::uuid AND "leaseUntil">clock_timestamp() FOR UPDATE`,
		claim.image, claim.lease).Scan(&id); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, `SELECT imgbed_promote_original($1,$2::uuid,$3::uuid,$4,$5,$6,$7,$8)`,
		claim.image, claim.asset, source.Object.ID, claim.origin, claim.fileID, source.Object.ByteLength, source.Object.SHA256, source.Object.MimeType); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, `UPDATE "ImgBedRetry" SET state='VERIFIED',"leaseToken"=NULL,"leaseUntil"=NULL,
"lastErrorCode"=NULL,"updatedAt"=clock_timestamp() WHERE "imageId"=$1`, claim.image); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (w *Worker) runImgBedProbe(parent context.Context) {
	ctx, cancel := context.WithTimeout(parent, 85*time.Second)
	defer cancel()
	// An interrupted manual probe is never resubmitted automatically.
	_, err := w.pool.Exec(ctx, `UPDATE "ImgBedProbe" SET state='UNCERTAIN',"errorCode"='TEST_INTERRUPTED',"updatedAt"=clock_timestamp()
WHERE state='RUNNING' AND "updatedAt"<clock_timestamp()-interval '120 seconds'`)
	if err != nil {
		return
	}
	var id, origin string
	var configUpdatedAt *time.Time
	err = w.pool.QueryRow(ctx, `
WITH task AS (SELECT id FROM "ImgBedProbe" WHERE state='PENDING' ORDER BY "createdAt" LIMIT 1 FOR UPDATE SKIP LOCKED)
UPDATE "ImgBedProbe" p SET state='RUNNING',"updatedAt"=clock_timestamp()
FROM task WHERE p.id=task.id RETURNING p.id::text,p."baseUrl",p."configUpdatedAt"`).Scan(&id, &origin, &configUpdatedAt)
	if err != nil {
		return
	}
	dst, err := resolveImgBedProbeDestination(ctx, w.pool, w.cfg)
	state, code := "FAILED", "CONFIG_CHANGED"
	if err != nil {
		code = "CONFIG_INVALID"
	} else if dst.origin == origin && sameImgBedRevision(configUpdatedAt, imgBedRevisionTime(dst.revision)) {
		// A uniquely named tiny synthetic PNG, never a user's data.
		var buf bytes.Buffer
		sample := image.NewNRGBA(image.Rect(0, 0, 1, 1))
		sample.Set(0, 0, color.NRGBA{R: 0xD0, G: 0x47, B: 0x22, A: 0xFF})
		if png.Encode(&buf, sample) == nil {
			fileID, idErr := newImgBedFileID(buf.Bytes())
			if idErr == nil {
				_, err = w.storage.imgBedHTTP().uploadOriginalFile(ctx, dst, fileID, buf.Bytes())
				if err == nil {
					state, code = "SUCCEEDED", ""
				} else {
					code = imgBedFailureCode(err)
					if code == "READBACK_FAILED" || code == "UPLOAD_UNCERTAIN" {
						state = "UNCERTAIN"
					}
				}
			}
		}
	}
	finish, stop := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer stop()
	_, _ = w.pool.Exec(finish, `UPDATE "ImgBedProbe" SET state=$2,"errorCode"=$3,"updatedAt"=clock_timestamp()
WHERE id=$1::uuid AND state='RUNNING'`, id, state, nullableStringFromString(code))
}

func sameImgBedRevision(a, b *time.Time) bool {
	return a == nil && b == nil || a != nil && b != nil && a.Equal(*b)
}
