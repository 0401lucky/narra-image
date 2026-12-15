package worker

import (
	"context"
	"errors"
	"regexp"
	"slices"

	"github.com/jackc/pgx/v5"
)

const (
	gatewayGifNotEnqueuedHeader = "X-Gateway-Gif-Not-Enqueued"
	gatewayGifEnqueuedHeader    = "X-Gateway-Gif-Enqueued"
)

var (
	errGatewayGifNotEnqueued = errors.New("GIF 渠道、报价或预扣已失效")
	gatewayGifFingerprint    = regexp.MustCompile(`^[0-9a-f]{64}$`)
	gatewayGifRequestID      = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)
)

type gatewayGifSnapshot struct {
	FrameCount      int    `json:"gifFrameCount"`
	FrameDurationMs int    `json:"gifFrameDurationMs"`
	BaseCreditCost  *int   `json:"gifBaseCreditCost"`
	FrameCreditCost *int   `json:"gifFrameCreditCost"`
	RequestID       string `json:"gifRequestId"`
	RequestHash     string `json:"gifRequestHash"`
}

func (w *Worker) validateGatewayGif(env *gatewayEnvelope) error {
	p, g := env.Payload, env.Payload.Gif
	if p.OutputFormat != "gif" {
		if g != nil {
			return errors.New("只有 GIF 能携带 payload.gif")
		}
		return nil
	}
	if !w.cfg.ContractsV1Enabled || g == nil || !env.Billing.Charged || p.Stream ||
		p.Count != 1 || p.OutputCompression != nil || env.Provider.ProviderMode != "BUILT_IN" ||
		env.Provider.ChannelID == "__env__" || !modelInSnapshot(p.Model, env.Provider.ChannelModels) {
		return errors.New("GIF 需要启用 v1 的内置 Images 渠道、完整报价及单次请求")
	}
	if !((env.Endpoint == "images.generations" && p.GenerationType == "TEXT_TO_IMAGE" && len(env.SourceImageURLs) == 0) ||
		(env.Endpoint == "images.edits" && p.GenerationType == "IMAGE_TO_IMAGE" && len(env.SourceImageURLs) > 0)) {
		return errors.New("GIF 仅支持 Images 生成或带参考图的编辑")
	}
	if g.FrameCount < 2 || g.FrameCount > 24 || g.FrameDurationMs < 50 || g.FrameDurationMs > 1000 ||
		g.FrameDurationMs%10 != 0 || !gatewayGifRequestID.MatchString(g.RequestID) ||
		g.RequestID != env.JobID || !gatewayGifFingerprint.MatchString(g.RequestHash) ||
		g.BaseCreditCost == nil || g.FrameCreditCost == nil ||
		*g.BaseCreditCost < 0 || *g.BaseCreditCost > 10000 ||
		*g.FrameCreditCost < 0 || *g.FrameCreditCost > 10000 ||
		env.Billing.CreditsSpent != *g.BaseCreditCost+g.FrameCount**g.FrameCreditCost {
		return errors.New("GIF 报价快照无效")
	}
	return nil
}

// Called under the reference epoch and after replay detection. A late request
// and a compensation transaction serialize on the same precharge row.
func lockGatewayGifPrecharge(ctx context.Context, tx pgx.Tx, env gatewayEnvelope) error {
	g := env.Payload.Gif
	var defaultModel string
	var models, gifModels []string
	var baseCost, frameCost int
	err := tx.QueryRow(ctx, `
SELECT "defaultModel", models, "gifModels", "creditCost", "gifFrameCreditCost"
FROM "ProviderChannel" WHERE id=$1 AND "isActive" FOR SHARE
`, env.Provider.ChannelID).Scan(&defaultModel, &models, &gifModels, &baseCost, &frameCost)
	if errors.Is(err, pgx.ErrNoRows) {
		return errGatewayGifNotEnqueued
	}
	if err != nil {
		return err
	}
	if !providerSupportsModel(defaultModel, env.Payload.Model, models) ||
		!slices.Contains(gifModels, env.Payload.Model) ||
		baseCost != *g.BaseCreditCost || frameCost != *g.FrameCreditCost {
		return errGatewayGifNotEnqueued
	}

	var keyID string
	err = tx.QueryRow(ctx, `
SELECT id FROM "ApiKey" WHERE id=$1 AND "userId"=$2 AND "revokedAt" IS NULL FOR SHARE
`, env.Auth.APIKeyID, env.Auth.UserID).Scan(&keyID)
	if errors.Is(err, pgx.ErrNoRows) {
		return errGatewayGifNotEnqueued
	}
	if err != nil {
		return err
	}

	var id string
	err = tx.QueryRow(ctx, `
SELECT "jobId" FROM "GatewayGifPrecharge"
WHERE "jobId"=$1 AND "apiKeyId"=$2 AND "userId"=$3 AND credits=$4 AND "requestHash"=$5
FOR UPDATE
`, env.JobID, env.Auth.APIKeyID, env.Auth.UserID, env.Billing.CreditsSpent, g.RequestHash).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return errGatewayGifNotEnqueued
	}
	return err
}
