package worker

import (
	"context"
	"errors"
	"net/url"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// Only a missing row permits environment fallback. Query the new, explicit
// opt-in column: an installation without the migration must fail closed.
const imgBedSettingsSQL = `
SELECT "directEnabled", COALESCE("baseUrl", ''), COALESCE("uploadTokenEncrypted", ''), "updatedAt"
FROM "ImgBedConfig" WHERE scope='default'`

type imgBedDestination struct {
	origin   string
	token    string
	revision string // Admin updatedAt.toISOString(), empty for the environment.
}

func canonicalImgBedOrigin(raw string) string {
	if !validImgBedOrigin(raw) {
		return ""
	}
	u, _ := url.Parse(raw)
	return "https://" + strings.ToLower(u.Hostname())
}

func resolveImgBedDestination(ctx context.Context, db ImageQueryer, cfg Config) (imgBedDestination, error) {
	return loadImgBedDestination(ctx, db, cfg, false)
}

// Only an owner-requested upload probe may use a saved but disabled
// destination. It must be pinned to the same origin and revision as requested.
func resolveImgBedProbeDestination(ctx context.Context, db ImageQueryer, cfg Config) (imgBedDestination, error) {
	return loadImgBedDestination(ctx, db, cfg, true)
}

func loadImgBedDestination(ctx context.Context, db ImageQueryer, cfg Config, probe bool) (imgBedDestination, error) {
	var off imgBedDestination
	if !cfg.ImageStorageManagedEnabled {
		return off, nil
	}
	if db == nil {
		return off, errImgBedConfig
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	var enabled bool
	var origin, encrypted string
	var updatedAt time.Time
	err := db.QueryRow(ctx, imgBedSettingsSQL).Scan(&enabled, &origin, &encrypted, &updatedAt)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		if cfg.imgBedEnvInvalid {
			return off, errImgBedConfig
		}
		if !cfg.ImgBedDirectEnabled {
			return off, nil
		}
		if validateImgBedConfig(cfg.ImgBedBaseURL, cfg.ImgBedUploadToken) != nil {
			return off, errImgBedConfig
		}
		return imgBedDestination{origin: canonicalImgBedOrigin(cfg.ImgBedBaseURL), token: cfg.ImgBedUploadToken}, nil
	case err != nil:
		return off, errImgBedConfig
	case !enabled && !probe:
		return off, nil
	}
	if origin == "" || canonicalImgBedOrigin(origin) != origin || updatedAt.IsZero() || cfg.AuthSecret == "" ||
		len(encrypted) > 5501 || strings.ContainsAny(encrypted, "\r\n") {
		return off, errImgBedConfig
	}
	// The provider envelope is bound to this exact origin. A changed
	// domain can never receive a token encrypted for a different server.
	token, err := decryptProviderSecret(encrypted, cfg.AuthSecret+"\x00narra:imgbed:v1\x00"+origin)
	if err != nil || validateImgBedConfig(origin, token) != nil {
		return off, errImgBedConfig
	}
	return imgBedDestination{
		origin: origin, token: token, revision: updatedAt.UTC().Format("2006-01-02T15:04:05.000Z"),
	}, nil
}
