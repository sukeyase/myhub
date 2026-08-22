# GreenResourcesManager 分阶段开发任务索引（2026-08-15 复核修订版）

本目录保存 GreenResourcesManager 私人版本的阶段任务和历史报告。第 1～20 阶段保留为已实施历史；第 21 阶段之后已根据真实 Electron 运行问题、核心功能故障和 UI 重做需求重新规划。

**第 21 阶段及之后的唯一有效开发方案是 [MASTER-PLAN.md](./MASTER-PLAN.md)，实时进度和下一步以 [CURRENT-STATE.md](./CURRENT-STATE.md) 为准。** 原第 21～30 阶段文件、带日期的旧路线图、旧设计报告和旧结果报告只作历史证据；冲突时不得继续按旧文件直接启动任务。

任何功能、视觉、主题、优先级、代码或验收调整，都必须在同一轮更新 `CURRENT-STATE.md`；范围、阶段顺序或完成标准变化时同时更新 `MASTER-PLAN.md`。这是阶段完成门禁，不是可选的文档整理。

## 固定安全规则

- 私人项目，禁止 commit、push、publish、创建 PR 或上传 GitHub。
- `origin.pushurl` 必须保持 `DISABLED`，`push.default` 必须保持 `nothing`。
- 基线 HEAD 保持 `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；不得 reset、checkout、restore、stash、clean 或覆盖已有未提交修改。
- 测试只能使用 `:memory:` 或临时目录数据库，禁止访问或修改用户真实 `SaveData`。
- Windows 是当前唯一桌面目标，不要求 macOS。
- 新功能保持本地优先、默认离线、无遥测、无云端推荐；远程功能不得默认暴露到公网。
- 数据库表名、IPC 通道、资源类型、分类类型必须使用显式白名单，禁止把用户输入拼接成 SQL 表名或命令。
- 每阶段先检查真实代码和 `git diff`，不得只按文档假设当前状态。

## 每阶段工作流

每一阶段开启一个新的 DeepSeek 或 Claude Code 对话。第一次只要求检查与设计，不修改项目代码：

```text
请先完整阅读：
1. C:\Users\34036\Desktop\codex\DEEPSEEK_DEVELOPMENT_SPEC.md
2. C:\Users\34036\Desktop\codex\PRIVATE_ROADMAP.md
3. C:\Users\34036\Desktop\codex\GreenResourcesManager\deepseek-tasks\README.md
4. C:\Users\34036\Desktop\codex\GreenResourcesManager\deepseek-tasks\当前阶段文件.md

