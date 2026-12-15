# 技术设计

- 图像生成和编辑普通非流式适配，传 `output_format=gif`、`frame_count`，不改 provider 选择及无需探测专用路径。开通时 Node 与 Go Worker 同步使用 v1 契约；新渠道能力默认关闭。
- 渠道新增 GIF 可用模型/目标帧数/每帧附加价；仅 owner 在现有渠道 API 修改。服务器验证 GIF 单张、模型能力和报价，事务内复核、锁定并提交 Job，再交给 Worker。请求键按用户幂等、内容冲突拒绝，保留独立价格快照供退款审计；旧价刷新后重新确认。
- 受保护的两条结果读取入口都检查 GIF 签名、结构、帧数、尺寸、累计解码像素和字节边界，保留原始数据。明确不合格的最终结果走已判定失败，超时、网络、提交与存储结果不明走原有 UNKNOWN，不自动重试 POST。
- Narra 图床适配保持已有 HTTPS `/upload` 契约、Token 及 `serverCompress=false`。同源 `/file/narra/generated/<随机十六进制>.gif` 必须回读 `image/gif` 和原始字节。受管回退、仅 GET 对账、读者租约、保留策略、历史盘点和静态格式保持兼容。正向增量迁移，不更改任何已发布 migration。
- 工作台选项与 Canvas、开放 API 静态格式枚举隔离。预览使用原动图；历史可识别 GIF，下载按 MIME 命名而不是默认 PNG。首次历史渲染不因服务端与浏览器时区不同而失配。
- 停用先清除对应的 GIF 开通模型；保留 v1、同版 App/Worker 和新 schema/读路径直到在途任务收尾。不能直接降级到读不出新 GIF 的旧程序或清空原件。

## 证据
`fe71f284` 下 `src/app/api/generate/route.ts`、`src/lib/credits.ts`，Go 的 `generation.go`、`job_lifecycle.go`、`imgbed_client.go`，和媒体迁移 `20261214120000_imgbed_original`。上游普通 GIF 契约见 [4ea659b README](https://github.com/0401lucky/chatgpt2api-xin/blob/4ea659b4f0a76e549365950f4d5eaa0ae7a30da2/README.md#L198-L225)，帧数仅为目标。
