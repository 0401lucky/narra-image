package worker

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

func TestImgBedArchiveConfig(t *testing.T) {
	setRequiredConfigEnv(t, RuntimeModeDedicated)
	const secret = "archive-test-only-token"
	t.Setenv("IMGBED_BASE_URL", "https://imgbed.example.com")
	t.Setenv("IMGBED_UPLOAD_TOKEN", secret)
	if cfg, err := LoadConfig(); err != nil || cfg.ImgBedArchiveEnabled || cfg.ImgBedUploadToken != "" {
		t.Fatal("credentials alone must not opt in")
	}
	t.Setenv("IMGBED_ARCHIVE_ENABLED", "invalid")
	if cfg, err := LoadConfig(); err != nil || !cfg.imgBedEnvInvalid || cfg.ImgBedArchiveEnabled {
		t.Fatal("malformed optional fallback should be unavailable without blocking startup")
	}
	t.Setenv("IMGBED_ARCHIVE_ENABLED", "true")
	if cfg, err := LoadConfig(); err != nil || !cfg.imgBedEnvInvalid || cfg.ImgBedArchiveEnabled {
		t.Fatal("unmanaged outputs cannot use archive")
	}
	t.Setenv("IMAGE_STORAGE_MANAGED_ENABLED", "true")
	if cfg, err := LoadConfig(); err != nil || !cfg.ImgBedArchiveEnabled || cfg.ImgBedUploadToken != secret {
		t.Fatal("valid managed archive configuration not loaded")
	}
	t.Setenv("IMGBED_BASE_URL", "https://"+secret+"@imgbed.example.com")
	if cfg, err := LoadConfig(); err != nil || !cfg.imgBedEnvInvalid || cfg.ImgBedArchiveEnabled ||
		cfg.ImgBedUploadToken != "" || cfg.ImgBedBaseURL != "" {
		t.Fatal("invalid optional fallback must not retain credentials or block admin settings")
	}
	if cfg, err := LoadStorageConfig(); err != nil || cfg.ImgBedArchiveEnabled || cfg.ImgBedUploadToken != "" {
		t.Fatal("archive settings leaked into legacy storage commands")
	}
}

func TestImgBedArchiveInactiveEnqueueDoesNotNeedATransaction(t *testing.T) {
	for _, tc := range []struct {
		enabled, managed bool
		assetID          string
	}{
		{true, false, historyTestAssetID},
		{true, true, ""},
	} {
		w := New(nil, Config{ImgBedArchiveEnabled: tc.enabled, ImageStorageManagedEnabled: tc.managed}, nil)
		w.enqueueImgBedArchive(t.Context(), nil, "image", tc.assetID)
	}
}

type imgBedScan func(...any) error

func (f imgBedScan) Scan(dest ...any) error { return f(dest...) }

type imgBedTrace struct {
	t         *testing.T
	scenario  string
	events    []string
	key       []byte
	keyBuffer []byte
	fileID    string
}

func (trace *imgBedTrace) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	trace.t.Helper()
	if _, bounded := ctx.Deadline(); !bounded {
		trace.t.Fatal("unbounded archive database operation")
	}
	return imgBedScan(func(to ...any) error {
		if sql == imgBedSettingsSQL {
			return pgx.ErrNoRows
		}
		if sql == claimImgBedArchiveSQL {
			trace.events = append(trace.events, "claim")
			if trace.scenario == "idle" {
				return pgx.ErrNoRows
			}
			*to[0].(*string), *to[1].(*int), *to[2].(*string) = historyTestAssetID, 2, "CLAIMED"
			return nil
		}
		if args[0] != historyTestAssetID || args[1] != 2 {
			trace.t.Fatal("update did not use the claimed asset and attempt")
		}
		switch sql {
		case retryImgBedReadSQL:
			trace.events = append(trace.events, "retry")
			*to[0].(*string) = "PENDING"
		case beginImgBedUploadSQL:
			trace.events = append(trace.events, "fence")
			if trace.scenario == "expired-claim" {
				return pgx.ErrNoRows
			}
			if args[2] != "" {
				trace.t.Fatal("environment fallback must require an absent DB record at dispatch")
			}
			if trace.scenario == "settings-change" {
				*to[0].(*string) = "PENDING"
				return nil
			}
			*to[0].(*string) = "UNCERTAIN"
		case finishImgBedUploadSQL:
			trace.events = append(trace.events, "commit")
			if args[4] != imgBedTestOrigin {
				trace.t.Fatal("verified object must retain actual origin")
			}
			trace.keyBuffer = args[3].([]byte)
			if trace.scenario == "deleted-in-flight" {
				return pgx.ErrNoRows
			}
			trace.fileID, trace.key = args[2].(string), bytes.Clone(trace.keyBuffer)
			*to[0].(*string) = "VERIFIED"
		default:
			trace.t.Fatal("unexpected statement")
		}
		return nil
	})
}

