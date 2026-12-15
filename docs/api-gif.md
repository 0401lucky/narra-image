# 开放 Images API：GIF 生成与参考图编辑

仅 `/v1/images/generations`、`/v1/images/edits` 及相应不带 `/v1` 的别名支持 GIF。使用原有 Narra API Key、限流、审核和返回结构。Chat Completions、Responses、画布和自填渠道不变。

部署方必须在内置渠道为具体模型开启 GIF，而且该渠道实际支持 `output_format=gif`。以下命令以已启用的模型为例。环境变量 `NARRA_URL` 不含末尾斜线，`NARRA_API_KEY` 为调用方自己的密钥；不要提交或分享密钥。

## 生成：使用渠道默认帧数

```sh
curl -sS "$NARRA_URL/v1/images/generations" \
  -H "Authorization: Bearer $NARRA_API_KEY" -H 'Content-Type: application/json' \
  --data '{"model":"gpt-image-2.6","prompt":"一颗缓慢旋转的星星，循环播放","output_format":"gif"}'
```

## 编辑：参考图 URL 或上传文件

```sh
curl -sS "$NARRA_URL/v1/images/edits" \
  -H "Authorization: Bearer $NARRA_API_KEY" -H 'Content-Type: application/json' \
  --data '{"model":"gpt-image-2.6","prompt":"让参考图中的星星旋转","image":"https://example.com/reference.png","output_format":"gif","frame_count":8,"frame_duration_ms":100}'
```

将示例 URL 换成可公开读取的真实图片；也可改用文件：

```sh
curl -sS "$NARRA_URL/v1/images/edits" \
  -H "Authorization: Bearer $NARRA_API_KEY" \
  -F 'model=gpt-image-2.6' -F 'prompt=让参考图中的星星旋转' \
  -F 'image=@reference.png' -F 'output_format=gif' \
  -F 'frame_count=8' -F 'frame_duration_ms=100'
```

## 参数、价格和结果

- `frame_count` 是 2–24 的整数，缺省用选中渠道的默认值；`frame_duration_ms` 是 50–1000 的整数且为 10 的倍数，缺省 150。两项都只是上游提示，不保证实际帧数或时长，Narra 不重编码。静态格式不能携带这两项。
- GIF 的 `n`/`count` 只能省略或为 1，不接受 `output_compression`/`outputCompression`。价格为普通图渠道价 + 目标帧数 × 每帧加价，例如 10+4×5=30、10+8×5=50。实际帧数、时长和返回的附图不另收费。
- `data` 可以是最多四个有效原件（包含至少一张动图，以及可能的静态 PNG、JPEG、WebP），按上游顺序返回。不要假定第一张必为动图，读取原图时检查 MIME。默认 `response_format=url`；`b64_json` 在每项附原始字节的 Base64，每个原件上限 25 MiB。
- 超时或 Base64 转换失败时保留响应的 `generation_id`；后者不改变已成功任务，也不退款。不要直接重发 POST，独立提交可能再次扣费。用原 API Key 查询：

```sh
curl -sS "$NARRA_URL/v1/generations/$GENERATION_ID" \
  -H "Authorization: Bearer $NARRA_API_KEY"
```

其他 Key（即使属于同一用户）也不能查询。等待或交接状态未定时先查，不要手工补偿或改走另一条生成路径；确定失败则沿已有规则结算。后台切换 Go 网关不会改变已建任务的读取归属。

## 上线与诊断

先应用增量迁移 `20261215140000_api_gif_output`，再更新 Worker/Go 网关，最后更新 Next。两端启用既有的 `WORKER_CONTRACTS_V1_ENABLED=true` 后才向 API 开启对应模型。已有 API GIF 任务时不能恢复旧 WEB-only 约束。

网关 GIF 的独立待认领积分记录 `GatewayGifPrecharge` 按任务 ID 查询。Go 建单与认领同一事务完成；Next 在确认未交接时才原子退回。超时或断线留下未决预扣时，排障以任务 ID、记录和日志事件为准，不能仅凭一次查无 GenerationJob 就退款。停用优先撤回新 API 入口，仍保留查询和在途 Worker，不能靠切换 `GATEWAY_ENABLED` 停用。
