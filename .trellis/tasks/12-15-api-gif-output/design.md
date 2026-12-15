# Images GIF 技术设计

## 公开接口

只扩展 Images 专用的入参和共享内部任务类型。保留 `GenerationOutputFormat` 和 `generationOutputFormatSchema` 的静态语义，避免扩大 Canvas、Chat 和 Responses 的输出范围。`src/app/images/` 两个别名继续直接复用 v1 handler。

```http
POST /v1/images/generations
Content-Type: application/json
Authorization: Bearer <API_KEY>

{"model":"<已启用的模型>","prompt":"小猫眨眼，循环播放","output_format":"gif","frame_count":8,"frame_duration_ms":100,"n":1,"response_format":"url"}
```

`/v1/images/edits` 在相同参数上添加 JSON 的 `image` URL 或 multipart 的 `image` 文件。保留原参考图字段别名、上限、校验和存储流程。`src/lib/external-api/image-edits.ts` 的两份字段投影都要传递新参数。

| 参数 | GIF 规则 |
| --- | --- |
| `output_format` | 显式 `gif`，兼容原有 `outputFormat`。省略格式仍默认 PNG。 |
| `frame_count` | 整数 2–24。省略时使用选中渠道的 `gifFrameCount`。 |
| `frame_duration_ms` | 整数 50–1000，步长 10。省略时传 150。 |
| `n` / `count` | 省略或 1。表示请求次数，不约束有效附图数。 |
| `output_compression` / `outputCompression` | 不接受压缩参数，内部存 NULL。 |
| `response_format` | `url` 为默认，`b64_json` 沿用现有字段并附原件的 Base64。 |

JSON 使用数字，表单严格解析十进制整数。对 GIF 相关参数的空值、非法值、重复冲突和别名冲突返回明确的字段错误，避免 `numberField` 将错误输入变成「未传」。静态格式携带动画参数也报错。保留 Images JSON 及特定客户端的 keep-alive 封装，上游 GIF 固定非流式。

## 渠道、报价和身份

- 两条入口共用一次规范化和渠道选择。沿用两个 API 服务的模型缺省规则及 `getGenerationChannelForModel` 的排序，对 GIF 先按活跃、支持该模型且 `gifModels` 包含该模型过滤，再取第一条。测试同名模型的首个渠道未启用、后一个已启用。禁用、无匹配、`__env__` 兜底或不支持 v1 时拒绝 GIF。静态路由不变。
- 复用 `calculateGifCreditCost`。在扣款事务内按既有锁顺序读取渠道并复核资格、默认帧数和价格。若准备阶段选中的报价失效，退出并释放预留，避免跨渠道或按另一个价格扣费。事务中不做网络调用。
- 对新的 GIF 请求，Next 复用现有 UUID 分配逻辑，确保有无存储预留均以该 UUID 写入 `jobId` 和 `gifRequestId`。由 Next 对规范化输入、来源、用户、API Key ID、渠道、模型、动画参数、价格和有序参考图内容摘要计算 SHA-256，写入 `gifRequestHash`。每次建单必须有合法 `apiKeyId` 和 `clientSource=API`。不接受客户端指定内部身份、报价、摘要、渠道或扣款状态，无需网页报价字段。
- 仅同来源、同用户、同 Key、同内部任务 ID 和相同摘要可复用既有任务。冲突不能返回原任务。网页 `readGifReplay` 明确限定 WEB 来源。公开 POST 沿用现有语义，超时请用 GET 查询。

## 入队与失败边界

先同步 `contracts/generation/v1/`、`contracts/gateway/v1/envelope.json` 和共享场景。新增的 `payload.gif` 仅在 Images 请求 GIF 时必填，其他请求不得携带。Job 快照含 `gifFrameCount`、`gifFrameDurationMs`、`gifBaseCreditCost`、`gifFrameCreditCost`、`gifRequestId`、`gifRequestHash`。`creditsSpent` 为本次扣款，退款归零后仍保留原价快照。

