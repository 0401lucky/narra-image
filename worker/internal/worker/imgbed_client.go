package worker

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/http/httptrace"
	"net/textproto"
	"net/url"
	"regexp"
	"strings"
	"sync/atomic"
	"time"
)

const (
	imgBedFolder        = "narra/generated"
	imgBedFilePattern   = imgBedFolder + `/[0-9a-f]{64}[.](png|jpg|webp|gif)`
	imgBedResponseLimit = 16 << 10
	imgBedTimeout       = 2 * time.Minute
)

// Never return endpoint, response, transport errors, file IDs or credentials to logs.
// Only a definite preflight/rejection is eligible for a new automatic POST.
var (
	errImgBedConfig          = errors.New("invalid ImgBed configuration")
	errImgBedUpload          = errors.New("ImgBed upload did not start or was rejected")
	errImgBedUncertain       = errors.New("ImgBed upload outcome unknown")
	errImgBedInvalidResponse = errors.New("invalid ImgBed upload acknowledgement")
	errImgBedRead            = errors.New("ImgBed verification failed")
	imgBedHost               = regexp.MustCompile(`^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z][A-Za-z0-9-]{0,61}[A-Za-z0-9]$`)
	imgBedFileID             = regexp.MustCompile(`^` + imgBedFilePattern + `$`)
)

