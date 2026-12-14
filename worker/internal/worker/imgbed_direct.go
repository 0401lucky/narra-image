package worker

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

type imgBedGenerationOutput struct {
	job         GenerationJob
	destination imgBedDestination
}

type imgBedFallback struct {
	origin, fileID, code string
	state                string
}

func imgBedFailureCode(err error) string {
	switch {
	case errors.Is(err, errImgBedConfig):
		return "CONFIG_INVALID"
	case errors.Is(err, errImgBedInvalidResponse):
		return "INVALID_RESPONSE"
	case errors.Is(err, errImgBedUncertain):
		return "UPLOAD_UNCERTAIN"
	case errors.Is(err, errImgBedRead):
		return "READBACK_FAILED"
	default:
		return "UPLOAD_REJECTED"
	}
}

func imgBedOutcome(err error, origin, fileID string) imgBedFallback {
	code := imgBedFailureCode(err)
	switch code {
	case "INVALID_RESPONSE":
		// A response that did not attest our exact non-expiring object is not
		// eligible for promotion, even if bytes later appear at that URL.
		return imgBedFallback{origin: origin, fileID: fileID, code: code, state: "FAILED"}
	case "UPLOAD_UNCERTAIN", "READBACK_FAILED":
		return imgBedFallback{origin: origin, fileID: fileID, code: code, state: "UNCERTAIN"}
	default:
		return imgBedFallback{code: code, state: "PENDING"}
	}
}

func (s *Storage) persistImgBedOutput(ctx context.Context, ownerID string, data []byte, output imageOutputObjectContext) (PersistedMedia, error) {
	direct := output.Direct
	// Leave a meaningful slice of the generation deadline for bounded fallback.
	deadline := time.Now().Add(65 * time.Second)
	if end, ok := ctx.Deadline(); ok && end.Add(-35*time.Second).Before(deadline) {
		deadline = end.Add(-35 * time.Second)
	}
	remoteCtx, stop := context.WithDeadline(ctx, deadline)
	dst, err := resolveImgBedDestination(remoteCtx, s.imageRepository.db, s.cfg)
	retry := imgBedFallback{code: "CONFIG_CHANGED", state: "PENDING"}
	fileID, formatErr := newImgBedFileID(data)
	switch {
	case formatErr != nil:
		retry = imgBedFallback{code: "FORMAT_UNSUPPORTED", state: "FAILED"}
	case err == nil && dst.origin != "" && dst == direct.destination && remoteCtx.Err() == nil:
		result, err := s.imgBedHTTP().uploadOriginalFile(remoteCtx, dst, fileID, data)
		if err == nil {
			stop()
			return result, nil
		}
		retry = imgBedOutcome(err, dst.origin, fileID)
	case err != nil:
		retry.code = "CONFIG_INVALID"
	}
	stop()

	// The managed writer reserves exactly the fallback bytes unless the job
	// already has a legacy output reservation from before remote admission.
	result, err := s.persistManagedImage(context.WithValue(ctx, imageOutputObjectContextKey{}, output), ownerID, data)
	if err == nil && retry.code != "FORMAT_UNSUPPORTED" {
		result.ImgBedRetry = &retry
	}
	return result, err
}

func enqueueImgBedRetry(ctx context.Context, tx pgx.Tx, imageID, assetID string, result imgBedFallback) error {
	_, err := tx.Exec(ctx, `
INSERT INTO "ImgBedRetry" ("imageId", "assetId", state, "readyAt", "lastErrorCode", origin, "fileId", "reconcileOnly")
VALUES ($1,$2::uuid,$3,clock_timestamp()+ interval '15 seconds',$4,$5,$6,$5::text IS NOT NULL)
`, imageID, assetID, result.state, result.code, nullableStringFromString(result.origin), nullableStringFromString(result.fileID))
	return err
}
