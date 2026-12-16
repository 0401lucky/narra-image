# 前端状态管理

## 1. 适用范围与触发条件

- 适用于组件状态（本地状态、跨组件共享、服务端数据）的存放位置与读写约定。
- 新增全局 store、把数据源从 server 移到 client、或改变轮询/缓存方式前，必须先读本规范。

## 2. 现状（真实模式）

- **不使用应用全局状态库**（无 redux / jotai / react-query）。React Flow 的传递依赖 zustand 仅封装在渲染库内部；账户任务/草稿仍由挂载的 React 工作台控制器持有，不能直接将库 store 作为业务状态。
- 状态分三层：
  1. **服务端数据**（事实来源）——Server Components 直接查 `@/lib/db`（Prisma），`serialize` 成纯 JSON 后作为初始 props 传给 client 组件。
  2. **本地 UI 状态**——`useState`，只在组件内可见。
  3. **客户端刷新数据**——client 组件经 `/api/*` 轮询/提交后更新本地状态。

## 3. 服务端数据 → 客户端传递

- Server Components 负责初始数据，禁止在 client 侧重复查询全量：

```tsx
// src/app/works/page.tsx（server）
const [initialPage, counts, myVideos] = await Promise.all([
  listUserWorksPage({ userId: user.id, limit: 24 }),
  getUserWorksCounts(user.id),
  db.generatedVideo.findMany({ ... }),
]);
const currentUser = serializeUser(user);
return <MyWorksBoard currentUser={currentUser} ... />;
```

- 传递前必须 `serialize`（见 `src/lib/prisma-mappers.ts`），把 Date/枚举转成纯 JSON 类型，禁止把 Prisma 实体直接传 client。

## 4. 客户端状态与刷新

- 交互后需要刷新列表/结果时，client 调 `/api/*` 拿到结果后更新本地 `useState`，或触发轮询 hook。
- 长任务（图片/视频生成）用轮询 hook（`useImagePoller`）消费 `GET /api/me/generations/{id}`，命中终态停止；刷新数据不从数据库直连。
- 视频工作台（`VideoStudio`）的历史选中项和草稿独立：切换面板或选择历史不覆盖草稿。仅显式「载入失败参数」可回填，替换已有草稿须确认，图生视频要求重选首帧；此操作不能发起 `POST /api/generate`。显式提交的迟到回执不能覆盖在途编辑或新的历史选择。
- `restoreVideoDraft(job, channels)` 还原旧视频时同时匹配原尺寸和 `normalizeGenerationSize` 后的尺寸（如 1080×1920 → 1088×1920、720×720 → 816×816）。模型、时长、尺寸或原渠道不能唯一匹配时保留现有草稿并提示，不静默换用默认值。回归见 `video-studio.test.tsx`。
- 需要在多个子组件间共享的派生状态由**容器组件**（如 `create/generator-studio.tsx`）持有，经 props 下发，不引入全局 store。

## 5. 服务端 props → 本地状态：同步边界

**核心约定**：server props 是**首屏初始值**，不是运行期的持续真相。`router.refresh()` 每次都会下发**新引用的数组/对象**，即使数据内容没变。

### 5.1 同步 effect 必须加挂载守卫

把 server props 用于初始化会话、分页和选择状态的 effect，必须只跑一次，否则每次 `router.refresh()` 都会重跑并覆盖用户的本地操作。图片可用性的窄事实合并见 §5.4，不能据此替换整份本地列表。

```tsx
// src/components/create/generator-studio.tsx
// Good：只在挂载时用初始 props 决定会话视图，之后以本地状态为准
const didInitSessionRef = useRef(false);
useEffect(() => {
  if (didInitSessionRef.current) return;
  didInitSessionRef.current = true;
  const target = initialConversations.find((s) => s.id === readLastActive()) ?? initialConversations[0] ?? null;
  if (!target) return;
  setActiveSessionId(target.id);
  setSessionGenerations(resolveGenerations(target, initialGenerations));
  // 依赖仍需列出（eslint exhaustive-deps），守卫负责阻止重跑
}, [initialGenerations, initialConversations]);
```

```tsx
// Bad：依赖是 props 数组，每次 refresh 都会重跑，把用户操作覆盖回服务端旧快照
useEffect(() => {
  const target = initialConversations[0];
  if (target) { setActiveSessionId(target.id); setSessionGenerations(...); }
}, [initialGenerations, initialConversations]);
```

