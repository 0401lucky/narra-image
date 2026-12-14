package worker

import (
	"log/slog"
	"testing"
	"time"
)

func TestNormalizeDatabaseURLMovesPrismaSchema(t *testing.T) {
	got := normalizeDatabaseURL("postgresql://user:pass@localhost:5432/app?schema=public&sslmode=disable")

	if got != "postgresql://user:pass@localhost:5432/app?search_path=public&sslmode=disable" {
		t.Fatalf("unexpected database url: %s", got)
	}
}

func TestLoadConfigReadsWorkerHTTPAndMetricsSettings(t *testing.T) {
	setRequiredConfigEnv(t, RuntimeModeDedicated)
	t.Setenv("WORKER_HTTP_ADDR", ":9090")
	t.Setenv("WORKER_METRICS_TOKEN", "metrics-token-1234")
	t.Setenv("WORKER_METRICS_WINDOW_MINUTES", "30")
	t.Setenv("WORKER_SHUTDOWN_HARD_TIMEOUT_SECONDS", "12")
	t.Setenv("LOG_LEVEL", "debug")

	cfg, err := LoadConfig()
	if err != nil {
		t.Fatalf("LoadConfig returned error: %v", err)
	}
	if cfg.HTTPAddr != ":9090" {
		t.Fatalf("unexpected worker http addr: %s", cfg.HTTPAddr)
	}
	if cfg.MetricsWindow != 30*time.Minute {
		t.Fatalf("unexpected metrics window: %s", cfg.MetricsWindow)
	}
	if cfg.MetricsToken != "metrics-token-1234" {
		t.Fatalf("unexpected metrics token: %s", cfg.MetricsToken)
	}
	if cfg.ShutdownHardTimeout != 12*time.Second {
		t.Fatalf("unexpected hard timeout: %s", cfg.ShutdownHardTimeout)
	}
	if cfg.LogLevel != slog.LevelDebug {
		t.Fatalf("unexpected log level: %s", cfg.LogLevel)
	}
}

func TestLoadConfigReadsVideoSettings(t *testing.T) {
	setRequiredConfigEnv(t, RuntimeModeDedicated)
	t.Setenv("WORKER_VIDEO_POLL_INTERVAL_MS", "3000")
	t.Setenv("BUILTIN_PROVIDER_VIDEO_CREDIT_COST", "30")
	t.Setenv("BUILTIN_PROVIDER_VIDEO_MODEL", "sora-2")

	cfg, err := LoadConfig()
	if err != nil {
		t.Fatalf("LoadConfig returned error: %v", err)
	}
	if cfg.VideoPollInterval != 3*time.Second {
		t.Fatalf("unexpected video poll interval: %s", cfg.VideoPollInterval)
	}
	if cfg.BuiltInProviderVideoCreditCost != 30 {
		t.Fatalf("unexpected video credit cost: %d", cfg.BuiltInProviderVideoCreditCost)
	}
	if cfg.BuiltInProviderVideoModel != "sora-2" {
		t.Fatalf("unexpected video model: %s", cfg.BuiltInProviderVideoModel)
	}
}

func TestDatabaseImageStorageConfig(t *testing.T) {
	setRequiredConfigEnv(t, RuntimeModeDedicated)
	for _, test := range []struct {
		value string
		want  bool
	}{
		{"", false}, {"true", true}, {" YES ", true}, {"1", true},
		{"false", false}, {" NO ", false}, {"0", false},
	} {
		t.Run(test.value, func(t *testing.T) {
			t.Setenv("ENABLE_DATABASE_IMAGE_STORAGE", test.value)
			cfg, err := LoadConfig()
			if err != nil {
				t.Fatal(err)
			}
			storageConfig, err := LoadStorageConfig()
			if err != nil {
				t.Fatal(err)
			}
			if cfg.EnableDatabaseImageStorage != test.want || storageConfig.EnableDatabaseImageStorage != test.want {
				t.Fatalf("database storage opt-in was not parsed as %v", test.want)
			}
		})
	}
	for _, invalid := range []string{"enabled", " "} {
		t.Run("invalid/"+invalid, func(t *testing.T) {
			t.Setenv("ENABLE_DATABASE_IMAGE_STORAGE", invalid)
			if cfg, err := LoadConfig(); err == nil || cfg.EnableDatabaseImageStorage {
				t.Fatal("invalid database storage opt-in must fail runtime configuration")
			}
			if cfg, err := LoadStorageConfig(); err == nil || cfg.EnableDatabaseImageStorage {
				t.Fatal("invalid database storage opt-in must fail storage-only configuration")
			}
		})
	}
}

