//go:build imgbeddb

package worker

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type imgBedRetryFixture struct {
	mu       sync.Mutex
	mode     string
	posts    int
	objects  map[string][]byte
	firstErr error
}

func (fixture *imgBedRetryFixture) RoundTrip(r *http.Request) (*http.Response, error) {
	fixture.mu.Lock()
	defer fixture.mu.Unlock()
	response := func(status int, contentType string, payload []byte) *http.Response {
		return &http.Response{StatusCode: status, Header: http.Header{"Content-Type": {contentType}}, Body: io.NopCloser(bytes.NewReader(payload)), ContentLength: int64(len(payload))}
	}
	if r.Method == http.MethodGet {
		if r.Header.Get("Authorization") != "" {
			fixture.firstErr = errors.New("a GET to the fake service carried a credential")
		}
		payload, ok := fixture.objects[r.URL.Path]
		if !ok {
			return response(404, "text/plain", nil), nil
		}
		if strings.HasSuffix(r.URL.Path, ".gif") {
			if fixture.mode == "changed" {
				// Keep the original MIME, byte length and structure: a modified
				// frame delay alone must prevent verification and promotion.
				payload = bytes.Clone(payload)
				if pos := bytes.Index(payload, []byte{0x21, 0xf9, 0x04}); pos >= 0 {
					payload[pos+4] ^= 1
				} else {
					fixture.firstErr = errors.New("GIF fixture missing a frame delay")
				}
			}
			return response(200, "image/gif", payload), nil
		}
		return response(200, "image/png", payload), nil
	}
	fixture.posts++
	if fixture.mode == "rejected" {
		return response(401, "application/json", nil), nil
	}
	_, params, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil {
		return nil, err
	}
	part, err := multipart.NewReader(r.Body, params["boundary"]).NextPart()
	if err != nil {
		return nil, err
	}
	q := r.URL.Query()
	if part.FormName() != "file" || q.Get("uploadFolder") != imgBedFolder || q.Get("uploadNameType") != "origin" ||
		q.Get("uploadChannel") != "telegram" || q.Get("serverCompress") != "false" ||
		q.Get("autoRetry") != "false" || !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") {
		fixture.firstErr = errors.New("unexpected upload contract")
	}
	payload, err := io.ReadAll(part)
	if err != nil {
		return nil, err
	}
	id := "/file/" + imgBedFolder + "/" + part.FileName()
	fixture.objects[id] = payload
	if fixture.mode == "ack_lost" {
		return nil, context.DeadlineExceeded
	}
	encoded, _ := json.Marshal([]map[string]string{{"src": id}})
	return response(200, "application/json", encoded), nil
}

func TestImgBedOriginalLifecycleDB(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	parsed, err := url.Parse(dsn)
	if os.Getenv("IMGBED_REQUIRE_TEST_DB") != "1" || err != nil || parsed.Scheme != "postgresql" ||
		parsed.Hostname() != "127.0.0.1" || !regexp.MustCompile(`^/(?:narra_imgbed_qa|narra_empty_[a-f0-9]{10})$`).MatchString(parsed.Path) {
		t.Fatal("requires the named disposable loopback ImgBed database")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 110*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, normalizeDatabaseURL(dsn))
	if err != nil {
		t.Fatal("invalid test pool")
	}
	defer pool.Close()
	var testMarker bool
	if err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM "_imgbed_disposable_fixture" WHERE fixture='imgbed-original-test')`).Scan(&testMarker); err != nil || !testMarker {
		t.Fatal("disposable fixture marker missing")
	}
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	root := t.TempDir()
	const volume = "39ee7b22-d7f3-4221-bbaa-25ca0d20b68b"
	if _, err := InitializeLocalImageVolume(ctx, LocalImageStoreConfig{RootDirectory: root, VolumeID: volume}); err != nil {
		t.Fatal(err)
	}
	cfg := Config{AppURL: "https://narra-direct.invalid", WorkerID: "imgbed-worker-" + randomHex(8), JobTimeout: 3 * time.Minute,
		AuthSecret: "synthetic-fixture-only", ImgBedDirectEnabled: true, ImgBedBaseURL: "https://imgbed.example.com", ImgBedUploadToken: "upload-only-fixture",
		ImageStorageManagedEnabled: true, ImageStorageBackend: "local", ImageStoragePath: root, ImageStorageVolumeID: volume}
	fixture := &imgBedRetryFixture{objects: make(map[string][]byte)}
	storage, err := NewStorage(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	storage.imageRepository = NewImageRepository(pool)
	storage.imgBed = &imgBedClient{&http.Client{Transport: fixture}}
	worker := New(pool, cfg, nil)
	worker.storage = storage
	owner := "imgbed-owner-" + randomHex(8)
	exec(`INSERT INTO "User" (id,email,credits,"updatedAt") VALUES ($1,$2,100,now())`, owner, owner+"@example.test")
	plain := minimalPNG(8, 8)
	makeResult := func(data []byte) (string, PersistedMedia, error) {
		t.Helper()
		jobID, imageID := "imgbed-job-"+randomHex(8), "imgbed-img-"+randomHex(8)
		exec(`INSERT INTO "GenerationJob" (id,"userId","workerId","providerMode",model,prompt,size,count,status,"updatedAt")
