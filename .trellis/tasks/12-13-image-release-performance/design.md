# 设计

## 镜像与启动

Docker 内启用 Next standalone，保留 public 和 .next/static。构建阶段直接继承依赖阶段。另行打包已锁定的迁移和运行脚本依赖，保留 Prisma 引擎、生成的 client、pg、适配器和初始化命令。运行脚本兼容源代码 next start 与容器 server.js。独立 Compose 启动避免二次迁移，内嵌顺序和信号处理不变。精简 Go 二进制，App 和 Worker 共享编译缓存。基础镜像版本不变。

## 验证与发布

在没有 packages 写权限的 verify-e2e 中按当前提交准备 linux/amd64 镜像，使用独立 BuildKit 缓存。复用本地 E2E_SKIP_BUILD 与独立 owner、网络和数据库，在同一 runner 中按时长均衡分组并发执行。默认本地入口继续支持原来的本地基础镜像 ID、禁拉取和串行模式。CI 不可选择性遗漏场景。

仅原仓库 main 推送在全部 E2E 成功后短期传递镜像归档，关联当前运行和构建输出。publish-images 保留原三项 needs 与 prepare/finish 检查。校验归档、平台、来源、revision、许可证、镜像身份与目标名称后只发布缺失的固定标签。固定 SHA 已存在时沿用已验证摘要。PR 不交付可发布制品，凭据只给发布任务。

## 边界

部署端继续使用相同的镜像名称和固定版本。保持与原生产 Compose 的兼容性，提供配置升级和回退说明。失败时禁止发布，无 schema 变化。独立记录冷缓存、热缓存和并发资源争用导致的时间差异。
