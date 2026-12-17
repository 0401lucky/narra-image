# 数据流和边界

`/api/me/avatar` 无对象存储时将 JPEG/PNG/WebP data URL 写入 `User.avatarUrl`。首页 `Home` / `FeaturedPage` 通过 `getFeaturedGallery` → `listFeaturedWorksPage` → `serializeFeaturedWork` → `FeaturedGallery` / `GalleryCard` 将其传入 SSR 图像及客户端 props。登录态头像经 `getViewer` → `SiteHeader` 有同类路径。历史 `GenerationImage.url` 也可能携带原图数据；对象存储或图床 URL 本身并非该内嵌数据。

在公开展示边界投影为媒体 URL，不全局改变生成任务、工作台、画布或管理序列化。独立媒体入口重新检查头像作用域与作品可见性、可用性，再读取历史二进制；版本参数用于缓存失效而不是授权。缩略图转换受尺寸、格式及输入体积约束；查看完整作品时沿用原图，不以缩略图替换下载。非首屏使用懒加载。
