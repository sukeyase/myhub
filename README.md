# 藏宝箱

藏宝箱是一款面向个人收藏者的桌面资源管理应用，用于整理本机的游戏、软件、图片、漫画、电影与番剧、小说、音频、网站等内容。应用为资源条目提供分类、标签、搜索、筛选和收藏等入口，并按资源类型使用现有的查看、阅读、播放或系统打开方式。

## 项目方向

- 保留 Vue 与 Electron 技术栈。
- 保留 A、B、D 三套主题与现有角色视觉。
- 以本地收藏管理为核心，按资源类型逐步完善浏览与使用流程。
- 藏宝箱作为独立个人项目维护；不以原作者的 DLC 或官方扩展名义发布。角色、作品、主题素材与第三方组件各自保留原有权利归属。

## 当前开发状态

项目仍在整合开发中。有限的漫画 CBZ 导入与冷启动阅读位置已有实机结果；网站缺失资源筛选和自定义启动配置提示的最新小修尚未独立测试。完整测试、最终 Windows 安装包与跨主题验收均未完成。已有 0.7.5 安装包早于当前源码，不能作为当前版本的验收结果。

查看[当前开发与验收状态](green-resources-manager/docs/release-status.md)，了解已经验证的范围和仍待验证的部分。

## 技术与开发入口

应用源码位于 [green-resources-manager](green-resources-manager/)。项目使用 Vue 3、Electron、TypeScript 与 Vite；应用依赖与脚本见 [package.json](green-resources-manager/package.json)。构建通过只说明对应源码可以构建，不代表 Windows 安装包或全部业务流程已验收。

## 许可证与第三方归属

- 本项目自有代码采用 [MIT License](LICENSE)。该许可不替代第三方内容各自的许可与归属说明。
- 项目集成 [Ruffle](https://ruffle.rs)。对应版本随源码保留 [Ruffle 说明](green-resources-manager/src/third-party/ruffle-nightly-2025_12_20-windows-x86_64/README.md) 与 [许可证文件](green-resources-manager/src/third-party/ruffle-nightly-2025_12_20-windows-x86_64/LICENSE.md)。
- EPUB 阅读器设计参考 [vue-epub-reader](https://github.com/lyh-create/vue-epub-reader)。
- 其他依赖遵循各自上游许可证；请查看其包内声明及项目依赖清单。