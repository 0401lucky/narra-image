# 实施计划：后台生成流水重构为 new-api 风格使用日志

## 执行步骤

1. **纯函数与查询层重构**
   - 更新 `src/components/admin/generations/filter-url.ts`：定义完整 `GenerationsFilterState`、支持所有新筛选字段与默认省略规则、时间范围解析。
   - 新增 `src/components/admin/generations/log-query.ts`：构建兼容原有默认契约的 Prisma `where` 与 `orderBy`。
   - 验证：纯函数模块无 `"use client"` 指令，边界输入可正确解析。

2. **汇总条与筛选控制台**
   - 新增 `src/components/admin/generations/generations-summary-strip.tsx`：4 格实时聚合 KPI 条，支持快捷跳转到失败/协调筛选。
   - 重构 `src/components/admin/generation-search-bar.tsx`：状态分段 Tabs + 基础检索 + 高级多维筛选（用户/模型/渠道/令牌/类型/入口/渠道模式/时间范围/排序）+ 已激活筛选 Chips 与一键重置。
   - 升级 `src/components/admin/cleanup-failed-button.tsx`：支持紧凑内联形态。

3. **new-api 风格使用日志表格与详情展开**
   - 新增 `src/components/admin/generations/generation-usage-log-table.tsx`：实现高密度日志表格、工具栏（刷新/每页条数/CSV 导出/失败清理/批量删除）、实体点击快筛、行内结构化展开详情、产物/视频/参考图预览、提示词弹窗与批量删除确认弹窗。
   - 更新 `src/components/admin/generations/generations-board.tsx` 与 `src/components/admin/admin-actions.tsx`：移除卡片视图（`GenerationAdminCard`），`GenerationAdminList` 对接新使用日志表。

4. **服务端页面集成**
   - 重构 `src/app/admin/generations/page.tsx`：移除 `ViewModeSwitch` 和卡片逻辑，集成多维查询、渠道名称映射、模型联想列表、实时统计汇总（含单测 mock 防御性降级）与新组件。

5. **测试完善与全量验证**
   - 更新并扩充单测：
     - `src/tests/unit/admin-generations-page.test.tsx`
     - `src/tests/unit/generation-search-bar.test.tsx`
     - `src/tests/unit/generation-admin-list.test.tsx`
     - `src/tests/unit/admin-diagnostics-and-tooling.test.ts`
   - 运行验证命令：
     - `pnpm vitest run src/tests/unit/admin-generations-page.test.tsx src/tests/unit/generation-search-bar.test.tsx src/tests/unit/generation-admin-list.test.tsx src/tests/unit/admin-diagnostics-and-tooling.test.ts src/tests/unit/admin-ui-foundation.test.tsx src/tests/unit/admin-core-operations.test.ts`
     - `npx tsc --noEmit`
     - `pnpm lint`
     - `pnpm test`（确保全量单测无回归）

6. **Spec 检查与总结汇报**
   - 检查 `.trellis/spec/frontend/admin-console.md` 是否需要同步记录新增日志筛选契约。
   - 汇总全部变更文件、核心改动点与验证结果向用户汇报。
