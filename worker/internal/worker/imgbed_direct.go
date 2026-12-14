package worker

import (
	"context"
	"crypto/rand"
	"fmt"
	"log/slog"
	"time"
)

// Public originals require explicit deployment opt-in. Credentials saved in
// the encrypted archive form must never authorize a plaintext upload.
func (s *Storage) persistImgBedOutput(ctx context.Context, data []byte) (PersistedMedia, bool) {
	if s.imageRepository == nil || s.imageRepository.db == nil {
		return PersistedMedia{}, false
	}
	deadline := time.Now().Add(90 * time.Second)
	if end, ok := ctx.Deadline(); ok && end.Add(-20*time.Second).Before(deadline) {
		deadline = end.Add(-20 * time.Second)
	}
	ctx, cancel := context.WithDeadline(ctx, deadline)
	defer cancel()
	// An explicit admin save overrides deployment defaults, even when off.
	var saved bool
	check, stop := context.WithTimeout(ctx, 3*time.Second)
	err := s.imageRepository.db.QueryRow(check, `SELECT EXISTS (SELECT 1 FROM "ImgBedConfig" WHERE scope='default')`).Scan(&saved)
	stop()
	if err != nil || saved {
		return PersistedMedia{}, false
	}
	result, err := newImgBedClient().uploadOriginal(ctx, s.cfg.ImgBedBaseURL, s.cfg.ImgBedUploadToken, data)
	if err != nil {
		slog.Warn("图床原图未通过回读校验，使用受管理存储", "event", "imgbed_direct_fallback")
		return PersistedMedia{}, false
	}
	return result, true
}

func (client imgBedClient) uploadOriginal(ctx context.Context, baseURL, token string, data []byte) (PersistedMedia, error) {
	if validateImgBedConfig(baseURL, token) != nil || ctx.Err() != nil {
		return PersistedMedia{}, errImgBedConfig
	}
	mimeType, err := managedImageMime(data)
	if err != nil || (mimeType != "image/png" && mimeType != "image/jpeg" && mimeType != "image/webp") {
		return PersistedMedia{}, errImgBedUpload
	}
	// An unguessable link for each upload, independent of user identity and image hash.
	var id [32]byte
	if _, err := rand.Read(id[:]); err != nil {
		return PersistedMedia{}, errImgBedUpload
	}
	origin := canonicalImgBedOrigin(baseURL)
	fileID := fmt.Sprintf("%s/%x.%s", imgBedFolder, id, extensionFromMime(mimeType))
	if err := client.postFile(ctx, origin, token, fileID, mimeType, data); err != nil {
		return PersistedMedia{}, err
	}
	// Retry only the idempotent read. A second POST could duplicate the original.
	for attempt := 0; attempt < 3; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return PersistedMedia{}, errImgBedRead
			case <-time.After(time.Duration(attempt) * 350 * time.Millisecond):
			}
		}
		if _, err := client.readFile(ctx, origin, fileID, int64(len(data)), data, mimeType); err == nil {
			return PersistedMedia{URL: origin + "/file/" + fileID, MediaStorage: MediaStorageImgBed, StorageKey: fileID}, nil
		}
	}
	return PersistedMedia{}, errImgBedRead
}
