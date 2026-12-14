package worker

import (
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	AppURL                         string
	AuthSecret                     string
	GatewayPollInterval            time.Duration
	GatewaySignatureSkew           time.Duration
	GatewayWaitTimeout             time.Duration
	BuiltInProviderAPIKey          string
	BuiltInProviderBaseURL         string
	BuiltInProviderModel           string
	BuiltInProviderName            string
	BuiltInProviderCreditCost      int
	CanvasEnabled                  bool
	CanvasAssetGCInterval          time.Duration
	CanvasAssetGCBatchSize         int
	Concurrency                    int
	ContractsV1Enabled             bool
	DatabaseURL                    string
	EnableDatabaseImageStorage     bool
	EnableLocalImageFallback       bool
	HTTPAddr                       string
	ImageStorageManagedEnabled     bool
	ImageStorageBackend            string
	ImageStoragePath               string
	ImageStorageVolumeID           string
	imgBedEnvInvalid               bool
	ImgBedArchiveEnabled           bool
	ImgBedDirectEnabled            bool
	ImgBedBaseURL                  string
	ImgBedUploadToken              string `json:"-"`
	JobTimeout                     time.Duration
	LogLevel                       slog.Level
	MaxAttempts                    int
	MaxActivePerUser               int
	MetricsToken                   string
	MetricsWindow                  time.Duration
	NodeEnv                        string
	PollInterval                   time.Duration
	PromptSyncEnabled              bool
	PromptSyncInterval             time.Duration
	RetryBaseDelay                 time.Duration
	RuntimeMode                    RuntimeMode
	ShutdownGrace                  time.Duration
	ShutdownHardTimeout            time.Duration
	VideoPollInterval              time.Duration
	BuiltInProviderVideoCreditCost int
	BuiltInProviderVideoModel      string
	S3AccessKeyID                  string
	S3Bucket                       string
	S3Endpoint                     string
	S3PublicBaseURL                string
	S3Region                       string
	S3SecretAccessKey              string
	WorkerID                       string
}

