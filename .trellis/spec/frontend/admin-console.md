# Admin Console UI & API Contracts

> 管理后台（`/admin/*` 与 `/api/admin/*`）的视觉层叠、组件原语、只读排障边界与接口脱敏契约。

---

## 1. Scope / Trigger

- **适用范围**：`src/app/admin/**`、`src/components/admin/**`、`src/app/api/admin/**`、`src/lib/server/admin-overview.ts` 以及 `src/app/globals.css` 中的 `.admin-console` 样式层。
- **触发条件**：新增后台页面/弹窗/抽屉/Tab、修改后台导航与面包屑、新增或变更 `/api/admin/*` 接口、处理生成任务后台排障或作品批量审核时必须遵守本规范。

---

## 2. Signatures

### 2.1 Admin UI Primitives (`src/components/admin/`)

- 路由与导航真源：`src/components/admin/constants.ts`
  - `ADMIN_NAV_GROUPS`、`ADMIN_SETTINGS_LINKS`、`ADMIN_COMMAND_ITEMS`
  - `resolveAdminBreadcrumb(pathname: string): AdminBreadcrumb`
  - `isAdminNavItemActive(pathname: string, href: string): boolean`
- 统一交互原语（`src/components/admin/ui/*`）：
  - `AdminPageHeader({ eyebrow, title, description?, icon?, badge?, actions? })` — 全站后台唯一的 `<h1>` 出口（顶栏面包屑使用非标题语义节点，避免双 `<h1>`）。
  - `AdminModal` / `AdminConfirmDialog` — `createPortal(..., document.body)` + `role="dialog"` + `aria-modal="true"` + `Escape` 关闭与滚动锁；后台严禁使用 `window.confirm` / `window.alert`。
  - `AdminDrawer({ open, onClose, title, eyebrow?, description?, width?, footer?, children })` — 右侧滑出详情与排障抽屉（`width: "md" | "lg" | "xl"`）。
  - `AdminTabs` / `AdminLinkTabs` — 基于 `motion.div` `layoutId` 的分段滑块导航。
  - `AdminSwitch` — 标准 `role="switch"` + `aria-checked` 开关。
  - `useAdminToast()` — 返回 `{ toast, success, error, warning, info, dismiss }`，Provider 外调用时退化为空操作以兼容独立单测渲染。

### 2.2 Cross-Layer Admin APIs

- `GET /api/admin/system-status` → `{ data: { summary: AdminShellSummary } }`
- `GET /api/admin/users/[id]` → `{ data: { user: UserDetailPayload } }`（按授权范围返回关联数据）
- `PATCH /api/admin/users/[id]/role`：仅最高管理员；入参 `{ role: "ADMIN" | "USER", permissions?: AdminPermission[], version: number }`；返回 `{ data: { user: { id, email, role, adminPermissions, adminAccessVersion, isSuperAdmin } } }`。授予或编辑 ADMIN 必须明确传非空权限集；撤销 USER 清空权限。
- `POST /api/admin/works/batch-review` → 入参 `adminWorkBatchReviewSchema`（`action`, `items: Array<{ id, mediaType: "image" | "video" }>`, `reviewNote?`），返回 `{ data: { updatedCount, updatedIds, skippedCount, skippedIds } }`
- `GET /api/admin/generations/[id]` → **严格只读**单任务排障与 `GenerationAttempt` 轨迹查询（严禁暴露写方法）
- `GET /api/admin/redeem-codes/batches/[id]` → `{ data: { codes, redemptions } }`

---

## 3. Contracts

### 3.1 敏感字段脱敏契约（Redaction Allowlist）

- `GET /api/admin/users/[id]` 必须使用显式 Prisma `select` 白名单，**严禁**查询或返回 `User.passwordHash`、`ApiKey.keyHash`、`SavedProviderConfig.apiKeyEncrypted`。
- `GET /api/admin/generations/[id]` 与 `/admin/generations` 页面查询渠道/令牌元数据时必须使用显式 Prisma `select` 白名单，**严禁**查询或返回 `GenerationJob.providerApiKeyEncrypted`、`ProviderChannel.apiKeyEncrypted`、`ApiKey.keyHash`。
- **Worker v1 协调保护契约**：对于 `contractVersion >= 1` 且 `handoffState === "UNKNOWN"`（或 `errorCode === "HANDOFF_UNKNOWN"`）的任务，后台只允许通过 `GenerationDiagnosticDrawer` 提供只读证据展示、复制排障摘要与跳转 `/admin/users?q=<email>` 人工补偿入口，严禁在后台新增强制退款、状态改写或物理删除绕过接口。

