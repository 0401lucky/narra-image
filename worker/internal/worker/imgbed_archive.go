package worker

import (
	"context"
	"crypto/rand"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// The ordinary result and its optional enqueue are committed together. A
// missing or locked archive table must not turn generation into a failed job.
func (w *Worker) enqueueImgBedArchive(ctx context.Context, tx pgx.Tx, imageID, assetID string) {
	if !w.cfg.ImageStorageManagedEnabled || assetID == "" {
		return
	}
	err := pgx.BeginFunc(ctx, tx, func(savepoint pgx.Tx) error {
		if _, err := savepoint.Exec(ctx, `LOCK TABLE "ImgBedArchive" IN ROW EXCLUSIVE MODE NOWAIT`); err != nil {
			return err
		}
		if _, err := savepoint.Exec(ctx, `LOCK TABLE "ImgBedConfig" IN ACCESS SHARE MODE NOWAIT`); err != nil {
			return err
		}
		// No access to the upload credential on the generation path.
		_, err := savepoint.Exec(ctx, `
INSERT INTO "ImgBedArchive" ("assetId", "imageId")
SELECT $1::uuid, $2
WHERE COALESCE((SELECT "isEnabled" FROM "ImgBedConfig" WHERE scope='default'), $3::boolean)
ON CONFLICT DO NOTHING`, assetID, imageID, w.cfg.ImgBedArchiveEnabled)
		return err
	})
	if err != nil {
		w.logger.Warn("图床归档未能入队", "event", "imgbed_archive_enqueue_failed")
	}
}

type imgBedArchiveRunner struct {
	db      ImageQueryer
	cfg     Config
	storage *Storage
	upload  func(context.Context, string, string, []byte) (string, error)
}

func (w *Worker) runImgBedArchive(ctx context.Context) {
	runner := imgBedArchiveRunner{
		db: w.pool, cfg: w.cfg, storage: w.storage, upload: uploadImgBedArchive,
	}
	// Exactly one item at a time per process. No network or storage operation
	// holds a transaction, the image maintenance lease, or a generation slot.
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	var lastWarning time.Time
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := runner.process(ctx); err != nil && ctx.Err() == nil {
				if time.Since(lastWarning) < time.Minute {
					continue
				}
				lastWarning = time.Now()
				// Neither provider responses, storage errors nor keys go to logs.
				w.logger.Warn("图床归档未完成", "event", "imgbed_archive_incomplete")
			}
		}
	}
}

// Only preflight work may be reclaimed. The attempt ordinal fences stale
// readers; a crash on the final read is terminal once the lease expires.
const claimImgBedArchiveSQL = `
WITH candidate AS (
    SELECT q."assetId"
    FROM "ImgBedArchive" q
    JOIN "GenerationImage" i ON i.id=q."imageId" AND i."mediaAssetId"=q."assetId"
    JOIN "ImageAsset" a ON a.id=q."assetId" AND a.state='AVAILABLE' AND a.purpose='GENERATED'
    JOIN "GenerationJob" j ON j.id=i."jobId" AND j."userId"=a."ownerId" AND j.status='SUCCEEDED'
    WHERE q.state IN ('PENDING','CLAIMED') AND q."readyAt" <= now()
    ORDER BY q."readyAt", q."assetId"
    LIMIT 1 FOR UPDATE OF q SKIP LOCKED
)
UPDATE "ImgBedArchive" q SET
    state=CASE WHEN attempts < 3 THEN 'CLAIMED' ELSE 'FAILED' END,
    attempts=LEAST(attempts+1, 3),
    "readyAt"=clock_timestamp()+interval '2 minutes',
    "updatedAt"=clock_timestamp()
FROM candidate c WHERE c."assetId"=q."assetId"
RETURNING q."assetId"::text, q.attempts, q.state`

const retryImgBedReadSQL = `
UPDATE "ImgBedArchive" SET
    state=CASE WHEN attempts < 3 THEN 'PENDING' ELSE 'FAILED' END,
    "readyAt"=clock_timestamp()+interval '30 seconds',
    "updatedAt"=clock_timestamp()
WHERE "assetId"=$1::uuid AND attempts=$2 AND state='CLAIMED'
RETURNING state`

