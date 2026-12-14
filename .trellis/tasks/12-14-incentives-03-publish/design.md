# 图片公开、提示词共享与首次发布奖励 · 设计

遵循[共享设计](../12-14-creator-incentives/design.md)的事件、权限、兼容和回退约定。

- 负责 `src/app/api/me/works/[id]/showcase/route.ts`、`src/app/api/admin/works/[id]/review/route.ts`、`src/app/api/admin/works/batch-review/route.ts` 和共用图片状态写入服务。
- 复用 `src/lib/work-showcase.ts` 的合法状态校验。在事务内检查归属及当前状态，只对自动 `PRIVATE → FEATURED` 或审核 `PENDING → FEATURED` 竞争首次事实，不能按目标状态单独判断。
- 在首次记录中固化当时的共享资格，不以当前可见性、`featuredAt`、奖励流水存在与否推断。落库最小事实，禁止复制提示词。批量逐件同事务完成状态更新与发放，提交后再刷新 `featured-works`。