func TestImgBedArchiveProcess(t *testing.T) {
	cfg, image, data := historyManagedLocalReadFixture(t)
	for _, tc := range []struct {
		scenario, events string
		wantErr          bool
	}{
		{"success", "claim fence upload commit", false},
		{"idle", "claim", false},
		{"expired-read", "claim retry", true},
		{"wrong-asset", "claim retry", true},
		{"reference", "claim retry", true},
		{"expired-claim", "claim fence", true},
		{"settings-change", "claim fence", false},
		{"ambiguous", "claim fence upload", true},
		{"shutdown", "claim fence upload", true},
		{"panic", "claim fence upload", true},
		{"wrong-path", "claim fence upload", true},
		{"deleted-in-flight", "claim fence upload commit", true},
	} {
		t.Run(tc.scenario, func(t *testing.T) {
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			lease := ImageReadLease{Image: image, ReadExpiresAt: time.Now().Add(45 * time.Second)}
			switch tc.scenario {
			case "expired-read":
				lease.ReadExpiresAt = time.Now().Add(-time.Second)
			case "wrong-asset":
				lease.Image.Asset.ID = historyTestProofID
				object := *image.Object
				object.AssetID = historyTestProofID
				lease.Image.Object = &object
			case "reference":
				lease.Image.Asset.Purpose = "REFERENCE"
			}
			payload, err := json.Marshal(lease)
			if err != nil {
				t.Fatal(err)
			}
			reads := &historyTokenQueryer{lease: payload}
			trace := &imgBedTrace{t: t, scenario: tc.scenario}
			var uploaded []byte
			runner := imgBedArchiveRunner{
				db:  trace,
				cfg: Config{ImageStorageManagedEnabled: true, ImgBedArchiveEnabled: true, ImgBedBaseURL: imgBedTestOrigin, ImgBedUploadToken: imgBedTestToken},
				storage: &Storage{
					cfg:             Config{ImageStorageManagedEnabled: true, ImageStoragePath: cfg.RootDirectory, ImageStorageVolumeID: cfg.VolumeID},
					imageRepository: NewImageRepository(reads),
				},
				upload: func(ctx context.Context, origin, token string, sealed []byte) (string, error) {
					if origin != imgBedTestOrigin || token != imgBedTestToken {
						t.Fatal("wrong upload destination")
					}
					trace.events = append(trace.events, "upload")
					if !validImgBedEnvelope(sealed) || bytes.Contains(sealed, data) || bytes.Contains(sealed, []byte(historyTestAssetID)) {
						t.Fatal("plaintext or asset identifier would leave Narra")
					}
					uploaded = bytes.Clone(sealed)
					switch tc.scenario {
					case "ambiguous":
						return "", errors.New("remote-private-details")
					case "shutdown":
						cancel()
						return "", ctx.Err()
					case "panic":
						panic("remote-private-details")
					case "wrong-path":
						return "https://wrong.invalid/file", nil
					}
					return imgBedArchiveFileID(sealed), nil
				},
			}
			err = runner.process(ctx)
			if (err != nil) != tc.wantErr || (err != nil && strings.Contains(err.Error(), "remote-private-details")) {
				t.Fatal("unexpected or unsanitized archive result")
			}
			if got := strings.Join(trace.events, " "); got != tc.events {
				t.Fatalf("operation order: got %q, want %q", got, tc.events)
			}
			if tc.scenario != "idle" && (len(reads.queries) != 1 || !strings.Contains(reads.queries[0], "image_begin_read") ||
				!strings.Contains(reads.args[0][0].(string), historyTestAssetID)) {
				t.Fatal("source was not read under its registered asset's lease")
			}
			if len(trace.keyBuffer) != 0 && !bytes.Equal(trace.keyBuffer, make([]byte, imgBedArchiveKeyBytes)) {
				t.Fatal("transient key was not cleared")
			}
			if tc.scenario != "success" {
				if trace.key != nil || trace.fileID != "" {
					t.Fatal("unverified object left recovery material")
				}
				return
			}
			recovered, err := openImgBedArchive(uploaded, trace.key, historyTestAssetID)
			if err != nil || !bytes.Equal(data, recovered) || trace.fileID != imgBedArchiveFileID(uploaded) {
				t.Fatal("verified archive did not restore the exact managed bytes")
			}
		})
	}
}