这是私人项目。严格遵守 README 的安全规则。本轮只检查真实代码、git diff、现有测试和当前阶段依赖，输出实施前设计报告到当前阶段指定路径；不要修改项目代码，不要开始后续阶段。报告必须列出数据模型、迁移、IPC/类型/UI 链路、错误码、并发与回滚、测试矩阵、文件清单和不做事项。
```

设计报告由 Codex 验收通过后，再让实现模型在同一阶段实施。完成报告保存到 `deepseek-tasks/results/NN-result.md`。阶段验收必须实际运行测试、构建、必要的 `node --check`、`git diff --check`，并复核数据库文件未变及 Git 安全配置。

当前第 21 阶段实时状态不再写死在本索引中，请读取 `CURRENT-STATE.md`。截至 2026-08-15，最新实施报告记录为 247 个测试文件、4781 passed、4 skipped、0 failed，Build 通过，仍有 35 条 TypeScript 历史诊断；这些只是待 Codex 独立复验的实施证据，不自动代表阶段通过。

Codex 已并行完成第 21 阶段的一部分基础设施：A/B/D 三套内置主题运行时、539 个纯运行时主题文件（522 SVG、14 PNG、3 manifest）、主题图标安全解析、背景与 D 角色面板、可隐藏主导航、AdaptiveWorkspaceShell 和个人媒体库基础组件。后续任务必须先检查这些真实实现，禁止按旧报告重新生成或覆盖。

## 新执行顺序

第 21～28 阶段的权威拆分、Round、依赖和完成门槛全部位于 `MASTER-PLAN.md`。下方旧 1～30 文件列表仅用于查找历史资料，不再决定下一步。

已完成：

1. `01-baseline-and-private-hardening.md`
2. `02-migration-framework.md`
3. `03-resource-reference-and-activity.md`
4. `04-volume-enumeration.md`
5. `05-storage-binding-and-open-guard.md`
6. `06-async-import-scanner.md`
7. `07-batch-import-dialog-and-tags.md`
8. `08-resource-folder-model-and-shared-form.md`
9. `09-folder-cover-and-tag-sync.md`
10. `10-folder-inline-expansion.md`
11. `11-folder-electron-window.md`
12. `12-favorites-center.md`

已完成或已进入实施：

13. `13-unified-category-registry.md`（已完成）
14. `14-category-center-and-custom-categories.md`（已完成）
15. `15-nested-folder-tree.md`（已完成）
16. `16-cross-media-resource-groups.md`（已完成；当前仍是 video 主资源模型）
17. `17-global-tag-search-and-facets.md`（已完成）
18. `18-local-recommendation-engine.md`（已完成）
19. `19-recommendation-ui.md`（已完成）
20. `20-book-management-and-text-encodings.md`（已完成）
21. `21-ui-design-and-custom-themes.md`（进行中；Round 1～4B 已验收，Round 4C 修复待验收，主题运行时基础已提前完成）

待执行：

22. `22-typescript-and-view-modularization.md`
23. `23-general-resource-packages-and-viewers.md`
24. `24-game-emulator-launch-profiles.md`
25. `25-safe-local-deletion.md`
26. `26-remote-host-security-foundation.md`
27. `27-mobile-app-and-remote-catalog.md`
28. `28-mobile-media-streaming.md`
29. `29-remote-pc-game-streaming.md`
30. `30-remote-deletion-final-regression-and-package.md`（Round A/B 分开验收）

## 依赖主线

```text
统一分类(13→14) ─┐
嵌套树(15) ──────┼→ 视频型资源组(16) → 搜索(17) → 推荐(18→19)
                  └→ 图书/编码(20) → UI/主题(21)

UI/主题收尾(21) → 类型清零与视图拆分(22) → 通用资源包/查看器接入(23)
                                             ├→ 游戏启动配置(24)
                                             └→ 本地安全删除(25)

远程安全底座(26) → 手机管理(27) → 媒体串流(28) → 游戏串流(29)
                                  └→ 远程删除(30A)
全部能力 ─────────────────────────→ 最终回归与本地打包(30B)
```

远程真实删除安排在最后不是功能降级，而是因为它必须复用第 25 阶段的双删除语义、第 26 阶段的设备身份与权限、第 27 阶段的手机交互和审计链。第 30 阶段必须先完成 Round A 远程删除验收，再开始 Round B 最终回归与打包，禁止两轮混写成一次“完成”。

## 已确认的产品决策

- UI 面向个人收藏与媒体管理，不采用企业后台、商务仪表盘或数据驾驶舱风格。
- 第 21 阶段采用 A/B/D 三套主题方向；左右辅助区域支持隐藏与弹出，使用受控毛玻璃效果；正式 UI 禁止 Emoji 图标。
- 资源包单击默认展开，不自动播放视频或启动游戏。
- 图片、漫画、PDF、TXT、EPUB、视频默认使用内置查看器/播放器，同时保留“使用系统默认程序打开”；MOBI/AZW/AZW3 等暂不支持格式使用系统默认程序。
- 音频默认使用 GlobalAudioPlayer，同时保留外部打开；游戏和软件继续由外部程序、启动器或模拟器运行。
- 第 16 阶段的 MediaGroup 只部分覆盖“视频＋图片”，不覆盖“游戏＋视频”；第 23 阶段负责升级为通用资源包，不得虚报现有能力。

## 第 21 阶段后的冻结边界

- Round 5 不再批量生成 A/B/D 图标、背景或角色资产；只补齐现有资产消费、默认封面/空状态、视觉一致性和 Windows Electron 真实验收。
- 第 22 阶段只清类型债务和拆分超大视图，不借机重做 UI 或新增产品行为。
- 第 23 阶段复用现有图片、漫画、PDF、TXT、EPUB、视频查看器，不重复实现播放器；重点是通用资源包模型及统一动作接入。
- 第 24～30 阶段顺序保持不变。远程功能仍在本地删除和安全底座之后，且默认关闭、默认不暴露公网。
