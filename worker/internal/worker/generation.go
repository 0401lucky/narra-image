package worker

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"slices"
	"strconv"
	"strings"
)

type ProviderConfig struct {
	APIKey              string
	BaseURL             string
	ChannelID           string
	Model               string
	Models              []string
	GIFModels           []string
	AllowPrivateNetwork bool
}

func (provider ProviderConfig) httpClient() *http.Client {
	if provider.AllowPrivateNetwork {
		return http.DefaultClient
	}
	return newReferenceImageHTTPClient()
}

type GeneratedImage struct {
	ID           string
	Height       *int
	URL          string
	Width        *int
	MediaStorage MediaStorage
	StorageKey   string
	MediaAssetID string
	ImgBedRetry  *imgBedFallback
}

type imagePayload struct {
	Data []map[string]any `json:"data"`
}

const providerResponseMaxBytes = 128 * 1024 * 1024
const providerErrorBodyMaxBytes = 8 * 1024
const generationErrorMessageMaxBytes = 2 * 1024

func validateGIFJob(job GenerationJob, provider ProviderConfig) error {
	if delay := job.GIFFrameDurationMs; delay.Valid && (delay.Int32 < 50 || delay.Int32 > 1000 || delay.Int32%10 != 0) {
		return ContractFailure{Code: errorProviderRequestInvalid, Message: "GIF 每帧时长无效"}
	}
	if job.ContractVersion < 1 || job.Count != 1 || !isImageGeneration(job) ||
		job.ProviderMode != "BUILT_IN" || !job.ProviderChannelID.Valid || provider.ChannelID == "" ||
		job.ProviderChannelID.String != provider.ChannelID || !job.GIFFrameCount.Valid ||
		job.GIFFrameCount.Int32 < 2 || job.GIFFrameCount.Int32 > 24 || job.OutputCompression.Valid {
		return ContractFailure{Code: errorProviderRequestInvalid, Message: "GIF 任务缺少有效的渠道、帧数或单张配置"}
	}
	if !slices.Contains(provider.GIFModels, job.Model) {
		return ContractFailure{Code: errorModelNotSupported, Message: "所选渠道的模型未启用 GIF"}
	}
	return nil
}

func generateImages(ctx context.Context, storage *Storage, job GenerationJob, provider ProviderConfig) ([]GeneratedImage, error) {
	if job.Count < 1 || job.Count > ImageMaxOutputCount {
		return nil, ContractFailure{Code: errorProviderRequestInvalid, Message: "图片生成数量必须为 1 到 4 张"}
	}
	if strings.TrimSpace(job.Model) == "" {
		job.Model = provider.Model
	}
	if job.OutputFormat == "gif" {
		if err := validateGIFJob(job, provider); err != nil {
			return nil, err
		}
	}

	sourceImages := []SourceImage{}
	var err error
	if job.GenerationType == "IMAGE_TO_IMAGE" {
		sourceImages, err = storage.loadImageSources(ctx, job.SourceImageURLs)
		if err != nil {
			return nil, err
		}
		if len(sourceImages) == 0 {
			return nil, errors.New("请先上传参考图")
		}
	}

	var payload imagePayload
	// GIF uses the non-streaming Images protocol even for an alias which
	// normally routes to Responses. Do not probe or resend another endpoint.
	if generationOperation(job) == "responses" {
		payload, err = generateWithResponsesImageTool(ctx, job, provider, sourceImages)
	} else if job.GenerationType == "IMAGE_TO_IMAGE" {
		payload, err = generateWithImageEdit(ctx, job, provider, sourceImages)
	} else {
		payload, err = generateWithImageGeneration(ctx, job, provider)
	}
	if err != nil {
		// The shared HTTP client does not follow POST redirects. A redirect
		// alone is not evidence that the original GIF request was rejected.
		var failure ProviderHTTPError
		if job.OutputFormat == "gif" && errors.As(err, &failure) &&
			failure.StatusCode >= 300 && failure.StatusCode < 400 && !failure.NotSubmitted {
			return nil, ContractFailure{Code: errorHandoffUnknown, Message: "GIF 渠道返回重定向，提交结果未知", HandoffUnknown: true}
		}
		return nil, err
	}
	if len(payload.Data) == 0 {
		return nil, ResultPersistError{Cause: errors.New("渠道没有返回图片结果")}
	}
	if job.OutputFormat == "gif" && len(payload.Data) > 1 {
		return persistGIFBatch(ctx, storage, job, payload.Data, provider)
	}
	if len(payload.Data) > job.Count {
		return nil, ResultPersistError{Cause: errors.New("渠道返回的图片数量超过本次请求的上限")}
	}

	records := make([]GeneratedImage, 0, len(payload.Data))
	for index, item := range payload.Data {
		imageID := cuidLikeID()
		record, err := normalizeGeneratedImage(imageOutputContext(ctx, index, imageID), storage, job, item, provider)
		if err != nil {
			return nil, err
		}
		record.ID = imageID
		records = append(records, record)
	}
	return records, nil
}

