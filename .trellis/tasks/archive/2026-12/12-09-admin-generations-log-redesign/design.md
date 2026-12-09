# 技术设计文档：后台生成流水重构为 new-api 风格使用日志

## 1. 模块边界与目录结构

保持职责清晰、服务端/客户端边界严格隔离（避免 RSC Client Reference 违规）：

| 文件路径 | 环境 | 职责 |
|---|---|---|
| `src/components/admin/generations/filter-url.ts` | 纯 TS（无 `"use client"`） | 全量筛选类型定义（`GenerationsFilterState`）、URL 参数解析与构造（`parseGenerationsSearchParams` / `buildGenerationsFilterUrl` / `hasActiveExtraFilters` / `buildGenerationsExtraParams`）、时间范围计算纯函数 |
| `src/components/admin/generations/log-query.ts` | 服务端纯 TS | 根据 `GenerationsFilterState` 构造 Prisma `where` 与 `orderBy`，保证无扩展筛选时 `visibleWhere` 与历史默认结构完全一致 |
| `src/app/admin/generations/page.tsx` | Next.js Server Component | 权限校验、解析参数、并行查询日志列表/总数/聚合统计/渠道与模型选项，渲染页头 + 汇总条 + 筛选栏 + 日志表 + 分页 |
| `src/components/admin/generation-search-bar.tsx` | Client Component | new-api 风格多维筛选控制台：快捷状态 Tabs、基础搜索行、可展开/常驻高级筛选网格（用户/模型/渠道/令牌/类型/入口/渠道模式/时间范围/排序）、已激活筛选 Chip 条 |
| `src/components/admin/generations/generations-summary-strip.tsx` | Server/Pure Component | 顶部 4 格紧凑实时汇总 KPI 条（命中与成功率、消耗积分合计、平均耗时与进行中、失败与需协调快捷入口） |
| `src/components/admin/generations/generations-board.tsx` | Client Component | 协调使用日志表与 `GenerationDiagnosticDrawer` |
| `src/components/admin/generations/generation-usage-log-table.tsx` | Client Component | new-api 风格高密度使用日志表：工具栏（刷新、每页条数、CSV 导出、失败清理、批量删除）、紧凑日志表格、点击实体一键筛选、行内可展开详情、缩略图/视频/参考图灯箱、提示词弹窗、批量删除确认弹窗 |
| `src/components/admin/admin-actions.tsx` | Client Component | 保留被其他页面引用的组件与共享 helper；`GenerationAdminList` 作为薄封装/重导出指向新使用日志表（保持单测与导入稳定），删除已废弃的 `GenerationAdminCard` |
| `src/components/admin/cleanup-failed-button.tsx` | Client Component | 支持 `compact` 紧凑模式以无缝融入日志工具栏，同时保留弹窗确认与 Toast 反馈 |

## 2. 查询契约与数据流

### 2.1 URL 参数规范
- `page`: 正整数，默认 `1`（在 URL 中 `1` 省略）
- `pageSize`: `20 | 50 | 100`，默认 `20`（默认省略）
- `q`: 通用关键词
- `status`: `"" | "ALL" | "SUCCEEDED" | "ACTIVE" | "FAILED" | "COORDINATION"`
- `type`: `"" | "TEXT_TO_IMAGE" | "IMAGE_TO_IMAGE" | "TEXT_TO_VIDEO" | "IMAGE_TO_VIDEO"`
- `source`: `"" | "WEB" | "API"`
- `mode`: `"" | "BUILT_IN" | "CUSTOM"`
- `channelId`: 具体 `ProviderChannel.id`
- `model`: 模型名称（模糊匹配 `contains`, `insensitive`）
- `user`: 用户筛选（匹配 `userId` / `user.email` / `user.nickname`）
- `token`: API 令牌筛选（匹配 `apiKey.name` / `apiKey.keyPrefix`）
- `range`: `"" | "today" | "24h" | "7d" | "30d" | "custom"`
- `from` / `to`: ISO 日期或 `YYYY-MM-DD` / `YYYY-MM-DDTHH:mm`（仅在有值时生效）
- `sort`: `"newest" | "oldest" | "credits_desc" | "retries_desc"`，默认 `"newest"`（默认省略）

