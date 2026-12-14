# 图片获赞与点赞里程碑 · 设计

遵循[共享设计](../12-14-creator-incentives/design.md)的事件、权限、兼容和回退约定。

- 主入口 `src/app/api/works/[id]/like/route.ts`。保留切换语义与 `{ liked, likeCount }`，不得将切换操作误宣称为幂等。发奖幂等独立于当前 `WorkLike` 的存在状态。
- 在事务内重新核对图片公开状态与 `job.userId`。与下架、同时点赞串行判定，首次贡献按图片和互动者永久去重。按有效贡献增量越过固定档位触发，不能用当前可变点赞总数直接领奖。