func TestDatabaseImageStorageDoesNotBypassManagedConfig(t *testing.T) {
	setRequiredConfigEnv(t, RuntimeModeDedicated)
	t.Setenv("NODE_ENV", "production")
	t.Setenv("APP_URL", "https://narra.example.com")
	t.Setenv("AUTH_SECRET", "production-test-secret-with-at-least-32-characters")
	t.Setenv("ENABLE_DATABASE_IMAGE_STORAGE", "true")
	t.Setenv("IMAGE_STORAGE_PATH", t.TempDir())
	t.Setenv("IMAGE_STORAGE_VOLUME_ID", "00112233-4455-4677-8899-aabbccddeeff")
	for _, backend := range []string{"local", "s3"} {
		t.Run(backend, func(t *testing.T) {
			t.Setenv("IMAGE_STORAGE_MANAGED_ENABLED", "true")
			t.Setenv("IMAGE_STORAGE_BACKEND", backend)
			for _, load := range []func() (Config, error){LoadConfig, LoadStorageConfig} {
				cfg, err := load()
				if err != nil || !cfg.EnableDatabaseImageStorage || !cfg.ImageStorageManagedEnabled || cfg.ImageStorageBackend != backend {
					t.Fatalf("combined storage settings were lost: %+v %v", cfg, err)
				}
			}
		})
	}
	t.Setenv("IMAGE_STORAGE_MANAGED_ENABLED", "false")
	t.Setenv("IMAGE_STORAGE_BACKEND", "local")
	for _, load := range []func() (Config, error){LoadConfig, LoadStorageConfig} {
		if _, err := load(); err == nil {
			t.Fatal("database opt-in must not authorize an unmanaged local backend")
		}
	}
}

func TestLoadConfigVideoSettingsDefaults(t *testing.T) {
	setRequiredConfigEnv(t, RuntimeModeDedicated)

	cfg, err := LoadConfig()
	if err != nil {
		t.Fatalf("LoadConfig returned error: %v", err)
	}
	if cfg.VideoPollInterval != 5*time.Second {
		t.Fatalf("unexpected default video poll interval: %s", cfg.VideoPollInterval)
	}
	if cfg.BuiltInProviderVideoCreditCost != 20 {
		t.Fatalf("unexpected default video credit cost: %d", cfg.BuiltInProviderVideoCreditCost)
	}
}

func TestLoadConfigRequiresExplicitRuntimeMode(t *testing.T) {
	setRequiredConfigEnv(t, RuntimeModeDedicated)
	t.Setenv("WORKER_RUNTIME_MODE", "")
	if _, err := LoadConfig(); err == nil {
		t.Fatal("expected missing runtime mode error")
	}

	t.Setenv("WORKER_RUNTIME_MODE", "mixed")
	if _, err := LoadConfig(); err == nil {
		t.Fatal("expected invalid runtime mode error")
	}
}

func TestLoadConfigUsesModeSpecificHTTPDefault(t *testing.T) {
	setRequiredConfigEnv(t, RuntimeModeEmbedded)
	t.Setenv("WORKER_HTTP_ADDR", "")
	if cfg, err := LoadConfig(); err != nil {
		t.Fatalf("LoadConfig embedded returned error: %v", err)
	} else if cfg.HTTPAddr != "127.0.0.1:8081" {
		t.Fatalf("unexpected embedded HTTP addr: %s", cfg.HTTPAddr)
	}

	setRequiredConfigEnv(t, RuntimeModeDedicated)
	if cfg, err := LoadConfig(); err != nil {
		t.Fatalf("LoadConfig dedicated returned error: %v", err)
	} else if cfg.HTTPAddr != "127.0.0.1:8081" {
		t.Fatalf("unexpected dedicated HTTP addr: %s", cfg.HTTPAddr)
	}
}

