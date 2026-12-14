package worker

import (
	"context"
	"errors"
	"strings"
	"testing"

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
		*dest[3].(*string) = "42"
		return nil
	})
}

func TestImgBedSettingsPrecedenceAndCrypto(t *testing.T) {
	db := &imgBedSettingsFixture{t: t, queryErr: pgx.ErrNoRows}
	runner := imgBedArchiveRunner{db: db, cfg: Config{
		ImageStorageManagedEnabled: true, AuthSecret: imgBedTestAuthSecret,
		ImgBedArchiveEnabled: true, ImgBedBaseURL: "https://ImgBed.Example.COM:443/", ImgBedUploadToken: imgBedTestToken,
	}}
	ctx := t.Context()
	if dst, err := runner.destination(ctx); err != nil || dst.origin != imgBedTestOrigin || dst.token != imgBedTestToken || dst.revision != "" {
		t.Fatal("missing row did not select canonical environment fallback")
	}
	db.queryErr = nil
	if dst, err := runner.destination(ctx); err != nil || dst != (imgBedDestination{}) {
		t.Fatal("disabled admin setting must override enabled environment")
	}
	runner.cfg.imgBedEnvInvalid = true
	db.enabled, db.origin, db.encrypted = true, imgBedTestSavedOrigin, imgBedTestEncryptedToken
	if dst, err := runner.destination(ctx); err != nil || dst.origin != imgBedTestSavedOrigin || dst.token != imgBedTestSavedToken || dst.revision != "42" {
		t.Fatal("failed to use origin-bound WebCrypto settings independently of stale environment")
	}
	db.queryErr = pgx.ErrNoRows
	if dst, err := runner.destination(ctx); err != errImgBedConfig || dst != (imgBedDestination{}) {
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
			runner := imgBedArchiveRunner{db: db, cfg: Config{
				ImageStorageManagedEnabled: true, AuthSecret: imgBedTestAuthSecret, ImgBedArchiveEnabled: true,
				ImgBedBaseURL: imgBedTestOrigin, ImgBedUploadToken: imgBedTestToken,
			}}
			if err := runner.process(t.Context()); err != errImgBedConfig {
				t.Fatal("settings failure leaked details, used fallback, or entered the queue")
			}
		})
	}
}