func LoadConfig() (Config, error) {
	databaseURL, err := LoadDatabaseURL()
	if err != nil {
		return Config{}, err
	}
	authSecret := strings.TrimSpace(os.Getenv("AUTH_SECRET"))
	if len(authSecret) < 10 {
		return Config{}, errors.New("AUTH_SECRET 不能为空，且至少 10 位")
	}
	if isPublicAuthSecret(authSecret) {
		return Config{}, errors.New("AUTH_SECRET 不能使用公开占位值")
	}
	if strings.EqualFold(strings.TrimSpace(os.Getenv("NODE_ENV")), "production") && len(authSecret) < 32 {
		return Config{}, errors.New("生产环境 AUTH_SECRET 至少需要 32 位")
	}

	runtimeMode, err := loadRuntimeMode(os.Getenv("WORKER_RUNTIME_MODE"))
	if err != nil {
		return Config{}, err
	}
	logLevel, err := ParseLogLevel(os.Getenv("LOG_LEVEL"))
	if err != nil {
		return Config{}, err
	}
	metricsToken := strings.TrimSpace(os.Getenv("WORKER_METRICS_TOKEN"))
	if metricsToken != "" && len(metricsToken) < 16 {
		return Config{}, errors.New("WORKER_METRICS_TOKEN 设置后至少需要 16 位")
	}
	hardTimeoutSeconds, err := getenvBoundedInt("WORKER_SHUTDOWN_HARD_TIMEOUT_SECONDS", 10, 1, 300)
	if err != nil {
		return Config{}, err
	}
	canvasEnabled, err := getenvStrictBool("CANVAS_ENABLED", false)
	if err != nil {
		return Config{}, err
	}
	databaseImageStorage, err := getenvStrictBool("ENABLE_DATABASE_IMAGE_STORAGE", false)
	if err != nil {
		return Config{}, err
	}
	canvasGCIntervalSeconds, err := getenvBoundedInt("CANVAS_ASSET_GC_INTERVAL_SECONDS", 60, 60, 2147483647)
	if err != nil {
		return Config{}, err
	}
	canvasGCBatchSize, err := getenvBoundedInt("CANVAS_ASSET_GC_BATCH_SIZE", 20, 1, 100)
	if err != nil {
		return Config{}, err
	}
	imageManaged, err := getenvStrictBool("IMAGE_STORAGE_MANAGED_ENABLED", false)
	if err != nil {
		return Config{}, err
	}
	jobTimeoutSeconds, err := getenvBoundedInt("WORKER_JOB_TIMEOUT_SECONDS", 900, 1, 86400)
	if err != nil {
		return Config{}, err
	}
	imageConfig := Config{
		AppURL:                     getenv("APP_URL", "http://localhost:3000"),
		ImageStorageManagedEnabled: imageManaged,
		ImageStorageBackend:        strings.TrimSpace(getenv("IMAGE_STORAGE_BACKEND", "s3")),
		ImageStoragePath:           strings.TrimSpace(getenv("IMAGE_STORAGE_PATH", "/data/images")),
		ImageStorageVolumeID:       strings.TrimSpace(os.Getenv("IMAGE_STORAGE_VOLUME_ID")),
		JobTimeout:                 time.Duration(jobTimeoutSeconds) * time.Second,
		NodeEnv:                    strings.TrimSpace(os.Getenv("NODE_ENV")),
	}
	if err := ValidateImageStorageConfig(imageConfig); err != nil {
		return Config{}, err
	}
	if err := validateManagedImagePublicURL(imageConfig); err != nil {
		return Config{}, err
	}
	// Defer fallback errors until the database confirms the admin form was
	// never saved. Stale environment settings must not prevent worker startup.
	archiveEnabled, archiveErr := getenvStrictBool("IMGBED_ARCHIVE_ENABLED", false)
	direct, directErr := getenvStrictBool("IMGBED_DIRECT_ENABLED", false)
	if directErr != nil || (direct && (archiveEnabled || archiveErr != nil || !imageManaged)) {
		return Config{}, errors.New("图床直传需要开启受管理存储且关闭加密归档环境开关")
	}
	archiveInvalid := archiveErr != nil
	var archiveBaseURL, archiveToken string
	if archiveEnabled || direct {
		archiveBaseURL = os.Getenv("IMGBED_BASE_URL")
		archiveToken = os.Getenv("IMGBED_UPLOAD_TOKEN")
		if !imageManaged || validateImgBedConfig(archiveBaseURL, archiveToken) != nil {
			archiveInvalid = true
		}
	}
	if archiveInvalid {
		if direct {
			return Config{}, errImgBedConfig
		}
		archiveEnabled, archiveBaseURL, archiveToken = false, "", ""
	}

	hostname, _ := os.Hostname()
	if hostname == "" {
		hostname = "local"
	}

	return Config{
		AppURL:                         imageConfig.AppURL,
		AuthSecret:                     authSecret,
		GatewayPollInterval:            time.Duration(getenvInt("GATEWAY_POLL_INTERVAL_MS", 1000)) * time.Millisecond,
		GatewaySignatureSkew:           time.Duration(getenvInt("GATEWAY_SIGNATURE_SKEW_SECONDS", 300)) * time.Second,
		GatewayWaitTimeout:             time.Duration(getenvInt("GATEWAY_WAIT_TIMEOUT_SECONDS", 900)) * time.Second,
		BuiltInProviderAPIKey:          os.Getenv("BUILTIN_PROVIDER_API_KEY"),
		BuiltInProviderBaseURL:         os.Getenv("BUILTIN_PROVIDER_BASE_URL"),
		BuiltInProviderModel:           getenv("BUILTIN_PROVIDER_MODEL", "gpt-image-2"),
		BuiltInProviderName:            getenv("BUILTIN_PROVIDER_NAME", "Studio"),
		BuiltInProviderCreditCost:      getenvInt("BUILTIN_PROVIDER_CREDIT_COST", 5),
		CanvasEnabled:                  canvasEnabled,
		CanvasAssetGCInterval:          time.Duration(canvasGCIntervalSeconds) * time.Second,
		CanvasAssetGCBatchSize:         canvasGCBatchSize,
		Concurrency:                    getenvInt("WORKER_CONCURRENCY", 2),
		ContractsV1Enabled:             getenvBool("WORKER_CONTRACTS_V1_ENABLED", false),
		DatabaseURL:                    databaseURL,
		EnableDatabaseImageStorage:     databaseImageStorage,
		EnableLocalImageFallback:       getenvBool("ENABLE_LOCAL_IMAGE_FALLBACK", true),
		HTTPAddr:                       getenv("WORKER_HTTP_ADDR", "127.0.0.1:8081"),
		ImageStorageManagedEnabled:     imageConfig.ImageStorageManagedEnabled,
		ImageStorageBackend:            imageConfig.ImageStorageBackend,
		ImageStoragePath:               imageConfig.ImageStoragePath,
		ImageStorageVolumeID:           imageConfig.ImageStorageVolumeID,
		imgBedEnvInvalid:               archiveInvalid,
		ImgBedArchiveEnabled:           archiveEnabled,
		ImgBedDirectEnabled:            direct,
		ImgBedBaseURL:                  archiveBaseURL,
		ImgBedUploadToken:              archiveToken,
		JobTimeout:                     imageConfig.JobTimeout,
		LogLevel:                       logLevel,
		MaxAttempts:                    getenvInt("WORKER_MAX_ATTEMPTS", 2),
		MaxActivePerUser:               getenvInt("WORKER_MAX_ACTIVE_PER_USER", 1),
		MetricsToken:                   metricsToken,
		MetricsWindow:                  time.Duration(getenvInt("WORKER_METRICS_WINDOW_MINUTES", 1440)) * time.Minute,
		NodeEnv:                        imageConfig.NodeEnv,
		PollInterval:                   time.Duration(getenvInt("WORKER_POLL_INTERVAL_MS", 1000)) * time.Millisecond,
		PromptSyncEnabled:              getenvBool("PROMPT_SYNC_ENABLED", false),
		PromptSyncInterval:             promptSyncInterval(),
		RetryBaseDelay:                 time.Duration(getenvInt("WORKER_RETRY_BASE_DELAY_MS", 1000)) * time.Millisecond,
		RuntimeMode:                    runtimeMode,
		ShutdownGrace:                  time.Duration(getenvInt("WORKER_SHUTDOWN_GRACE_SECONDS", 30)) * time.Second,
		ShutdownHardTimeout:            time.Duration(hardTimeoutSeconds) * time.Second,
		VideoPollInterval:              time.Duration(getenvInt("WORKER_VIDEO_POLL_INTERVAL_MS", 5000)) * time.Millisecond,
		BuiltInProviderVideoCreditCost: getenvInt("BUILTIN_PROVIDER_VIDEO_CREDIT_COST", 20),
		BuiltInProviderVideoModel:      getenv("BUILTIN_PROVIDER_VIDEO_MODEL", "sora-2"),
		S3AccessKeyID:                  os.Getenv("S3_ACCESS_KEY_ID"),
		S3Bucket:                       os.Getenv("S3_BUCKET"),
		S3Endpoint:                     os.Getenv("S3_ENDPOINT"),
		S3PublicBaseURL:                os.Getenv("S3_PUBLIC_BASE_URL"),
		S3Region:                       getenv("S3_REGION", "auto"),
		S3SecretAccessKey:              os.Getenv("S3_SECRET_ACCESS_KEY"),
		WorkerID:                       fmt.Sprintf("%s-%d", hostname, os.Getpid()),
	}, nil
}

