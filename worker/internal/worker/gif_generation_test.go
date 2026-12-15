package worker

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"image"
	"image/color"
	"image/gif"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func workerGIFBytes(t *testing.T, frames int) []byte {
	t.Helper()
	animation := gif.GIF{LoopCount: 0}
	for i := range frames {
		frame := image.NewPaletted(image.Rect(0, 0, 3, 2), color.Palette{color.Black, color.White})
		frame.SetColorIndex(i%3, 0, 1)
		animation.Image = append(animation.Image, frame)
		animation.Delay = append(animation.Delay, 10+i)
	}
	var out bytes.Buffer
	if err := gif.EncodeAll(&out, &animation); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

func TestVerifyAnimatedGIFBeforeAllocationAndPersistence(t *testing.T) {
	good := workerGIFBytes(t, 2)
	if err := verifyAnimatedGIF(good); err != nil {
		t.Fatal(err)
	}
	for i := range good {
		if verifyAnimatedGIF(good[:i]) == nil {
			t.Fatalf("accepted a truncated file at %d", i)
		}
	}
	oversizedCanvas := bytes.Clone(good)
	binary.LittleEndian.PutUint16(oversizedCanvas[6:], gifMaxDimension+1)
	excessivePixels := bytes.Clone(good)
	binary.LittleEndian.PutUint16(excessivePixels[6:], gifMaxDimension)
	binary.LittleEndian.PutUint16(excessivePixels[8:], gifMaxDimension)
	// Handcrafted flags/markers in a comment cannot substitute for a frame.
	one := workerGIFBytes(t, 1)
	comment := append(bytes.Clone(one[:len(one)-1]), 0x21, 0xfe, 3, 0x2c, 0x3b, 0x00, 0, 0x3b)
	offset := bytes.Index(good, []byte{0x2c, 0, 0, 0, 0, 3, 0, 2, 0})
	if offset < 0 {
		t.Fatal("expected image descriptor in fixture")
	}
	corrupt := bytes.Clone(good)
	corrupt[offset+10+gifColorTableBytes(corrupt[offset+9])] = 0xff // bad LZW code size
	if boundedGIFFrameCount(corrupt) != 2 {
		t.Fatal("corruption fixture should reach full pixel decoding")
	}
	outOfBounds := bytes.Clone(good)
	outOfBounds[offset+1] = 1
	for name, data := range map[string][]byte{
		"signature-only":   []byte("GIF89a...."),
		"single-frame":     one,
		"comment-marker":   comment,
		"non-GIF":          minimalPNG(3, 2),
		"trailing-bytes":   append(bytes.Clone(good), 0, 0x3b),
		"oversized-canvas": oversizedCanvas,
		"excessive-pixels": excessivePixels,
		"out-of-bounds":    outOfBounds,
		"too-many-frames":  workerGIFBytes(t, gifMaxFrames+1),
		"corrupt-pixels":   corrupt,
	} {
		t.Run(name, func(t *testing.T) {
			if !errors.Is(verifyAnimatedGIF(data), errInvalidAnimatedGIF) {
				t.Fatal("invalid result accepted")
			}
		})
	}
}

func gifJobFixture() GenerationJob {
	return GenerationJob{
		ID: "gif-1", UserID: "owner", Model: "gpt-image-2.6", GenerationType: "TEXT_TO_IMAGE",
		ProviderMode: "BUILT_IN", ProviderChannelID: sql.NullString{Valid: true, String: "channel-1"},
		GIFFrameCount: sql.NullInt32{Valid: true, Int32: 4}, ContractVersion: 1, CreditsSpent: 30,
		Count: 1, Prompt: "旋转的星星", OutputFormat: "gif", Size: "auto",
	}
}

func gifProviderFixture(base string) ProviderConfig {
	return ProviderConfig{ChannelID: "channel-1", APIKey: "fixture", BaseURL: base, AllowPrivateNetwork: true, GIFModels: []string{"gpt-image-2.6", "gpt-5-alias"}}
}

func TestGenerateAnimatedGIFTextAndEditPreserveOriginal(t *testing.T) {
	// Requested frames are a hint. Valid files with a different number
	// of frames are stored, not rejected, re-encoded or charged a second time.
	original := workerGIFBytes(t, 3)
	for _, kind := range []string{"TEXT_TO_IMAGE", "IMAGE_TO_IMAGE"} {
		t.Run(kind, func(t *testing.T) {
			job := gifJobFixture()
			job.GenerationType = kind
			job.GIFFrameCount.Int32 = 8
			job.GIFFrameDurationMs = sql.NullInt32{Int32: 200, Valid: true}
			var posts, reads atomic.Int32
			edit := kind == "IMAGE_TO_IMAGE"
			if edit {
				job.Model = "gpt-5-alias" // no /responses or fallback to SSE
				job.SourceImageURLs = []string{"data:image/png;base64," + base64.StdEncoding.EncodeToString(minimalPNG(3, 2))}
			}
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method == http.MethodGet && r.URL.Path == "/original" {
					reads.Add(1)
					if r.Header.Get("Authorization") != "" {
						t.Error("image download inherited channel credentials")
					}
					w.Header().Set("Content-Type", "image/gif")
					_, _ = w.Write(original)
					return
				}
				posts.Add(1)
				if r.Method != http.MethodPost || r.Header.Get("Idempotency-Key") != idempotencyKey(job.ID, generationOperation(job)) {
					t.Errorf("unexpected generation request %s %s", r.Method, r.URL.Path)
				}
				item := map[string]any{"mime_type": "image/gif", "animated": true, "width": 999, "height": 999}
				if edit {
					if r.URL.Path != "/images/edits" || r.ParseMultipartForm(1024) != nil ||
						r.FormValue("frame_count") != "8" || r.FormValue("frame_duration_ms") != "200" || r.FormValue("n") != "1" ||
						r.FormValue("output_format") != "gif" || r.FormValue("stream") != "false" ||
						r.FormValue("output_compression") != "" || len(r.MultipartForm.File["image"]) != 1 {
						t.Errorf("incorrect GIF edit request: %s", r.URL.Path)
					}
					item["url"] = "http://" + r.Host + "/original"
				} else {
					var fields map[string]any
					if r.URL.Path != "/images/generations" || json.NewDecoder(r.Body).Decode(&fields) != nil ||
						fields["frame_count"] != float64(8) || fields["frame_duration_ms"] != float64(200) || fields["n"] != float64(1) ||
						fields["output_format"] != "gif" || fields["stream"] != false || fields["output_compression"] != nil {
						t.Errorf("incorrect GIF generation request: %s", r.URL.Path)
					}
					item["b64_json"] = base64.StdEncoding.EncodeToString(original)
				}
				_ = json.NewEncoder(w).Encode(map[string]any{"data": []any{item}})
			}))
			defer server.Close()
			storage := s3TestStorage()
			images, err := generateImages(context.Background(), storage, job, gifProviderFixture(server.URL))
			if err != nil || len(images) != 1 || posts.Load() != 1 || (edit && reads.Load() != 1) {
				t.Fatalf("unexpected result posts=%d reads=%d outputs=%d err=%v", posts.Load(), reads.Load(), len(images), err)
			}
			received := images[0]
			if received.Width == nil || *received.Width != 3 || received.Height == nil || *received.Height != 2 ||
				!strings.HasSuffix(received.URL, ".gif") || received.MediaStorage != MediaStorageS3 {
				t.Fatal("did not derive dimensions and extension from the validated GIF")
			}
			puts := storage.client.(*fakeObjectStorage).puts
			if len(puts) != 1 || *puts[0].ContentType != "image/gif" {
				t.Fatal("invalid GIF media write")
			}
			persisted, err := io.ReadAll(puts[0].Body)
			if err != nil || !bytes.Equal(persisted, original) {
				t.Fatal("original GIF modified")
			}
		})
	}
}

