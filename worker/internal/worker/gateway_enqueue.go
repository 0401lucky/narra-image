package worker

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

var (
	errGatewayJobConflict = errors.New("网关任务归属冲突")
	errGatewayJobNotFound = errors.New("生成任务不存在")
)

// gatewayJob 是网关路径读回的轻量任务视图（不携带 Worker 执行所需的全部字段）。
type gatewayJob struct {
	GifRequestHash  sql.NullString
	ID              string
	APIKeyID        string
	UserID          string
	Status          string
	ContractVersion int
	HandoffState    sql.NullString
	ErrorCode       sql.NullString
	ErrorMessage    sql.NullString
	CreditsSpent    int
	Count           int
	Model           string
	CreatedAt       time.Time
}

// gatewayOutputReservation runs before the reference epoch/business transaction.
// As in processJob, invalid or disabled destinations retain managed admission.
func (w *Worker) gatewayOutputReservation(ctx context.Context, repository *ImageRepository, env gatewayEnvelope) (*ImageReservation, error) {
	if !w.cfg.ImageStorageManagedEnabled {
		return nil, nil
	}
	ownerID, intent := env.Auth.UserID, "output:"+env.JobID
	if dst, _ := resolveImgBedDestination(ctx, w.pool, w.cfg); env.Payload.Gif != nil || dst.origin != "" {
		// Adopt an existing Next reservation. For GIF, Next owns admission
		// and compensation until commit; creating a second reservation here
		// could strand it after a late/refunded request. Worker safely acquires
		// local quota before submitting if the active storage mode changed.
		var existing *ImageReservation
		err := repository.query(ctx, `SELECT (SELECT image_reservation_json(r)
FROM "ImageWriteReservation" r
WHERE "ownerId"=$1 AND "intentKey"=$2 AND kind='OUTPUT' AND state='ACTIVE'
  AND "outputJobId" IS NULL AND "leaseExpiresAt">clock_timestamp())`, &existing, true, ownerID, intent)
		return existing, err
	}
	budget, err := ImageOutputBudget(env.Payload.Count)
	if err != nil {
		return nil, err
	}
	reservation, err := reserveImageWithCleanup(ctx, repository, ownerID, intent, budget,
		func(reserveCtx context.Context) (ImageReservation, error) {
			return repository.ReserveOutputs(reserveCtx, ImageReserveOutputsInput{OwnerID: ownerID, IntentKey: intent, Count: env.Payload.Count})
		})
	return &reservation, err
}

