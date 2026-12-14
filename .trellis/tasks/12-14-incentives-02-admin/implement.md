# 后台激励配置与发放流水 · 执行计划

依赖 01 的规则、只读查询和审计契约。向 05 交付生效规则摘要，向 06 提供后台接入点。

- [x] 在 01 基础上增加配置与查询入口，更新 `src/tests/unit/admin-permission-routes.test.ts` 的路由清单。
- [x] 实现配置分组、独立开关、校验、冲突反馈、发放明细和修改日志，保留签到功能。
- [x] 验证已存站点配置、逐项启停、时间边界、撤权与桌面手机布局。

## 验证与交接

`pnpm exec vitest run admin-permission-routes.test.ts admin-permission-ui.test.tsx check-in.test.ts`，另跑新增配置接口与页面测试。

按[总计划](../12-14-creator-incentives/implement.md)记录验证结果及风险。检查失败时保留原始行为与已发流水，修复并复验后再交接。
