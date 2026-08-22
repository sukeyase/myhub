# 第 21 阶段设计更新 v4（2026-08-11）

本文件是 `21-design-report.md` 的权威增量修订，不改写已完成轮次的历史事实。

## 已完成

- Round 1：appearance/主题安全基础设施。
- Round 2A～2C：AppIcon 与正式 UI Emoji 归零。
- Round 3：导航分组、批量导入入口、无关主导航入口清理。
- Round 4A：主页与搜索页共享组件迁移；重复页头修复已验收。

## 剩余实施顺序

1. Round 4B：Favorites、CategoryCenter、Recent、Database、ResourceView、CategoryResourceView 的共享页头与状态组件迁移。
2. Round 4C：动态资源页、设置页、左右辅助区隐藏/弹出、个人媒体库布局；视频默认由 external 改为 internal，并保留外部打开。
3. Round 5：A/B/D 主题资产、主题包、Logo/背景/默认封面/空状态、毛玻璃与高 DPI/四语言真实视觉验收。

## 新增固定产品决策

- 禁止商务仪表盘风格；采用个人收藏柜/媒体书架/内容画廊。
- A/B/D 为正式主题方向，所有主题共享业务信息架构。
- 图片、漫画、PDF、TXT、EPUB、视频默认内置查看，同时保留系统默认打开。
- 音频默认 GlobalAudioPlayer；游戏/软件外部启动。
- 资源包单击展开、不自动播放/启动，但通用资源包数据模型延后至第 23 阶段，本阶段禁止提前修改 MediaGroup 数据语义。

## 阶段边界

- 第 21 阶段完成 UI、主题和现有查看入口的视觉/默认策略。
- 第 22 阶段清零 TypeScript 并拆分超大视图，不新增业务行为。
- 第 23 阶段实现通用资源包，解决现有 MediaGroup 不支持游戏＋视频的问题。