VALUES ($1,$2,$3,'BUILT_IN','fixture','fixture','auto',1,'PROCESSING',now())`, jobID, owner, cfg.WorkerID)
		job := GenerationJob{ID: jobID, UserID: owner, Count: 1}
		dst, err := resolveImgBedDestination(ctx, pool, cfg)
		if err != nil || dst.origin == "" {
			t.Fatal("environment should enable ImgBed")
		}
		gen := context.WithValue(ctx, imageDirectOutputContextKey{}, &imgBedGenerationOutput{job: job, destination: dst})
		mimeType, err := managedImageMime(data)
		if err != nil {
			t.Fatal(err)
		}
		result, err := storage.PersistImage(imageOutputContext(gen, 0, imageID), owner, data, extensionFromMime(mimeType), mimeType)
		if err != nil {
			return "", result, err
		}
		err = worker.completeJob(ctx, job, []GeneratedImage{{ID: imageID, URL: result.URL, MediaStorage: result.MediaStorage,
			StorageKey: result.StorageKey, MediaAssetID: result.MediaAssetID, ImgBedRetry: result.ImgBedRetry}})
		return imageID, result, err
	}
	// Exact fixture capacity: not even a 50 MiB single-slot reservation fits.
	exec(`UPDATE "ImageStoragePolicy" SET "limitBytes"=$1 WHERE scope='images'`, len(plain))
	_, direct, err := makeResult(plain)
	if err != nil || direct.MediaStorage != MediaStorageImgBed || direct.MediaAssetID != "" || direct.ImgBedRetry != nil {
		t.Fatalf("primary ImgBed write failed at tiny local quota: %v", err)
	}
	var reserved, used, assets, cleanupJobs int64
	if err := pool.QueryRow(ctx, `SELECT "reservedBytes","usedBytes",(SELECT count(*) FROM "ImageAsset"),(SELECT count(*) FROM "ImageMaintenanceJob") FROM "ImageQuota" WHERE scope='images'`).Scan(&reserved, &used, &assets, &cleanupJobs); err != nil || reserved+used+assets+cleanupJobs != 0 {
		t.Fatalf("healthy direct write reserved local bytes or ran cleanup: %v; %d/%d/%d/%d", err, reserved, used, assets, cleanupJobs)
	}

	fixture.mode = "ack_lost"
	imageID, local, err := makeResult(plain)
	if err != nil || local.MediaStorage != MediaStorageLocal || local.MediaAssetID == "" || local.ImgBedRetry == nil {
		t.Fatalf("uncertain upload did not fall back into exactly-sized local capacity: %v", err)
	}
	if err := pool.QueryRow(ctx, `SELECT "usedBytes","reservedBytes" FROM "ImageQuota" WHERE scope='images'`).Scan(&used, &reserved); err != nil || used != int64(len(plain)) || reserved != 0 {
		t.Fatalf("local bytes were not counted exactly: %v %d/%d", err, used, reserved)
	}
	fixture.mode = "ok"
	if _, full, err := makeResult(plain); err != nil || full.MediaStorage != MediaStorageImgBed || full.MediaAssetID != "" {
		t.Fatalf("verified ImgBed could not write while local capacity was completely full: %v", err)
	}
	var reason string
	if err := pool.QueryRow(ctx, `SELECT image_cleanup_reason($1::uuid)`, local.MediaAssetID).Scan(&reason); err != nil || reason == "" {
		t.Fatalf("only surviving apparent copy was eligible for ordinary cleanup: %v", err)
	}
	// Simulate a stale previous worker lease after a restart, preserving the
	// ambiguous attempt's origin and key exactly. No second POST may be made.
	exec(`UPDATE "ImgBedRetry" SET state='RUNNING',"leaseUntil"=clock_timestamp()-interval '1 second',
