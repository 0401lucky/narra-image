# 开放 Images GIF 验收

基线：`main@4e755ce`。测试使用本地 PostgreSQL 17.12、隔离受管图片卷和本地 Go Worker。上游生成/编辑由合成样本代替，不调用真实模型，不连接生产。JSON 参考图用确定性下载替身，API 请求解析、API Key、计费、参考图落盘、Worker 读回使用真实代码。

| 项目 | 实证 |
| --- | --- |
| A1 | 直连和 Go 网关均用后一个已启用的同名模型渠道。默认 4 帧／150 ms、30 积分；改渠道默认后，6 帧／150 ms、40 积分。 |
| A2 | URL 和 multipart 参考图以 8 帧发送 100／120 ms，原参考字节不变，各扣 50。验证范围边界、空值、重复 JSON/表单字段、冲突格式、非法压缩和多次生成；模型未启用、余额不足和文件写入失败无上游调用/净扣款。 |
| A3 | Go 数据库契约覆盖并发重放、同账号不同 Key 或异摘要冲突、活跃价格改变、确认退款后迟到入队、补偿与入队竞争。两路径验证上游只收到一次请求、失败退款不重复、时长不加价、零帧价按基础价。网关传输中断的单测确认不查一次任务就退款。 |
| A4 | 单次请求可返回 GIF、PNG、GIF、PNG；Base64 字节一致，查询与直接响应按同序返回。全静态明确失败并退款；坏图混入不影响有效动图；超四项不截断、不伪造成功。借助 Worker 的既有解码与多帧 fixture 验证实际 GIF，不使用真机播放验收。 |
| A5 | 两模式等待超时有任务 ID，稍后用同一 Key 可回查，包括切换网关后。另一 Key 返回 404；Base64 超限保留任务 ID。未知网关预扣保留同 Key 可查询；不自动重发或退款。 |
| A6 | 接口文档有文生图、URL／multipart 编辑和回查示例；API Key 控制台有可复制的 GIF 示例。静态 API、创作台、Canvas、Chat、Responses 继续使用原格式边界。 |

## 数据库和命令

- 31 个迁移可全新部署；对 30 个旧迁移增加新迁移后，旧静态记录和空时长 WEB GIF 不变。验证 API GIF 快照、唯一性、Key 删除与退款归零；Prisma schema diff 无差异。
- `verify:migrations`、`verify:gateway:db` 和 `verify:worker-contracts:db` 的 Docker 包装器需要本地 Docker；当前环境无 Docker。用本地隔离 PostgreSQL 执行真实迁移、Go 数据库网关套件、TS Worker 数据库套件和上述双路径实测，不把包装器列为已通过。
- 可复验实测：在全新 loopback 测试库应用迁移，初始化临时受管图片卷，启动同版本本地 Go Worker。Next 与 Worker 开启 v1；设置唯一的本地 Worker 地址，两个等待超时均设 1 秒。使用 `WORKER_CONTRACTS_REQUIRE_DB=1` 和相同的本地 `DATABASE_URL`、`TEST_DATABASE_URL`，分别以 `GATEWAY_ENABLED=false`、`true` 运行 `pnpm exec vitest run --config src/tests/integration/worker-contracts/runner-api-gif-smoke.config.ts`。

未验证线上上游遵守实际帧数/时长的比例、线上图床和生产镜像部署。测试中的两项动画参数是目标值，回读结果不得重编码。

可复查的独立结果：Node 发布脚本 68 项；Go 网关 PostgreSQL 12 个子场景；TS Worker PostgreSQL 7 项；真实 Worker + 合成上游按直连和网关分别 6 组。仓库全量并发运行曾在既有画布／历史动效测试遇到 5 秒超时；同一测试按单 Worker 重跑无需提高时限即通过。控制台示例定位已改为按有名称的组测试而不是按按钮位置。
