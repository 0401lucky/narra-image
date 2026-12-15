package worker

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
)

func TestImgBedDirectConfiguration(t *testing.T) {
	setRequiredConfigEnv(t, RuntimeModeDedicated)
	t.Setenv("APP_URL", "https://app.example.org")
	t.Setenv("IMAGE_STORAGE_MANAGED_ENABLED", "true")
	t.Setenv("IMGBED_BASE_URL", imgBedTestOrigin)
	t.Setenv("IMGBED_UPLOAD_TOKEN", imgBedTestToken)
	if cfg, err := LoadConfig(); err != nil || cfg.ImgBedDirectEnabled || cfg.ImgBedUploadToken != "" {
		t.Fatal("credentials without opt-in must stay unused")
	}
	t.Setenv("IMGBED_DIRECT_ENABLED", "true")
	cfg, err := LoadConfig()
	if err != nil || !cfg.ImgBedDirectEnabled || cfg.imgBedEnvInvalid || cfg.ImgBedUploadToken != imgBedTestToken {
		t.Fatalf("invalid direct config: %v", err)
	}
	if payload, err := json.Marshal(cfg); err != nil || bytes.Contains(payload, []byte(imgBedTestToken)) {
		t.Fatal("serialized configuration included the upload token")
	}
	if cfg, err := LoadStorageConfig(); err != nil || cfg.ImgBedDirectEnabled || cfg.ImgBedUploadToken != "" {
		t.Fatal("legacy backfill command loaded upload credentials")
	}
	for k, v := range map[string]string{"IMGBED_BASE_URL": "http://localhost", "IMGBED_UPLOAD_TOKEN": "", "IMGBED_DIRECT_ENABLED": "bad", "IMAGE_STORAGE_MANAGED_ENABLED": "false"} {
		t.Run(k, func(t *testing.T) {
			t.Setenv(k, v)
			cfg, err := LoadConfig()
			if err != nil || !cfg.imgBedEnvInvalid || cfg.ImgBedDirectEnabled || cfg.ImgBedUploadToken != "" || cfg.ImgBedBaseURL != "" {
				t.Fatal("stale optional environment must neither block DB settings nor authorize uploads")
			}
		})
	}
}

// Exercise the real HTTPS client against a synthetic loopback service only.
// httptest's certificate covers example.com. Keep TLS and the redirect policy.
func imgBedTestHTTPS(t *testing.T, handler http.HandlerFunc) imgBedClient {
	t.Helper()
	server := httptest.NewTLSServer(handler)
	t.Cleanup(server.Close)
	client := newImgBedClient()
	tr := client.Transport.(*http.Transport)
	tr.TLSClientConfig = server.Client().Transport.(*http.Transport).TLSClientConfig.Clone()
	tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		if addr != "example.com:443" {
			return nil, errors.New("unexpected origin")
		}
		return (&net.Dialer{}).DialContext(ctx, network, server.Listener.Addr().String())
	}
	return client
}

