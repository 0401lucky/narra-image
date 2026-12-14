package worker

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"reflect"
	"strings"
	"testing"
)

const (
	imgBedTestOrigin = "https://imgbed.example.com"
	imgBedTestToken  = "mock-secret-not-for-logs"
)

type imgBedTestTransport func(*http.Request) (*http.Response, error)

func (fn imgBedTestTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.Body != nil {
		defer r.Body.Close()
	}
	return fn(r)
}

func imgBedResponse(status int, body []byte) *http.Response {
	return &http.Response{
		StatusCode: status, Header: make(http.Header), ContentLength: -1,
		Body: io.NopCloser(bytes.NewReader(body)),
	}
}

func imgBedFixture(t *testing.T, size int) []byte {
	t.Helper()
	blob, err := sealImgBedArchive(make([]byte, size), make([]byte, imgBedArchiveKeyBytes), "asset-must-stay-private")
	if err != nil {
		t.Fatal(err)
	}
	return blob
}

func TestImgBedTransportConfig(t *testing.T) {
	for _, origin := range []string{imgBedTestOrigin, imgBedTestOrigin + "/", imgBedTestOrigin + ":443/"} {
		if err := validateImgBedConfig(origin, imgBedTestToken); err != nil {
			t.Fatal(err)
		}
	}
	for _, origin := range []string{"", "http://imgbed.example.com", "https://user:password@imgbed.example.com",
		"https://localhost", "https://127.0.0.1", "https://[::1]", "https://host..example.com",
		imgBedTestOrigin + ":80", imgBedTestOrigin + "/upload", imgBedTestOrigin + "?", imgBedTestOrigin + "#",
		imgBedTestOrigin + "/?token=" + imgBedTestToken, imgBedTestOrigin + "/%2e%2e", imgBedTestOrigin + "//"} {
		if err := validateImgBedConfig(origin, imgBedTestToken); err != errImgBedConfig {
			t.Errorf("accepted invalid origin or exposed error detail")
		}
	}
	for _, token := range []string{"", " ", "a b", "token\r\nX-Header: bad", "token\x7f", "文", strings.Repeat("x", 4097)} {
		if err := validateImgBedConfig(imgBedTestOrigin, token); err != errImgBedConfig {
			t.Errorf("accepted invalid token or exposed error detail")
		}
	}
	client := newImgBedClient()
	tr, ok := client.Transport.(*http.Transport)
	if !ok || tr.DialContext == nil || tr.Proxy != nil || !tr.DisableKeepAlives || !tr.DisableCompression || client.Timeout <= 0 {
		t.Fatal("expected a bounded, public IP only transport without connection reuse or environment proxies")
	}
}