// ensureGatewayJob 以 envelope.jobId 为幂等键创建或复用 GenerationJob。
// Next 已预扣积分并完成渠道/媒体校验，这里只落库并开放 Worker 领取，
// 不重复扣分、不重复上传参考图。
func (w *Worker) ensureGatewayJob(ctx context.Context, env gatewayEnvelope) (gatewayJob, error) {
	// A completed/replayed job keeps its frozen inputs. Do not revalidate the
	// new envelope's source URLs or register aliases for an existing job.
	if existing, err := readGatewayJobFrom(ctx, w.pool, env); err == nil {
		return existing, nil
	} else if !errors.Is(err, errGatewayJobNotFound) {
		return gatewayJob{}, err
	}
	repository := NewImageRepository(w.pool)
	reservation, err := w.gatewayOutputReservation(ctx, repository, env)
	if err != nil {
		if existing, readErr := readGatewayJobFrom(ctx, w.pool, env); readErr == nil {
			return existing, nil
		}
		return gatewayJob{}, err
	}
	committed := false
	if reservation != nil {
		defer func() {
			if !committed && env.Payload.Gif == nil {
				finishCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
				defer cancel()
				_, _ = repository.CloseReservation(finishCtx, ImageCloseReservationInput{ReservationID: reservation.ID, Token: reservation.Token})
			}
		}()
	}
	// Reference protection is independent of the new-output write flag. The
	// epoch precedes both alias locks and business rows, including empty-input
	// jobs, whose database trigger also acquires the same reference epoch.
	transaction, err := w.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return gatewayJob{}, err
	}
	defer rollbackSilently(ctx, transaction)
	if err := lockImageReferenceEpoch(ctx, transaction); err != nil {
		return gatewayJob{}, err
	}
	// Another request may have committed this job while the first lookup was
	// waiting for the epoch. Replay that row before validating new inputs.
	if existing, err := readGatewayJobFrom(ctx, transaction, env); err == nil {
		return existing, nil
	} else if !errors.Is(err, errGatewayJobNotFound) {
		return gatewayJob{}, err
	}
	g := env.Payload.Gif
	var frameCount, frameDuration any
	var baseCredits, frameCredits, requestID, requestHash any
	if g != nil {
		if err := lockGatewayGifPrecharge(ctx, transaction, env); err != nil {
			return gatewayJob{}, err
		}
		frameCount, frameDuration = g.FrameCount, g.FrameDurationMs
		baseCredits, frameCredits = *g.BaseCreditCost, *g.FrameCreditCost
		requestID, requestHash = g.RequestID, g.RequestHash
	}
	if err := registerGatewayManagedInputAliases(ctx, NewImageRepository(transaction), w.cfg.AppURL, env.SourceImageURLs); err != nil {
		return gatewayJob{}, err
	}
	writeFields := sharedContractWriteFields(w.cfg.ContractsV1Enabled)
	now := time.Now().UTC()
	handoff := sql.NullString{}
	if writeFields.HandoffState != nil {
		handoff = sql.NullString{String: *writeFields.HandoffState, Valid: true}
	}
	negativePrompt := sql.NullString{}
	if env.Payload.NegativePrompt != nil {
		negativePrompt = sql.NullString{String: *env.Payload.NegativePrompt, Valid: true}
	}
	outputCompression := nullableInt(env.Payload.OutputCompression)
	seed := nullableInt(env.Payload.Seed)

	insert, err := transaction.Exec(ctx, `
INSERT INTO "GenerationJob" (
  id, "userId", "apiKeyId", "workerManaged", "clientSource",
  "generationType", "providerMode", "providerChannelId", "providerModels",
  model, prompt, "negativePrompt", size, quality, "outputFormat",
  "outputCompression", moderation, seed, "sourceImageUrls", count, status,
  "contractVersion", "handoffState", "creditsSpent", "createdAt", "updatedAt",
  "gifFrameCount", "gifFrameDurationMs", "gifBaseCreditCost", "gifFrameCreditCost", "gifRequestId", "gifRequestHash"
) VALUES (
  $1, $2, $3, true, 'API',
  $4, $5, $6, $7,
  $8, $9, $10, $11, $12, $13,
  $14, $15, $16, $17, $18, 'PENDING',
  $19, $20, $21, $22, $22,
  $23, $24, $25, $26, $27, $28
)
ON CONFLICT (id) DO NOTHING
`,
		env.JobID,
		env.Auth.UserID,
		env.Auth.APIKeyID,
		env.Payload.GenerationType,
		env.Provider.ProviderMode,
		env.Provider.ChannelID,
		env.Provider.ChannelModels,
		env.Payload.Model,
		env.Payload.Prompt,
		negativePrompt,
		env.Payload.Size,
		env.Payload.Quality,
		env.Payload.OutputFormat,
		outputCompression,
		env.Payload.Moderation,
		seed,
		env.SourceImageURLs,
		env.Payload.Count,
		writeFields.ContractVersion,
		handoff,
		env.Billing.CreditsSpent,
		now,
		frameCount, frameDuration, baseCredits, frameCredits, requestID, requestHash,
	)
	if err != nil {
		return gatewayJob{}, err
	}
	job, err := readGatewayJobFrom(ctx, transaction, env)
	if err != nil {
		return gatewayJob{}, err
	}
	if insert.RowsAffected() == 0 {
		// Never consume a second debit or touch the winner's reservation.
		return job, nil
	}
	if g != nil {
		if _, err := transaction.Exec(ctx, `DELETE FROM "GatewayGifPrecharge" WHERE "jobId"=$1`, env.JobID); err != nil {
			return gatewayJob{}, err
		}
	}
	if reservation != nil {
		if _, err := NewImageRepository(transaction).BindReservation(ctx, ImageBindReservationInput{
			ReservationID: reservation.ID, Token: reservation.Token, OwnerID: env.Auth.UserID, JobID: env.JobID,
		}); err != nil {
			return gatewayJob{}, err
		}
	}
	if err := transaction.Commit(ctx); err != nil {
		return gatewayJob{}, err
	}
	committed = true

	return job, nil
}