func validImgBedOrigin(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.RawPath != "" ||
		(u.Path != "" && u.Path != "/") || strings.ContainsAny(raw, "?#%") {
		return false
	}
	host := u.Hostname()
	if len(host) > 253 || !imgBedHost.MatchString(host) || (u.Host != host && u.Host != host+":443") {
		return false
	}
	lower := "." + strings.ToLower(host)
	for _, suffix := range []string{".localhost", ".local", ".internal", ".lan", ".home.arpa"} {
		if strings.HasSuffix(lower, suffix) {
			return false
		}
	}
	return true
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

func supportedImgBedMIME(mimeType string) bool {
	switch mimeType {
	case "image/png", "image/jpeg", "image/webp", "image/gif":
		return true
	}
	return false
}

func imgBedOriginalMime(data []byte) (string, error) {
	mimeType, err := managedImageMime(data)
	// Retry/reconciliation can run in a new process without the generation
	// validation context. A GIF signature alone is not proof of an animation.
	if err != nil || !supportedImgBedMIME(mimeType) || (mimeType == "image/gif" && verifyAnimatedGIF(data) != nil) {
		return "", errImgBedUpload
	}
	return mimeType, nil
}

// Generate the ID before the write fence so a timed-out request can be
// reconciled by GET. Never use a hash of the contents or a business identifier.
func newImgBedFileID(data []byte) (string, error) {
	// Naming only needs a supported container. Do not decode all frames
	// repeatedly: uploadOriginalFile fully validates before starting the POST.
	mimeType, err := managedImageMime(data)
	if err != nil || !supportedImgBedMIME(mimeType) || (mimeType == "image/gif" && boundedGIFFrameCount(data) < 2) {
		return "", errImgBedUpload
	}
	var id [32]byte
	if _, err := rand.Read(id[:]); err != nil {
		return "", errImgBedUpload
	}
	return fmt.Sprintf("%s/%x.%s", imgBedFolder, id, extensionFromMime(mimeType)), nil
}

func validImgBedFile(fileID, mimeType string) bool {
	return imgBedFileID.MatchString(fileID) &&
		supportedImgBedMIME(mimeType) &&
		strings.HasSuffix(fileID, "."+extensionFromMime(mimeType))
}

type imgBedClient struct{ *http.Client }

func newImgBedClient() imgBedClient {
	// Resolve on each connection and dial the checked public IP, with TLS for
	// the configured hostname. No proxies, redirect, cookie jar or POST replay.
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

func (client imgBedClient) uploadOriginalFile(ctx context.Context, dst imgBedDestination, fileID string, data []byte) (PersistedMedia, error) {
	ctx, cancel := context.WithTimeout(ctx, imgBedTimeout)
	defer cancel()
	if ctx.Err() != nil {
		return PersistedMedia{}, errImgBedUpload
	}
	mimeType, err := imgBedOriginalMime(data)
	if err != nil {
		return PersistedMedia{}, err
	}
	if err := client.postFile(ctx, dst, fileID, mimeType, data); err != nil {
		return PersistedMedia{}, err
	}
	// The download is compared byte-for-byte to this exact validated payload.
	return client.verifyReadback(ctx, dst.origin, fileID, mimeType, data)
}

func (client imgBedClient) postFile(ctx context.Context, dst imgBedDestination, fileID, mimeType string, payload []byte) error {
	if validateImgBedConfig(dst.origin, dst.token) != nil || canonicalImgBedOrigin(dst.origin) != dst.origin {
		return errImgBedConfig
	}
	if !validImgBedFile(fileID, mimeType) || ctx.Err() != nil {
		return errImgBedUpload
	}
	// ImgBed itself handles Telegram document splitting over 16 MiB.
	params := url.Values{
		"uploadChannel": {"telegram"}, "autoRetry": {"false"}, "serverCompress": {"false"},
		"uploadFolder": {imgBedFolder}, "uploadNameType": {"origin"},
		"returnFormat": {"default"}, "expire": {"forever"},
	}
	// Only buffer multipart framing, not a second copy of a potentially 50 MiB image.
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

	// On the standard transport a failure before GotConn cannot have sent an
	// HTTP request (DNS/TCP/TLS failure). Once connected assume a write was
	// possible, even if we never saw an acknowledgement or WroteRequest.
	var connected atomic.Bool
	ctx = httptrace.WithClientTrace(ctx, &httptrace.ClientTrace{
		GotConn: func(httptrace.GotConnInfo) { connected.Store(true) },
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, dst.origin+"/upload?"+params.Encode(), body)
	if err != nil {
		return errImgBedUpload
	}
	req.ContentLength = int64(framing.Len() + len(payload))
	req.Header.Set("Content-Type", form.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+dst.token)
	res, err := client.Do(req)
	if err != nil {
		if _, standard := client.Transport.(*http.Transport); standard && !connected.Load() {
			return errImgBedUpload
		}
		return errImgBedUncertain
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case http.StatusUnauthorized, http.StatusForbidden:
		// ImgBed checks permission and blocked addresses before handling the
		// upload. Even 400 can follow a Telegram send (e.g. file lookup failed).
		return errImgBedUpload
	case http.StatusOK:
	default:
		return errImgBedUncertain
	}
	if res.ContentLength > imgBedResponseLimit || !imgBedIdentityResponse(res) {
		return errImgBedInvalidResponse
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, imgBedResponseLimit+1))
	if err != nil {
		return errImgBedUncertain
	}
	if len(data) > imgBedResponseLimit || !validImgBedAcknowledgement(data, fileID) {
		return errImgBedInvalidResponse
	}
	return nil
}

// Never resolve URLs supplied by ImgBed, including publicUrl or a renamed
// collision. Reject expiring objects and ambiguous duplicate/case-folded keys.
func validImgBedAcknowledgement(data []byte, fileID string) bool {
	var result []json.RawMessage
	if json.Unmarshal(data, &result) != nil || len(result) != 1 {
		return false
	}
	dec := json.NewDecoder(bytes.NewReader(result[0]))
	if start, err := dec.Token(); err != nil || start != json.Delim('{') {
		return false
	}
	found := false
	for dec.More() {
		key, err := dec.Token()
		name, ok := key.(string)
		if err != nil || !ok || strings.EqualFold(name, "expiresAt") {
			return false
		}
		if strings.EqualFold(name, "src") {
			var src string
			if name != "src" || found || dec.Decode(&src) != nil || src != "/file/"+fileID {
				return false
			}
			found = true
		} else {
			var ignored json.RawMessage
			if dec.Decode(&ignored) != nil {
				return false
			}
		}
	}
	return found
}

func imgBedIdentityResponse(res *http.Response) bool {
	enc := res.Header.Values("Content-Encoding")
	return len(res.Header.Values("Content-Range")) == 0 &&
		(len(enc) == 0 || len(enc) == 1 && strings.EqualFold(enc[0], "identity"))
}

// After an ambiguous write, revalidate the saved original before a GET-only
// reconciliation. Never POST or forward credentials.
func (client imgBedClient) verifyOriginal(ctx context.Context, origin, fileID string, data []byte) (PersistedMedia, error) {
	mimeType, err := imgBedOriginalMime(data)
	if err != nil || origin == "" || canonicalImgBedOrigin(origin) != origin || !validImgBedFile(fileID, mimeType) {
		return PersistedMedia{}, errImgBedRead
	}
	return client.verifyReadback(ctx, origin, fileID, mimeType, data)
}

func (client imgBedClient) verifyReadback(ctx context.Context, origin, fileID, mimeType string, data []byte) (PersistedMedia, error) {
	ctx, cancel := context.WithTimeout(ctx, imgBedTimeout)
	defer cancel()
	for attempt := 0; attempt < 3; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return PersistedMedia{}, errImgBedRead
			case <-time.After(time.Duration(attempt) * 350 * time.Millisecond):
			}
		}
		err := client.readFile(ctx, origin, fileID, int64(len(data)), mimeType, func(body io.Reader) error {
			var buf [32 << 10]byte
			for expected := data; len(expected) > 0; {
				n, err := io.ReadFull(body, buf[:min(len(expected), len(buf))])
				if err != nil || !bytes.Equal(buf[:n], expected[:n]) {
					return errImgBedRead
				}
				expected = expected[n:]
			}
			return nil
		})
		if err == nil {
			return PersistedMedia{URL: origin + "/file/" + fileID, MediaStorage: MediaStorageImgBed, StorageKey: fileID}, nil
		}
		if err == errImgBedInvalidResponse {
			return PersistedMedia{}, err
		}
	}
	return PersistedMedia{}, errImgBedRead
}