**Why**：典型症状是「删除会话后内容又冒出来」「点新建对话后被拉回旧会话」——都是服务端旧快照覆盖了本地状态。

### 5.2 不要在渲染期读 localStorage

`localStorage` 只能在挂载后读取，**不能**放进 `useState` 惰性初始化器：client 组件同样经历 SSR，服务端拿到 `null`、客户端拿到真实值，会造成 hydration 不一致。这正是 §5.1 用 effect（而非惰性初始化）的原因；effect 内 setState 可用 `// eslint-disable-next-line react-hooks/set-state-in-effect` 抑制（项目既有写法）。

### 5.3 全局列表不能当作"兜底展示"数据源

创作台的旧最近 50 条 generation 查询曾同时承担会话恢复，不能当作历史栏专用查询直接删除。画布任务先验证 `src/lib/server/conversation-generations.ts` 和 `GET /api/me/conversations/:id/generations`，再将 `create/page.tsx` 替换为有界会话摘要及一个指定会话的首批内容。

新加载器按 `userId + conversationId` 查询，使用不可变 `(createdAt,id)` 游标；默认 50、最多 100 条。游标同时校验账户、conversation scope 和 parent ID。`use-conversation-generations.ts` 通过账户/选择/请求轮次及 AbortSignal 拒绝迟到页面，明确显示加载/错误和更早记录入口，合并时保留已接收任务及较新的终态。导航的 `generationCount` 不等于当前加载的 ID 数量。

fetch 与 JSON 解析共用 `STUDIO_READ_TIMEOUT_MS=30000` 截止；超时显示错误并释放请求/loading，重试保留失败的原游标和已加载内容。取消需同时结束等待和保护迟到 continuation，不能假设底层 Promise 一定遵守 AbortSignal。

禁止把跨会话/画布的全局列表、孤儿记录或所有 canvas runs 投影为局部内容。创作台桌面历史栏和手机「最近图片」标签均保持移除；删除会话只移除组织归属，任务和图片仍保留在「我的作品」。空会话或无活跃会话只展示空状态。旧无查询参数的全局 generation API 仍兼容原调用方，不作为新加载器的兜底。

**反例（已修复的 bug）**：会话列表为空时，把 `initialGenerations` 中 `conversationId` 为 NULL 的"孤儿"generation 全部倒进中间对话流。由于删除会话的后端语义是 `onDelete: SetNull`（图保留、归属置空），"删光会话"会触发该兜底，把**此前所有会话的图聚合在同一屏**，看起来像删除失效。

```tsx
// Bad：会话为空就把全局列表当兜底
if (stored.length === 0 && orphans.length > 0) {
  setSessionGenerations(orphans);
  return;
}
// Good：会话为空就展示空状态；保留的历史图由作品页承载
```

**回归测试**：`src/tests/unit/generator-studio-session-history.test.tsx`、`src/tests/unit/conversation-generations-api.test.ts`、`src/tests/unit/use-conversation-generations.test.tsx`。

### 5.4 图片可用性、当前地址与用户界面状态分开合并

- 图片清理不改变 `GenerationJob.updatedAt` 或终态；不能只按任务时间戳判断新旧。`mergeImageAvailabilityState(previous,incoming)` / `mergeImageAvailability(previous,incoming)` 按不可变图片 ID 保留 `cleaned`，迟到的 `available`、旧终态和缺字段缓存均不能复活已清理图片。临时 `unavailable` 在新数据明确恢复可用时可以恢复。
- `use-studio-jobs`、会话分页、Canvas runtime/缓存合并都使用同一规则；只合并媒体事实，不覆盖提示词、计费、选中节点或场景编辑。缺失解析结果不能把已经观察到的 cleaned 状态清掉。
- 合并必须收敛：`GeneratorStudio` 会把会话对象注册到 `useStudioJobs`，再将返回的 canonical 对象交回会话缓存。没有媒体变化时直接保留 incoming canonical，不无条件 `{...generation}` 或重建 images；否则每次 `canonical !== generation` 都再次 update/publish，两个缓存会无限回写。任务时间/终态的优先级保持原样，只有媒体事实确实变化才产生对应新对象。
- `MyWorksBoard` 的新 server props 可以给本地列表中同 ID 的作品补充 availability 和当前 url。迁移会出现 available→available 但地址变化，不能仅比较可用性。用明确的新 props 引用/值守卫触发本组件内的窄状态更新，保留已加载分页、游标、搜索、筛选、选择和已删除记录；不重新赋值 `items = initialItems`，也不写无守卫的 props-sync effect。
- 放大图和下载操作按当前列表/runtime 中该图片的可用性和地址决定，不能继续使用打开弹层时缓存的旧对象。`AdminWorksBoard` 按打开的 ID 从当前 works 取值。接收到 cleaned 后关闭或禁用失效查看器操作。
- `useFeaturedGallery` 不累计分页。同 viewer / 游标下的新 RSC 公开快照是当前页事实，撤下的作品和收回的提示词不可继续出现在卡片。相同值的新数组不重置本地重试；确实变化的快照阻止旧请求覆盖，同 ID 保留卡片点赞本地状态并合并不可逆的 cleaned。viewer 或游标变化重挂载。
- 必测：同/旧时间戳终态覆盖、缺字段缓存、unavailable 恢复、RSC 同 ID 清理更新、已打开大图、加载第二页后刷新仍保留分页/搜索/选择、已删除条目不被 server 初值复活。完整 `generator-studio-origins` 的同账户新 props 和迟到终态用例还验证两套缓存实际组合后能停止回写；两个 hook 的独立状态断言不能替代它。

