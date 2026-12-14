package worker

import (
	"context"
	"errors"
	"net/url"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// The settings row is optional, not a cache. Only a missing row permits
// environment fallback. A saved disabled row or an error must never do so.
const imgBedSettingsSQL = `
SELECT "isEnabled", COALESCE("baseUrl", ''), COALESCE("uploadTokenEncrypted", ''), xmin::text
FROM "ImgBedConfig" WHERE scope='default'`

type imgBedDestination struct {
	origin   string
	token    string
	revision string // PostgreSQL row version, empty only for environment fallback.
}

func canonicalImgBedOrigin(raw string) string {
	if !validImgBedOrigin(raw) {
		return ""
	}
	u, _ := url.Parse(raw)
	return "https://" + strings.ToLower(u.Hostname())
}

func (r imgBedArchiveRunner) destination(ctx context.Context) (imgBedDestination, error) {
	var off imgBedDestination
	if !r.cfg.ImageStorageManagedEnabled {
		return off, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	var enabled bool
	var origin, encrypted, revision string
	err := r.db.QueryRow(ctx, imgBedSettingsSQL).Scan(&enabled, &origin, &encrypted, &revision)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		if r.cfg.imgBedEnvInvalid {
			return off, errImgBedConfig
		}
		if !r.cfg.ImgBedArchiveEnabled {
			return off, nil
		}
		if validateImgBedConfig(r.cfg.ImgBedBaseURL, r.cfg.ImgBedUploadToken) != nil {
			return off, errImgBedConfig
		}
		return imgBedDestination{origin: canonicalImgBedOrigin(r.cfg.ImgBedBaseURL), token: r.cfg.ImgBedUploadToken}, nil
	case err != nil:
		return off, errImgBedConfig
	case !enabled:
		return off, nil
	}
	if origin == "" || canonicalImgBedOrigin(origin) != origin || revision == "" || r.cfg.AuthSecret == "" ||
		len(encrypted) > 5501 || strings.ContainsAny(encrypted, "\r\n") {
		return off, errImgBedConfig
	}
	// The shared provider envelope is bound to this exact origin. A changed
	// domain can never receive a token encrypted for a different server.
	token, err := decryptProviderSecret(encrypted, r.cfg.AuthSecret+"\x00narra:imgbed:v1\x00"+origin)
	if err != nil || validateImgBedConfig(origin, token) != nil {
		return off, errImgBedConfig
	}
	return imgBedDestination{origin: origin, token: token, revision: revision}, nil
}
