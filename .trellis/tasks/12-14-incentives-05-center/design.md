# 用户激励中心与投稿提示 · 设计

遵循[共享设计](../12-14-creator-incentives/design.md)的事件、权限、兼容和回退约定。

- 归属 `src/lib/server/user-center.ts`、`src/lib/user-center-types.ts`、`src/components/settings/`、`src/components/works/work-showcase-controls.tsx`。复用既有积分面板与样式映射。
- 作者专属摘要由服务端读取并最小化下发，区分现行配置、实际收益和净变动。不能在组件中写死示例数值或通过隐藏控件代替服务端脱敏。
- 合并前各类来源要能覆盖全局最近 20 条。核对 `personal-center.tsx` 的本地状态和刷新同步，保留签到与兑换后的反馈。
