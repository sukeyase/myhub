# 第23阶段｜核心首页信息架构与视觉重构实施边界设计 Codex 独立验收

- 验收编号：ACCEPT-041
- 对应设计：PLAN-041
- 日期：2026-08-19
- 结论：**通过**

## 独立核对

本轮只验收设计，不验收生产 UI。设计报告已明确：

- 首页最终采用 App 全局左导航 + 页面级中央内容 + 页面级右上下文栏的职责分离。
- 首页不复制资源页 `useResourceCollection`、`useResourceEnrichment`、保存双轨、媒体组 echo 抑制或批量导入状态机。
- 右栏只承载详情、文件夹、资源包成员概览、相似推荐和导入入口；批量导入流程始终由 App 全局宿主独立居中承载。
- 四级内容层级（主卡、普通卡、紧凑最近项、推荐列表项）和空/加载/错误状态均有明确规则。
- A/B/D 共享结构骨架，第24阶段再处理主题资产与视觉精修，不把主题差异简化为换色。
- App.vue 与 GenericResourceView.vue 在任一实施小阶段中互斥；首页系列 H1～H5、App 系列 S1～S3、GRV 系列 G1～G4、收尾 T1～T3 均有语义化标题、白名单、禁止触碰面和验收标准。
- 顺序明确为 `P1 → P2 → H1 → H5 → S1 → S3 → G1 → G4 → T1 → T3`，H 系列通过前不得开始 S/G/T。

## 范围与基线

- 报告声明未修改生产代码、测试、路由、IPC/preload、数据库、主题 CSS、视觉资产、桌宠冻结区或 `MASTER-PLAN.md`；实际未发现设计以外的本轮授权修改。
- `git diff --check` exit 0（仅既有 LF/CRLF 提示）。
- HEAD 仍为 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`。
- `origin.pushurl=DISABLED`，`push.default=nothing`。
- `SaveData/database.db`、应用根 `Backups/`、`pet-data.json` 与桌宠冻结区保持既定基线。

## 结论与下一步

PLAN-041 设计通过。下一步只允许实施：

`第23阶段｜首页工作区外壳与三栏骨架接入`

该小阶段只能修改 `pages/HomeView.vue`、首页工作区壳组件、必要 i18n、定向测试及文档；禁止修改 App.vue、GenericResourceView.vue、主题 CSS、路由、IPC、数据库和桌宠冻结区。
