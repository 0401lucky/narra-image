# 改造前实测

数据取自 2026-12-12 至 12-13 的 main push。时间按 GitHub job 首尾日志时间计算，含任务间间隔，排队时间另计。

| 提交与运行 | E2E | 发布 | E2E 起至发布结束 |
| --- | --- | --- | --- |
| [69321a1](https://github.com/0401lucky/narra-image/actions/runs/48949043526) | 19m10s | 3m19s | 22m36s |
| [b77aeef](https://github.com/0401lucky/narra-image/actions/runs/48983751218) | 20m28s | 3m15s | 23m52s |
| [fd897ea](https://github.com/0401lucky/narra-image/actions/runs/49071793834) | 20m38s | 3m12s | 23m58s |

最后一次 E2E 依次构建 App 298.6s、Worker 56.6s。11 个场景按 PASS 行合计 833.8s。建议按下列组合测量并行后耗时，同一组内串行，共用一对只读候选镜像，隔离每组数据库、网络与服务。

| 分组 | 旧运行中各场景耗时之和 |
| --- | --- |
| embedded、dedicated、conflict、schema、dbdown、propagate、canvas-embedded | 249.1s |
| canvas-dedicated、image-embedded | 329.4s |
| canvas-mismatch、image-dedicated | 255.3s |

这些数字没有计入并发时的 CPU、内存及 I/O 争用。不能由串行时长直接推导承诺的加速比。

生产 App 使用 containerd，docker image ls 显示 1.69GB，镜像 inspect Size 为 376545797 字节。docker history 的依赖层约 964MB、Next 输出 59.8MB、public 41.7MB、四个 Go 文件共 69.1MB。135 份 NFT 清单去重后的 node_modules 数据占用约 34MB，未计启动和运维脚本的额外依赖。

参考 [Next 输出追踪](https://nextjs.org/docs/app/api-reference/config/next-config-js/output)、[Docker 在 job 间传递镜像](https://docs.docker.com/build/ci/github-actions/share-image-jobs/) 和 [containerd 存储口径](https://docs.docker.com/engine/storage/containerd/)。
