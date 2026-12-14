//go:build imgbeddb

package worker

import (
	"bytes"
	"context"
	"errors"
	"net/url"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestImgBedArchiveLifecycleDB(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	parsed, err := url.Parse(dsn)
	if os.Getenv("IMGBED_REQUIRE_TEST_DB") != "1" || err != nil ||
		parsed.Hostname() != "127.0.0.1" || parsed.Path != "/narra_imgbed_qa" {
		t.Fatal("ImgBed contract tests require the named disposable loopback database")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, normalizeDatabaseURL(dsn))
	if err != nil {
		t.Fatal("invalid test pool")
	}
	defer pool.Close()
	root := t.TempDir()
	const volumeID = "39ee7b22-d7f3-4221-bbaa-25ca0d20b68b"
	if _, err := InitializeLocalImageVolume(ctx, LocalImageStoreConfig{RootDirectory: root, VolumeID: volumeID}); err != nil {
		t.Fatal(err)
	}
	workerID := "imgbed-test-worker-" + randomHex(8)
	cfg := Config{AppURL: "https://narra-archive.invalid", WorkerID: workerID, JobTimeout: time.Minute,
		AuthSecret: imgBedTestAuthSecret, ImgBedBaseURL: imgBedTestOrigin, ImgBedUploadToken: imgBedTestToken,
		ImageStorageManagedEnabled: true, ImageStorageBackend: "local", ImageStoragePath: root, ImageStorageVolumeID: volumeID}
	storage, err := NewStorage(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	storage.imageRepository = NewImageRepository(pool)
	ownerID := "imgbed-test-user-" + randomHex(8)
	if _, err := pool.Exec(ctx, `INSERT INTO "User" (id,email,credits,"updatedAt") VALUES ($1,$2,100,now())`,
		ownerID, ownerID+"@example.test"); err != nil {
		t.Fatal(err)
	}
	plain := minimalPNG(8, 8)
	makeImage := func(enabled bool) (string, string) {
		t.Helper()
		jobID, imageID := "imgbed-job-"+randomHex(8), "imgbed-image-"+randomHex(8)
		if _, err := pool.Exec(ctx, `INSERT INTO "GenerationJob"
			(id,"userId","workerId","providerMode",model,prompt,size,count,status,"updatedAt")
			VALUES ($1,$2,$3,'BUILT_IN','fixture','fixture','auto',1,'PROCESSING',now())`,
			jobID, ownerID, workerID); err != nil {
			t.Fatal(err)
		}
		job := GenerationJob{ID: jobID, UserID: ownerID, Count: 1}
		reservation, err := storage.acquireImageOutputReservation(ctx, job)
		if err != nil {
			t.Fatal(err)
		}
		writeCtx := context.WithValue(ctx, imageOutputObjectContextKey{}, imageOutputObjectContext{
			Reservation: reservation, Slot: 0, OriginID: imageID,
		})
		persisted, err := storage.PersistImage(writeCtx, ownerID, plain, "png", "image/png")
		if err != nil {
			t.Fatal(err)
		}
		cfg.ImgBedArchiveEnabled = enabled
		w := New(pool, cfg, nil)
		if err := w.completeJob(ctx, job, []GeneratedImage{{
			ID: imageID, URL: persisted.URL, MediaStorage: persisted.MediaStorage, StorageKey: persisted.StorageKey,
			MediaAssetID: persisted.MediaAssetID,
		}}); err != nil {
			t.Fatal(err)
		}
		if err := storage.closeFinishedImageReservation(ctx, jobID); err != nil {
			t.Fatal(err)
		}
		var status, showcase, mediaURL string
		if err := pool.QueryRow(ctx, `SELECT j.status, i."showcaseStatus", i.url FROM "GenerationJob" j
			JOIN "GenerationImage" i ON i."jobId"=j.id WHERE i.id=$1`, imageID).Scan(&status, &showcase, &mediaURL); err != nil || status != "SUCCEEDED" || showcase != "PRIVATE" || mediaURL != persisted.URL {
			t.Fatalf("completion or private original URL changed: %v, %s/%s", err, status, showcase)
		}
		return imageID, persisted.MediaAssetID
	}
	readState := func(imageID string) string {
		t.Helper()
		var state string
		if err := pool.QueryRow(ctx, `SELECT state FROM "ImgBedArchive" WHERE "imageId"=$1`, imageID).Scan(&state); err != nil {
			t.Fatal(err)
		}
		return state
	}
	offImage, _ := makeImage(false)
	var count int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM "ImgBedArchive" WHERE "imageId"=$1`, offImage).Scan(&count); err != nil || count != 0 {
		t.Fatal("feature off must not enqueue")
	}

	imageID, assetID := makeImage(true)
	if got := readState(imageID); got != "PENDING" {
		t.Fatalf("unexpected initial state %s", got)
	}
	// Simulate saving the admin form during an environment-backed preflight.
	// A disabled row must cancel the fence before any request, without losing a retry.
	var claimed, state string
	var attempt int
	if err := pool.QueryRow(ctx, claimImgBedArchiveSQL).Scan(&claimed, &attempt, &state); err != nil || claimed != assetID || state != "CLAIMED" {
		t.Fatal("failed to claim synthetic archive")
	}
	if _, err := pool.Exec(ctx, `INSERT INTO "ImgBedConfig" ("updatedAt") VALUES (now())`); err != nil {
		t.Fatal("expected an empty config fixture")
	}
	defer pool.Exec(ctx, `DELETE FROM "ImgBedConfig" WHERE scope='default'`)
	if err := pool.QueryRow(ctx, beginImgBedUploadSQL, assetID, attempt, "").Scan(&state); err != nil || state != "PENDING" {
		t.Fatalf("admin save did not pause preflight: %v", err)
	}
	if err := pool.QueryRow(ctx, `SELECT attempts FROM "ImgBedArchive" WHERE "assetId"=$1::uuid`, assetID).Scan(&attempt); err != nil || attempt != 0 {
		t.Fatal("pause spent a retry")
	}
	disabledID, _ := makeImage(true)
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM "ImgBedArchive" WHERE "imageId"=$1`, disabledID).Scan(&count); err != nil || count != 0 {
		t.Fatal("saved disabled setting did not override enabled environment at enqueue")
	}

	saveEnabled := func(token string) {
		t.Helper()
		if _, err := pool.Exec(ctx, `UPDATE "ImgBedConfig" SET "isEnabled"=true,"baseUrl"=$1,"uploadTokenEncrypted"=$2,
			"updatedAt"=now() WHERE scope='default'`, imgBedTestSavedOrigin, token); err != nil {
			t.Fatal("could not save synthetic config")
		}
	}
	var archived []byte
	var called int
	runner := imgBedArchiveRunner{db: pool, cfg: cfg, storage: storage, upload: func(ctx context.Context, origin, token string, ciphertext []byte) (string, error) {
		called++
		if origin != imgBedTestSavedOrigin || token != imgBedTestSavedToken {
			t.Fatal("dispatch did not use the newest saved credentials")
		}
		if state := readState(imageID); state != "UNCERTAIN" {
			t.Fatalf("remote attempt was not fenced before I/O: %s", state)
		}
		if bytes.Contains(ciphertext, plain) || !validImgBedEnvelope(ciphertext) {
			t.Fatal("plaintext or malformed data reached fake provider")
		}
		// Change origin after the request has already been authorized. The
		// VERIFIED row and recovery must still use the actual upload origin.
		if _, err := pool.Exec(ctx, `UPDATE "ImgBedConfig" SET "isEnabled"=false,"baseUrl"=$1,
			"uploadTokenEncrypted"=NULL, "updatedAt"=now() WHERE scope='default'`, imgBedTestOrigin); err != nil {
			t.Fatal("simulated in-flight edit failed")
		}
		archived = bytes.Clone(ciphertext)
		return imgBedArchiveFileID(ciphertext), nil
	}}
	if err := runner.process(ctx); err != nil || called != 0 || readState(imageID) != "PENDING" {
		t.Fatal("saved disabled config must not dispatch even when environment is enabled")
	}
	saveEnabled("AQ==:AQ==")
	if err := runner.process(ctx); err != errImgBedConfig || called != 0 || readState(imageID) != "PENDING" {
		t.Fatal("invalid DB ciphertext consumed queue or triggered environment fallback")
	}
	saveEnabled(imgBedTestEncryptedToken)
	runner.cfg.ImgBedArchiveEnabled = false
	if err := runner.process(ctx); err != nil {
		t.Fatal(err)
	}
	if called != 1 || readState(imageID) != "VERIFIED" {
		t.Fatal("one archive must be verified after one provider call")
	}
	if err := runner.process(ctx); err != nil {
		t.Fatal(err)
	}
	if called != 1 {
		t.Fatal("completed archive posted twice")
	}
	stubRead := func(_ context.Context, origin, fileID string, limit int64) ([]byte, error) {
		if origin != imgBedTestSavedOrigin || fileID != imgBedArchiveFileID(archived) || limit != int64(len(archived)) {
			t.Fatal("recovery must read the exact bounded archive")
		}
		return bytes.Clone(archived), nil
	}
	recovered, err := recoverImgBedArchive(ctx, pool, imageID, stubRead)
	if err != nil || !bytes.Equal(plain, recovered) {
		t.Fatalf("archive did not restore the exact image: %v", err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM "GenerationImage" WHERE id=$1`, imageID); err != nil {
		t.Fatal(err)
	}
	if _, err := recoverImgBedArchive(ctx, pool, imageID,
		func(context.Context, string, string, int64) ([]byte, error) {
			t.Fatal("deleted image must not initiate a remote read")
			return nil, nil
		}); err == nil {
		t.Fatal("deleted image was recoverable")
	}

	saveEnabled(imgBedTestEncryptedToken)
	unconfirmed, _ := makeImage(false)
	if readState(unconfirmed) != "PENDING" {
		t.Fatal("saved settings did not enable enqueue on env-disabled worker")
	}
	called = 0
	runner.upload = func(context.Context, string, string, []byte) (string, error) {
		called++
		return "", errors.New("fake response lost after write")
	}
	if err := runner.process(ctx); err == nil {
		t.Fatal("lost response must be reported to worker")
	}
	if err := runner.process(ctx); err != nil {
		t.Fatal(err)
	}
	if called != 1 || readState(unconfirmed) != "UNCERTAIN" {
		t.Fatal("unconfirmed remote writes must not be reposted")
	}
}