// 抵御同任务 ID 跨来源、跨用户、跨 Key 或更换 GIF 意图重放。
func readGatewayJobFrom(ctx context.Context, queryer ImageQueryer, env gatewayEnvelope) (gatewayJob, error) {
	var job gatewayJob
	var source string
	err := queryer.QueryRow(ctx, `
SELECT
  id, "userId", COALESCE("apiKeyId", ''), status, "contractVersion", "handoffState",
  "errorCode", "errorMessage", "creditsSpent", count, model, "createdAt", "gifRequestHash", "clientSource"
FROM "GenerationJob"
WHERE id = $1
`, env.JobID).Scan(
		&job.ID,
		&job.UserID,
		&job.APIKeyID,
		&job.Status,
		&job.ContractVersion,
		&job.HandoffState,
		&job.ErrorCode,
		&job.ErrorMessage,
		&job.CreditsSpent,
		&job.Count,
		&job.Model,
		&job.CreatedAt,
		&job.GifRequestHash, &source,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return gatewayJob{}, errGatewayJobNotFound
		}
		return gatewayJob{}, err
	}
	if source != "API" || job.APIKeyID != env.Auth.APIKeyID || job.UserID != env.Auth.UserID ||
		(env.Payload.Gif == nil && job.GifRequestHash.Valid) ||
		(env.Payload.Gif != nil && (!job.GifRequestHash.Valid || job.GifRequestHash.String != env.Payload.Gif.RequestHash)) {
		return gatewayJob{}, errGatewayJobConflict
	}
	return job, nil
}

// queryGatewayJob 供 generations 查询端点使用：按 apiKeyId + clientSource=API 校验归属。
func (w *Worker) queryGatewayJob(ctx context.Context, jobID string, apiKeyID string) (gatewayJob, error) {
	var job gatewayJob
	err := w.pool.QueryRow(ctx, `
SELECT
  job.id, job."userId", job."apiKeyId", job.status, job."contractVersion",
  job."handoffState", job."errorCode", job."errorMessage", job."creditsSpent",
  job.count, job.model, job."createdAt"
FROM "GenerationJob" AS job
WHERE job.id = $1 AND job."clientSource" = 'API' AND job."apiKeyId" = $2
UNION ALL
SELECT "jobId", "userId", "apiKeyId", 'PENDING', 1, 'NOT_STARTED', NULL, NULL, credits, 1, model, "createdAt"
FROM "GatewayGifPrecharge" WHERE "jobId"=$1 AND "apiKeyId"=$2
  AND NOT EXISTS (SELECT 1 FROM "GenerationJob" WHERE id=$1)
`, jobID, apiKeyID).Scan(
		&job.ID,
		&job.UserID,
		&job.APIKeyID,
		&job.Status,
		&job.ContractVersion,
		&job.HandoffState,
		&job.ErrorCode,
		&job.ErrorMessage,
		&job.CreditsSpent,
		&job.Count,
		&job.Model,
		&job.CreatedAt,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return gatewayJob{}, errGatewayJobNotFound
		}
		return gatewayJob{}, err
	}
	if job.APIKeyID != apiKeyID {
		return gatewayJob{}, errGatewayJobNotFound
	}
	return job, nil
}

func sharedContractWriteFields(enabled bool) ContractWriteFields {
	contract, err := sharedContract()
	if err != nil {
		// 契约不可用时回退 legacy 写入字段，与 Worker 主路径行为一致。
		if enabled {
			return ContractWriteFields{ContractVersion: 1}
		}
		return ContractWriteFields{ContractVersion: 0}
	}
	return contract.WriteFields(enabled)
}