func generateWithImageGeneration(ctx context.Context, job GenerationJob, provider ProviderConfig) (imagePayload, error) {
	body := map[string]any{
		"model":  job.Model,
		"n":      job.Count,
		"prompt": job.Prompt,
		"size":   job.Size,
	}
	addOutputOptions(body, job)
	if job.Moderation != "" && job.Moderation != "auto" {
		body["moderation"] = job.Moderation
	}
	if job.NegativePrompt.Valid && strings.TrimSpace(job.NegativePrompt.String) != "" {
		body["negative_prompt"] = job.NegativePrompt.String
	}
	if job.Seed.Valid {
		body["seed"] = job.Seed.Int32
	}

	responseBody, err := postJSON(
		ctx,
		endpoint(provider.BaseURL, "/images/generations"),
		provider,
		body,
		idempotencyHeaders(job.ID, "images-generations"),
	)
	if err != nil {
		return imagePayload{}, err
	}
	payload, err := parseImagePayload(responseBody)
	if err != nil {
		return imagePayload{}, ResultPersistError{Cause: err}
	}
	return payload, nil
}

func generateWithImageEdit(ctx context.Context, job GenerationJob, provider ProviderConfig, sourceImages []SourceImage) (imagePayload, error) {
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)

	editCount := job.Count
	if editCount < 1 {
		editCount = 1
	}
	fields := map[string]string{
		"model":  job.Model,
		"n":      strconv.Itoa(editCount),
		"prompt": job.Prompt,
		"size":   job.Size,
	}
	if job.Quality != "" && job.Quality != "auto" {
		fields["quality"] = job.Quality
	}
	if job.OutputFormat != "" && job.OutputFormat != "png" {
		fields["output_format"] = job.OutputFormat
		if job.OutputFormat == "gif" {
			fields["frame_count"] = strconv.Itoa(int(job.GIFFrameCount.Int32))
			if job.GIFFrameDurationMs.Valid {
				fields["frame_duration_ms"] = strconv.Itoa(int(job.GIFFrameDurationMs.Int32))
			}
			fields["stream"] = "false"
		} else if job.OutputCompression.Valid {
			fields["output_compression"] = strconv.Itoa(int(job.OutputCompression.Int32))
		}
	}
	for key, value := range fields {
		if err := writer.WriteField(key, value); err != nil {
			return imagePayload{}, err
		}
	}

	for index, image := range sourceImages {
		part, err := createImageFormFile(writer, "image", image, index)
		if err != nil {
			return imagePayload{}, err
		}
		if _, err := part.Write(image.Data); err != nil {
			return imagePayload{}, err
		}
	}
	if err := writer.Close(); err != nil {
		return imagePayload{}, err
	}

	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint(provider.BaseURL, "/images/edits"), &body)
	if err != nil {
		return imagePayload{}, err
	}
	request.Header.Set("Authorization", "Bearer "+provider.APIKey)
	request.Header.Set("Content-Type", writer.FormDataContentType())
	request.Header.Set("Idempotency-Key", idempotencyKey(job.ID, "images-edits"))

	responseBody, err := doRequestWithClient(request, provider.httpClient())
	if err != nil {
		return imagePayload{}, err
	}
	payload, err := parseImagePayload(responseBody)
	if err != nil {
		return imagePayload{}, ResultPersistError{Cause: err}
	}
	return payload, nil
}