func TestGIFMixedOutputsOneRequest(t *testing.T) {
	originals := [][]byte{workerGIFBytes(t, 3), minimalPNG(4, 4), workerGIFBytes(t, 2), minimalPNG(8, 8)}
	for _, kind := range []string{"TEXT_TO_IMAGE", "IMAGE_TO_IMAGE"} {
		t.Run(kind, func(t *testing.T) {
			var posts atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method == http.MethodGet {
					w.Header().Set("Content-Type", "image/png")
					_, _ = w.Write(originals[1])
					return
				}
				posts.Add(1)
				if kind == "TEXT_TO_IMAGE" {
					var request map[string]any
					if json.NewDecoder(r.Body).Decode(&request) != nil || request["n"] != float64(1) {
						t.Error("GIF must only request one output")
					}
				} else if r.FormValue("n") != "1" {
					t.Error("GIF edit must only request one output")
				}
				var items []map[string]string
				for i, data := range originals {
					if i == 1 {
						items = append(items, map[string]string{"url": "http://" + r.Host + "/sheet.png"})
					} else {
						items = append(items, map[string]string{"b64_json": base64.StdEncoding.EncodeToString(data)})
					}
				}
				_ = json.NewEncoder(w).Encode(map[string]any{"data": items})
			}))
			defer server.Close()
			job := gifJobFixture()
			job.GenerationType = kind
			if kind == "IMAGE_TO_IMAGE" {
				job.SourceImageURLs = []string{"data:image/png;base64," + base64.StdEncoding.EncodeToString(originals[1])}
			}
			storage := s3TestStorage()
			images, err := generateImages(context.Background(), storage, job, gifProviderFixture(server.URL))
			puts := storage.client.(*fakeObjectStorage).puts
			if err != nil || posts.Load() != 1 || len(puts) != 4 || len(images) != 4 {
				t.Fatalf("mixed result: %v posts=%d writes=%d images=%d", err, posts.Load(), len(puts), len(images))
			}
			for i, want := range []string{"gif", "png", "gif", "png"} {
				data, err := io.ReadAll(puts[i].Body)
				if err != nil || !bytes.Equal(data, originals[i]) || !strings.HasSuffix(images[i].URL, "."+want) ||
					*puts[i].ContentType != "image/"+want || (i > 0 && images[i-1].ID >= images[i].ID) {
					t.Fatalf("wrong image type, content or order at %d", i)
				}
			}
		})
	}
}