| 原状态 / 新数据 | 媒体结果 | 本地界面状态 |
| --- | --- | --- |
| cleaned / available 或旧缓存 | cleaned | 保留用户选择与已加载数据，禁用图片消费 |
| unavailable / 明确 available | available | 保留界面状态，可恢复图片消费 |
| available / 新当前副本地址 | 使用新 URL | 保留分页/选择，已开查看器与下载随同 ID 更新 |
| 本地已删除条目 / 新初始页包含它 | 不重新插入 | 保留本地删除决定 |

### 5.5 创作台扁平生成记录、隐藏删除与按张计费契约

1. **适用范围 / 触发条件**：修改 `/create` 工作台记录列表、隐藏删除、图生图多图输出（`1..4`）或按张计费逻辑时必须遵循本节。
2. **签名（DB / API / Hook）**：
   - DB：`GenerationJob.studioHiddenAt DateTime?` + `@@index([userId, studioHiddenAt, createdAt(sort: Desc)])`（纯追加可空列，不影响 `contracts/media/v1/schema.json` 与历史 Worker）。
   - Server loader：`listStudioGenerations({ ownerId, limit = 30, cursor })`（`src/lib/server/studio-generations.ts`），过滤 `userId = ownerId`、`studioHiddenAt: null`、`generationType IN (TEXT_TO_IMAGE, IMAGE_TO_IMAGE)`，使用带 owner/scope 校验的 `(createdAt, id)` 游标分页（最大 `100`）。
   - API：
     - `GET /api/me/generations?scope=studio&cursor=...&limit=...` 返回 `{ data: { generations, hasMore, nextCursor } }`；无 `scope` 参数时保留旧返回结构。
     - `POST /api/me/generations/hide`（body `{ ids: string[] }`，`1..100`）仅对当前用户终态（`SUCCEEDED`/`FAILED`）记录写入 `studioHiddenAt`，返回 `{ data: { hiddenIds, skippedPendingIds } }`；绝不删除 `GenerationJob`/`GenerationImage` 或影响 `/works` 与计费审计。
   - Billing：`calculateGenerationCost({ providerMode, generationType, builtInCreditCost, videoCreditCost, count = 1 })` 对内置图片任务收取 `builtInCreditCost × count`（`count` 严格限制 `1..4`，文生图与图生图统一）；视频保持 `videoCreditCost`（`count = 1`）；自填 API 为 `0`；失败/取消全额退还 `creditsSpent`。
   - Hook：`useWorkbenchRecords` + `useStudioJobs.registerWorkbench` 维护扁平记录、多选隐藏、游标翻页（`STUDIO_READ_TIMEOUT_MS = 30_000`）；中栏草稿与左栏记录选中解耦（切换记录/提交不清空草稿，仅 `+ 新建` 清空、`复用参数` 回填）。
3. **校验与错误矩阵**：
   - 隐藏请求包含 `PENDING`/`PROCESSING` 记录 → 跳过不隐藏，返回 `skippedPendingIds` 并提示先取消生成。
   - 隐藏请求包含他人记录 ID → 查询条件绑定 `userId`，静默忽略且不越权写入。
   - 隐藏请求 `ids` 为空或超过 `100` → `400` 中文校验错误。
   - 轮询返回 `{ url: "", availability: "cleaned" | "unavailable" }` → `generation-item.ts` 的 `isImage()` 允许非可用图片 `url` 为空串，避免整条轮询响应被类型守卫静默丢弃。