### 管理员分项权限契约

- 用户角色和权限应从数据库校验，不以登录 Cookie 角色或界面是否隐藏作为凭据。敏感设置、密钥、删号及授权管理仅限最高管理员；旧管理员不会隐式获得新权限。
- 页面、API、导航、命令面板和摘要的权限边界一致。鉴权应早于数据查询；关联记录按模块权限限制，未授权的模块不出现在资料抽屉。
- 版本冲突必须阻止覆盖。权限变更及审计记录应在同一数据库事务提交，下次请求生效；显式区分编辑权限与撤销管理员。
- 图片清理由独立权限 `storage.cleanup` 和页面 `/admin/storage-cleanup` 控制；显示在桌面、移动侧栏及命令面板。委派管理员可以查看必要的存储用量、预览并确认手动清理，查看或停止自己发起的手动任务。容量、全站保留策略和自动计划仍由最高管理员在 `/admin/settings/storage` 配置。不要自动给已有管理员补发新权限。

### 3.2 CSS 层叠与动效性能契约（Tailwind CSS v4）

- `.admin-console` 下的元素级默认规则（`table`、`thead`、`input`、`select`、`textarea`）必须包裹在 `@layer components` 中，确保组件上的 Tailwind 工具类（如 `bg-transparent`、`rounded-full`、`border-dashed`）不会被未分层选择器覆盖。
- 后台概览的外层列和趋势/待办的嵌套网格，窄屏使用可收缩轨道（例如 `grid-cols-1` / `minmax(0, 1fr)`）；表格或图表必要的最小宽度只在有边界的组件内横滚，不用页面级 `overflow-x:hidden` 盖住 KPI 或操作。验收同时检查文档宽度、重点操作的真实点击范围和局部滚动。
- 顶栏按钮、状态和用户标识的默认 `display` 也必须放进 `@layer components`，不能覆盖断点上的 `hidden` / `inline-flex`；窄屏必须保留可点击的侧栏菜单按钮。
- **同色系温暖浅色色阶契约**：侧边栏（`.admin-sidebar-panel`）采用暖燕麦浅色渐变（`#f2ece4` → `#ebe4da`）搭配 `1px solid #e5dec9` 细描边；主菜单文字使用深暖褐灰 `#292524`，分组小标题使用中暖灰 `#8c827a`，选中态采用浅赤陶橙底色 `#f9e6df` 搭配品牌橙红 `#c25934`。`AdminTabs` / `AdminLinkTabs` 等分段切换控件统一采用浅燕麦灰轨道（`#efeae2`）配纯白浮起滑块（`#ffffff`），严禁在后台重新引入大面积纯黑/深褐黑（`#1f160f` / `#231810`）色块。
- 禁止在列表普通卡片 `.admin-console .studio-card` 上挂载 `backdrop-filter: blur(...)` 或默认 `:hover { transform: translateY(...) }`；仅可点击导航卡显式添加 `.admin-card-interactive`，仅顶栏/模态框/抽屉/Toast 等少量浮层使用 `.admin-floating-surface`。
- 积分与强调数值统一使用 `--admin-ink-credit: #b54722`（浅底对比度 ≥ 4.5:1）配合 `font-mono tabular-nums`。

### 3.3 部分模块 Mock 兼容契约（Vitest Guardrails）

- `src/components/admin/ui/*` 与共享弹窗组件只允许 `import { motion } from "motion/react"` 并使用 `motion.div`，**禁止**静态导入 `AnimatePresence`（既有单测如 `admin-work-image-refresh.test.tsx` 仅部分 mock `{ motion: { div } }`）。
- 后台页面组件（如 `AdminWorksPage`、`AdminInvitesPage`、`AdminRedeemCodesPage`、`AdminApiPage`）的 `props?: { searchParams?: Promise<...> }` 应设为可选，且服务端筛选条优先采用 `<form action="/admin/..." method="get">` + `AdminLinkTabs`，避免在仅 mock `{ redirect, notFound }` 的隐私回归测试中因调用 `useRouter()` 报错。
- **RSC Client Reference 边界契约**：严禁在 `src/app/admin/**` 等 Server Component 中直接调用从 `"use client"` 模块导出的工具函数（Next.js 生产运行时会抛出 `Attempted to call ... from the server but ... is on the client`）。双端共用的纯函数与类型（如 `src/components/admin/generations/filter-url.ts`、`src/components/admin/generations/log-query.ts`、`src/components/admin/storage/utils.ts`、`src/components/admin/constants.ts`）必须抽离到无 `"use client"` 指令的独立模块中。