func TestGIFBatchValidationBeforeWrite(t *testing.T) {
	still := map[string]any{"b64_json": base64.StdEncoding.EncodeToString(minimalPNG(4, 4))}
	animated := map[string]any{"b64_json": base64.StdEncoding.EncodeToString(workerGIFBytes(t, 3))}
	bad := map[string]any{"b64_json": "invalid"}
	storage := s3TestStorage()
	batch := func(items ...map[string]any) ([]GeneratedImage, error) {
		return persistGIFBatch(context.Background(), storage, gifJobFixture(), items, gifProviderFixture("https://fixture.invalid"))
	}
	if _, err := batch(still, bad, still); err == nil || classifyProviderFailure(err).Code != errorGIFResultInvalid {
		t.Fatalf("static-only batch should be refundable: %v", err)
	}
	if _, err := batch(animated, still, animated, still, animated); err == nil || len(storage.client.(*fakeObjectStorage).puts) != 0 {
		t.Fatalf("over-limit batch should fail before storage: %v", err)
	}
	if images, err := batch(still, bad, animated); err != nil || len(images) != 2 {
		t.Fatalf("valid items lost: %v (%d)", err, len(images))
	}
}

func TestGIFAdmissionPrecedesIO(t *testing.T) {
	for name, mutate := range map[string]func(*GenerationJob){
		"unsupported":      func(j *GenerationJob) { j.Model = "other-model" },
		"channel-changed":  func(j *GenerationJob) { j.ProviderChannelID.String = "other" },
		"custom":           func(j *GenerationJob) { j.ProviderMode = "CUSTOM" },
		"multiple":         func(j *GenerationJob) { j.Count = 2 },
		"legacy":           func(j *GenerationJob) { j.ContractVersion = 0 },
		"compression":      func(j *GenerationJob) { j.OutputCompression.Valid = true },
		"missing-snapshot": func(j *GenerationJob) { j.GIFFrameCount.Valid = false },
		"invalid-snapshot": func(j *GenerationJob) { j.GIFFrameCount.Int32 = 25 },
		"invalid-delay":    func(j *GenerationJob) { j.GIFFrameDurationMs = sql.NullInt32{Int32: 151, Valid: true} },
	} {
		t.Run(name, func(t *testing.T) {
			job := gifJobFixture()
			mutate(&job)
			_, err := generateImages(context.Background(), nil, job, gifProviderFixture("http://127.0.0.1:1"))
			failure := classifyProviderFailure(err)
			if failure.Code != errorProviderRequestInvalid && failure.Code != errorModelNotSupported {
				t.Fatalf("expected a final validation failure before IO, got %v", err)
			}
		})
	}
}

