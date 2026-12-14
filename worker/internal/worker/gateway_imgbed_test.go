package worker

import (
	"bytes"
	"encoding/base64"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestGatewayImgBedBase64UsesExactPublicFile(t *testing.T) {
	image := gatewayImage{MediaStorage: MediaStorageImgBed, StorageKey: imgBedFolder + "/" + strings.Repeat("d", 64) + ".png"}
	image.URL = "https://cdn.example.com/file/" + image.StorageKey
	payload := minimalPNG(4, 4)
	status, calls := http.StatusOK, 0
	client := newImgBedClient()
	client.Transport = imgBedTestTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.Method != http.MethodGet || r.URL.String() != image.URL || r.Header.Get("Authorization") != "" {
			t.Fatal("gateway download did not respect the immutable public file")
		}
		h := http.Header{"Content-Type": {"image/png"}, "Location": {"https://other.example.com/"}}
		return &http.Response{StatusCode: status, Header: h, Body: io.NopCloser(bytes.NewReader(payload)), ContentLength: int64(len(payload))}, nil
	})
	w := &Worker{storage: &Storage{imgBed: &client}}
	b64, err := w.gatewayImageToBase64(image)
	if err != nil || b64 != base64.StdEncoding.EncodeToString(payload) || calls != 1 {
		t.Fatalf("expected original bytes once; err=%v, calls=%d", err, calls)
	}
	status = http.StatusFound
	if _, err := w.gatewayImageToBase64(image); err == nil || calls != 2 {
		t.Fatal("redirected download was accepted or dispatched twice")
	}
	image.URL += "?other=1"
	if _, err := w.gatewayImageToBase64(image); err == nil || calls != 2 {
		t.Fatal("changed URL should fail without contacting the host")
	}
}