### 2.2 Prisma 查询与向后兼容策略
1. **默认查询形状保护**：当且仅当没有传入 `status`、`type`、`source`、`mode`、`channelId`、`model`、`user`、`token`、`range`、`from`、`to` 中任意一项时，`visibleWhere` 严格沿用原有的 `withSearch(defaultStatusClause)`，确保 `admin-generations-page.test.tsx` 等契约不变。
2. **字段脱敏白名单**：
   - `providerChannel.findMany` 仅 `select: { id: true, name: true, slug: true, models: true, defaultModel: true, isActive: true }`，绝不查 `apiKeyEncrypted`。
   - `generationJob.findMany` 的 `include` 新增 `apiKey: { select: { id: true, name: true, keyPrefix: true } }`，绝不查 `keyHash`。
3. **单测 Mock 防御性降级**：
   - 新增的 `db.generationJob.aggregate`（统计总消耗积分）、`db.providerChannel.findMany`（渠道选项与名称映射）均先检测 `typeof fn === "function"`，在只 mock `findMany` + `count` 的轻量单测中优雅降级为默认值而不抛错。
4. **统计汇总数据**：
   - `totalCount`: 当前 `visibleWhere` 命中总数
   - `succeededCount`: `visibleWhere` 与 `{ status: SUCCEEDED }` 的交集计数（计算成功率）
   - `totalCreditsSpent`: `aggregate({ where: visibleWhere, _sum: { creditsSpent: true } })`
   - `pendingCount`: 当前搜索范围内进行中任务数
   - `coordinationCount`: 当前搜索范围内 `HANDOFF_UNKNOWN` 协调任务数
   - `failedMatchCount`: 当前筛选范围内的失败数
   - `avgDurationMs`: 基于当前页已完结记录（有 `completedAt`）计算的平均耗时

## 3. 交互与视觉设计细节

- **色彩与视觉语言**：遵循 NARRA Studio 管理台暖燕麦色系（`#faf7f1` 表头与展开面板、`#ffffff` 数据行、`#e5dec9` 细边框、`#c25934` 主强调、`#b54722` 积分数值等宽字体），状态/类型/耗时采用低饱和柔和语义徽标（翡翠绿成功、天蓝进行中、琥珀黄协调、玫瑰红失败、紫罗兰视频）。
- **new-api 风格日志体验**：
  - 时间列精确到秒（`MM-DD HH:mm:ss`），单行紧凑对齐。
  - 模型列采用等宽彩色 Tag，悬停提示完整模型名，点击立即按该模型筛选。
  - 渠道列直接显示解析后的真实渠道名称（如 `主力生图渠道`），而非仅笼统显示「内置渠道」，点击可按渠道筛选。
  - 用户/令牌列同时清晰呈现用户身份与 API Key（`Key 名称 · 前缀`），点击可快速按该用户或令牌过滤。
  - 耗时列直观呈现端到端用时并按延迟分层着色（`<10s` 绿、`10-30s` 琥珀、`>=30s` 橙红），附带重试次数标记。
  - 支持点击行首/操作区「展开」按钮就地展开结构化日志面板（Prompt/负向词、完整参数、任务 ID 一键复制、错误信息、直达只读排障抽屉）。
  - 移动端提供紧凑日志卡片流，避免横向溢出。

## 4. 风险与回滚点

- **风险 1**：部分旧测试断言了卡片视图按钮或旧 URL 格式（`view=card`）。
  - **对策**：同步更新直接测试卡片视图的旧用例，并保留 `buildGenerationsFilterUrl` 对纯函数/RSC 边界的强断言。
- **风险 2**：筛选参数增多导致 URL 冗余。
  - **对策**：默认值（`page=1`、`pageSize=20`、`sort=newest`、空字符串字段）一律省略，保持 URL 简洁干净。
- **回滚点**：改动严格收口在 `src/app/admin/generations/page.tsx`、`src/components/admin/generations/*`、`src/components/admin/generation-search-bar.tsx`、`src/components/admin/cleanup-failed-button.tsx`、`src/components/admin/admin-actions.tsx` 及对应单测，无数据库迁移、无外部接口破坏。