func TestImgBedTransportRejectsBeforeSending(t *testing.T) {
	client := newImgBedClient()
	client.Transport = imgBedTestTransport(func(*http.Request) (*http.Response, error) {
		t.Fatal("invalid request reached the network")
		return nil, nil
	})
	blob := imgBedFixture(t, 99)
	oversize := make([]byte, imgBedMaxCiphertextBytes+1)
	copy(oversize, blob)
	if !validImgBedEnvelope(oversize[:imgBedMaxCiphertextBytes]) {
		t.Fatal("maximum envelope not supported")
	}
	for _, bad := range [][]byte{nil, blob[:imgBedArchiveOverhead], bytes.Repeat([]byte("plaintext"), 7), oversize} {
		if id, err := client.upload(t.Context(), imgBedTestOrigin, imgBedTestToken, bad); id != "" || err != errImgBedUpload {
			t.Fatal("invalid envelope was accepted")
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if id, err := client.upload(ctx, imgBedTestOrigin, imgBedTestToken, blob); id != "" || err == nil {
		t.Fatal("canceled upload was accepted")
	}
	if id, err := client.upload(t.Context(), imgBedTestOrigin, "", blob); id != "" || err != errImgBedConfig {
		t.Fatal("missing credential was accepted")
	}
}

func TestImgBedTelegramUploadReadback(t *testing.T) {
	// ImgBed handles Telegram splitting above 16 MiB. Both upstream responses use the same src.
	for _, size := range []int{123, 16 << 20} {
		t.Run(fmt.Sprintf("plaintext-%d", size), func(t *testing.T) {
			blob := imgBedFixture(t, size)
			name := fmt.Sprintf("%x.bin", sha256.Sum256(blob))
			id := "narra/generated/" + name
			client := newImgBedClient()
			calls := 0
			client.Transport = imgBedTestTransport(func(req *http.Request) (*http.Response, error) {
				calls++
				if req.URL.Scheme != "https" || req.URL.Host != "imgbed.example.com" || req.URL.User != nil || req.Header.Get("Cookie") != "" {
					t.Fatal("unexpected destination or cookie")
				}
				switch calls {
				case 1:
					params := url.Values{
						"uploadChannel": {"telegram"}, "autoRetry": {"false"}, "serverCompress": {"false"},
						"uploadFolder": {"narra/generated"}, "uploadNameType": {"origin"},
						"returnFormat": {"default"}, "expire": {"forever"},
					}
					if req.Method != "POST" || req.URL.Path != "/upload" || !reflect.DeepEqual(req.URL.Query(), params) ||
						req.Header.Get("Authorization") != "Bearer "+imgBedTestToken || req.GetBody != nil || req.ContentLength <= int64(len(blob)) {
						t.Fatal("unexpected upload contract or replayable request")
					}
					form, err := req.MultipartReader()
					if err != nil {
						t.Fatal(err)
					}
					part, err := form.NextPart()
					if err != nil || part.FormName() != "file" || part.FileName() != name || part.Header.Get("Content-Type") != "application/octet-stream" {
						t.Fatal("expected one opaque document")
					}
					digest := sha256.New()
					n, err := io.Copy(digest, part)
					if err != nil || int(n) != len(blob) || fmt.Sprintf("%x.bin", digest.Sum(nil)) != name {
						t.Fatal("document changed")
					}
					if _, err = form.NextPart(); err != io.EOF {
						t.Fatal("unexpected multipart data")
					}
					ack := fmt.Sprintf(`[{"src":"/file/%s"}]`, id)
					if size >= 16<<20 {
						ack = fmt.Sprintf(`[{"src":"/file/%s","publicUrl":"https://unused.example.com/other"}]`, id)
					}
					res := imgBedResponse(http.StatusOK, []byte(ack))
					res.Header.Set("Set-Cookie", "secret=not-forwarded")
					return res, nil
				case 2:
					if req.Method != "GET" || req.URL.RequestURI() != "/file/"+id || req.Header.Get("Authorization") != "" || req.Header.Get("Referer") != "" {
						t.Fatal("unexpected readback URL or forwarded credentials")
					}
					return imgBedResponse(http.StatusOK, blob), nil
				default:
					t.Fatal("request replayed")
					return nil, nil
				}
			})
			got, err := client.upload(t.Context(), imgBedTestOrigin+"/", imgBedTestToken, blob)
			if err != nil || got != id || calls != 2 {
				t.Fatalf("archive not confirmed: %v, calls=%d", err, calls)
			}
		})
	}
}

func TestImgBedUploadErrorsNeverRetryOrLeak(t *testing.T) {
	blob := imgBedFixture(t, 4096)
	id := imgBedArchiveFileID(blob)
	ack := fmt.Sprintf(`[{"src":"/file/%s"}]`, id)
	changed := bytes.Clone(blob)
	changed[len(changed)-1] ^= 1
	for _, tc := range []struct {
		name          string
		stage, status int
		body          []byte
	}{
		{"connection", 1, 0, nil},
		{"unauthorized", 1, 401, []byte(imgBedTestToken)},
		{"redirect", 1, 302, nil},
		{"html", 1, 200, []byte("<html>ok</html>")},
		{"overlong-json", 1, 200, []byte(ack + strings.Repeat(" ", imgBedResponseLimit))},
		{"unexpected-object", 1, 200, []byte(ack[1 : len(ack)-1])},
		{"multiple", 1, 200, []byte(ack[:len(ack)-1] + ",{}]")},
		{"expiring", 1, 200, []byte(ack[:len(ack)-2] + `,"expiresAt":123}]`)},
		{"absolute", 1, 200, []byte(strings.Replace(ack, "/file/", "https://outside.example.com/file/", 1))},
		{"traversal", 1, 200, []byte(strings.Replace(ack, "/file/", "/file/%2e%2e/", 1))},
		{"collision", 1, 200, []byte(strings.Replace(ack, ".bin", "(1).bin", 1))},
		{"read-error", 2, 0, nil},
		{"read-redirect", 2, 302, nil},
		{"read-denied", 2, 403, []byte(imgBedTestToken)},
		{"partial-status", 2, 206, blob},
		{"truncated", 2, 200, blob[:len(blob)-1]},
		{"changed", 2, 200, changed},
		{"extra", 2, 200, append(bytes.Clone(blob), 1)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			client := newImgBedClient()
			calls := 0
			client.Transport = imgBedTestTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if calls > tc.stage {
					t.Fatal("followed redirect or retried uncertain request")
				}
				if calls < tc.stage {
					return imgBedResponse(200, []byte(ack)), nil
				}
				if tc.status == 0 {
					return nil, errors.New(imgBedTestToken + string(blob))
				}
				res := imgBedResponse(tc.status, tc.body)
				res.Header.Set("Location", "https://outside.example.com/"+imgBedTestToken)
				return res, nil
			})
			got, err := client.upload(t.Context(), imgBedTestOrigin, imgBedTestToken, blob)
			if got != "" || (err != errImgBedUpload && err != errImgBedRead) || calls != tc.stage {
				t.Fatal("failure not safely reported")
			}
		})
	}
}

func TestImgBedRecoveryIsBoundedAndContentAddressed(t *testing.T) {
	blob := imgBedFixture(t, 100)
	id := imgBedArchiveFileID(blob)
	client := newImgBedClient()
	calls := 0
	client.Transport = imgBedTestTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.Method != "GET" || r.Header.Get("Authorization") != "" {
			t.Fatal("recovery must never authenticate or upload")
		}
		return imgBedResponse(200, blob), nil
	})
	for _, invalid := range []string{"", strings.ToUpper(id), id + "?token=bad", "/file/" + id, "../" + id, "https://other.example.com/" + id} {
		if data, err := client.read(t.Context(), imgBedTestOrigin, invalid, imgBedMaxCiphertextBytes, nil); err == nil || data != nil {
			t.Fatal("accepted invalid recovery ID")
		}
	}
	if calls != 0 {
		t.Fatal("unsafe ID triggered request")
	}
	n := int64(len(blob))
	if data, err := client.read(t.Context(), imgBedTestOrigin, id, n-1, nil); err == nil || data != nil {
		t.Fatal("recovery exceeded byte bound")
	}
	if data, err := client.read(t.Context(), imgBedTestOrigin, id, n, nil); err != nil || !bytes.Equal(data, blob) {
		t.Fatal("valid archive failed recovery")
	}
	blob[len(blob)-1] ^= 1
	if data, err := client.read(t.Context(), imgBedTestOrigin, id, n, nil); err == nil || data != nil {
		t.Fatal("accepted wrong archive digest")
	}
}
