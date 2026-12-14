# 图片公开、提示词共享与首次发布奖励 · 执行计划

依赖 01 的首次事实、结算和作者日额度。与 04 共用作者限额，向 05 提供投稿资格摘要。

- [x] 先建立父 PRD R2 表格的回归用例，验证虚假授权、空白与自动通过绕过原状态的风险。
- [x] 收敛三条图片路径到同一个首次发布判定，保留视频、作者授权、审核员权限与原返回结构。
- [x] 覆盖失败回滚、重放、下架、重复审核及混合 50 件批审，检查公开页面响应和缓存刷新。

## 验证与交接

`pnpm exec vitest run work-showcase.test.ts work-detail-page-privacy.test.tsx featured-public-contract.test.tsx admin-permission-routes.test.ts`，另跑新增三入口路由测试和真实 DB 并发测试。

按[总计划](../12-14-creator-incentives/implement.md)记录验证结果及风险。检查失败时保留原始行为与已发流水，修复并复验后再交接。