// LoadStorageConfig 只读取媒体持久化相关配置，供回填等运维命令使用，
// 不校验 AUTH_SECRET / WORKER_RUNTIME_MODE 等运行时要求。
func LoadStorageConfig() (Config, error) {
	managed, err := getenvStrictBool("IMAGE_STORAGE_MANAGED_ENABLED", false)
	if err != nil {
		return Config{}, err
	}
	databaseImageStorage, err := getenvStrictBool("ENABLE_DATABASE_IMAGE_STORAGE", false)
	if err != nil {
		return Config{}, err
	}
	cfg := Config{
		AppURL:                     getenv("APP_URL", "http://localhost:3000"),
		EnableDatabaseImageStorage: databaseImageStorage,
		EnableLocalImageFallback:   getenvBool("ENABLE_LOCAL_IMAGE_FALLBACK", true),
		NodeEnv:                    strings.TrimSpace(os.Getenv("NODE_ENV")),
		ImageStorageManagedEnabled: managed,
		ImageStorageBackend:        strings.TrimSpace(getenv("IMAGE_STORAGE_BACKEND", "s3")),
		ImageStoragePath:           strings.TrimSpace(getenv("IMAGE_STORAGE_PATH", "/data/images")),
		ImageStorageVolumeID:       strings.TrimSpace(os.Getenv("IMAGE_STORAGE_VOLUME_ID")),
		S3AccessKeyID:              os.Getenv("S3_ACCESS_KEY_ID"),
		S3Bucket:                   os.Getenv("S3_BUCKET"),
		S3Endpoint:                 os.Getenv("S3_ENDPOINT"),
		S3PublicBaseURL:            os.Getenv("S3_PUBLIC_BASE_URL"),
		S3Region:                   getenv("S3_REGION", "auto"),
		S3SecretAccessKey:          os.Getenv("S3_SECRET_ACCESS_KEY"),
	}
	return cfg, ValidateImageStorageConfig(cfg)
}

var imageRuntimeVolumeIDPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// ValidateImageStorageConfig is also used by storage-only maintenance commands.
func ValidateImageStorageConfig(cfg Config) error {
	if cfg.ImageStorageManagedEnabled && cfg.JobTimeout > 3480*time.Second {
		return errors.New("受管理图片存储要求 WORKER_JOB_TIMEOUT_SECONDS 不超过 3480，以保持写入预留有效")
	}
	backend := cfg.ImageStorageBackend
	if backend == "" {
		backend = "s3"
	}
	if backend != "s3" && backend != "local" {
		return errors.New("IMAGE_STORAGE_BACKEND 必须为 s3 或 local")
	}
	if backend == "local" {
		if !cfg.ImageStorageManagedEnabled {
			return errors.New("本地图片存储必须启用 IMAGE_STORAGE_MANAGED_ENABLED")
		}
		if !filepath.IsAbs(cfg.ImageStoragePath) {
			return errors.New("IMAGE_STORAGE_PATH 必须是绝对路径")
		}
		if !imageRuntimeVolumeIDPattern.MatchString(cfg.ImageStorageVolumeID) {
			return errors.New("IMAGE_STORAGE_VOLUME_ID 必须是小写 UUID")
		}
	}
	return nil
}

