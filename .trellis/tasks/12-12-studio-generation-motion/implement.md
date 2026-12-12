# 实施与验证计划

## 开始条件

- [ ] 用户看过本轮范围和 `preview.html` 的设计说明，明确批准进入实现后，再执行 `python ./.trellis/scripts/task.py start .trellis/tasks/12-12-studio-generation-motion`。
- [ ] 核对当前任务和 `git status --short`，保留既有 `.gitignore`、`.serena/project.yml` 和其他用户改动。仅改工作台交互相关文件。

## 实施顺序

1. [ ] 为 `generation-item`、结果区和工作台测试补齐显示状态、时长校准、取消未决与确认、切换记录、图片就绪与不重播的用例。以当前 `generator-studio-retry-cancel`、`generator-studio-feedback` 等为基准保留原断言。
2. [ ] 在 `create/types.ts`、`create/generation-item.ts` 补齐可选取消字段及校验。复用已有序列化数据。为历史和结果区共用展示判定，确认旧数据、缺失错误码、已清理媒体及终态优先规则。
3. [ ] 将星鲸、纸鹤和绘本三张透明 WebP 放入工作台专用静态资源目录。按任务 ID 稳定选取一套，验证同一记录刷新和回看时一致，页面只加载当前插画。在 `create/parts` 按预览实现分层游动、折翼、翻页、光效联动、一次性点按反馈、轻量星芒、局部 CSS 与顶栏计时子组件。连接工作台结果区的空闲、等待、取消、失败、成功分支。按实际容器适配短卡，隐藏时暂停，切换或卸载时清理。
4. [ ] 统一等待与出图的媒体框。逐图接入加载、就绪、出错、迟到与减少动效处理，保留媒体可用性和原有放大、下载、拖拽、加入参考图、尺寸提示。
5. [ ] 完成提交按钮和历史栏反馈。检查 `generator-studio.tsx` 的取消请求只更新对应任务，移动端能在结果区看到取消失败提示。保留原有选择和轮询，不改请求负载。
6. [ ] 执行定向测试、静态检查及浏览器验收，复查改动边界。仅记录实际跑过的验证，分清演示、模拟响应和真实任务。

## 验证命令

在仓库根目录按顺序执行，覆盖新增用例和工作台已有回归。产品验证在实现后进行。

```powershell
pnpm exec vitest run src/tests/unit/generation-item.test.ts src/tests/unit/generator-studio src/tests/unit/use-studio-jobs.test.tsx src/tests/unit/use-image-poller src/tests/unit/workbench-result-stage --testTimeout=30000
pnpm exec vitest run src/tests/unit/studio-generations-api.test.ts src/tests/unit/generation-cancel-route.test.ts src/tests/unit/generation-serialization.test.ts src/tests/unit/credits.test.ts src/tests/unit/parse-generate-request.test.ts
go -C worker test ./internal/worker
pnpm exec tsc --noEmit
pnpm lint
git diff --check
```

## 浏览器与验收

| 需求 | 操作与通过条件 |
| --- | --- |
| R1 | 从鼠标、键盘各提交一次。模拟提交延迟和失败。核对请求次数、草稿、提交按钮、积分、选中记录与手机结果页切换。 |
| R2 | 以 390px 手机、1024px 紧凑三栏和 1440px 桌面查看 1 至 4 张，包含 1:1、16:9、9:16、21:9、自动尺寸。确认顶栏无挤压、序号清楚、卡片不溢出。用三条不同插画的记录核对首次加载和循环衔接，检查鲸尾连接、鹤翼折线与翻页弧度。切记录、刷新、后台恢复时插画选择稳定，跨分钟计时准确，无第二套轮询。 |
| R3 | 分别模拟缓存命中、慢图、单张加载失败、不可用图片、等待期间切换记录、旧图 URL 变化、取消被拒绝、延迟取消、立即取消、失败后重新生成。确认无假成功、无重播、无跨记录事件、无阻塞，检查图片用户操作和历史列表。 |
| R4 | 记录正常动效开始、中间帧和结束后的变换、透明度与媒体框尺寸。检查点按、连续激活、点按中途出图、插画加载失败和隐藏页恢复。减少动效时应去掉装饰循环和点按入口。只用键盘操作，检查焦点、状态播报及计时的静默语义。 |

## 风险与回退点

优先检查取消与终态竞争、换图时旧事件、手机隐藏面板仍在挂载、自动比例变化和触摸操作。使用本地合成记录与现有样图，不消耗真实积分。若新动效影响操作，先撤下装饰和显影并保留可见的实际图像。若状态有误，单独撤回本次展示判定与取消反馈，原有服务端和轮询逻辑保持完整。
