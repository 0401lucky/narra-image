# 验收记录

- 基线：main `2a4543b`，没有数据库迁移、配置或响应格式变更。
- 在两次读取之间由另一条连接原子完成预扣转建单：旧代码同 Key 得到 404；修复后当前 GET 得到 pending，下次可读到已完成任务，其他 Key 在两端都得到 404。回查前后余额一致。真实任务命中不额外查询预扣。
- 同时刻逆序写入四份附件，API、我的任务详情、历史及 Studio 列表均返回 PNG、GIF、WebP、GIF；另测时间优先、同时间按 ID 排列、输入数组不变与普通任务保持原序。
- Vitest 定向 7 套 106 项通过（external-v1-routes、gateway-client、generation-serialization、studio-generations-api、conversation-generations-api、generation-cancel-route、image-presentation）；tsc --noEmit 和改动文件 ESLint 通过。
- 一次性 PostgreSQL 19.0、合成用户/密钥/任务、31 条存量迁移全量应用、worker-contracts-db 8/8 通过。首次与其他检查并行时已有的计费测试超过 20 秒，新增交接测试通过；保留阈值，独立重跑整套通过。
- 本模块未验证 Docker、生产版本数据库及真实上游或付费任务；没有改动 Go、页面组件、生产数据或部署。
