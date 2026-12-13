# 接手验收：候选镜像交接与发布

## 验证范围

- 已合入的基线：`2bad02faa0924ec23bee4cf6ed703892ab67dd0c`（[PR #6](https://github.com/0401lucky/narra-image/pull/6)；[PR 工作流 #40](https://github.com/0401lucky/narra-image/actions/runs/49083137753)；[main 工作流 #41](https://github.com/0401lucky/narra-image/actions/runs/49083320532)）。
- 本地续改：E2E 在无写权限的 job 中加载并校验两份候选归档，输出各自的 Docker image ID。CI 的各组在启动场景前核对这两个 ID。三组即使一致指向另一份镜像，也不能视为通过。
- 发布端不变：仍从当前运行的 artifact 下载归档并验证 SHA-256；已有固定标签经身份验证后复用。Docker 本地 image ID 与归档 SHA-256、GHCR manifest digest 不是同一个值。
- 工作在独立检出目录；未操作使用者的工作树，未向 GitHub/GHCR 写入或部署。GitHub 工作流是合并时已经自动触发的基线验证，不覆盖本地续改。

## 可复现的验证与数据口径

1. 锁定依赖后运行 `node --test scripts/tests/*.test.mjs`；完整源码校验运行 `pnpm verify:ci`。
2. 在有 Docker 的 Linux 执行 `pnpm verify:e2e`；GitHub 并行路径见工作流内的 `Run verify:e2e` 步骤。核对 11 个独立场景均通过一次、3 组均退出成功、没有清理失败。整个 E2E job（含构建与归档交接）和纯场景步骤应分别计时。
3. 对前后两个固定 SHA 的 **linux/amd64** runtime manifest 分别汇总 `layers[].size`，报告压缩传输字节数；若为 index，则用 linux/amd64 子清单，不计 attestation。该值不等于 containerd 的本地存储占用；本地占用须在同版本、同 image store、同口径下另测。
4. 重跑复用由单测模拟已有固定 SHA、部分缺失、身份不匹配和缺失/破损的归档。未为了验收主动重跑有写权限的发布 job。

## 实测记录

- 本地续改：Node 24.24.0；`node --test scripts/tests/*.test.mjs` 共 68 项全部通过，其中新用例覆盖 CI 缺少或提供无效 ID，以及所有组一致指向错误镜像的情况。
- 当前云环境没有 Docker 客户端/守护进程，未在本地运行容器流程。GitHub Actions 基线已完成 Linux/amd64 App 与 Worker 的构建、归档加载及身份核验；`verify:ci` 与 `verify:migrations` 已通过。
- PR 工作流 #40：11 个场景全部通过，并行场景步骤约 5 分 41 秒；按设计不发布。main 工作流 #41：11 个场景和 3 组全部通过；E2E job 约 9 分 13 秒（含构建、核验和归档交接），纯场景步骤约 5 分 42 秒。旧版 E2E job 为 20 分 38 秒。
- 旧版 `fd897ea` 从 GHCR 匿名读取并核验固定标签的身份：App 压缩层合计 376,528,870 字节，Worker 36,841,776 字节；这不是基线报告中 1.69 GB 的解包占用。不得用对比两种口径来计算减幅。
- main #41 发布成功。发布 job 约 41 秒；从 E2E job 首行到发布 job 末行约 10 分 01 秒，旧版同口径 23 分 58 秒，约缩短 58%。整个 E2E job 约缩短 55%。
- 发布 job 下载通过测试的制品，重新核对两份归档 SHA-256 与镜像身份，再推送固定标签。日志确认 App/Worker 均通过匿名验证并提升了 `latest`；另外通过无凭据 GHCR 请求重新验证了同一对固定 SHA 的 digest 和层大小。

| 镜像（linux/amd64） | 旧版压缩层字节 | 新版压缩层字节 | 减少 | 新版 manifest digest |
| --- | ---: | ---: | ---: | --- |
| App | 376,528,870 | 166,213,961 | 55.9% | `sha256:a00df0ba9b75e823b2652f99e7aadafd003f55759fc53df730aa645b406d8c30` |
| Worker | 36,841,776 | 21,180,753 | 42.5% | `sha256:a037983e95c5b61a06c493690e46d7bed958cceb57be0838653023dc43abcd0d` |

### 尚未实测

- 新版在部署机上的实际解包占用，不能据此宣布达到 500–800 MB 的本地存储目标。
- 真实发布重跑复用固定标签，仅有模拟测试；未主动重跑发布。
- 候选 ID 绑定补丁未推送，尚无针对该补丁的 GitHub CI 或 Docker E2E；本地 68 项 Node 测试和变更文件 ESLint 已过。main #41 的结果仅覆盖 `2bad02f`。
- GHCR 发布不等于已部署；未触碰生产环境。
