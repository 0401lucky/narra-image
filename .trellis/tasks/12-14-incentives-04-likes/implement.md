# 图片获赞与点赞里程碑 · 执行计划

依赖 01 的唯一事件、限额和锁顺序。与 03 共享作者当日总额，向 05 提供累计有效贡献和档位进度。

- [ ] 补足点赞关系删除后再创建、历史活跃赞与切换期间并发下架的基线。
- [ ] 接入同人贡献限制、独立单赞和档位结算，保留互动响应及现有视频分支。
- [ ] 验证多连接竞争最后额度、同档位与不同档位，检查客户端只看到正常点赞结果。

## 验证与交接

`pnpm exec vitest run work-like-route.test.ts featured-gallery-likes.test.tsx featured-public-contract.test.tsx`，另跑新增里程碑与隔离 DB 并发测试。

按[总计划](../12-14-creator-incentives/implement.md)记录验证结果及风险。检查失败时保留原始行为与已发流水，修复并复验后再交接。
