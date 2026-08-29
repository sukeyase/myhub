# 第23阶段｜资源页与文件夹树现状审计及分批重构设计 Codex 独立验收

验收编号：ACCEPT-132

日期：2026-08-28

结论：**不通过。禁止开始任何资源页生产实施。**

## 1. 范围与安全结论

- 交付范围合规：只新增 PLAN-106 设计报告并增量更新 CURRENT-STATE；生产代码、测试、MASTER-PLAN、数据库、`src/fun-ui` 与桌宠冻结区均未修改。
- HEAD 与 `backup/main` 均保持 `08bd79981a0cc4573a27905d8f9bcf80e84fc4f1`；`origin.pushurl=DISABLED`、`push.default=nothing`。
- 数据库保持 SHA-256 `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`、450560 bytes、UTC `2026-08-25T20:28:11.5803442Z`；主 Backups 670 / 65863680；pet-data 不存在；九类临时目录为 0。
- 本轮是设计验收，未运行 tsc、Vitest、Build 或 Electron；该做法与只读设计门禁一致。

## 2. 阻断项

### P1-1｜十类生产路由切换没有功能迁移闭环

PLAN-106 先用前六批新建浏览壳、树、网格/列表、右栏、推荐和资源组，第七批却只允许修改 router、`components/ResourceView.vue`、App 导航、`FolderWindowPage.vue` 与测试，便宣称可把十类路由和文件夹窗口从 `GenericResourceView` 切到新壳层。

真实 `GenericResourceView.vue` 除浏览功能外还拥有资源新增/编辑/删除、文件拖拽、批量选择与批量 Tag/删除、文件夹创建编辑移动、右键菜单、路径修复、刮削、书签导入、漫画/小说/PDF/EPUB/视频查看链、资源动作、运行状态、scoped 保存和多种对话框。前六批没有迁移这些能力，第七批白名单也不允许补齐它们。按当前方案切换生产入口必然造成功能丢失，无法满足报告自己声明的行为保持要求。

修订设计必须新增逐项生产能力迁移矩阵：现有入口、当前所有者、目标所有者、迁移或适配批次、允许文件、回归测试和切换门禁。任何能力没有闭环前不得安排生产路由切换。

### P1-2｜漏审既有 library-shell，导致重复造壳

报告审计了 `ResourceContextPanel`，却漏掉同目录已有并已测试的：

- `LibraryPageFrame.vue`
- `ResourceCollectionGrid.vue`
- `ResourcePackageCardShell.vue`
- `library-shell/index.ts`

真实 GRV 已经使用 `AdaptiveWorkspaceShell + LibraryPageFrame`；`ResourceCollectionGrid` 已定义 `grid | list` 表现契约；`ResourcePackageCardShell` 已提供可访问的资源包展开壳。报告将列表视图笼统判为“真正缺失”，随后又计划新增 Workspace、Grid/List 卡和组壳，没有说明为何不能扩展既有组件，也没有退役策略。这会制造平行 UI 体系。

修订报告必须完整审计四个既有 library-shell 组件、样式和测试，逐项给出“直接复用、扩展、适配或退役”的唯一裁定，并把“公共组件已存在但生产未接线”与“能力真正不存在”分开。

### P1-3｜统一资源库核心数据契约未定稿，批次归属互相冲突

报告仍保留“十类路由共用壳层”与“新增单一资源库页”两个方向待选，没有定义“全部资源”如何跨十个 pageId 读取、失败隔离、排序、分页、计数、身份去重，以及文件夹树在全部范围内如何呈现。与此同时，类型胶囊和全部资源范围分别出现在第三批、第七批和仅应做验收的第九批；第九批又声明不新增生产功能。

修订报告必须先作唯一 K1 决策，再定义完整数据契约。每项能力只能有一个首次实现批次；最终 Electron 收口批只允许验证，不得暗含新生产功能。

### P1-4｜可用性与删除设计越过真实能力边界

第八批承诺“正确硬盘提示”和“删除管理器记录/删除真实文件两个独立确认流程”，但同时承认真实双删除事务属于第26阶段，只打算做入口和文案。这会产生看似可操作但没有真实安全后端的“删除真实文件”入口。

正确硬盘提示也不是纯视觉问题：现有可信链是 `ResourceAvailabilityService`、StorageBinding、`HomeAvailabilityBadge/HomeResourceContextContent` 的探测代次与 driveHint 映射。修订设计必须复用或抽取该权威链，禁止凭 `fileExists` 或新提示组件猜测硬盘。第26阶段前不得呈现可执行的真实文件删除入口；本阶段只能保持现有管理器记录删除语义并明确后续边界。

### P2-1｜批次命名仍以 A1～A9 为主标识

用户要求后续小阶段标题直接说明要做什么，不采用 C1/C2 一类命名。报告虽附有语义标题，但 CURRENT-STATE 和正文仍以 A1～A9 作为主要引用。修订版应删除字母数字代号，使用顺序编号加完整语义标题，后续提示词与状态文档只引用完整标题。

## 3. 其他核实结果

- 十类动态路由经 `components/ResourceView.vue → GenericResourceView.vue`、`/resource-view` 指向遗留统计页、文件夹窗口独立入口、repository → IPC → preload → renderer → 广播主链等核心事实基本正确。
- 报告正确识别了 `useResourceCollection`、`useDetailPanelState`、`useWorkspacePanels`、文件夹树、推荐、媒体组和广播的既有异步/生命周期门禁。
- 报告中的“复用分页/既有虚拟化”不准确：当前可核实的是分页切片，未找到资源列表虚拟化实现。修订版必须把虚拟化列为待设计或明确不在当前批次，不得描述成既有能力。
- `FolderTreeChildren.vue` 是面向网格内联展开的组件，同时渲染子文件夹卡和子资源网格，并非可直接放入 182px 专用树列的纯树节点组件。修订版应定义适配边界，不能只写“直接复用”。

## 4. 裁定

PLAN-106 的事实审计有较高价值，但实施计划存在入口切换必然丢功能、重复公共组件、核心数据契约未决和越界删除入口四项 P1 阻断，不能作为生产实施依据。

下一唯一任务：**第23阶段｜资源库既有壳层复用、生产能力迁移矩阵与统一范围契约设计修订**。仅修订设计报告、CURRENT-STATE 和错误账本；禁止修改生产代码和测试。
