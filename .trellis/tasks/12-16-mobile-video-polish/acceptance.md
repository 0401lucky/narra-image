# 视频工作台专项验收

基线：`origin/main@2a4543bd6d6a9fb4c952f86b8579a42595d65b9b`。改动限视频前端、测试和 Trellis 记录，无数据库、服务端 API、计费或权限改动。

## 自动检查

- 七套定向 Vitest 共 40 个用例通过（含 9 个新用例）。执行：`vitest run src/tests/unit/video-{studio,stage,generating-progress}.test.tsx src/tests/unit/use-image-poller.test.tsx src/tests/unit/page-transition-and-nav.test.tsx src/tests/unit/proxy-video-route.test.ts src/tests/unit/featured-video-serialization.test.ts --maxWorkers=1`。
- `eslint src/components/video src/tests/unit/video-studio.test.tsx`、`tsc --noEmit` 通过。
- 并发验证期间首次 Next 构建的类型检查进程收到 SIGKILL。改为串行、仅验证子进程设 `CIRCLE_NODE_TOTAL=2 RAYON_NUM_THREADS=1 UV_THREADPOOL_SIZE=2`，完整 `next build` 成功；横屏修正后的最终构建亦通过（类型检查、单 worker 页面采集、75/75 静态页面）。未修改构建配置。

## 浏览器

隔离 PostgreSQL 19 空库应用 31 条迁移，合成用户、成功及失败历史；本地生产构建 `/video`，Chromium 158。用本地合成视频与模拟上传回执、下载和轮询响应，不访问真实渠道。

| 视口 | 播放器横向范围（CSS px） | 结果 |
| --- | --- | --- |
| 320×568 | 16–304 | 通过 |
| 390×844 | 16–374 | 通过 |
| 844×390 | 38–806 | 通过 |
| 568×320 | 16–552 | 通过 |
| 1440×900 | 528–1296 | 通过，桌面双栏 |

- 每个视口验证历史选择、实际播放时间推进、下载返回字节一致、取消和确认替换、图生视频需重选首帧、文生视频手动确认才发出唯一一次提交。移动端切回参数时移除播放器，保留编辑内容。
- 568×320 长错误在结果面板内部滚动可达操作，滚轮后页面背景位移仍为 0；横屏播放器完整落在结果区内。568→1440→390 改变视口后草稿保留。
- 额外模拟任务从等待到成功，观察到 1 次 POST、1 次 GET；无重复生成。新单测另覆盖旧参数尺寸映射、渠道歧义、断网、图片上传、迟到响应和并发点击。

未验证：真机软键盘及系统手势、站外媒体与真实 Turnstile、付费生成、生产部署。此处为视频子任务验证，不等于全仓 CI。
