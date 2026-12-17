# 验收记录

完整根因、测量协议、按端的对照结果及上线回滚见 [首页性能交接](../../../docs/homepage-payload.md)。

基线 `e5e523903e7b2470998288568e25eb270370c5cc`；修复分支 `codex/homepage-payload`。生产模式同库匿名 HTML 20,856,628 → 108,755 B；Gzip 15,652,492 → 18,367 B；RSC 10,402,565 → 29,481 B；无大段 Base64。Desktop / mobile 媒体交互和独立授权检查通过。未执行 GitHub CI、容器镜像 E2E 或生产变更。