"leaseToken"=gen_random_uuid(),attempts=1 WHERE "imageId"=$1`, imageID)
	fixture.mode = "ok"
	restarted := New(pool, cfg, nil)
	restarted.storage = storage
	var racers sync.WaitGroup
	for range 2 {
		racers.Go(func() { restarted.runImgBedRetry(ctx) })
	}
	racers.Wait()
	var state, imageStorage, retainedAsset string
	if err := pool.QueryRow(ctx, `SELECT r.state,i."mediaStorage",i."mediaAssetId"::text
FROM "ImgBedRetry" r JOIN "GenerationImage" i ON i.id=r."imageId" WHERE i.id=$1`, imageID).Scan(&state, &imageStorage, &retainedAsset); err != nil || state != "VERIFIED" || imageStorage != "IMGBED" || retainedAsset != local.MediaAssetID {
		t.Fatalf("restart/GET-only promotion did not preserve original logical asset: %v %s/%s", err, state, imageStorage)
	}
	if fixture.posts != 3 || fixture.firstErr != nil {
		t.Fatalf("ambiguous receipt reposted or HTTP contract failed: %d %v", fixture.posts, fixture.firstErr)
	}
	image, err := storage.resolveManagedImage(ctx, local.URL)
	if err != nil || image == nil || image.Location == nil || image.Location.Provider != "IMGBED" {
		t.Fatalf("old local URL no longer resolves to the promoted file: %v", err)
	}
	data, err := storage.readManagedImage(ctx, *image)
	if err != nil || !bytes.Equal(data, plain) {
		t.Fatal("old URL did not read the now-remote original")
	}
	// Exact boot/runtime settings source also gates admission and upload.
	exec(`INSERT INTO "ImgBedConfig"("updatedAt") VALUES(clock_timestamp())`)
	worker.reportImgBedRuntime(ctx)
	var enabled bool
	var origin string
	if err := pool.QueryRow(ctx, `SELECT source,"isEnabled" FROM "ImgBedRuntime"`).Scan(&origin, &enabled); err != nil || enabled || origin != "DATABASE" {
		t.Fatalf("saved disabled row did not override worker environment: %v", err)
	}
	// Fake clock only: both fences must remain until we explicitly simulate
	// their expiry in this tightly restricted disposable fixture.
	var retirementID string
	if err := pool.QueryRow(ctx, `SELECT j.id::text FROM "ImageMaintenanceJob" j JOIN "ImageMaintenanceItem" i ON i."jobId"=j.id
WHERE j.mode='SOURCE_RETIREMENT' AND i."assetId"=$1::uuid`, local.MediaAssetID).Scan(&retirementID); err != nil {
		t.Fatal(err)
	}
	reset, err := pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		t.Fatal(err)
	}
	defer reset.Rollback(ctx)
	if _, err := reset.Exec(ctx, "SET LOCAL session_replication_role=replica"); err != nil {
		t.Fatal(err)
	}
	if tag, err := reset.Exec(ctx, `UPDATE "ImageObject" SET "writeExpiresAt"=clock_timestamp()-interval '3 seconds',
