# 第23阶段｜资源库既有壳层复用、生产能力迁移矩阵与统一范围契约设计修订 v2 Codex 独立验收

- 验收编号：ACCEPT-133
- 日期：2026-08-29
- 结论：**不通过，禁止开始生产实施**
- 验收对象：`23-resource-library-existing-shell-parity-matrix-unified-scope-design-v2.md`

## 1. 已通过的部分

- 交付范围合规：本轮只有设计报告与交接文档变化，没有生产代码、测试、路由、IPC、数据库、主题、桌宠或 `src/fun-ui` 修改。
- 既有壳层审计已实质修正：识别并裁定 `LibraryPageFrame`、`ResourceCollectionGrid`、`ResourceContextPanel`、`ResourcePackageCardShell`，也正确区分了“列表契约已存在但未接生产入口”和“当前没有虚拟化”。
- `/resource-library` 已形成可继续使用的唯一方向：保留十类路由，新增全部资源入口；聚合读取限定为十个受信 pageId 的 `sqliteGetPageData`，并定义了规范身份、失败隔离、排序分页、文件夹范围、生命周期与性能边界。
- 正确硬盘提示已绑定既有可用性权威链；第23阶段不再伪造“删除真实文件”入口；最终 Electron 阶段只做验收；小阶段标题改为完整语义标题。

## 2. 阻断项

### P1-1｜阶段十一仍没有可执行的生产协调器迁移闭环

修订报告虽然新增 2-1～2-25 对账表，但表格结论没有落实到阶段十一的文件白名单：

- 真实 `GenericResourceView.vue` 当前为 5713 行，仍直接拥有 `useResourceCollection`、筛选与分页、`useResourceFolders`、`useMediaGroups`、运行状态、查看器、拖拽、资源动作、路径修复、书签/刮削/批量操作、资源组事务以及大量对话框开关和回调。
- 报告 2-25 明确写明“GRV 保留开关直到阶段十一抽协调器”，但阶段十一只允许修改 `router/index.ts`、`components/ResourceView.vue`、`pages/FolderWindowPage.vue`，新增一个深链 composable 和测试；它同时禁止修改 GRV，也没有允许新增或抽取承载上述状态的生产协调器。
- 阶段九只允许新增动作接线薄层，不能承接集合加载、文件夹窗口 scoped 保存、查看器会话、运行时长、资源组事务和所有对话框状态。
- 因此阶段十一若把十类路由及文件夹窗口从 GRV 切到 `ResourceLibraryRoute.vue`，仍会丢失生产能力；若不切，则“GRV 被替换”的阶段目标与白名单不成立。

这属于 ERR-008 的同类复发。下一版必须选择并写死一种可执行方向。推荐最小风险方向：**不在本轮替换 GRV 协调器**。让十类路由和文件夹窗口继续通过 GRV，由 GRV 逐阶段消费公共表现组件；阶段十一改成“公共表现层接入完整性收口与真实入口回归”，不得改路由宿主。`/resource-library` 可保留独立聚合协调器，但只能共享表现契约，不能冒充已经承接 GRV 的全部生产协调能力。

### P1-2｜类型胶囊跨路由保持搜索/排序没有状态契约

阶段五要求“全部 ↔ 具体类型路由切换不清空搜索/排序”，但当前 `searchQuery`、`sortBy` 是 GRV 内局部 ref，`components/ResourceView.vue` 又以 `:key="pageConfig.id"` 强制按类型重建。报告没有指定 URL query、共享 store 或受控 props 中哪一个是跨路由状态唯一所有者，也没有给出恢复顺序、非法 query 处理和回退语义。按现白名单无法证明该行为可实现且不会制造第二套筛选状态。

下一版必须二选一并唯一化：若行为保持以现状为准，就删除“不清空”承诺；若确需跨路由保持，就先定义唯一状态载体、序列化字段、恢复时机、pageId 专用筛选清理规则和测试，再分配唯一实现阶段。

### P2-1｜“唯一首次实现阶段”总表自身不唯一且仍有交付残留

- 总表把同一项“既有 shell 复用”同时写到阶段一、阶段六、阶段八，并附“/ 阶段一”，与“每项能力只能有一个首次阶段”直接矛盾。应拆成具体组件能力或只保留一个首次阶段，后续明确为适配/接线。
- 阶段十一测试仍使用旧代号“A7 等价迁移回归”，违反本轮语义标题约束。
- 第 6.1 节残留 `${T}` 模板占位符。
- 报告声称“本轮无新增错误”，但上述内部矛盾与 ERR-008 复发客观存在，必须同步错误账本。

## 3. 安全与工程核对

- HEAD 与 `backup/main`：`08bd79981a0cc4573a27905d8f9bcf80e84fc4f1`。
- `origin.pushurl=DISABLED`，`push.default=nothing`；私人备份 remote 为 `https://github.com/sukeyase/resourcemanage.git`。
- 数据库：SHA-256 `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`，450560 bytes，UTC mtime `2026-08-25T20:28:11.5803442Z`，与授权基线一致。
- `green-resources-manager/Backups`：670 files / 65863680 bytes；`pet-data.json` 不存在。
- 未发现生产代码 diff；`src/fun-ui` 仅保留用户既有脏子模块状态。
- `%TEMP%` 中有一个 2026-08-22 创建的旧 `grm-round23-accept-*` 目录，本轮未创建、未修改，也未擅自删除。
- 本次是只读设计验收，没有运行 TypeScript、Vitest、Build 或 Electron；不把历史测试数字当成本轮结果。

## 4. 裁定与下一唯一任务

v2 已关闭既有壳层漏审、统一范围数据契约、可用性与删除边界等问题，但最关键的生产入口切换仍不可执行，不能批准阶段一实施。

下一唯一任务：**第23阶段｜保留 GRV 生产协调器的公共表现层渐进接入与跨路由状态契约设计修订**。只允许修订设计报告、CURRENT-STATE、错误账本，并同步 MASTER-PLAN 中受“取消 GRV 替换”影响的阶段结构；不得修改生产代码或测试。修订通过 Codex 验收前，不得开始任何实施阶段。