func generateWithResponsesImageTool(ctx context.Context, job GenerationJob, provider ProviderConfig, sourceImages []SourceImage) (imagePayload, error) {
	count := job.Count
	if count < 1 {
		count = 1
	}

	results := make([]map[string]any, 0, count)
	for index := range count {
		requestBody := buildResponsesRequest(job, provider.BaseURL, sourceImages, shouldUseAnyrouterResponsesCompat(provider.BaseURL))
		items, err := createResponsesImageGeneration(
			ctx,
			provider,
			requestBody,
			responsesRequestID(job.ID, index),
		)
		if err != nil {
			return imagePayload{}, err
		}
		if len(items) != 1 {
			return imagePayload{}, ResultPersistError{Cause: errors.New("渠道单次图片工具调用必须返回一张图片")}
		}
		for _, item := range items {
			results = append(results, map[string]any{"b64_json": item})
		}
	}

	return imagePayload{Data: results}, nil
}

func buildResponsesRequest(job GenerationJob, providerBaseURL string, sourceImages []SourceImage, useAnyrouterCompat bool) map[string]any {
	tool := map[string]any{
		"type": "image_generation",
	}
	addOutputOptions(tool, job)
	if job.Moderation != "" && job.Moderation != "auto" {
		tool["moderation"] = job.Moderation
	}
	if useAnyrouterCompat {
		tool["output_format"] = outputFormat(job)
	}
	if job.Size != "" && job.Size != "auto" {
		tool["size"] = job.Size
	}

	request := map[string]any{
		"input": buildResponsesInput(job.Prompt, sourceImages, useAnyrouterCompat),
		"model": job.Model,
		"tools": []any{tool},
	}
	if useAnyrouterCompat {
		request["stream"] = true
	}
	return request
}

func buildResponsesInput(prompt string, sourceImages []SourceImage, useAnyrouterCompat bool) any {
	if useAnyrouterCompat {
		if len(sourceImages) == 0 {
			return []any{
				map[string]any{
					"content": "你是一个图片生成助手。用户要求你生成图片时，你必须调用 image_generation 工具来生成图片，不要用文字描述图片内容。直接生成图片，不要多说任何话。",
					"role":    "system",
				},
				map[string]any{
					"content": "请生成以下描述的图片：" + prompt,
					"role":    "user",
				},
			}
		}
		content := make([]any, 0, len(sourceImages)+1)
		for _, image := range sourceImages {
			content = append(content, map[string]any{
				"image_url": imageDataURL(image),
				"type":      "input_image",
			})
		}
		content = append(content, map[string]any{
			"text": "请根据以下要求，对我提供的参考图片进行编辑修改，直接生成修改后的新图片。要求：" + prompt,
			"type": "input_text",
		})
		return []any{map[string]any{"content": content, "role": "user"}}
	}

	if len(sourceImages) == 0 {
		return prompt
	}

	content := make([]any, 0, len(sourceImages)+1)
	content = append(content, map[string]any{
		"text": prompt,
		"type": "input_text",
	})
	for _, image := range sourceImages {
		content = append(content, map[string]any{
			"image_url": imageDataURL(image),
			"type":      "input_image",
		})
	}
	return []any{map[string]any{"content": content, "role": "user"}}
}

func createResponsesImageGeneration(ctx context.Context, provider ProviderConfig, requestBody map[string]any, requestID string) ([]string, error) {
	headers := map[string]string{"Idempotency-Key": requestID}
	if shouldUseAnyrouterResponsesCompat(provider.BaseURL) {
		headers["chatgpt-account-id"] = ""
		headers["originator"] = "codex_cli_rs"
		headers["session_id"] = "narra-image-worker"
		headers["version"] = "0.122.0"
		headers["accept"] = "text/event-stream"
	}

	body, err := postJSON(ctx, endpoint(provider.BaseURL, "/responses"), provider, requestBody, headers)
	if err != nil {
		var httpFailure ProviderHTTPError
		if !errors.As(err, &httpFailure) ||
			httpFailure.StatusCode != http.StatusBadRequest ||
			!strings.Contains(strings.ToLower(httpFailure.Summary), "must be stream request") {
			return nil, err
		}
		requestBody["stream"] = true
		streamHeaders := map[string]string{}
		for key, value := range headers {
			streamHeaders[key] = value
		}
		streamHeaders["Idempotency-Key"] = requestID + ":stream"
		body, err = postJSON(ctx, endpoint(provider.BaseURL, "/responses"), provider, requestBody, streamHeaders)
		if err != nil {
			return nil, err
		}
	}

	if stream, ok := requestBody["stream"].(bool); ok && stream {
		return collectResponsesStreamResults(body), nil
	}

	var payload any
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, ResultPersistError{Cause: err}
	}
	return collectImageResults(payload), nil
}

