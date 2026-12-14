# 用户激励中心与投稿提示 · 执行计划

依赖 02 的生效规则、03 的首次资格、04 的有效赞与里程碑进度。沿用 01 的实际流水。

- [ ] 补齐作者投影与收入、追回类型，检查合并排序和原筛选逻辑。
- [ ] 实现投稿说明及个人中心进度、明细、关闭、封顶和空状态，保留历史记录。
- [ ] 用两位作者的隔离数据验证本人刷新、越权、隐私和窄屏交互。

## 验证与交接

`pnpm exec vitest run personal-center.test.tsx work-detail-panel.test.tsx work-detail-page-privacy.test.tsx featured-public-contract.test.tsx`，补充用户中心数据、全关态和真实页面检查。

按[总计划](../12-14-creator-incentives/implement.md)记录验证结果及风险。检查失败时保留原始行为与已发流水，修复并复验后再交接。