| 路径 | 谁扣款、谁入队 |
| --- | --- |
| Next 直连 | `src/lib/generation/external-api.ts` 沿用预留、引用保护、建单及条件扣款事务。上传参考图后再交接 Worker。交接前确定失败走现有幂等退款和预留清理。 |
| Go 网关 | `src/lib/generation/gateway-client.ts` 负责锁价预扣、上传、签名转发。用签名内的 `payload.gif` 传上述快照，`billing.creditsSpent` 传总价。Go 校验签名、Images 端点与任务类型、v1、已扣标记、内置渠道模型、金额公式和快照完整性。`gateway_enqueue.go` 事务内复核渠道，原子写入 API 任务、快照及预留关联，Go 不二次扣款。 |

- 保留同一 `jobId` 的并发去重。在读取已有任务和 INSERT 冲突回读两处都验证归属和摘要。先识别已提交的重放，再检查新单的现价。内部重放复用首次预扣。网关拒绝 GIF 的旧检查改为有条件准入，禁止把带动画参数的其他端点送入 Images。
- 转发前上传失败或网关明确拒绝且确认未建单，由 Next 补偿一次并关闭预留。已建单由现有任务生命周期接管。网关可能迟到提交、连接中断或数据库提交结果不明时，不能仅凭一次查无记录就退款或改走另一条路径重发。记录可核对的任务 ID、阶段和错误码，按现有未决流程处理。
- 复用 `validateGIFJob`、`persistGIFBatch` 和原件存储规则，向上游传两项动画参数，禁止对每张附图另建任务。可确认的无有效动图结果走 `GIF_RESULT_INVALID` 和现有单次退款。无法确认提交或存储结果时保留 UNKNOWN 语义。保留实际字节配额、直接图床、托管存储及回退逻辑。

## 返回和恢复

沿用 `{created, data, generation_id}`，每项含 `url, width, height`，Base64 模式另含 `b64_json`。GET 沿用 `{id, status, images, ...}`。Worker 给同批结果分配有序 ID，Next 等待、GET 和 Go `readGatewayImages` 均按 `createdAt ASC, id ASC` 排序。返回可用原件链接，保留真实 MIME，不重编码，不假定第一项必为动图。

保持单件 Base64 原图 25 MiB 上限和 GIF 原件 50 MiB 上限。任务已成功但 Base64 超限或读取失败时，两侧均提供可识别的转换错误和 `generation_id`，允许 GET 取 URL，不将已成功任务改为失败或退款。核对 `src/lib/external-api/http.ts` 目前只为超时错误附 ID 的逻辑。保留媒体不可用标记，查询按 `apiKeyId + clientSource=API` 隔离，未命中统一返回 404。

## 迁移与回退

新增前向迁移替换 `GenerationJob_gif_quote_check`，将 GIF 来源放宽至 WEB 和 API，保留其他准入、静态字段为空、时长、唯一约束和退款保护。不能强制历史 API 行永久持有 Key，`prisma/schema.prisma:608` 定义了 `onDelete: SetNull`。在创建时检查归属，删除 Key 后原任务不可经其他 Key 查询。保留老 WEB 记录的空时长。同步 Go schema 检查和数据库验证，确保旧的同名约束不会被误判为支持 API。

发布次序为先迁移，再更新 Worker 和网关，最后更新 Next。停用时先撤回新 API 入口，保留查询和在途任务处理。切换 `GATEWAY_ENABLED` 只能切换入队路径，不能关闭 GIF。已有 API GIF 行时不可直接恢复 WEB-only 约束。本任务不执行发布。

### 实施补记：持久化网关 GIF 预扣

Next 的扣减和待认领记录 `GatewayGifPrecharge` 同时提交。Go 的任务插入、预留绑定和认领该记录同一事务完成。Next 的确定失败补偿以成功删除同一记录为前提，即使有迟到的请求也不可能退款后继续建单。未知交接保持未决；同 Key 可以查询属于自己的待认领记录。已建单重放只比对原始身份与意图摘要，不因后来调价失败。旧静态网关流程不改。
