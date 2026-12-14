# 02 个人中心、手机顶栏与头像菜单动效 · 设计

`src/app/settings/page.tsx` 与 `settings/personal-center.tsx` 的嵌套网格用可收缩轨道约束分区导航；切换、键盘聚焦和页面滚动分开。紧凑 `marketing/site-header.tsx` 的窄屏品牌与积分呈现，保留入口，重点覆盖长昵称和大积分。 `marketing/user-account-menu.tsx` 在默认页和首页共用；头像右上锚点轻淡入并落位 4–6px（约 160–220ms），收起更短（约 120–160ms），箭头同步，没有弹跳。退场立即不可点/不可聚焦，结束卸载，不把隐藏头像长期注入 DOM。不改登录、登出、角色和导航，本地尊重系统减少动效，首页兼容已有动效暂停。短屏菜单限高、内部可滚；Escape 还焦，方向键、Home/End、Tab 离开行为清晰；点击其他入口不强行夺焦。
