# 创作台单张 GIF

在创作台「更多设置 → 输出格式」选择 GIF。只对最高管理员明确启用的内置渠道及模型开放，一次一张，支持文生图及参考图编辑。历史、预览、下载保留原始动图。普通图片、画布、自填渠道、开放 API 及视频的格式规则不变。

## 价格和渠道

在生图渠道设置，最高管理员可选择可用模型、目标帧数（2–24，默认 4）和每帧附加价（0–10000，默认 5）。模型列表默认空；没有渠道自动开启。单张价格 = 渠道普通图单价 + 目标帧数 × 每帧加价，例：10 + 4 × 5 = 30。目标是请求帧数，不是 FPS；上游实际帧数可不同，不补扣。报价过期时刷新并由用户确认，重复同一提交不重复计费。

Worker 非流式生成/编辑。只承认可解码的完整多帧 GIF（50 MiB、边长 8192、实际 2–120 帧且画布像素数乘帧数不超过 64 Mi）。明确静态或坏结果不可用，按原价退一次；提交或存储状态不明不自动重生成。

## 图床联调

1. 沿用已部署图床的 `POST /upload` 和原 Bearer Token。multipart 文件字段 `file`、`Content-Type: image/gif`；查询参数 `uploadChannel=telegram`、`uploadFolder=narra/generated`、`uploadNameType=origin`、`serverCompress=false`、`autoRetry=false`。随机文件名为 64 位小写十六进制加 `.gif`，不含身份或提示词。
2. 上传成功仍返回现有 JSON 数组（含 `src: "/file/narra/generated/<file>.gif"`）。HTTPS GET 原路径不带上传令牌，不跟随重定向，须返回 200、`Content-Type: image/gif` 和原始字节。用合成多帧样本比较两个 SHA-256 并在浏览器实际播放，不能用后台 PNG 探测代替 GIF 验证。不要输出 Token，不需要 Telegram Bot Token 或 delete 权限。
3. Narra 读取不一致时继续用受管原件。仅当远端核验一致后，才按照既有补传、读者租约及清理规则切换和释放副本。不能自动转静态、压缩重编码或清掉唯一副本。PNG、JPEG、WebP 继续走既有流程。

## 上线与回滚

用正常流程应用 `20261215100000_studio_gif_billing` 和 `20261215100100_studio_gif_imgbed`。App 和 Worker 用同版镜像，开启 GIF 时二者均须设既有 `WORKER_CONTRACTS_V1_ENABLED=true`，任务超时 `WORKER_JOB_TIMEOUT_SECONDS` 默认 900 秒。该开关并非独立的 GIF 开关；启用前先验 v1，随后才按模型开放。不要改旧迁移、批量迁历史或直接写生产数据库。

快速停用：清除渠道中的 GIF 模型列表。尚未向上游提交、且遇到新停用配置的任务拒绝并退款；已经提交的不会强制中断。保留能读 GIF 的 App/Worker、数据库、图床和本地卷，待在途任务排空并核对媒体后决定兼容回退。不要直接删表、文件或回退到无法读取新媒体状态的版本。