---

## 4. Validation & Error Matrix

| 条件 | 行为 / 状态码 |
|------|---------------|
| 未登录或封禁账号请求受保护的后台 API | `401` + `{ error }` |
| 受保护的后台 API 缺少角色或所需权限 | `403` + `{ error }`；不执行业务读写 |
| 权限更新提交了过期版本，或目标账号已不处于可授权状态 | `409` + `{ error }`；刷新后核对并重试 |
| `GET /api/admin/users/[id]` 或 `GET /api/admin/generations/[id]` 目标不存在 | `404` + `{ error: "用户不存在" \| "生成任务不存在" }` |
| `POST /api/admin/works/batch-review` 含状态不匹配或已不存在的条目 | 合法条目正常更新并刷新 `revalidateTag("featured-works", "max")`，非法条目归入 `skippedIds` 返回 `200` |
| `/admin/generations` 未传 `status/type/source/mode/channelId/model/user/token/range/from/to` 扩展筛选参数 | `visibleWhere` 保持原始结构不变（隐藏普通 `FAILED`，保留 `HANDOFF_UNKNOWN`）；页面统一以使用日志表格视图呈现，不再保留卡片视图 |

---

## 5. Good / Base / Bad Cases

- **Good**：`GenerationDiagnosticDrawer` 打开 `HANDOFF_UNKNOWN` 任务时展示 `attempts` 列表中的 `providerRequestId`，引导管理员核对上游账单后点击链接跳往用户页手动补分。
- **Base**：`AdminWorksBoard` 不传 `activeStatus` 时回退展示全部三个分区（`PENDING` / `TAKEDOWN_PENDING` / `FEATURED`），传入 `activeStatus` 时仅渲染当前队列并支持多选批量审核。
- **Bad**：在 `src/components/admin/` 中调用 `window.confirm()`、在 `GET /api/admin/generations/[id]` 中直接 `findUnique({ where: { id } })` 未加 `select` 导致泄漏 `providerApiKeyEncrypted`、或在 `globals.css` 顶层无 `@layer` 覆盖 `.admin-console input`。

---

## 6. Tests Required

- `src/tests/unit/admin-ui-foundation.test.tsx`：验证 18 个后台路由的面包屑解析、`AdminModal` Portal / `Escape` 关闭、`AdminToastProvider` 与 `⌘K` 命令面板。
- `src/tests/unit/admin-core-operations.test.ts`：断言 `GET /api/admin/users/[id]` 的 `select` 不含 `passwordHash` / `keyHash`；断言 `POST /api/admin/works/batch-review` 支持图文+视频混合处理与 `skippedIds` 容错。
- `src/tests/unit/admin-diagnostics-and-tooling.test.ts`：断言 `GET /api/admin/generations/[id]` 的 `select` 不含 `providerApiKeyEncrypted` / `apiKeyEncrypted`；断言多维筛选与 `admin-generations-page.test.tsx` 默认查询同时成立。

---

## 7. Wrong vs Correct

#### Wrong

```tsx
// 1. 静态导入 AnimatePresence 破坏部分 mock 单测
import { AnimatePresence, motion } from "motion/react";

// 2. 无 select 全表返回导致加密密钥下发至前端
const job = await db.generationJob.findUnique({ where: { id } });
```

#### Correct

```tsx
// 1. 仅使用 motion.div 保证动效与部分 mock 单测兼容
import { motion } from "motion/react";

// 2. 显式白名单 select 物理隔离敏感哈希与加密密钥
const job = await db.generationJob.findUnique({
  where: { id },
  select: { id: true, status: true, errorCode: true, errorMessage: true /* ...allowlist */ },
});
```
