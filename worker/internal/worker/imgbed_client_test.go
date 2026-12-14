package worker

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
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

func TestImgBedTransportConfig(t *testing.T) {
	for _, origin := range []string{imgBedTestOrigin, imgBedTestOrigin + "/", imgBedTestOrigin + ":443/"} {
		if err := validateImgBedConfig(origin, imgBedTestToken); err != nil {
			t.Fatal(err)
		}
	}
	for _, origin := range []string{"", "http://imgbed.example.com", "https://user:password@imgbed.example.com",
		"https://localhost", "https://127.0.0.1", "https://[::1]", "https://host..example.com",
		"https://img.localhost", "https://img.local", "https://img.INTERNAL", "https://img.lan",
		"https://home.arpa", "https://img.home.arpa", "https://img.a", imgBedTestOrigin + ":80", imgBedTestOrigin + "/upload", imgBedTestOrigin + "?", imgBedTestOrigin + "#",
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
	dst := imgBedDestination{origin: imgBedTestOrigin, token: imgBedTestToken}
	data := minimalPNG(8, 8)
	id, _ := newImgBedFileID(data)
	oversize := make([]byte, ImageMaxBytes+1)
	copy(oversize, data)
	if _, err := newImgBedFileID(oversize[:ImageMaxBytes]); err != nil {
		t.Fatal("maximum original size not supported")
	}
	for _, bad := range [][]byte{nil, data[:20], []byte("GIF89a...."), oversize} {
		if _, err := newImgBedFileID(bad); err != errImgBedUpload {
			t.Fatal("invalid image was assigned a file ID")
		}
		if _, err := client.uploadOriginalFile(t.Context(), dst, id, bad); err != errImgBedUpload {
			t.Fatal("invalid original was accepted")
		}
	}
	for _, bad := range []string{"", strings.ToUpper(id), id + "?x=y", "/file/" + id, "../" + id, "https://other.example.com/" + id, strings.TrimSuffix(id, ".png") + ".jpg"} {
		if _, err := client.uploadOriginalFile(t.Context(), dst, bad, data); err != errImgBedUpload {
			t.Fatal("invalid file ID was accepted")
		}
		if _, err := client.verifyOriginal(t.Context(), dst.origin, bad, data); err != errImgBedRead {
			t.Fatal("invalid file ID was reconciled")
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := client.uploadOriginalFile(ctx, dst, id, data); err != errImgBedUpload {
		t.Fatal("canceled upload was accepted")
	}
	if _, err := client.uploadOriginalFile(t.Context(), imgBedDestination{origin: dst.origin}, id, data); err != errImgBedConfig {
		t.Fatal("missing credential was accepted")
	}
	if _, err := client.readVerifiedOriginal(t.Context(), dst.origin, id, ImageMaxBytes+1, "image/png", strings.Repeat("f", 64)); err == nil {
		t.Fatal("unsafe read size was accepted")
	}
}

func TestImgBedFailureBeforeConnectIsRetryable(t *testing.T) {
	client := newImgBedClient()
	client.Transport.(*http.Transport).DialContext = func(context.Context, string, string) (net.Conn, error) {
		return nil, errors.New("dial failed " + imgBedTestToken)
	}
	data := minimalPNG(8, 8)
	id, _ := newImgBedFileID(data)
	dst := imgBedDestination{origin: imgBedTestOrigin, token: imgBedTestToken}
	if _, err := client.uploadOriginalFile(t.Context(), dst, id, data); err != errImgBedUpload {
		t.Fatal("preflight failure should allow a bounded retry without exposing the transport error")
	}
}

func TestImgBedUploadErrorsNeverRetryOrLeak(t *testing.T) {
	data := minimalPNG(8, 8)
	id, _ := newImgBedFileID(data)
	ack := fmt.Sprintf(`[{"src":"/file/%s"}]`, id)
	for _, tc := range []struct {
		name   string
		status int
		body   string
		want   error
	}{
		{"connection-lost", 0, "", errImgBedUncertain},
		{"unauthorized", 401, imgBedTestToken, errImgBedUpload},
		{"blocked", 403, imgBedTestToken, errImgBedUpload},
		{"redirect", 302, "", errImgBedUncertain},
		{"telegram-error", 400, "", errImgBedUncertain},
		{"upstream-error", 500, "", errImgBedUncertain},
		{"html", 200, "<html>ok</html>", errImgBedInvalidResponse},
		{"overlong-json", 200, ack + strings.Repeat(" ", imgBedResponseLimit), errImgBedInvalidResponse},
		{"unexpected-object", 200, ack[1 : len(ack)-1], errImgBedInvalidResponse},
		{"multiple", 200, ack[:len(ack)-1] + ",{}]", errImgBedInvalidResponse},
		{"duplicate", 200, strings.Replace(ack, `"src":`, `"src":"unexpected","src":`, 1), errImgBedInvalidResponse},
		{"expiring", 200, ack[:len(ack)-2] + `,"expiresAt":123}]`, errImgBedInvalidResponse},
		{"absolute", 200, strings.Replace(ack, "/file/", "https://outside.example.com/file/", 1), errImgBedInvalidResponse},
		{"noncanonical", 200, strings.Replace(ack, "/file/", "/file/%2e%2e/", 1), errImgBedInvalidResponse},
		{"collision", 200, strings.Replace(ack, ".png", "(1).png", 1), errImgBedInvalidResponse},
	} {
		t.Run(tc.name, func(t *testing.T) {
			client := newImgBedClient()
			calls := 0
			client.Transport = imgBedTestTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if calls > 1 || r.Method != http.MethodPost || r.GetBody != nil {
					t.Fatal("replayable request, unexpected read or redirected origin")
				}
				if tc.status == 0 {
					return nil, errors.New(imgBedTestToken + string(data))
				}
				res := imgBedResponse(tc.status, []byte(tc.body))
				res.Header.Set("Location", "https://outside.example.com/"+imgBedTestToken)
				return res, nil
			})
			dst := imgBedDestination{origin: imgBedTestOrigin, token: imgBedTestToken}
			got, err := client.uploadOriginalFile(t.Context(), dst, id, data)
			if got.URL != "" || err != tc.want || calls != 1 {
				t.Fatal("failure not safely classified")
			}
		})
	}
}

func TestImgBedReadRejectsPartialTransformedOrMislabeledBytes(t *testing.T) {
	data := minimalPNG(8, 8)
	id, _ := newImgBedFileID(data)
	digest := fmt.Sprintf("%x", sha256.Sum256(data))
	changed := bytes.Clone(data)
	changed[len(changed)-1] ^= 1
	for _, tc := range []struct {
		name       string
		status     int
		body       []byte
		key, value string
	}{
		{"network", 0, nil, "", ""},
		{"redirect", 302, nil, "Location", "https://unexpected.invalid"},
		{"denied", 403, []byte(imgBedTestToken), "", ""},
		{"partial", 206, data, "", ""},
		{"truncated", 200, data[:len(data)-1], "", ""},
		{"changed", 200, changed, "", ""},
		{"extra", 200, append(bytes.Clone(data), 1), "", ""},
		{"compressed", 200, data, "Content-Encoding", "gzip"},
		{"range", 200, data, "Content-Range", "bytes 0-5/7"},
		{"mislabeled", 200, data, "Content-Type", "image/jpeg"},
		{"expiring", 200, data, "ETag", `"exp-0abc"`},
		{"declared-other-size", 200, data, "", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			client := newImgBedClient()
			calls := 0
			client.Transport = imgBedTestTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if r.Method != http.MethodGet || r.Header.Get("Authorization") != "" || r.URL.RequestURI() != "/file/"+id {
					t.Fatal("not a credential-free read of the expected file")
				}
				if tc.status == 0 {
					return nil, errors.New(imgBedTestToken)
				}
				res := imgBedResponse(tc.status, tc.body)
				res.Header.Set("Content-Type", "image/png")
				if tc.key != "" {
					res.Header.Set(tc.key, tc.value)
				}
				if tc.name == "declared-other-size" {
					res.ContentLength = int64(len(data) - 1)
				}
				return res, nil
			})
			got, err := client.readVerifiedOriginal(t.Context(), imgBedTestOrigin, id, int64(len(data)), "image/png", digest)
			if got != nil || (err != errImgBedRead && err != errImgBedInvalidResponse) || calls != 1 {
				t.Fatal("invalid response not safely rejected")
			}
		})
	}
}

func TestImgBedDirectRejectsChangedBytes(t *testing.T) {
	original := minimalPNG(8, 8)
	id, _ := newImgBedFileID(original)
	client := newImgBedClient()
	posts, gets := 0, 0
	client.Transport = imgBedTestTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method == http.MethodPost {
			posts++
			return imgBedResponse(200, []byte(fmt.Sprintf(`[{"src":"/file/%s"}]`, id))), nil
		}
		gets++
		b := bytes.Clone(original)
		b[len(b)-1] ^= 1
		res := imgBedResponse(200, b)
		res.Header.Set("Content-Type", "image/png")
		return res, nil
	})
	dst := imgBedDestination{origin: imgBedTestOrigin, token: imgBedTestToken}
	if got, err := client.uploadOriginalFile(t.Context(), dst, id, original); err != errImgBedRead || got.URL != "" || posts != 1 || gets != 3 {
		t.Fatal("changed bytes accepted or non-idempotent POST repeated")
	}
}