func TestLoadConfigValidatesMetricsTokenAndHardTimeout(t *testing.T) {
	setRequiredConfigEnv(t, RuntimeModeDedicated)
	t.Setenv("WORKER_METRICS_TOKEN", "too-short")
	if _, err := LoadConfig(); err == nil {
		t.Fatal("expected short metrics token error")
	}

	t.Setenv("WORKER_METRICS_TOKEN", "metrics-token-1234")
	t.Setenv("WORKER_SHUTDOWN_HARD_TIMEOUT_SECONDS", "301")
	if _, err := LoadConfig(); err == nil {
		t.Fatal("expected hard timeout upper bound error")
	}

	t.Setenv("WORKER_SHUTDOWN_HARD_TIMEOUT_SECONDS", "0")
	if _, err := LoadConfig(); err == nil {
		t.Fatal("expected hard timeout lower bound error")
	}
}

func TestLoadConfigMatchesProductionAuthSecretRules(t *testing.T) {
	setRequiredConfigEnv(t, RuntimeModeDedicated)
	t.Setenv("AUTH_SECRET", "change-me")
	if _, err := LoadConfig(); err == nil {
		t.Fatal("expected public auth secret error")
	}

	t.Setenv("AUTH_SECRET", "short-production-secret")
	t.Setenv("NODE_ENV", "production")
	if _, err := LoadConfig(); err == nil {
		t.Fatal("expected production auth secret length error")
	}

	t.Setenv("AUTH_SECRET", "production-secret-with-at-least-32-characters")
	if _, err := LoadConfig(); err != nil {
		t.Fatalf("expected production auth secret to pass: %v", err)
	}
}

func setRequiredConfigEnv(t *testing.T, mode RuntimeMode) {
	t.Helper()
	t.Setenv("NODE_ENV", "test")
	t.Setenv("AUTH_SECRET", "unit-test-secret")
	t.Setenv("DATABASE_URL", "postgresql://user:pass@localhost:5432/app?schema=public")
	t.Setenv("WORKER_RUNTIME_MODE", string(mode))
	t.Setenv("ENABLE_DATABASE_IMAGE_STORAGE", "")
	t.Setenv("IMGBED_BASE_URL", "")
	t.Setenv("IMGBED_UPLOAD_TOKEN", "")
	t.Setenv("IMGBED_DIRECT_ENABLED", "")
	t.Setenv("IMAGE_STORAGE_MANAGED_ENABLED", "false")
	t.Setenv("IMAGE_STORAGE_BACKEND", "s3")
}

func TestLoadConfigReadsPromptSyncSettings(t *testing.T) {
	setRequiredConfigEnv(t, RuntimeModeDedicated)
	t.Setenv("PROMPT_SYNC_ENABLED", "true")
	t.Setenv("PROMPT_SYNC_INTERVAL", "3600")

	cfg, err := LoadConfig()
	if err != nil {
		t.Fatalf("LoadConfig returned error: %v", err)
	}
	if !cfg.PromptSyncEnabled {
		t.Fatal("expected prompt sync enabled")
	}
	if cfg.PromptSyncInterval != time.Hour {
		t.Fatalf("unexpected prompt sync interval: %s", cfg.PromptSyncInterval)
	}
}

func TestLoadConfigPromptSyncDefaultsDisabled(t *testing.T) {
	setRequiredConfigEnv(t, RuntimeModeDedicated)
	cfg, err := LoadConfig()
	if err != nil {
		t.Fatalf("LoadConfig returned error: %v", err)
	}
	if cfg.PromptSyncEnabled {
		t.Fatal("prompt sync must default to disabled")
	}
	if cfg.PromptSyncInterval != 24*time.Hour {
		t.Fatalf("unexpected default interval: %s", cfg.PromptSyncInterval)
	}
}

func TestLoadConfigClampsPromptSyncInterval(t *testing.T) {
	setRequiredConfigEnv(t, RuntimeModeDedicated)

	t.Setenv("PROMPT_SYNC_INTERVAL", "30")
	cfg, err := LoadConfig()
	if err != nil {
		t.Fatalf("LoadConfig returned error: %v", err)
	}
	if cfg.PromptSyncInterval != 60*time.Second {
		t.Fatalf("expected interval clamped to 60s, got %s", cfg.PromptSyncInterval)
	}

	t.Setenv("PROMPT_SYNC_INTERVAL", "999999")
	cfg, err = LoadConfig()
	if err != nil {
		t.Fatalf("LoadConfig returned error: %v", err)
	}
	if cfg.PromptSyncInterval != 604800*time.Second {
		t.Fatalf("expected interval clamped to 604800s, got %s", cfg.PromptSyncInterval)
	}
}