func responsesRequestID(jobID string, index int) string {
	if index <= 0 {
		return idempotencyKey(jobID, "responses")
	}
	return idempotencyKey(jobID, fmt.Sprintf("responses:%d", index+1))
}

func idempotencyHeaders(jobID string, operation string) map[string]string {
	return map[string]string{"Idempotency-Key": idempotencyKey(jobID, operation)}
}

func idempotencyKey(jobID string, operation string) string {
	return "narra-image:" + jobID + ":" + operation
}

func decodeGeneratedBase64(encoded string) ([]byte, error) {
	if len(encoded) > base64.StdEncoding.EncodedLen(int(ImageMaxBytes)) {
		return nil, errors.New("生成图片超过 50MiB，无法保存")
	}
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return nil, errors.New("渠道图片编码无效")
	}
	if len(data) == 0 || int64(len(data)) > ImageMaxBytes {
		return nil, errors.New("生成图片为空或超过 50MiB，无法保存")
	}
	return data, nil
}

func normalizeGeneratedImage(ctx context.Context, storage *Storage, job GenerationJob, item map[string]any, provider ProviderConfig) (GeneratedImage, error) {
	if job.OutputFormat == "gif" {
		image, err := readGIFOutput(ctx, storage, item, provider)
		if err != nil {
			return GeneratedImage{}, err
		}
		if image.MimeType != "image/gif" {
			return GeneratedImage{}, invalidGIFResult()
		}
		return persistGIFOutput(ctx, storage, job.UserID, image)
	}
	if b64JSON, ok := pickString(item, "b64_json"); ok {
		data, err := decodeGeneratedBase64(b64JSON)
		if err != nil {
			return GeneratedImage{}, ResultPersistError{Cause: err}
		}
		dimensions := extractDimensionsFromMetadata(item)
		if dimensions == nil {
			dimensions = readImageDimensions(data)
		}
		persisted, err := storage.PersistImage(ctx, job.UserID, data, outputFormat(job), mimeTypeFromOutputFormat(job))
		if err != nil {
			return GeneratedImage{}, ResultPersistError{Cause: err}
		}
		return generatedImageRecord(persisted, dimensions), nil
	}

	if rawURL, ok := pickString(item, "url"); ok {
		dimensions := extractDimensionsFromMetadata(item)
		persisted, err := storage.PersistImageFromURL(
			ctx,
			job.UserID,
			rawURL,
			providerHTTPClient(job.ProviderMode != "CUSTOM"),
		)
		if err != nil {
			return GeneratedImage{}, ResultPersistError{Cause: err}
		}
		if dimensions == nil {
			dimensions = readImageDimensions(persisted.Data)
		}
		return generatedImageRecord(PersistedMedia{
			URL:          persisted.URL,
			MediaStorage: persisted.MediaStorage,
			StorageKey:   persisted.StorageKey,
			MediaAssetID: persisted.MediaAssetID,
			ImgBedRetry:  persisted.ImgBedRetry,
		}, dimensions), nil
	}

	return GeneratedImage{}, ResultPersistError{Cause: errors.New("返回结果里没有可用图片")}
}

func invalidGIFResult() ContractFailure {
	// Only a fully received, unusable output is terminal. Transport failures,
	// ambiguous response envelopes and storage failures retain UNKNOWN semantics.
	return ContractFailure{
		Code: errorGIFResultInvalid, Message: errInvalidAnimatedGIF.Error(), ResolvedAfterSubmit: true,
	}
}