// Managed producers persist APP_URL in permanent aliases. Validate before any
// storage setup; volume initialization only needs ValidateImageStorageConfig.
func validateManagedImagePublicURL(cfg Config) error {
	if !cfg.ImageStorageManagedEnabled {
		return nil
	}
	parsed, err := url.Parse(strings.TrimSpace(cfg.AppURL))
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" || parsed.User != nil || parsed.ForceQuery || parsed.RawQuery != "" || parsed.Fragment != "" {
		return errors.New("受管理图片存储要求 APP_URL 是有效的 HTTP(S) 地址，且不能包含凭据、查询参数或片段")
	}
	if !strings.EqualFold(strings.TrimSpace(cfg.NodeEnv), "production") {
		return nil
	}
	host := strings.TrimSuffix(strings.ToLower(parsed.Hostname()), ".")
	ip := net.ParseIP(host)
	if host == "localhost" || strings.HasSuffix(host, ".localhost") || (ip != nil && (ip.IsLoopback() || ip.IsUnspecified())) {
		return errors.New("生产环境受管理图片存储必须显式配置非 localhost 或 loopback 的 APP_URL")
	}
	return nil
}

func loadRuntimeMode(raw string) (RuntimeMode, error) {
	switch RuntimeMode(strings.ToLower(strings.TrimSpace(raw))) {
	case RuntimeModeEmbedded:
		return RuntimeModeEmbedded, nil
	case RuntimeModeDedicated:
		return RuntimeModeDedicated, nil
	default:
		return "", errors.New("WORKER_RUNTIME_MODE 必须明确设置为 embedded 或 dedicated")
	}
}

func isPublicAuthSecret(value string) bool {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "change-me", "changeme", "replace-me", "replace-this-secret", "replace-with-strong-random-string-at-least-10-chars":
		return true
	default:
		return false
	}
}

func LoadDatabaseURL() (string, error) {
	databaseURL := normalizeDatabaseURL(os.Getenv("DATABASE_URL"))
	if databaseURL == "" {
		return "", errors.New("DATABASE_URL 不能为空")
	}
	return databaseURL, nil
}

// promptSyncInterval 读取 PROMPT_SYNC_INTERVAL（秒）并收敛到环境契约声明的
// [60, 604800] 范围，与 README/.env.example 一致；非法或缺失时取默认 86400。
func promptSyncInterval() time.Duration {
	seconds := getenvInt("PROMPT_SYNC_INTERVAL", 86400)
	if seconds < 60 {
		seconds = 60
	}
	if seconds > 604800 {
		seconds = 604800
	}
	return time.Duration(seconds) * time.Second
}

func getenv(key string, fallback string) string {
	value := os.Getenv(key)
	if value == "" {
		return fallback
	}
	return value
}

func getenvInt(key string, fallback int) int {
	value := os.Getenv(key)
	if value == "" {
		return fallback
	}
	parsed, err := strconv.Atoi(value)
	if err != nil || parsed <= 0 {
		return fallback
	}
	return parsed
}

func getenvBoundedInt(key string, fallback int, minimum int, maximum int) (int, error) {
	value := strings.TrimSpace(os.Getenv(key))
	if value == "" {
		return fallback, nil
	}
	parsed, err := strconv.Atoi(value)
	if err != nil || parsed < minimum || parsed > maximum {
		return 0, fmt.Errorf("%s 必须是 %d 到 %d 之间的整数", key, minimum, maximum)
	}
	return parsed, nil
}

func getenvBool(key string, fallback bool) bool {
	value := os.Getenv(key)
	if value == "" {
		return fallback
	}
	return value == "true" || value == "1" || value == "yes"
}

func getenvStrictBool(key string, fallback bool) (bool, error) {
	raw := os.Getenv(key)
	if raw == "" {
		return fallback, nil
	}
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "true", "1", "yes":
		return true, nil
	case "false", "0", "no":
		return false, nil
	default:
		return false, fmt.Errorf("%s must be a boolean", key)
	}
}

func normalizeDatabaseURL(raw string) string {
	parsed, err := url.Parse(raw)
	if err != nil {
		return raw
	}

	query := parsed.Query()
	if schema := query.Get("schema"); schema != "" {
		query.Del("schema")
		if query.Get("search_path") == "" {
			query.Set("search_path", schema)
		}
		parsed.RawQuery = query.Encode()
	}

	return parsed.String()
}
