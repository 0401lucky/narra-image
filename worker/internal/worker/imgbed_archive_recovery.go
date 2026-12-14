package worker

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
)

const recoverableImgBedArchive = `
FROM "ImgBedArchive" b
JOIN "ImageAsset" a ON a.id = b."assetId" AND a.state = 'AVAILABLE' AND a.purpose = 'GENERATED'
JOIN "GenerationImage" i ON i.id = b."imageId" AND i."mediaAssetId" = a.id
JOIN "GenerationJob" j ON j.id = i."jobId" AND j."userId" = a."ownerId" AND j.status = 'SUCCEEDED'
WHERE b."imageId" = $1
  AND b.state = 'VERIFIED' AND b."fileId" IS NOT NULL AND b."baseUrl" IS NOT NULL
  AND octet_length(b."dataKey") = 32
`

var errImgBedArchiveUnavailable = errors.New("ImgBed archive unavailable or failed verification")

// RecoverImgBedArchive is intended for trusted operators with database and
// output-file access. It is not an HTTP endpoint and never changes the archive.
func RecoverImgBedArchive(ctx context.Context, databaseURL, imageID string) ([]byte, error) {
	pool, err := pgxpool.New(ctx, normalizeDatabaseURL(databaseURL))
	if err != nil {
		return nil, errImgBedArchiveUnavailable
	}
	defer pool.Close()
	return recoverImgBedArchive(ctx, pool, imageID, downloadImgBedArchive)
}

func recoverImgBedArchive(ctx context.Context, pool *pgxpool.Pool, imageID string,
	download func(context.Context, string, string, int64) ([]byte, error),
) ([]byte, error) {
	if strings.TrimSpace(imageID) != imageID || len(imageID) == 0 || len(imageID) > 256 {
		return nil, errImgBedArchiveUnavailable
	}
	var assetID, fileID, baseURL, sha string
	var key []byte
	var size int64
	err := pool.QueryRow(ctx, `SELECT a.id::text, b."fileId", b."baseUrl", b."dataKey", a.sha256, a."byteLength" `+
		recoverableImgBedArchive, imageID).Scan(&assetID, &fileID, &baseURL, &key, &sha, &size)
	defer clear(key)
	if err != nil || size < 1 || size > ImageMaxBytes || !validImgBedOrigin(baseURL) {
		return nil, errImgBedArchiveUnavailable
	}
	ciphertext, err := download(ctx, baseURL, fileID, size+int64(imgBedArchiveOverhead))
	if err != nil {
		return nil, errImgBedArchiveUnavailable
	}
	plain, err := verifiedImgBedRecovery(ciphertext, key, assetID, sha, size)
	if err != nil {
		return nil, err
	}
	// A normal cleanup/deletion can invalidate access while the read is in
	// flight. This read-only operation must not resurrect withdrawn rows.
	var stillAvailable bool
	if err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 `+recoverableImgBedArchive+
		` AND a.id = $2::uuid AND b."fileId" = $3 AND b."dataKey" = $4 AND a.sha256 = $5 AND a."byteLength" = $6 AND b."baseUrl" = $7)`,
		imageID, assetID, fileID, key, sha, size, baseURL).Scan(&stillAvailable); err != nil || !stillAvailable {
		clear(plain)
		return nil, errImgBedArchiveUnavailable
	}
	return plain, nil
}

func verifiedImgBedRecovery(ciphertext, key []byte, assetID, expectedSHA string, expectedSize int64) ([]byte, error) {
	plain, err := openImgBedArchive(ciphertext, key, assetID)
	if err != nil || int64(len(plain)) != expectedSize {
		clear(plain)
		return nil, errImgBedArchiveUnavailable
	}
	digest := sha256.Sum256(plain)
	if hex.EncodeToString(digest[:]) != expectedSHA {
		clear(plain)
		return nil, errImgBedArchiveUnavailable
	}
	return plain, nil
}
