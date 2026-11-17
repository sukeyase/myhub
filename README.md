# myhub（我的仓库） · 藏宝箱

> 给硬盘里的收藏安排一个家。

有些游戏放在「新建文件夹 (17)」，有些漫画看到一半，还有些网页打开三个月都舍不得关。藏宝箱把这些收藏摆上同一个 Windows 书架。给它们分类、贴 Tag，想找的时候敲几个字，想看的时候点开就行。

[使用说明](green-resources-manager/docs/user-guide.md) · [验收状态](green-resources-manager/docs/release-status.md) · [English](README_EN.md)

应用内帮助页提供常用操作和设置说明。

## 书架上能放什么

- **随手收藏。** 游戏、软件、漫画、图片、影视、小说、音频和网页都能放进库里。用文件夹整理位置，用 Tag 记住「为什么要留」，跨库搜索时再按大类缩小范围。
- **接着看。** 支持的图片、漫画、小说与视频有应用内入口，也可以给条目配置外部程序。漫画阅读进度可保存。
- **整理有分寸。** 右键分别提供管理记录操作和受支持本地资源的回收站操作。数据库可创建独立快照，Windows 目录版已实测从快照恢复并重启。
- **换种心情。** A、B、D 三套主题有各自的图标和画面，局部毛玻璃可在设置里调整。

## 当前版本

藏宝箱的首个独立版本定位为 **0.1.0**，当前为 Windows x64 发布候选。便携冷启动、卸载重装保留资料、数据库备份恢复等流程已有实测记录。详细覆盖见[验收状态](green-resources-manager/docs/release-status.md)。

应用使用 Vue 3、Electron、TypeScript 和 Vite。开发入口与测试分层见[应用目录](green-resources-manager/README.md)和[测试说明](green-resources-manager/docs/testing-layers.md)。

## 许可证与第三方归属

藏宝箱由 sukeyase 在 myhub 下维护。新增自有代码采用 [MIT License](LICENSE)。仍沿用的 GreenResourcesManager 代码遵循[原许可证](LICENSE.upstream.txt)。界面组件、角色素材及其他依赖的归属见[版权与来源说明](NOTICE.md)。

- Flash 兼容由 [Ruffle](https://ruffle.rs) 提供。[随包说明](green-resources-manager/src/third-party/ruffle-nightly-2025_12_20-windows-x86_64/README.md) · [许可证](green-resources-manager/src/third-party/ruffle-nightly-2025_12_20-windows-x86_64/LICENSE.md)
- EPUB 阅读器设计参考 [vue-epub-reader](https://github.com/lyh-create/vue-epub-reader)。