"readProtectedUntil"=clock_timestamp()-interval '2 seconds' WHERE "assetId"=$1::uuid AND accounted`, local.MediaAssetID); err != nil || tag.RowsAffected() != 1 {
		t.Fatalf("could not advance test-only source clock: %v", err)
	}
	if err := reset.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	exec(`UPDATE "ImageMaintenanceJob" SET "nextAttemptAt"=clock_timestamp()-interval '1 second' WHERE id=$1::uuid`, retirementID)
	scheduler, err := newImageMaintenanceScheduler(cfg.WorkerID, storage.imageRepository, storage.maintenanceStorage, nil)
	if err != nil {
		t.Fatal(err)
	}
	scheduler.canClaim = func() bool { return true }
	scheduler.checkReady = func(context.Context) error { return nil }
	scheduler.runPass(ctx)
	if err := pool.QueryRow(ctx, `SELECT "usedBytes" FROM "ImageQuota" WHERE scope='images'`).Scan(&used); err != nil || used != 0 {
		t.Fatalf("accounting did not retire the physical local copy: %v, %d", err, used)
	}
	if _, err := storage.readManagedImage(ctx, *image); err != nil {
		t.Fatal("old link broke after local retirement")
	}
	exec(`DELETE FROM "GenerationImage" WHERE id=$1`, imageID)
	if _, err := storage.readManagedImage(ctx, *image); err != nil {
		t.Fatal("deleting a business row broke its existing managed link")
	}
	exec(`DELETE FROM "ImgBedConfig" WHERE scope='default'`)
	fixture.mode = "rejected"
	rejectedID, fallback, err := makeResult(plain)
	if err != nil || fallback.ImgBedRetry == nil || fallback.ImgBedRetry.state != "PENDING" {
		t.Fatalf("certain pre-write rejection should persist a retryable local fallback: %v", err)
	}
	exec(`UPDATE "ImgBedRetry" SET "readyAt"=clock_timestamp()-interval '1 second' WHERE "imageId"=$1`, rejectedID)
	fixture.mode = "ok"
	restarted.runImgBedRetry(ctx)
	if err := pool.QueryRow(ctx, `SELECT state FROM "ImgBedRetry" WHERE "imageId"=$1`, rejectedID).Scan(&state); err != nil || state != "VERIFIED" || fixture.posts != 5 || fixture.firstErr != nil {
		t.Fatalf("certain failure should post once at the retry and promote: %v %s %d", err, state, fixture.posts)
	}

	// The second fallback still occupies every local byte. A verified GIF
	// must neither reserve more space nor produce a managed copy.
	animated := workerGIFBytes(t, 2)
	if _, direct, err := makeResult(animated); err != nil || direct.MediaStorage != MediaStorageImgBed ||
		direct.MediaAssetID != "" || direct.ImgBedRetry != nil || !strings.HasSuffix(direct.StorageKey, ".gif") {
		t.Fatalf("GIF direct write rejected at full local quota: %v", err)
	}
	exec(`UPDATE "ImageStoragePolicy" SET "limitBytes"=$1 WHERE scope='images'`, len(plain)+len(animated))
	fixture.mode = "changed"
	gifID, gifLocal, err := makeResult(animated)
	if err != nil || gifLocal.MediaStorage != MediaStorageLocal || gifLocal.MediaAssetID == "" || gifLocal.ImgBedRetry == nil ||
		gifLocal.ImgBedRetry.state != "UNCERTAIN" || gifLocal.ImgBedRetry.code != "READBACK_FAILED" {
		t.Fatalf("changed GIF readback did not retain the original for reconciliation: %v", err)
	}
	if err := pool.QueryRow(ctx, `SELECT "usedBytes", "reservedBytes", image_cleanup_reason($1::uuid) FROM "ImageQuota" WHERE scope='images'`,
		gifLocal.MediaAssetID).Scan(&used, &reserved, &reason); err != nil || used != int64(len(plain)+len(animated)) || reserved != 0 || reason == "" {
		t.Fatalf("fallback GIF did not retain its quota and cleanup protection: %v %d/%d", err, used, reserved)
	}
	checkAnimation := func(provider string) {
		t.Helper()
		image, err := storage.resolveManagedImage(ctx, gifLocal.URL)
		if err != nil || image == nil || image.Location == nil || image.Location.Provider != provider ||
			image.Object == nil || image.Object.MimeType != "image/gif" || image.Asset.ID != gifLocal.MediaAssetID {
			t.Fatalf("old GIF alias does not resolve to %s: %v", provider, err)
		}
		data, err := storage.readManagedImage(ctx, *image)
		if err != nil || !bytes.Equal(data, animated) {
			t.Fatalf("GIF bytes changed under %s: %v", provider, err)
		}
	}
	checkAnimation("LOCAL")
	exec(`UPDATE "ImgBedRetry" SET "readyAt"=clock_timestamp()-interval '1 second' WHERE "imageId"=$1`, gifID)
	fixture.mode = "ok"
	restarted.runImgBedRetry(ctx)
	if err := pool.QueryRow(ctx, `SELECT r.state,i."mediaStorage",i."mediaAssetId"::text
