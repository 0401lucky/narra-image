# 后台激励配置与发放流水 · 设计

遵循[共享设计](../12-14-creator-incentives/design.md)的事件、权限、兼容和回退约定。

- 沿用 `src/app/admin/benefits/page.tsx`、`src/components/admin/` 与 `src/app/api/admin/benefits/`。同步导航、面包屑、权限说明。`benefits.manage` 校验覆盖页面和接口，`showcase-config` 继续仅限 `owner`。
- 服务端校验字段白名单与版本，同事务保存配置和操作日志。UI 复用后台开关、确认框、提示、分页及错误状态。用户摘要不下发内部规则与审计。
