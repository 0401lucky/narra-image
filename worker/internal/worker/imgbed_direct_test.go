package worker

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"testing"
)

func TestImgBedDirectConfiguration(t *testing.T) {
	setRequiredConfigEnv(t, RuntimeModeDedicated)
	t.Setenv("APP_URL", "https://app.example.org")
	t.Setenv("IMAGE_STORAGE_MANAGED_ENABLED", "true")
	t.Setenv("IMGBED_DIRECT_ENABLED", "true")
	t.Setenv("IMGBED_BASE_URL", imgBedTestOrigin)
	t.Setenv("IMGBED_UPLOAD_TOKEN", imgBedTestToken)
	cfg, err := LoadConfig()
	if err != nil || !cfg.ImgBedDirectEnabled || cfg.ImgBedArchiveEnabled {
		t.Fatalf("invalid direct config: %v", err)
	}
	for k, v := range map[string]string{"IMGBED_ARCHIVE_ENABLED": "true", "IMGBED_BASE_URL": "http://localhost", "IMGBED_UPLOAD_TOKEN": "", "IMGBED_DIRECT_ENABLED": "bad", "IMAGE_STORAGE_MANAGED_ENABLED": "false"} {
		t.Run(k, func(t *testing.T) {
			t.Setenv(k, v)
			if _, err := LoadConfig(); err == nil {
				t.Fatal("unsafe direct settings accepted")
			}
		})
	}
}

func TestImgBedOriginal(t *testing.T) {
	for _, tc := range []struct {
		mime, ext string
		data      []byte
	}{
		{"image/png", "png", minimalPNG(8, 8)},
		{"image/jpeg", "jpg", []byte{255, 216, 255, 224}},
		{"image/webp", "webp", []byte("RIFF0000WEBPVP8X")},
	} {
		t.Run(tc.ext, func(t *testing.T) {
			var path string
			posts, gets := 0, 0
			client := newImgBedClient()
			client.Transport = imgBedTestTransport(func(r *http.Request) (*http.Response, error) {
				if r.Method == "POST" {
					posts++
					if r.Header.Get("Authorization") != "Bearer "+imgBedTestToken || r.URL.Query().Get("serverCompress") != "false" || r.URL.Query().Get("uploadFolder") != imgBedFolder {
						t.Fatal("unexpected upload")
					}
					form, err := r.MultipartReader()
					if err != nil {
						t.Fatal(err)
					}
					p, err := form.NextPart()
					if err != nil {
						t.Fatal(err)
					}
					data, err := io.ReadAll(p)
					if err != nil || !bytes.Equal(data, tc.data) || p.Header.Get("Content-Type") != tc.mime || !regexp.MustCompile(`^[a-f0-9]{64}\.`+tc.ext+"$").MatchString(p.FileName()) {
						t.Fatal("original changed")
					}
					path = "/file/" + imgBedFolder + "/" + p.FileName()
					return imgBedResponse(200, []byte(fmt.Sprintf(`[{"src":%q,"publicUrl":"https://unexpected.invalid"}]`, path))), nil
				}
				gets++
				if r.URL.String() != imgBedTestOrigin+path || r.Header.Get("Authorization") != "" {
					t.Fatal("untrusted readback")
				}
				if gets == 1 && tc.ext == "png" {
					return imgBedResponse(503, nil), nil
				}
				res := imgBedResponse(200, tc.data)
				res.Header.Set("Content-Type", tc.mime)
				return res, nil
			})
			got, err := client.uploadOriginal(t.Context(), imgBedTestOrigin, imgBedTestToken, tc.data)
			if err != nil || got.URL != imgBedTestOrigin+path || got.MediaAssetID != "" || got.MediaStorage != MediaStorageImgBed || posts != 1 || gets < 1 {
				t.Fatalf("unexpected direct result: %v", err)
			}
		})
	}
}

func TestImgBedDirectRejectsChangedBytes(t *testing.T) {
	original := minimalPNG(8, 8)
	client := newImgBedClient()
	client.Transport = imgBedTestTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method == "POST" {
			form, _ := r.MultipartReader()
			p, _ := form.NextPart()
			return imgBedResponse(200, []byte(fmt.Sprintf(`[{"src":"/file/narra/generated/%s"}]`, p.FileName()))), nil
		}
		b := bytes.Clone(original)
		b[len(b)-1] ^= 1
		res := imgBedResponse(200, b)
		res.Header.Set("Content-Type", "image/png")
		return res, nil
	})
	if got, err := client.uploadOriginal(t.Context(), imgBedTestOrigin, imgBedTestToken, original); err == nil || got.URL != "" {
		t.Fatal("changed bytes accepted")
	}
}