// An existing managed alias remains bound to its recorded origin, byte
// length, MIME and SHA-256. It never uses any current write credentials.
func (client imgBedClient) readVerifiedOriginal(ctx context.Context, origin, fileID string, length int64, mimeType, digest string) ([]byte, error) {
	if !imagePublicTokenPattern.MatchString(digest) {
		return nil, errImgBedRead
	}
	var data []byte
	err := client.readFile(ctx, origin, fileID, length, mimeType, func(body io.Reader) error {
		data = make([]byte, length)
		if _, err := io.ReadFull(body, data); err != nil {
			return errImgBedRead
		}
		sum := sha256.Sum256(data)
		actual, err := imgBedOriginalMime(data)
		if err != nil || actual != mimeType || hex.EncodeToString(sum[:]) != digest {
			return errImgBedRead
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return data, nil
}

func (client imgBedClient) readFile(ctx context.Context, origin, fileID string, length int64, mimeType string, consume func(io.Reader) error) error {
	if ctx.Err() != nil || length < 1 || length > ImageMaxBytes || origin == "" ||
		canonicalImgBedOrigin(origin) != origin || !validImgBedFile(fileID, mimeType) {
		return errImgBedRead
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, origin+"/file/"+fileID, nil)
	if err != nil {
		return errImgBedRead
	}
	req.Header.Set("Accept-Encoding", "identity")
	req.Header.Set("Cache-Control", "no-cache")
	res, err := client.Do(req)
	if err != nil {
		return errImgBedRead
	}
	defer res.Body.Close()
	actual, _, err := mime.ParseMediaType(res.Header.Get("Content-Type"))
	if res.StatusCode != http.StatusOK || err != nil || actual != mimeType || len(res.Header.Values("Content-Type")) != 1 ||
		(res.ContentLength >= 0 && res.ContentLength != length) || !imgBedIdentityResponse(res) {
		return errImgBedRead
	}
	// CloudFlare-ImgBed marks expiring originals with an exp-* ETag. This
	// also catches a server-enforced expiry when we lost the initial POST ACK.
	for _, tag := range res.Header.Values("ETag") {
		if strings.HasPrefix(strings.TrimPrefix(strings.TrimSpace(tag), "W/"), `"exp-`) {
			return errImgBedInvalidResponse
		}
	}
	if consume(res.Body) != nil {
		return errImgBedRead
	}
	var extra [1]byte
	if _, err := io.ReadFull(res.Body, extra[:]); err != io.EOF || ctx.Err() != nil {
		return errImgBedRead
	}
	return nil
}