func TestGIFResultSettlement(t *testing.T) {
	good := workerGIFBytes(t, 3)
	one := workerGIFBytes(t, 1)
	for _, tc := range []struct {
		name    string
		unknown bool
	}{
		{"single-frame", false}, {"fake-base64", false}, {"truncated-gif", false},
		{"png-url", false}, {"mismatched-mime", false},
		{"malformed-json", true}, {"truncated-http", true}, {"redirect", true},
		{"generate-307", true}, {"edit-308", true},
		{"empty-envelope", true}, {"unavailable-storage", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var posts, redirects atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/unexpected" {
					redirects.Add(1)
					return
				}
				if r.Method == http.MethodGet {
					switch tc.name {
					case "redirect":
						http.Redirect(w, r, "/unexpected", http.StatusFound)
					case "png-url":
						w.Header().Set("Content-Type", "image/png")
						_, _ = w.Write(minimalPNG(1, 1))
					case "mismatched-mime":
						w.Header().Set("Content-Type", "image/jpeg")
						_, _ = w.Write(good)
					}
					return
				}
				posts.Add(1)
				item := map[string]any{"animated": true, "mime_type": "image/gif"}
				switch tc.name {
				case "generate-307":
					http.Redirect(w, r, "/unexpected", http.StatusTemporaryRedirect)
					return
				case "edit-308":
					http.Redirect(w, r, "/unexpected", http.StatusPermanentRedirect)
					return
				case "single-frame":
					item["b64_json"] = base64.StdEncoding.EncodeToString(one)
				case "fake-base64":
					item["b64_json"] = "not an encoded image"
				case "truncated-gif":
					item["b64_json"] = base64.StdEncoding.EncodeToString(good[:len(good)-1])
				case "malformed-json":
					_, _ = w.Write([]byte("{"))
					return
				case "truncated-http":
					w.Header().Set("Content-Length", "2000")
					_, _ = w.Write([]byte("{}"))
					return
				case "empty-envelope":
					_, _ = w.Write([]byte("{}"))
					return
				case "unavailable-storage":
					item["b64_json"] = base64.StdEncoding.EncodeToString(good)
				default:
					item["url"] = "http://" + r.Host + "/original?signature=private-test"
				}
				_ = json.NewEncoder(w).Encode(map[string]any{"data": []any{item}})
			}))
			defer server.Close()
			storage := s3TestStorage()
			objects := storage.client.(*fakeObjectStorage)
			expectedPUT := 0
			if tc.name == "unavailable-storage" {
				objects.err = errors.New("unknown result")
				expectedPUT = 1
			}
			job := gifJobFixture()
			if tc.name == "edit-308" {
				job.GenerationType = "IMAGE_TO_IMAGE"
				job.SourceImageURLs = []string{"data:image/png;base64," + base64.StdEncoding.EncodeToString(minimalPNG(3, 2))}
			}
			_, err := generateImages(context.Background(), storage, job, gifProviderFixture(server.URL))
			failure := classifyProviderFailure(err)
			if err == nil || posts.Load() != 1 || redirects.Load() != 0 || failure.Retryable ||
				len(objects.puts) != expectedPUT || strings.Contains(err.Error(), "private-test") {
				t.Fatalf("unexpected handoff/IO: posts=%d redirects=%d puts=%d err=%v", posts.Load(), redirects.Load(), len(objects.puts), err)
			}
			if tc.unknown {
				if !failure.HandoffUnknown || failure.ResolvedAfterSubmit {
					t.Fatalf("ambiguous failure could refund: %+v", failure)
				}
			} else if failure.Code != errorGIFResultInvalid || !failure.ResolvedAfterSubmit || failure.HandoffUnknown {
				t.Fatalf("confirmed unusable result was not terminal: %+v", failure)
			}
		})
	}
}

func TestGIFResultURLDoesNotDelegatePrivateOrigin(t *testing.T) {
	var hits atomic.Int32
	other := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, _ *http.Request) { hits.Add(1) }))
	defer other.Close()
	storage := s3TestStorage()
	for _, rawURL := range []string{other.URL, "file:///tmp/a.gif", "http://name@127.0.0.1:1"} {
		_, err := normalizeGeneratedImage(context.Background(), storage, gifJobFixture(), map[string]any{"url": rawURL}, gifProviderFixture("http://127.0.0.1:1"))
		if err == nil || !classifyProviderFailure(err).HandoffUnknown || hits.Load() != 0 {
			t.Fatalf("unsafe result URL reached untrusted origin: hits=%d err=%v", hits.Load(), err)
		}
	}
}