// A single billed animation request can include multiple animations and
// companion stills. Verify the batch before writing any files: static-only
// responses must remain refundable, without creating unbound media.
func persistGIFBatch(ctx context.Context, storage *Storage, job GenerationJob, items []map[string]any, provider ProviderConfig) ([]GeneratedImage, error) {
	if len(items) > ImageMaxOutputCount {
		return nil, ResultPersistError{Cause: errors.New("渠道返回的 GIF 结果超过单批图片上限")}
	}
	outputs := make([]SourceImage, 0, len(items))
	hasAnimation := false
	for _, item := range items {
		image, err := readGIFOutput(ctx, storage, item, provider)
		if err != nil {
			var invalid ContractFailure
			if errors.As(err, &invalid) && invalid.Code == errorGIFResultInvalid {
				continue
			}
			return nil, err
		}
		hasAnimation = hasAnimation || image.MimeType == "image/gif"
		outputs = append(outputs, image)
	}
	if !hasAnimation {
		return nil, invalidGIFResult()
	}

	// Completion assigns a shared timestamp. History breaks ties by image ID.
	ids := make([]string, len(outputs))
	for i := range ids {
		ids[i] = cuidLikeID()
	}
	slices.Sort(ids)
	records := make([]GeneratedImage, 0, len(outputs))
	for i, image := range outputs {
		var outCtx context.Context
		if i == 0 {
			outCtx = imageOutputContext(ctx, 0, ids[i])
		} else {
			outCtx = gifCompanionContext(ctx, job.ID, ids[i])
		}
		record, err := persistGIFOutput(outCtx, storage, job.UserID, image)
		if err != nil {
			return nil, err
		}
		record.ID = ids[i]
		records = append(records, record)
	}
	return records, nil
}

func readGIFOutput(ctx context.Context, storage *Storage, item map[string]any, provider ProviderConfig) (SourceImage, error) {
	var data []byte
	if encoded, ok := pickString(item, "b64_json"); ok {
		var err error
		data, err = decodeGeneratedBase64(encoded)
		if err != nil {
			return SourceImage{}, invalidGIFResult()
		}
	} else if rawURL, ok := pickString(item, "url"); ok {
		client, err := gifResultClient(rawURL, provider)
		if err != nil {
			return SourceImage{}, ResultPersistError{Cause: err}
		}
		image, err := storage.loadGeneratedImageURL(ctx, rawURL, client)
		if errors.Is(err, errInvalidImageContent) || errors.Is(err, errMismatchedImageMIME) {
			return SourceImage{}, invalidGIFResult()
		}
		if err != nil {
			// Never echo a signed result URL or the provider's query parameters.
			return SourceImage{}, ResultPersistError{Cause: errors.New("GIF 原图读取失败")}
		}
		data = image.Data
	} else {
		return SourceImage{}, ResultPersistError{Cause: errors.New("返回结果里没有可用图片")}
	}
	mimeType, err := imgBedOriginalMime(data)
	if err != nil || readImageDimensions(data) == nil {
		return SourceImage{}, invalidGIFResult()
	}
	return SourceImage{Data: data, MimeType: mimeType}, nil
}

func persistGIFOutput(ctx context.Context, storage *Storage, ownerID string, image SourceImage) (GeneratedImage, error) {
	persisted, err := storage.PersistImage(ctx, ownerID, image.Data, extensionFromMime(image.MimeType), image.MimeType)
	if err != nil {
		return GeneratedImage{}, ResultPersistError{Cause: err}
	}
	return generatedImageRecord(persisted, readImageDimensions(image.Data)), nil
}

func gifResultClient(rawURL string, provider ProviderConfig) (*http.Client, error) {
	parsed, err := url.Parse(rawURL)
	if err != nil || parsed.User != nil || parsed.Hostname() == "" ||
		(parsed.Scheme != "https" && parsed.Scheme != "http") {
		return nil, errors.New("GIF 原图地址无效")
	}
	// A configured internal channel may serve results on its own origin, not
	// delegate private-network access to a returned URL or redirect. Other
	// origins must use the normal public-only, DNS-checked image transport.
	base, err := url.Parse(provider.BaseURL)
	if err == nil && provider.AllowPrivateNetwork && parsed.Scheme == base.Scheme && strings.EqualFold(parsed.Host, base.Host) {
		client := *http.DefaultClient
		client.CheckRedirect = func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }
		return &client, nil
	}
	return newReferenceImageHTTPClient(), nil
}

func generatedImageRecord(persisted PersistedMedia, dimensions *ImageDimensions) GeneratedImage {
	record := GeneratedImage{
		URL:          persisted.URL,
		MediaStorage: persisted.MediaStorage,
		StorageKey:   persisted.StorageKey,
		MediaAssetID: persisted.MediaAssetID,
		ImgBedRetry:  persisted.ImgBedRetry,
	}
	if dimensions == nil {
		return record
	}
	record.Height = &dimensions.Height
	record.Width = &dimensions.Width
	return record
}

