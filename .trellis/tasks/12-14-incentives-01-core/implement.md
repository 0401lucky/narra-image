# 积分激励规则、幂等发奖与积分流水 · 执行计划

本任务没有前置依赖。先对照父任务 R1–R3、R5 固化共享接口，供 02–06 使用。

- [x] 清点存量可验证事实，记录无法恢复的历史，制定兼容迁移及回退步骤。
- [x] 实现规则及事件契约、结算、每日上限、审核快照和查询，提供 02–06 可复用的类型与测试夹具。
- [x] 在隔离数据库验证迁移、并发、事务失败和计费交叉场景，向后续任务交接契约及可复现命令。

## 验证与交接

`pnpm db:generate`、`pnpm exec vitest run check-in.test.ts credits.test.ts`、新增服务单测、隔离 PostgreSQL 并发套件、`pnpm verify:migrations`。

按[总计划](../12-14-creator-incentives/implement.md)记录验证结果及风险。检查失败时保留原始行为与已发流水，修复并复验后再交接。
