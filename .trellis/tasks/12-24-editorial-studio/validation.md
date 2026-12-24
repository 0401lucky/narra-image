# 本地验收记录（2026-12-24）

使用独立工作树与隔离数据。原始基线 `0cee63a25ad10acfebfb6decf100ba3c888aeb19`；所有功能修改均在 `aries/narra-editorial-studio` 本地分支完成，未 push/PR/合并远端/部署。`package.json`、lockfile、Prisma schema/migrations、Go Worker、运行时 contracts、发布容器配置均未改动。

## 完整集成与最终视觉增量

- `9a896039e55bc2cff2d1c1af6a5ccfb4b662ee9d`：锁定 `pnpm 10.32.1` + Prisma generate；TSC、全量 ESLint（0 errors、8 warnings）、全量非 DB Vitest `216 files / 2695 tests` 全通过。首轮发现 10 项合并后断言/焦点回归，已逐项修复并重跑全量取得上述通过，不略过原有用例。官方发布/迁移脚本 Node tests `68/68` 通过。
- `9f4dad8` 最后审美修正：精选图外署名与操作、模型按需展开、去除实质的跟手装饰；该提交仅改变 `gallery-card.tsx`, `gallery.module.css`, `featured-gallery.test.tsx`。最终八套相关测试 `137/137`、变更 ESLint、完整 Next.js 生产构建（包含 TypeScript、75 个静态页）全部通过。全量 2695 的证据来自上一集成快照，不冒充终审增量后重复跑过全套。

## 真数据库与真实浏览器

- 从空白 PostgreSQL 17.12 临时库运行项目 `pnpm db:migrate:deploy`，31 条 migration 实际成功，`prisma migrate status` 返回 up to date。创建独立假账号、29 条 owner 任务、他人私有作品反例、3 条公开样作记录、启用与禁用的提示词库模板。无真实账号或生产数据。
- 使用生产构建+同一进程环境中的临时 PostgreSQL、Chromium 158 + Playwright，最终快照通过 9 项浏览器场景：
  1. 桌面首页真实样式/场景切换、卡片无跟随变形、图外放大与触发器回焦、公开/隐藏提示词和访客实际跳转；
  2. 390×844 触摸模拟 + reduced-motion 首页无横向溢出；
  3. 1440×900 双结果原比例校样，放大、参考成功、草稿保留、关闭回焦；
  4. 手机结果加入参考后留图、去编辑、参考实际存在；
  5. 667×320 短横屏关闭/保存/加入按钮热区≥44×44px、图像 contain、返回键关闭大图保持原路由；
  6. 作品及启用/禁用库来源服务端权限重核，只主动确认填入；
  7. 把参考图加满后第17张加入失败仍留在看图器显示原因；
  8. 公开作品详情与提示词库实际点击只传 ID；
  9. 作品页首屏外的独有关键词命中、其他账户命中项不出现、查看后回原位置保留检索。
- 浏览器记录 `/api/generate` 请求数为 **0**，网络请求仅允许本机服务/本地数据。截图均为项目内置素材和模拟账号/作品。本次浏览器测试并非对真实渠道、外网图床、真实计费、iOS/Android 软键盘或线上部署的证明。

## 未验证项

本机无可运行的 Docker/Go 开发工具，因此没有执行依赖这些运行时的完整 `verify:ci` / `verify:e2e` 与 Docker-based DB/Worker 契约测试。真实手机的系统键盘与旋屏、低端 GPU 性能、生产渠道加载亦须用户审阅后在相应环境进行。未触发任何真实生成、扣费或退款。