func addOutputOptions(target map[string]any, job GenerationJob) {
	if job.OutputFormat != "" && job.OutputFormat != "png" {
		target["output_format"] = job.OutputFormat
		if job.OutputFormat == "gif" {
			target["frame_count"] = job.GIFFrameCount.Int32
			if job.GIFFrameDurationMs.Valid {
				target["frame_duration_ms"] = job.GIFFrameDurationMs.Int32
			}
			target["stream"] = false
		} else if job.OutputCompression.Valid {
			target["output_compression"] = job.OutputCompression.Int32
		}
	}
	if job.Quality != "" && job.Quality != "auto" {
		target["quality"] = job.Quality
	}
}

func parseImagePayload(body []byte) (imagePayload, error) {
	var payload imagePayload
	if err := json.Unmarshal(body, &payload); err != nil {
		return imagePayload{}, err
	}
	return payload, nil
}

func postJSON(ctx context.Context, rawURL string, provider ProviderConfig, payload map[string]any, headers map[string]string) ([]byte, error) {
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, rawURL, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	request.Header.Set("Authorization", "Bearer "+provider.APIKey)
	request.Header.Set("Content-Type", "application/json")
	for key, value := range headers {
		request.Header.Set(key, value)
	}
	return doRequestWithClient(request, provider.httpClient())
}

func doRequest(request *http.Request) ([]byte, error) {
	return doRequestWithClient(request, http.DefaultClient)
}

func doRequestWithClient(request *http.Request, client *http.Client) ([]byte, error) {
	if request.Method != http.MethodGet && request.Method != http.MethodHead {
		// mutation 请求不能依赖 net/http 的透明重放或自动重定向；否则应用层
		// 无法证明连接错误发生前是否已经把请求写给某个上游 hop。
		request.GetBody = nil
		baseClient := client
		if baseClient == nil {
			baseClient = http.DefaultClient
		}
		clonedClient := *baseClient
		clonedClient.CheckRedirect = func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		}
		client = &clonedClient
	}
	if err := markProviderSubmitting(request.Context()); err != nil {
		return nil, err
	}
	response, err := client.Do(request)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()

	if response.StatusCode < 200 || response.StatusCode >= 300 {
		body, truncated, err := readBodyWithLimit(response.Body, providerErrorBodyMaxBytes)
		if err != nil {
			return nil, err
		}
		summary := strings.TrimSpace(string(body))
		if truncated {
			summary += "…（错误响应已截断）"
		}
		return nil, ProviderHTTPError{
			NotSubmitted: response.StatusCode == http.StatusTooManyRequests ||
				providerExplicitlyRejected(response.Header),
			StatusCode: response.StatusCode,
			Summary:    summary,
		}
	}
	if err := markProviderSubmitted(
		request.Context(),
		providerRequestIDFromHeader(response.Header),
	); err != nil {
		return nil, err
	}

	if response.ContentLength > providerResponseMaxBytes {
		return nil, errors.New("渠道响应过大")
	}
	body, truncated, err := readBodyWithLimit(response.Body, providerResponseMaxBytes)
	if err != nil {
		return nil, err
	}
	if truncated {
		return nil, errors.New("渠道响应过大")
	}
	return body, nil
}

func readBodyWithLimit(body io.Reader, limit int64) ([]byte, bool, error) {
	data, err := io.ReadAll(io.LimitReader(body, limit+1))
	if err != nil {
		return nil, false, err
	}
	if int64(len(data)) > limit {
		return data[:limit], true, nil
	}
	return data, false, nil
}

func truncateGenerationErrorMessage(message string) string {
	validMessage := strings.ToValidUTF8(message, "�")
	if len(validMessage) <= generationErrorMessageMaxBytes {
		return validMessage
	}
	cutoff := generationErrorMessageMaxBytes
	for cutoff > 0 && validMessage[cutoff]&0xc0 == 0x80 {
		cutoff--
	}
	return validMessage[:cutoff] + "…（错误信息已截断）"
}