// This MUST commit before the first byte is sent. A missing acknowledgement
// can leave an orphan ciphertext, but never authorizes a second upload.
// Recheck the same settings snapshot at the fence, not just before the
// potentially slow local read. A concurrent edit pauses a not-yet-sent item
// without charging an attempt, even if the new row has the same hostname.
const beginImgBedUploadSQL = `
WITH permission AS (
    SELECT COALESCE(
        (SELECT "isEnabled" AND xmin::text=$3::text FROM "ImgBedConfig" WHERE scope='default'),
        $3::text=''
    ) AS allowed
)
UPDATE "ImgBedArchive" q SET
    state=CASE WHEN permission.allowed THEN 'UNCERTAIN' ELSE 'PENDING' END,
    attempts=CASE WHEN permission.allowed THEN q.attempts ELSE q.attempts-1 END,
    "readyAt"=CASE WHEN permission.allowed THEN q."readyAt" ELSE clock_timestamp() END,
    "updatedAt"=clock_timestamp()
FROM "GenerationImage" i, "ImageAsset" a, "GenerationJob" j, permission
WHERE q."assetId"=$1::uuid AND q.attempts=$2 AND q.state='CLAIMED' AND q."readyAt">now()
    AND i.id=q."imageId" AND i."mediaAssetId"=q."assetId"
    AND a.id=q."assetId" AND a.state='AVAILABLE' AND a.purpose='GENERATED'
    AND j.id=i."jobId" AND j."userId"=a."ownerId" AND j.status='SUCCEEDED'
RETURNING q.state`

// Never upsert. Deletion during the network call removes this row, and the
// in-memory key must then be discarded rather than restoring a deleted image.
const finishImgBedUploadSQL = `
UPDATE "ImgBedArchive" q SET state='VERIFIED', "fileId"=$3, "dataKey"=$4, "baseUrl"=$5, "updatedAt"=clock_timestamp()
WHERE q."assetId"=$1::uuid AND q.attempts=$2 AND q.state='UNCERTAIN'
    AND EXISTS (SELECT 1 FROM "ImageAsset" a WHERE a.id=q."assetId" AND a.state='AVAILABLE')
RETURNING q.state`

func (r imgBedArchiveRunner) process(ctx context.Context) (err error) {
	defer func() {
		if recover() != nil {
			// Optional work must not take the worker down. A preflight panic
			// expires under the same claim rules; a POST panic stays UNCERTAIN.
			err = errors.New("imgbed archive interrupted")
		}
	}()
	if ctx.Err() != nil {
		return ctx.Err()
	}
	destination, err := r.destination(ctx)
	if err != nil || destination.origin == "" {
		return err
	}
	var assetID, state string
	var attempt int
	claimCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	err = r.db.QueryRow(claimCtx, claimImgBedArchiveSQL).Scan(&assetID, &attempt, &state)
	cancel()
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil || state != "CLAIMED" {
		return errors.New("imgbed archive claim failed or exhausted")
	}

	// The managed reader acquires image_begin_read for this exact asset,
	// validates the registered LOCAL/S3 object's length and SHA-256, and
	// never follows a URL from GenerationImage.
	key := make([]byte, imgBedArchiveKeyBytes)
	defer clear(key)
	readCtx, cancel := context.WithTimeout(ctx, 40*time.Second)
	sealed, err := r.seal(readCtx, assetID, key)
	cancel()
	if err != nil {
		_, _ = r.transition(ctx, retryImgBedReadSQL, assetID, attempt)
		return errors.New("imgbed archive preflight failed")
	}
	state, err = r.transition(ctx, beginImgBedUploadSQL, assetID, attempt, destination.revision)
	if err == nil && state == "PENDING" {
		return nil // Settings changed; the next tick resolves them afresh.
	}
	if err != nil || state != "UNCERTAIN" || ctx.Err() != nil {
		return errors.New("imgbed archive upload not authorized")
	}
	fileID, err := r.upload(ctx, destination.origin, destination.token, sealed)
	if err != nil || fileID != imgBedArchiveFileID(sealed) {
		return errors.New("imgbed archive not verified")
	}
	if _, err := r.transition(ctx, finishImgBedUploadSQL, assetID, attempt, fileID, key, destination.origin); err != nil {
		return errors.New("imgbed archive completion not confirmed")
	}
	return nil
}

func (r imgBedArchiveRunner) seal(ctx context.Context, assetID string, key []byte) ([]byte, error) {
	plain, err := r.storage.readManagedImage(ctx, ManagedImage{Asset: ImageAssetRecord{ID: assetID, Purpose: "GENERATED"}})
	if err != nil {
		return nil, err
	}
	defer clear(plain)
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	return sealImgBedArchive(plain, key, assetID)
}

func (r imgBedArchiveRunner) transition(ctx context.Context, query string, args ...any) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	var state string
	err := r.db.QueryRow(ctx, query, args...).Scan(&state)
	return state, err
}