4. **Good / Base / Bad**：
   - Good：点击左栏记录仅切换右栏 `生成结果`；`router.refresh()` 到达时仅通过 `recordState.receivedInitial !== initialGenerations` 在渲染期窄合并同 ID 媒体事实，并通过 `hiddenIdsRef` 阻止本地已隐藏记录复活。
   - Base：历史对话内/孤儿图片任务因 `studioHiddenAt IS NULL` 自动展示在扁平记录中，无需回填迁移；旧 `/api/me/conversations/*` 路由保留兼容。
   - 换组过渡只消费当前用户主动选中不同记录的意图。轮询、删除回退、刷新和同项重复选择不触发；过渡仅装饰当前组，不保留可点、可下载的旧图或重挂草稿，也不覆盖原生成显影状态。
   - Bad：在 `isImage()` 中用非空 `isIdentity(value.url)` 校验已清理图片导致 `cleaned` 更新被丢弃；或在 `IMAGE_TO_IMAGE` 链路硬编码 `count = 1` / 按次而非按张扣费。
5. **必需测试**：`src/tests/unit/studio-generations-api.test.ts`、`src/tests/unit/credits.test.ts`、`src/tests/unit/parse-generate-request.test.ts`、`src/tests/unit/generation-item.test.ts`、`src/tests/unit/generator-studio-{conversations,edit,feedback,origins,ratio,retry-cancel,session-history,canvas}.test.tsx`、`worker/internal/worker/{generation_test.go,gateway_test.go}`。
6. **错误 vs 正确**：
```ts
// Wrong：已清理图片 url 为 "" 时被 isIdentity 过滤掉，导致轮询无法收敛为 cleaned
isIdentity(value.url)

// Correct：非可用图片允许空串 url，保留 availability 供单调合并
(value.availability === "cleaned" || value.availability === "unavailable"
  ? isString(value.url)
  : isIdentity(value.url))
```

## 6. 表单状态

- 表单输入用受控 `useState` 或 FormData；提交前用 zod schema（`src/lib/validators.ts`）校验，错误消息中文。
- 提交结果错误用 `Alert` 组件（`variant` 区分 error/warning/success/info）展示，不写裸 `alert()`。
- React Flow 节点输入、renderer-only dimensions、双模式草稿/运行生命周期遵循 [Canvas Studio](./canvas-studio.md)。被动外部 store 转发的受控文本必须保证原生事件内同步 value，防止 IME 被旧值写回打断。
- `useCanvasEditor(view,controller)` 的 feature-local registry 由 owner/controller 生命周期持有，并以 `useSyncExternalStore` 订阅；不是应用全局 store 或第二份 canonical scene。目标 key 为 `[ownerId,canvasId,nodeId]`，允许字段仅 model/size/outputCompression/negativePrompt/seed，不含 API key/CAPTCHA。
- raw 参数与 custom-size-open 意图放在懒 renderer 之上，Close/节点/模式/横竖屏改变不清除。提示词即时进 domain，本地自动保存仍只保存已接受 domain；未应用参数仅内存，必须显示 pending/refresh-loss，不冒充账号 snapshot 已保存。
- `editor.applyPending(canvasId,nodeId?)` 返回 `CanvasFieldCommitResult`；先验证捕获范围的所有字段，再应用/清除同一版本 raw input，然后既有 Run/Save 才捕获。非法值保留/focus，迟到 ACK 不能清除后来编辑。显式空 Custom 与已接受 canonical `auto` 分开。
- 受控 parameter 与 prompt 外部更新均须保护 focused composition；正常 blur/compositionend 再同步。viewport/media 只更新 CSS/手势展示，不改变 controller permission/lifetime，也不把 Move preview、测量、指针或 editor UI 写入 scene。

## 7. 禁止与常见错误

- 禁止为了"省事"引入全局 store——先评估是否能用 server 初始数据 + 容器组件 props 解决。
- 禁止 client 组件直接 `import { db } from "@/lib/db"` 或查 Prisma——数据只能来自 props 或 `/api/*`。
- 禁止把可复用业务数据缓存在组件外部模块级变量（跨请求泄漏）。
- 禁止在 server 与 client 间传递非序列化值（Date 实例、Buffer、函数）。
- 禁止写无守卫的"server props → 本地 state"同步 effect（见 §5.1），也禁止用全局列表给局部视图做兜底展示（见 §5.3）。