func collectResponsesStreamResults(body []byte) []string {
	results := []string{}
	seen := map[string]bool{}
	scanner := bufio.NewScanner(bytes.NewReader(body))
	scanner.Buffer(make([]byte, 1024), 64*1024*1024)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		payload := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if payload == "" || payload == "[DONE]" {
			continue
		}
		var value any
		if err := json.Unmarshal([]byte(payload), &value); err != nil {
			continue
		}
		for _, result := range collectImageResults(value) {
			if !seen[result] {
				seen[result] = true
				results = append(results, result)
			}
		}
	}
	return results
}

func collectImageResults(value any) []string {
	results := []string{}
	var visit func(any)
	visit = func(current any) {
		switch typed := current.(type) {
		case []any:
			for _, item := range typed {
				visit(item)
			}
		case map[string]any:
			if result, ok := typed["result"].(string); ok && looksLikeImageBase64Result(result) {
				results = append(results, result)
			}
			for _, item := range typed {
				visit(item)
			}
		}
	}
	visit(value)
	return results
}

func extractDimensionsFromMetadata(item map[string]any) *ImageDimensions {
	if size, ok := pickString(item, "size"); ok {
		if dimensions := parseSizeString(size); dimensions != nil {
			return dimensions
		}
	}
	width, widthOK := pickNumber(item, "width", "actual_width", "actualWidth")
	height, heightOK := pickNumber(item, "height", "actual_height", "actualHeight")
	if widthOK && heightOK && width > 0 && height > 0 {
		return &ImageDimensions{Height: height, Width: width}
	}
	return nil
}

func parseSizeString(value string) *ImageDimensions {
	parts := strings.FieldsFunc(strings.TrimSpace(value), func(r rune) bool {
		return r == 'x' || r == 'X' || r == '×'
	})
	if len(parts) != 2 {
		return nil
	}
	width, errWidth := strconv.Atoi(strings.TrimSpace(parts[0]))
	height, errHeight := strconv.Atoi(strings.TrimSpace(parts[1]))
	if errWidth != nil || errHeight != nil || width <= 0 || height <= 0 {
		return nil
	}
	return &ImageDimensions{Height: height, Width: width}
}

func pickString(item map[string]any, key string) (string, bool) {
	value, ok := item[key].(string)
	return value, ok && value != ""
}

func pickNumber(item map[string]any, keys ...string) (int, bool) {
	for _, key := range keys {
		switch value := item[key].(type) {
		case float64:
			return int(value), value > 0
		case int:
			return value, value > 0
		}
	}
	return 0, false
}

func endpoint(baseURL string, suffix string) string {
	return strings.TrimRight(baseURL, "/") + suffix
}

func outputFormat(job GenerationJob) string {
	if job.OutputFormat == "" {
		return "png"
	}
	return job.OutputFormat
}

func mimeTypeFromOutputFormat(job GenerationJob) string {
	switch outputFormat(job) {
	case "jpeg", "jpg":
		return "image/jpeg"
	case "webp":
		return "image/webp"
	case "gif":
		return "image/gif"
	default:
		return "image/png"
	}
}

func imageDataURL(image SourceImage) string {
	mimeType := imageMimeType(image.MimeType, image.Data)
	return fmt.Sprintf("data:%s;base64,%s", mimeType, base64.StdEncoding.EncodeToString(image.Data))
}

func createImageFormFile(writer *multipart.Writer, fieldName string, image SourceImage, index int) (io.Writer, error) {
	fileName := strings.TrimSpace(image.FileName)
	if fileName == "" {
		fileName = fmt.Sprintf("source-%d.%s", index+1, extensionFromMime(imageMimeType(image.MimeType, image.Data)))
	}

	header := make(textproto.MIMEHeader)
	header.Set("Content-Disposition", mime.FormatMediaType("form-data", map[string]string{
		"name":     fieldName,
		"filename": fileName,
	}))
	header.Set("Content-Type", imageMimeType(image.MimeType, image.Data))
	return writer.CreatePart(header)
}

func supportsResponsesImageGeneration(modelID string) bool {
	return supportsResponsesModelID(modelID)
}

func shouldUseAnyrouterResponsesCompat(baseURL string) bool {
	lower := strings.ToLower(baseURL)
	return strings.Contains(lower, "anyrouter")
}

func looksLikeImageBase64Result(value string) bool {
	return len(value) > 1000 ||
		strings.HasPrefix(value, "iVBOR") ||
		strings.HasPrefix(value, "/9j/") ||
		strings.HasPrefix(value, "UklGR") ||
		strings.HasPrefix(value, "R0lG")
}
