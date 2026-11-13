# myhub（我的仓库） · 藏宝箱

**0.1.0** 是藏宝箱的首个独立版本，目前为 Windows x64 发布候选。把散在硬盘里的游戏、漫画、影音和想再看的网页放进同一个收藏库。用文件夹整理位置，用标签记住为什么留下，想找的时候直接搜索。

[0.1.0 开发源码](https://github.com/sukeyase/myhub/tree/codex/stage-20261111-integration-wip) · [使用说明](https://github.com/sukeyase/myhub/blob/codex/stage-20261111-integration-wip/green-resources-manager/docs/user-guide.md) · [验收状态](https://github.com/sukeyase/myhub/blob/codex/stage-20261111-integration-wip/green-resources-manager/docs/release-status.md) · [English](README_EN.md)

## 可以做什么

- 添加、批量导入和整理游戏、软件、图片、漫画、小说、音视频和书签，支持分类、标签、收藏和跨库搜索。
- 在应用内浏览媒体和续读漫画，给单条资源选择打开方式。
- 管理游戏启动与计时，支持自动关联及手动选择进程。
- 预览并回收受支持的本地文件与目录，也可以单独移除管理记录。
- 备份、校验与恢复管理数据库。支持 A/B/D 三套主题及局部毛玻璃。

## 资源组退出验证

早期开发快照记录的退休编号拼写和返回码已修复，创建对话框也已接入资源组的写入等待。当前隔离 Node 检查中 TypeScript 通过，七份定向测试 40/40。退出协议往返测试使用模拟桥接，真实 Electron 中资源组写入尚在进行时的退出流程仍待端到端验证。

本页介绍当前候选。开发源码、说明书与详细验收记录见上方阶段分支。项目自有代码使用 [MIT License](LICENSE)，第三方组件和素材各有归属。
