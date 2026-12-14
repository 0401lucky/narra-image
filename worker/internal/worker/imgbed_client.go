package worker

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"regexp"
	"strings"
	"time"
)

const (
	imgBedMaxCiphertextBytes int64 = ImageMaxBytes + int64(imgBedArchiveOverhead)
	imgBedFolder                   = "narra/generated"
	imgBedResponseLimit            = 16 << 10
	imgBedTimeout                  = 2 * time.Minute
)

// No endpoint, response, transport error or credential is suitable for worker logs.
var (
	errImgBedConfig = errors.New("invalid ImgBed archive configuration")
	errImgBedUpload = errors.New("ImgBed archive upload not confirmed")
	errImgBedRead   = errors.New("ImgBed archive verification failed")
	imgBedHost      = regexp.MustCompile(`^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$`)
	imgBedFileID    = regexp.MustCompile(`^` + imgBedFolder + `/[0-9a-f]{64}\.bin$`)
)

func validImgBedOrigin(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.RawPath != "" ||
		(u.Path != "" && u.Path != "/") || strings.ContainsAny(raw, "?#%") {
		return false
	}
	host := u.Hostname()
	return len(host) <= 253 && imgBedHost.MatchString(host) &&
		(u.Host == host || u.Host == host+":443")
}

func validateImgBedConfig(baseURL, uploadToken string) error {
	if !validImgBedOrigin(baseURL) || uploadToken == "" || len(uploadToken) > 4096 {
		return errImgBedConfig
	}
	for _, ch := range uploadToken {
		if ch < 0x21 || ch > 0x7e {
			return errImgBedConfig
		}
	}
	return nil
}

func imgBedArchiveFileID(ciphertext []byte) string {
	return fmt.Sprintf("%s/%x.bin", imgBedFolder, sha256.Sum256(ciphertext))
}

func validImgBedEnvelope(data []byte) bool {
	return len(data) > imgBedArchiveOverhead && int64(len(data)) <= imgBedMaxCiphertextBytes &&
		bytes.HasPrefix(data, []byte(imgBedArchiveMagic))
}

type imgBedClient struct{ *http.Client }

func newImgBedClient() imgBedClient {
	// The reference-image dialer only connects to the actual public IP it checked.
	client := newReferenceImageHTTPClient()
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	client.Timeout = imgBedTimeout
	if tr, ok := client.Transport.(*http.Transport); ok {
		tr.DisableKeepAlives = true
		tr.DisableCompression = true
		tr.MaxResponseHeaderBytes = 32 << 10
		tr.TLSHandshakeTimeout = 10 * time.Second
	}
	return imgBedClient{client}
}

func uploadImgBedArchive(ctx context.Context, baseURL, uploadToken string, ciphertext []byte) (string, error) {
	return newImgBedClient().upload(ctx, baseURL, uploadToken, ciphertext)
}

func (client imgBedClient) upload(ctx context.Context, baseURL, token string, ciphertext []byte) (string, error) {
	if err := validateImgBedConfig(baseURL, token); err != nil {
		return "", err
	}
	if !validImgBedEnvelope(ciphertext) || ctx.Err() != nil {
		return "", errImgBedUpload
	}
	ctx, cancel := context.WithTimeout(ctx, imgBedTimeout)
	defer cancel()
	fileID := imgBedArchiveFileID(ciphertext)
	if err := client.postFile(ctx, baseURL, token, fileID, "application/octet-stream", ciphertext); err != nil {
		return "", err
	}
	if _, err := client.read(ctx, baseURL, fileID, int64(len(ciphertext)), ciphertext); err != nil {
		return "", err
	}
	return fileID, nil
}

