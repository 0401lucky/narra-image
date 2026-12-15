# 开放 API 支持 GIF 生成与参考图编辑

## 目标

让持有平台 API Key 的调用方通过 Images 接口用文字或参考图生成动图，自选帧数和每帧时长。沿用创作台的渠道价格，一次请求取回同批全部有效结果。

## 已核实的现状

基线为 `main@a5a21ef`。以下行号用于定位实现前的行为。

- **R1 接口**　两个 Images 接口共用 `src/lib/validators.ts:45,349–385` 的静态输出校验。`src/lib/external-api/image-edits.ts:7–12,71–108` 允许上传 GIF 参考图，但 JSON 和表单均未转交动画参数。`src/lib/external-api/responses.ts:145` 对未知格式回落到 PNG，`src/app/v1/chat/completions/route.ts:32,54` 固定输出 PNG。
- **R2 渠道和计费**　`src/lib/providers/built-in-provider.ts:211–240` 按模型选渠道。`src/lib/generation/external-api.ts:181–215` 和 `src/lib/generation/gateway-client.ts:242–264` 目前按普通图片计价。创作台已有锁价和快照逻辑，见 `src/lib/generation/studio-gif.ts:66–97`。
- **R3 入队**　`prisma/migrations/20261215100000_studio_gif_billing/migration.sql:17–33` 只接受 WEB 来源的 GIF。`worker/internal/worker/gateway.go:150` 明确拒绝 GIF，`worker/internal/worker/gateway_enqueue.go:126–158` 的写入缺少动画快照。
- **R4 结果**　`worker/internal/worker/generation.go:58–72,479–522` 已支持多帧校验和混合批次保存。`src/lib/generation/external-api.ts:136–145`、`src/app/v1/generations/[id]/route.ts:26–53` 和 `worker/internal/worker/gateway_wait.go:133–143` 目前只按创建时间排序，同批结果可能同一时间写入。

## 需求

1. **R1**　`POST /v1/images/generations` 支持 JSON，`POST /v1/images/edits` 同时支持 JSON 图片 URL 和 multipart 文件。沿用 `/images/...` 别名。显式 `output_format=gif` 才启用动画，`frame_count`、`frame_duration_ms` 均可省略。保留现有认证、限流、审核和参考图限制。无效组合应给出具体错误，不能静默生成静态图。
2. **R2**　只允许已启用 GIF 的内置渠道模型。默认帧数取渠道配置（初始 4），时长默认 150 ms。服务端按 `普通图单价 + 目标帧数 × 每帧加价` 扣款，记录计费快照。时长、实际帧数和附图数量都不影响费用。
3. **R3**　`GATEWAY_ENABLED` 关闭和开启时具有相同的外部行为。一次提交只请求一次上游，`n=1`。已扣款且确认生成失败时按原扣款退一次。等待超时或状态不明时保留查询线索，保护已提交任务，禁止重复提交或重复退款。
4. **R4**　沿用 `url` 和 `b64_json` 响应，支持通过 `GET /v1/generations/{id}` 回查。每批最多 4 张，至少一张有效多帧 GIF。按渠道顺序保留动图和有效 PNG、JPEG、WebP 附图的原件。仅创建任务的 API Key 可查。
5. **R5**　为调用方提供两种生成方式的可运行示例、参数范围、计费、混合结果解析和超时查询说明。明确独立重发 POST 可能再次计费。

## 验收标准

以下正反例均用模拟上游，在两种网关模式下验证。具体边界见 [设计](design.md)，测试入口见 [执行清单](implement.md)。

- [ ] **A1 → R1、R2**　文生图省略两项动画参数时，渠道默认 4 帧、单价 10、帧价 5 的任务向上游发送 4 和 150，扣 30 积分。将渠道默认改为 6 后，同一请求参数应发送 6 和 150，扣 40。
- [ ] **A2 → R1、R2**　URL 和文件编辑都能传 8 帧、100 ms，保留参考图，各扣 50。只改时长不改价格。超界、冲突参数、缺参考图、禁用模型、余额不足等均无上游生成、无净扣款。
- [ ] **A3 → R2、R3**　同一内部任务重放、并发改价、上传故障和请求超时均能核对任务数、上游调用数、积分快照和最终余额。同一任务最多扣一次、退一次。旧网页 GIF 和静态任务在迁移前后可读。
- [ ] **A4 → R3、R4**　回放实际场景 `GIF、PNG、GIF、PNG`。一次请求扣一次，直接响应与查询均按相同顺序给出四项，动图可播放，原件字节一致。全静态或全坏图明确失败并只退一次。超过批次上限时沿用 Worker 的错误处理，不得截断后返回成功。
- [ ] **A5 → R3、R4**　等待超时后成功的任务、已成功但 Base64 转换失败的任务，均能凭 `generation_id` 查到原件 URL。查询其他 Key（含同账号）的任务、网页任务和不存在的 ID 均返回 404。
- [ ] **A6 → R5**　按文档示例可复现 A1、A2 和回查。原静态 API、网页创作台、画布、Chat、Responses 既有用例通过。

## 本期范围外

不扩展 Chat、Responses 工具、流式逐帧输出、视频、画布或自填渠道。不新增独立 GIF 端点、公开报价或幂等协议、模型发现字段、管理开关，也不改变创作台操作。部署、生产迁移和真实付费调用需另行安排。