func TestImgBedOriginal(t *testing.T) {
	var pngImage, jpegImage bytes.Buffer
	pixel := image.NewRGBA(image.Rect(0, 0, 1, 1))
	if err := png.Encode(&pngImage, pixel); err != nil {
		t.Fatal(err)
	}
	if err := jpeg.Encode(&jpegImage, pixel, nil); err != nil {
		t.Fatal(err)
	}
	webpImage, err := base64.StdEncoding.DecodeString("UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoBAAEAAUAmJaACdLoB+AADsAD+8ut//NgVzXPv9//S4P0uD9Lg/9KQAAA=")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		mime, ext string
		data      []byte
	}{
		{"image/png", "png", pngImage.Bytes()},
		{"image/jpeg", "jpg", jpegImage.Bytes()},
		{"image/webp", "webp", webpImage},
		{"image/gif", "gif", workerGIFBytes(t, 2)},
	} {
		t.Run(tc.ext, func(t *testing.T) {
			dst := imgBedDestination{origin: "https://example.com", token: imgBedTestToken}
			fileID, err := newImgBedFileID(tc.data)
			second, secondErr := newImgBedFileID(tc.data)
			if err != nil || secondErr != nil || second == fileID || !imgBedFileID.MatchString(fileID) || !strings.HasSuffix(fileID, "."+tc.ext) {
				t.Fatal("expected independent random paths")
			}
			path := "/file/" + fileID
			var posts, gets atomic.Int32
			client := imgBedTestHTTPS(t, func(w http.ResponseWriter, r *http.Request) {
				if r.Method == http.MethodPost {
					posts.Add(1)
					params := url.Values{
						"uploadChannel": {"telegram"}, "autoRetry": {"false"}, "serverCompress": {"false"},
						"uploadFolder": {"narra/generated"}, "uploadNameType": {"origin"},
						"returnFormat": {"default"}, "expire": {"forever"},
					}
					if r.URL.Path != "/upload" || r.Header.Get("Authorization") != "Bearer "+imgBedTestToken ||
						!reflect.DeepEqual(r.URL.Query(), params) || r.ContentLength <= int64(len(tc.data)) {
						t.Error("unexpected upload")
						return
					}
					form, err := r.MultipartReader()
					if err != nil {
						t.Error(err)
						return
					}
					p, err := form.NextPart()
					if err != nil {
						t.Error(err)
						return
					}
					data, err := io.ReadAll(p)
					if err != nil || p.FormName() != "file" || !bytes.Equal(data, tc.data) || p.Header.Get("Content-Type") != tc.mime || imgBedFolder+"/"+p.FileName() != fileID {
						t.Error("original or filename changed")
					}
					if _, err := form.NextPart(); err != io.EOF {
						t.Error("unexpected multipart data")
					}
					w.Header().Set("Set-Cookie", "secret=not-forwarded")
					w.Header().Set("Content-Type", "application/json")
					if tc.ext == "jpg" {
						fmt.Fprintf(w, `[{"src":%q}]`, path)
					} else {
						fmt.Fprintf(w, `[{"src":%q,"publicUrl":"https://unexpected.invalid"}]`, path)
					}
					return
				}
				if r.Method != http.MethodGet || r.URL.RequestURI() != path || r.Header.Get("Authorization") != "" ||
					r.Header.Get("Cookie") != "" || r.Header.Get("Referer") != "" || r.Header.Get("Accept-Encoding") != "identity" {
					t.Error("untrusted readback")
				}
				if gets.Add(1) == 1 && tc.ext == "png" {
					w.WriteHeader(503)
					return
				}
				w.Header().Set("Content-Type", tc.mime)
				w.Write(tc.data)
			})
			got, err := client.uploadOriginalFile(t.Context(), dst, fileID, tc.data)
			if err != nil || got.URL != dst.origin+path || got.StorageKey != fileID || got.MediaAssetID != "" || got.MediaStorage != MediaStorageImgBed || posts.Load() != 1 || gets.Load() < 1 {
				t.Fatalf("unexpected direct result: %v", err)
			}
			digest := fmt.Sprintf("%x", sha256.Sum256(tc.data))
			data, err := client.readVerifiedOriginal(t.Context(), dst.origin, fileID, int64(len(tc.data)), tc.mime, digest)
			if err != nil || !bytes.Equal(tc.data, data) || posts.Load() != 1 {
				t.Fatal("verified alias read changed the original or repeated the upload")
			}
		})
	}
}

func TestImgBedLostAcknowledgementReconcilesByReadOnly(t *testing.T) {
	dst := imgBedDestination{origin: "https://example.com", token: imgBedTestToken}
	data := minimalPNG(12, 12)
	id, _ := newImgBedFileID(data)
	var posts, gets atomic.Int32
	client := imgBedTestHTTPS(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			posts.Add(1)
			io.Copy(io.Discard, r.Body)
			// Simulate accepting the original and losing the response.
			panic(http.ErrAbortHandler)
		}
		if r.Method != http.MethodGet || r.URL.RequestURI() != "/file/"+id || r.Header.Get("Authorization") != "" {
			t.Error("reconciliation did not use the exact uncredentialed path")
		}
		gets.Add(1)
		w.Header().Set("Content-Type", "image/png")
		w.Write(data)
	})
	if _, err := client.uploadOriginalFile(t.Context(), dst, id, data); err != errImgBedUncertain {
		t.Fatal("unknown POST cannot safely be repeated")
	}
	if result, err := client.verifyOriginal(t.Context(), dst.origin, id, data); err != nil || result.StorageKey != id || posts.Load() != 1 || gets.Load() != 1 {
		t.Fatal("lost ACK was not reconciled with a single GET")
	}
}

func TestImgBedRejectsInvalidAnimationBeforeIO(t *testing.T) {
	data := workerGIFBytes(t, 2)
	dst := imgBedDestination{origin: "https://example.com", token: imgBedTestToken}
	id, err := newImgBedFileID(data)
	if err != nil || !validImgBedFile(id, "image/gif") || validImgBedFile(id, "image/png") {
		t.Fatal("GIF must have a matching file ID")
	}
	// A nil client panics if an invalid payload reaches the transport.
	client := imgBedClient{}
	for _, bad := range [][]byte{workerGIFBytes(t, 1), data[:len(data)-1], append(bytes.Clone(data), 1), minimalPNG(1, 1)} {
		if _, err := client.uploadOriginalFile(t.Context(), dst, id, bad); err != errImgBedUpload {
			t.Fatalf("accepted invalid GIF for upload: %v", err)
		}
		if _, err := client.verifyOriginal(t.Context(), dst.origin, id, bad); err != errImgBedRead {
			t.Fatalf("accepted invalid GIF during reconciliation: %v", err)
		}
	}
}
