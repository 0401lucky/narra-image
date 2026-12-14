# 手机端布局与动效第一批 · 设计

基线 origin/main `b39182f62e9175b3223eb7aab5b7af48a1e5104c`（分支创建前已获取）；使用独立开发分支 `codex/mobile-layout-motion`，不与原排查或现有 PR 混合。以单 PR 作为交付目标，提交/推送前按项目确认流程，不合并。

| 子任务 | 文件边界 | 依赖 |
| --- | --- | --- |
| 01 后台概览 | /admin 概览网格、趋势图和待办；不改变 AdminFrame 共用导航 | 无，可并行 |
| 02 个人中心与手机顶栏、头像菜单 | settings 页面/组件、SiteHeader、共享 UserAccountMenu，同一代理负责防冲突 | 无，可并行 |
| 03 创作台生成记录 | generator-studio、WorkbenchHistoryRail、WorkbenchResultStage 等局部；不改顶栏和画布 | 无，可并行 |

现有公开首页使用共享头像菜单，但不得改精选组件、样式与既有动画参数。优先在组件边界内解决网格和触屏；不使用全局 overflow-x:hidden 作为补丁。限定动画为 transform/opacity；减少动效与已有暂停策略优先于装饰。权限控制和业务状态不挂在动画完成回调上。