// fileID and mimeType are generated internally. Never send provider filenames.
func (client imgBedClient) postFile(ctx context.Context, baseURL, token, fileID, mimeType string, payload []byte) error {
	// One non-replayable request only. ImgBed itself splits Telegram documents over 16 MiB.
	params := url.Values{
		"uploadChannel": {"telegram"}, "autoRetry": {"false"}, "serverCompress": {"false"},
		"uploadFolder": {imgBedFolder}, "uploadNameType": {"origin"},
		"returnFormat": {"default"}, "expire": {"forever"},
	}
	// Only buffer multipart framing, not a second copy of a potentially 50 MiB document.
	var framing bytes.Buffer
	form := multipart.NewWriter(&framing)
	if _, err := form.CreatePart(textproto.MIMEHeader{
		"Content-Disposition": {fmt.Sprintf(`form-data; name="file"; filename="%s"`, strings.TrimPrefix(fileID, imgBedFolder+"/"))},
		"Content-Type":        {mimeType},
	}); err != nil {
		return errImgBedUpload
	}
	split := framing.Len()
	if err := form.Close(); err != nil {
		return errImgBedUpload
	}
	body := io.MultiReader(bytes.NewReader(framing.Bytes()[:split]), bytes.NewReader(payload),
		bytes.NewReader(framing.Bytes()[split:]))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimSuffix(baseURL, "/")+"/upload?"+params.Encode(), body)
	if err != nil {
		return errImgBedUpload
	}
	req.ContentLength = int64(framing.Len() + len(payload))
	req.Header.Set("Content-Type", form.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+token)
	res, err := client.Do(req)
	if err != nil {
		return errImgBedUpload
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK || res.ContentLength > imgBedResponseLimit {
		return errImgBedUpload
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, imgBedResponseLimit+1))
	var result []struct {
		Src       string          `json:"src"`
		ExpiresAt json.RawMessage `json:"expiresAt"`
	}
	// Never resolve URLs supplied by ImgBed, including optional publicUrl or a renamed collision.
	if err != nil || len(data) > imgBedResponseLimit || json.Unmarshal(data, &result) != nil || len(result) != 1 ||
		result[0].Src != "/file/"+fileID || len(result[0].ExpiresAt) > 0 {
		return errImgBedUpload
	}
	return nil
}

// Recovery is a read-only operation with no access to the upload credential.
// The caller must still authenticate/decrypt the returned envelope with its asset-specific key.
func downloadImgBedArchive(ctx context.Context, baseURL, fileID string, maxBytes int64) ([]byte, error) {
	return newImgBedClient().read(ctx, baseURL, fileID, maxBytes, nil)
}

func (client imgBedClient) read(ctx context.Context, baseURL, fileID string, maxBytes int64, expected []byte) ([]byte, error) {
	if !validImgBedOrigin(baseURL) || !imgBedFileID.MatchString(fileID) || ctx.Err() != nil ||
		maxBytes <= int64(imgBedArchiveOverhead) || maxBytes > imgBedMaxCiphertextBytes {
		return nil, errImgBedRead
	}
	return client.readFile(ctx, baseURL, fileID, maxBytes, expected, "")
}

func (client imgBedClient) readFile(ctx context.Context, baseURL, fileID string, maxBytes int64, expected []byte, mimeType string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimSuffix(baseURL, "/")+"/file/"+fileID, nil)
	if err != nil {
		return nil, errImgBedRead
	}
	req.Header.Set("Accept-Encoding", "identity")
	req.Header.Set("Cache-Control", "no-cache")
	res, err := client.Do(req)
	if err != nil {
		return nil, errImgBedRead
	}
	defer res.Body.Close()
	encoding := res.Header.Get("Content-Encoding")
	if mimeType != "" && !strings.EqualFold(strings.TrimSpace(strings.SplitN(res.Header.Get("Content-Type"), ";", 2)[0]), mimeType) {
		return nil, errImgBedRead
	}
	if res.StatusCode != http.StatusOK || res.ContentLength > maxBytes || res.Header.Get("Content-Range") != "" ||
		(encoding != "" && !strings.EqualFold(encoding, "identity")) {
		return nil, errImgBedRead
	}
	if expected != nil {
		// Verify every byte through EOF without allocating another document.
		var buf [32 << 10]byte
		for len(expected) > 0 {
			n, err := io.ReadFull(res.Body, buf[:min(len(expected), len(buf))])
			if err != nil || !bytes.Equal(buf[:n], expected[:n]) {
				return nil, errImgBedRead
			}
			expected = expected[n:]
		}
		if _, err := io.ReadFull(res.Body, buf[:1]); err != io.EOF || ctx.Err() != nil {
			return nil, errImgBedRead
		}
		return nil, nil
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, maxBytes+1))
	if err != nil || int64(len(data)) > maxBytes || !validImgBedEnvelope(data) || imgBedArchiveFileID(data) != fileID || ctx.Err() != nil {
		return nil, errImgBedRead
	}
	return data, nil
}
