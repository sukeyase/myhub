# 第 23 阶段：通用资源包与统一内置查看策略

## 前置

第 22 阶段通过验收，`tsc --noEmit` 为零错误。第 16 阶段 MediaGroup 继续作为兼容基线。

## 目标

把当前 video 主资源的 MediaGroup 升级为通用 ResourcePackage，原生支持视频＋图片以及游戏＋视频/截图/补丁等组合，并把现有查看器接入统一资源包动作入口。

## 必须实现

- 设计时比较“扩展旧表”与“新建 resource_packages 表”，选择可无损兼容旧 MediaGroup 的方案。
- 主资源至少允许 video、game、manga/singleImage、novel；成员引用使用安全资源身份和表名白名单。
- 角色至少覆盖 primary、cover、gallery、alternateVideo、trailer、gameplay、walkthrough、screenshot、subtitle、audioTrack、patch、manual、saveData、attachment。
- 资源包单击默认展开，不自动播放或启动；播放、阅读、启动必须由明确按钮触发。
- 图片、漫画、PDF、TXT、EPUB、视频默认内置查看，同时保留系统默认打开；不支持格式安全回退外部程序。
- 复用第 20～21 阶段已有 ComicViewer、PdfReader、TextReader、EbookReader、视频窗口和 StorageBinding 守卫；不得重写一套平行查看器或把 resolvedPath 持久化。
- 搜索和推荐中同包多个成员命中时折叠为一个包，并标记真实命中成员。
- 支持跨卷部分可用状态；所有打开操作经过 StorageBinding 和 executeGuardedResourceAction，resolvedPath 不持久化。
- 解散/移除成员只改关系，不删除真实文件；真实删除留给第 25 阶段。

## 测试与完成标准

- 覆盖旧组兼容、游戏＋视频、视频＋图片、图书＋附件、角色约束、合并/拆分/换主资源事务、搜索推荐折叠、跨盘可用性和打开守卫。
- 数据库测试只用 `:memory:` 或临时目录；全量测试、`tsc`、Build 通过。
- 设计报告：`results/23-design-report.md`；完成报告：`results/23-result.md`。
