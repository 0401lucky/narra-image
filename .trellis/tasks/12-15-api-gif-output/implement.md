# 云端 Agent 执行清单

## 接手

- [ ] 读 [需求与验收](prd.md)、[技术设计](design.md) 和两个 JSONL 中的规范。与 `a5a21ef` 比较当前分支的 Images、网关、Worker 和最新迁移。如已有部分实现，按缺口调整改动。
- [ ] 本次交接停在 `planning`。收到实施指令后，在仓库根目录用 `python .trellis/scripts/task.py start .trellis/tasks/12-15-api-gif-output` 进入任务，按项目开发流程加载相关规范。确认可用的 Node、pnpm、Go 和临时 PostgreSQL 测试环境。

## 实施顺序

1. [ ] **契约和用例先行**。补齐 `contracts/generation/v1/`、`contracts/gateway/v1/` 的 GIF 正反例，供 TS 和 Go 共用。先用 `src/tests/unit/external-v1-routes.test.ts`、`gateway-client.test.ts` 和 `worker/internal/worker/gateway_test.go` 复现静态校验、编辑参数丢失及网关拒绝（A1、A2）。
2. [ ] **允许 API 建单**。新增迁移并更新 Go schema 检查。临时库验证旧 WEB GIF（含空时长）、静态行、合法 API GIF、缺失快照、错误来源、重复请求 ID、删除 Key 及退款归零。旧迁移文件保持原样（A3、A5）。
3. [ ] **解析与定价**。改 Images 专用 schema、两种 edits 投影和两个 POST 路由。共享渠道筛选、参数归一化、锁价、扣款快照及来源隔离。沿用审核、配额和现有价格函数。补测网页重放、静态 API 和 Canvas 不受影响（A1–A3、A6）。
4. [ ] **走通两条路径**。直连事务写入和网关签名、校验、Go INSERT/冲突回读分别落地。验证同一内部请求重放、关停渠道、并发改价、交接前上传失败、网关明确拒绝、提交后超时。每种故障核对预留释放、余额、任务数、Worker 尝试数及退款归属（A3）。
5. [ ] **返回与回查**。核查 `gateway_response.go`、`gateway_wait.go`、`external-api.ts`、`external-api/images.ts`、`external-api/http.ts` 与 GET 路由。用模拟渠道和存储回放混合四图，核对结果顺序、URL、MIME 和 Base64 解码字节。复用 `gif_generation_test.go` 中的多帧样本及坏图测试（A4、A5）。
6. [ ] **完善说明**。更新 `src/components/api/api-key-console.tsx` 的示例或关联的公开 API 文档，给出可复制的生成、编辑和查询请求。同步 `docs/studio-gif.md`、生成契约规范及网关规范中旧的限制，说明首期仅 Images 支持（A6）。

## 验证

在仓库根目录执行。先运行定向测试，最后跑完整回归。数据库相关脚本只连可丢弃的隔离实例，上游和存储使用本地替身。

```sh
pnpm db:generate
pnpm verify:gateway:ts
pnpm verify:worker-contracts:ts
pnpm verify:gateway:go
pnpm verify:worker-contracts:go
pnpm verify:migrations
pnpm verify:gateway:db
pnpm verify:worker-contracts:db
pnpm exec tsc --noEmit
pnpm lint
pnpm test
git diff --check
```

| 测试维度 | 最少覆盖 |
| --- | --- |
| 接口与路径 | 两种网关模式各跑文生图、URL 编辑、文件编辑。核对两个无 v1 前缀的别名。 |
| 参数与路由 | 默认值、帧数 1/2/24/25、时长 40/50/55/1000/1010、非整数、空字符串、冲突别名、压缩、n=2、同名多渠道、未启用 v1。 |
| 结果与恢复 | 单动图、混合四图、坏图和有效动图混合、无有效动图、超过四项、25 MiB 边界、不可用原件、超时后切换网关模式回查、不同 Key 查询。 |
| 计费与兼容 | 默认价、自定义价、零帧加价、余额不足、并发重放和失败补偿。静态图、网页动图、Chat 和 Responses 回归。 |

交付时逐项列出 A1–A6 的用例、执行结果和未验证项。重点报告改价与扣款、退款与迟到提交的竞态，以及数据库迁移顺序。不要在此任务内运行生产迁移、发起真实付费生成或部署。