FROM "ImgBedRetry" r JOIN "GenerationImage" i ON i.id=r."imageId" WHERE i.id=$1`, gifID).Scan(&state, &imageStorage, &retainedAsset); err != nil || state != "VERIFIED" || imageStorage != "IMGBED" || retainedAsset != gifLocal.MediaAssetID || fixture.posts != 7 || fixture.firstErr != nil {
		t.Fatalf("GET-only reconciliation did not promote the original GIF: %v %s/%s posts=%d %v", err, state, imageStorage, fixture.posts, fixture.firstErr)
	}
	checkAnimation("IMGBED")

	// A single paid job may yield two animations and two contact sheets.
	// Exercise a bound one-slot reservation with and without direct upload.
	exec(`UPDATE "ImageStoragePolicy" SET "limitBytes"=536870912 WHERE scope='images'`)
	worker.cfg.ContractsV1Enabled = true
	worker.cfg.MaxAttempts = 3
	worker.cfg.MaxActivePerUser = 1
	for _, mode := range []string{"local", "ok", "rejected"} {
		t.Run("mixed-"+mode, func(t *testing.T) {
			fixture.mode = mode
			var before int64
			if err := pool.QueryRow(ctx, `SELECT "usedBytes" FROM "ImageQuota" WHERE scope='images'`).Scan(&before); err != nil {
				t.Fatal(err)
			}
			id := "mixed-" + randomHex(8)
			exec(`INSERT INTO "GenerationJob" (id,"userId","workerManaged","contractVersion","handoffState",
				"providerMode","providerChannelId",model,prompt,size,count,"creditsSpent","outputFormat","gifFrameCount",
				"gifBaseCreditCost","gifFrameCreditCost","gifRequestId","gifRequestHash","updatedAt")
				VALUES ($1,$2,true,1,'NOT_STARTED','BUILT_IN','channel-1','gpt-image-2.6','test','auto',1,30,
				'gif',4,10,5,gen_random_uuid()::text,repeat('a',64),now())`, id, owner)
			job, claimed, err := worker.claimJob(ctx)
			if err != nil || !claimed || job.ID != id {
				t.Fatalf("claim: %v %v", claimed, err)
			}
			res, err := storage.acquireImageOutputReservation(ctx, job)
			if err != nil || len(res.SlotBytes) != 1 {
				t.Fatalf("single-slot admission: %v", err)
			}
			gen := withImageOutputReservation(ctx, res)
			if mode != "local" {
				dst, err := resolveImgBedDestination(ctx, pool, cfg)
				if err != nil || dst.origin == "" {
					t.Fatal("missing fixture destination")
				}
				gen = context.WithValue(ctx, imageDirectOutputContextKey{}, &imgBedGenerationOutput{job: job, destination: dst})
			}
			if err := worker.markJobSubmitting(ctx, job); err != nil {
				t.Fatal(err)
			}
			if err := worker.markJobSubmitted(ctx, job, id); err != nil {
				t.Fatal(err)
			}
			var items []map[string]any
			for _, data := range [][]byte{animated, plain, animated, plain} {
				items = append(items, map[string]any{"b64_json": base64.StdEncoding.EncodeToString(data)})
			}
			images, err := persistGIFBatch(gen, storage, job, items, gifProviderFixture("https://fixture.invalid"))
			if err != nil || len(images) != 4 {
				t.Fatalf("mixed outputs: %d, %v", len(images), err)
			}
			if err := worker.completeJob(ctx, job, images); err != nil {
				t.Fatal(err)
			}
			if err := storage.closeFinishedImageReservation(ctx, id); err != nil {
				t.Fatal(err)
			}
			var count, remote, retries int
			err = pool.QueryRow(ctx, `SELECT count(*),count(*) FILTER (WHERE i."mediaStorage"='IMGBED'),count(r."imageId")
				FROM "GenerationJob" j JOIN "GenerationImage" i ON i."jobId"=j.id LEFT JOIN "ImgBedRetry" r ON r."imageId"=i.id
				WHERE j.id=$1 AND j.count=1 AND j.status='SUCCEEDED' AND j."creditsSpent"=30`, id).Scan(&count, &remote, &retries)
			wantRemote, wantRetries := 0, 0
			wantUsed := before + int64(2*(len(animated)+len(plain)))
			if mode == "ok" {
				wantRemote, wantUsed = 4, before
			} else if mode == "rejected" {
				wantRetries = 4
			}
			if err != nil || count != 4 || remote != wantRemote || retries != wantRetries {
				t.Fatalf("completion count=%d remote=%d retry=%d err=%v", count, remote, retries, err)
			}
			if err := pool.QueryRow(ctx, `SELECT "usedBytes","reservedBytes" FROM "ImageQuota" WHERE scope='images'`).Scan(&used, &reserved); err != nil || used != wantUsed || reserved != 0 {
				t.Fatalf("used=%d want=%d reserved=%d err=%v", used, wantUsed, reserved, err)
			}
		})
	}
}
