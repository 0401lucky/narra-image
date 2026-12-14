package worker

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

// Fixed synthetic WebCrypto AES-GCM fixture from the admin provider-secret contract:
// IV = 12 bytes of 0x02, secret = authSecret + "\0narra:imgbed:v1\0" + canonical origin.
const (
	imgBedTestAuthSecret     = "test-only-config-secret-1234567890"
	imgBedTestSavedOrigin    = "https://archive.example.test"
	imgBedTestSavedToken     = "only-for-archive-test"
	imgBedTestEncryptedToken = "AgICAgICAgICAgIC:ddzTBTvT8tQ9MQ+psCwqXnJYWOaN4xjj+17zUBlW0P/XyQdkFw=="
)

type imgBedScan func(...any) error

func (f imgBedScan) Scan(dest ...any) error { return f(dest...) }

type imgBedSettingsFixture struct {
	t         *testing.T
	enabled   bool
	origin    string
	encrypted string
	queryErr  error
}

func (f *imgBedSettingsFixture) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	f.t.Helper()
	if _, ok := ctx.Deadline(); !ok || sql != imgBedSettingsSQL || len(args) != 0 {
		f.t.Fatal("expected a bounded settings query with no secrets, before claim")
	}
	return imgBedScan(func(dest ...any) error {
		if f.queryErr != nil {
			return f.queryErr
		}
		*dest[0].(*bool) = f.enabled
		*dest[1].(*string) = f.origin
		*dest[2].(*string) = f.encrypted
		*dest[3].(*time.Time) = time.Date(2026, 12, 10, 11, 23, 45, 0, time.UTC)
		return nil
	})
}

func TestImgBedSettingsPrecedenceAndCrypto(t *testing.T) {
	db := &imgBedSettingsFixture{t: t, queryErr: pgx.ErrNoRows}
	cfg := Config{
		ImageStorageManagedEnabled: true, AuthSecret: imgBedTestAuthSecret,
		ImgBedDirectEnabled: true, ImgBedBaseURL: "https://ImgBed.Example.COM:443/", ImgBedUploadToken: imgBedTestToken,
	}
	ctx := t.Context()
	if dst, err := resolveImgBedDestination(ctx, db, cfg); err != nil || dst.origin != imgBedTestOrigin || dst.token != imgBedTestToken || dst.revision != "" {
		t.Fatal("missing row did not select canonical environment fallback")
	}
	db.queryErr = nil
	if dst, err := resolveImgBedDestination(ctx, db, cfg); err != nil || dst != (imgBedDestination{}) {
		t.Fatal("disabled admin setting must override enabled environment")
	}
	cfg.imgBedEnvInvalid = true
	db.enabled, db.origin, db.encrypted = true, imgBedTestSavedOrigin, imgBedTestEncryptedToken
	if dst, err := resolveImgBedDestination(ctx, db, cfg); err != nil || dst.origin != imgBedTestSavedOrigin || dst.token != imgBedTestSavedToken || dst.revision != "2026-12-10T11:23:45.000Z" {
		t.Fatal("failed to use origin-bound WebCrypto settings independently of stale environment")
	}
	db.enabled = false
	if dst, err := resolveImgBedDestination(ctx, db, cfg); err != nil || dst != (imgBedDestination{}) {
		t.Fatal("saving credentials with direct storage off must never opt in")
	}
	if dst, err := resolveImgBedProbeDestination(ctx, db, cfg); err != nil || dst.origin != imgBedTestSavedOrigin || dst.token != imgBedTestSavedToken {
		t.Fatal("owner-requested probe must use the saved credential and origin")
	}
	db.queryErr = pgx.ErrNoRows
	if dst, err := resolveImgBedDestination(ctx, db, cfg); err != errImgBedConfig || dst != (imgBedDestination{}) {
		t.Fatal("invalid environment should fail closed only when no admin record exists")
	}
}

func TestImgBedSettingsFailClosedBeforeClaim(t *testing.T) {
	for _, tc := range []struct {
		name, origin, encrypted string
		queryErr                error
	}{
		{"database-unavailable", "", "", errors.New("error containing " + imgBedTestToken)},
		{"different-domain", imgBedTestOrigin, imgBedTestEncryptedToken, nil},
		{"invalid-domain", "http://archive.example.test", imgBedTestEncryptedToken, nil},
		{"noncanonical", imgBedTestSavedOrigin + "/", imgBedTestEncryptedToken, nil},
		{"invalid-iv", imgBedTestSavedOrigin, "AQ==:AQ==", nil},
		{"invalid-tag", imgBedTestSavedOrigin, "AgICAgICAgICAgIC:AQ==", nil},
		{"plaintext", imgBedTestSavedOrigin, imgBedTestSavedToken, nil},
		{"oversize", imgBedTestSavedOrigin, strings.Repeat("x", 5502), nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := &imgBedSettingsFixture{t: t, enabled: true, origin: tc.origin, encrypted: tc.encrypted, queryErr: tc.queryErr}
			cfg := Config{
				ImageStorageManagedEnabled: true, AuthSecret: imgBedTestAuthSecret, ImgBedDirectEnabled: true,
				ImgBedBaseURL: imgBedTestOrigin, ImgBedUploadToken: imgBedTestToken,
			}
			if dst, err := resolveImgBedDestination(t.Context(), db, cfg); err != errImgBedConfig || dst != (imgBedDestination{}) {
				t.Fatal("settings failure leaked details, used fallback, or entered the queue")
			}
		})
	}
}

func TestImgBedSettingsRequireManagedStorage(t *testing.T) {
	cfg := Config{ImgBedDirectEnabled: true, ImgBedBaseURL: imgBedTestOrigin, ImgBedUploadToken: imgBedTestToken}
	if dst, err := resolveImgBedDestination(t.Context(), nil, cfg); err != nil || dst != (imgBedDestination{}) {
		t.Fatal("managed storage disabled must not allow an upload")
	}
	cfg.ImageStorageManagedEnabled = true
	if dst, err := resolveImgBedDestination(t.Context(), nil, cfg); err != errImgBedConfig || dst != (imgBedDestination{}) {
		t.Fatal("unavailable database must not select environment credentials")
	}
}