func TestLoadConfigReadsNodeEnv(t *testing.T) {
	setRequiredConfigEnv(t, RuntimeModeDedicated)
	t.Setenv("NODE_ENV", "production")
	t.Setenv("AUTH_SECRET", "this-is-a-very-long-production-secret-0123456789")
	cfg, err := LoadConfig()
	if err != nil {
		t.Fatalf("LoadConfig returned error: %v", err)
	}
	if cfg.NodeEnv != "production" {
		t.Fatalf("unexpected node env: %q", cfg.NodeEnv)
	}
}

func TestLoadConfigCanvasDefaultsAndBounds(t *testing.T) {
	setRequiredConfigEnv(t, RuntimeModeDedicated)
	t.Setenv("CANVAS_ENABLED", "")
	t.Setenv("CANVAS_ASSET_GC_INTERVAL_SECONDS", "")
	t.Setenv("CANVAS_ASSET_GC_BATCH_SIZE", "")
	cfg, err := LoadConfig()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.CanvasEnabled || cfg.CanvasAssetGCInterval != time.Minute || cfg.CanvasAssetGCBatchSize != 20 {
		t.Fatalf("incorrect canvas rollout defaults: %+v", cfg)
	}
	t.Setenv("CANVAS_ENABLED", " YES ")
	t.Setenv("CANVAS_ASSET_GC_INTERVAL_SECONDS", "120")
	t.Setenv("CANVAS_ASSET_GC_BATCH_SIZE", "100")
	cfg, err = LoadConfig()
	if err != nil || !cfg.CanvasEnabled || cfg.CanvasAssetGCInterval != 2*time.Minute || cfg.CanvasAssetGCBatchSize != 100 {
		t.Fatalf("canvas controls not parsed: %+v %v", cfg, err)
	}
	for _, invalid := range []struct{ name, value string }{
		{"CANVAS_ENABLED", "enabled"},
		{"CANVAS_ENABLED", " "},
		{"CANVAS_ASSET_GC_INTERVAL_SECONDS", "59"},
		{"CANVAS_ASSET_GC_INTERVAL_SECONDS", "2147483648"},
		{"CANVAS_ASSET_GC_INTERVAL_SECONDS", "1.5"},
		{"CANVAS_ASSET_GC_BATCH_SIZE", "0"},
		{"CANVAS_ASSET_GC_BATCH_SIZE", "101"},
		{"CANVAS_ASSET_GC_BATCH_SIZE", "none"},
	} {
		t.Run(invalid.name+"/"+invalid.value, func(t *testing.T) {
			t.Setenv("CANVAS_ENABLED", "false")
			t.Setenv(invalid.name, invalid.value)
			if _, err := LoadConfig(); err == nil {
				t.Fatalf("invalid setting accepted, even while disabled: %+v", invalid)
			}
		})
	}
}

func TestLoadConfigManagedImageTimeoutAndVolume(t *testing.T) {
	setRequiredConfigEnv(t, RuntimeModeDedicated)
	t.Setenv("IMAGE_STORAGE_MANAGED_ENABLED", "false")
	t.Setenv("WORKER_JOB_TIMEOUT_SECONDS", "86400")
	if _, err := LoadConfig(); err != nil {
		t.Fatalf("legacy timeout changed: %v", err)
	}
	t.Setenv("IMAGE_STORAGE_MANAGED_ENABLED", "true")
	if _, err := LoadConfig(); err == nil {
		t.Fatal("managed timeout outlived its bounded write reservation")
	}
	t.Setenv("WORKER_JOB_TIMEOUT_SECONDS", "3480")
	t.Setenv("IMAGE_STORAGE_BACKEND", "local")
	t.Setenv("IMAGE_STORAGE_PATH", t.TempDir())
	t.Setenv("IMAGE_STORAGE_VOLUME_ID", "00112233-4455-4677-8899-aabbccddeeff")
	if _, err := LoadConfig(); err != nil {
		t.Fatalf("valid local image config rejected: %v", err)
	}
	t.Setenv("IMAGE_STORAGE_PATH", "relative-images")
	if _, err := LoadConfig(); err == nil {
		t.Fatal("relative local path accepted")
	}
}
