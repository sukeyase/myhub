# 第23阶段｜保留 GRV 生产协调器的公共表现层渐进接入与跨路由状态契约设计修订 v3 Codex 独立验收

- 验收编号：ACCEPT-134
- 日期：2026-08-29
- 结论：**不通过，禁止开始阶段一或其他生产实施**
- 验收对象：`23-resource-library-grv-coordinator-progressive-presentation-cross-route-state-design-v3.md`

## 1. 已通过并应保留的方向

- 唯一架构方向已修正：十类类型路由和文件夹窗口继续由 `GenericResourceView` 协调，不在 Round 23D 切换宿主或退役 GRV。
- `/resource-library` 被限定为独立聚合浏览协调器，只与 GRV 共享表现契约，不冒充 GRV 全部生产能力。
- 跨路由状态已定稿为按 `:key="pageConfig.id"` 重建并重置，不新增全局筛选 store 或 URL query 状态。
- 第一阶段明确禁止嵌套第二层 `LibraryPageFrame`；阶段十一改为验证收口；MASTER-PLAN 已同步总体实施方向。

## 2. 阻断项

### P1-1｜“GRV 立即消费”与阶段白名单仍无法同时成立

v3 的总原则要求每阶段由 GRV 立即消费新表现组件，但多个阶段又禁止修改 GRV，导致接线没有真实承载位置：

- 阶段二：`viewMode` 所有者仍是 GRV；阶段一只按固定 grid 接入。阶段二若不允许修改 GRV，就不能把真实 viewMode、列表 item slot 和既有选择/动作回调接到新列表表现。
- 阶段三：真实左辅助区位于 GRV 的 `AdaptiveWorkspaceShell #left`；报告只写“改左辅助区接线”却同时禁止 GRV 结构，没有给出精确允许的 GRV 接线位置。
- 阶段六：真实右栏入口位于 GRV 的 `AdaptiveWorkspaceShell #right`，当前直接渲染 `DetailPanel`。禁止修改 GRV 时，`ResourceContextPanel` 无法生产接入。
- 阶段七：`detailRecommendations` 和 `folderRecommendations` 已在 GRV 中实例化并持有反馈归属；若 GRV 不接线，新组件只能再实例化一套推荐状态或根本无法消费现有状态。
- 阶段八：GRV 已持有 `mg = useMediaGroups()`、`selectedGroup`、资源组事务和对话框。新 `ResourceLibraryGroupSection` 若不能由 GRV 注入这些状态，会复制订阅/状态或丢失生产行为。
- 阶段九、十同样需要 GRV 把动作、对话框回调、当前选择和可用性上下文注入公共表现层，不能笼统写“禁止 GRV”。

这属于 ERR-011 的再次复发。下一版必须为阶段二、三、六、七、八、九、十逐一列出“允许修改 GRV 的精确模板区/接线函数”，并明确只允许 props/events/slots 接线，不移动状态所有权。不能同时写“GRV 禁止修改”和“由 GRV 立即消费”。

### P1-2｜第一阶段没有覆盖当前网格中的文件夹共存结构

当前 GRV 的同一个 `FunGrid` 不只渲染 `paginatedItems`：它还在同一网格内渲染 `ExpandableResourceFolderCard`、递归 `FolderTreeChildren` 和文件夹推荐。v3 第一阶段的新 `ResourceLibraryCollection` 契约只有资源 `items` 与 MediaCard item slot：

- 若整体替换现有 FunGrid，文件夹卡、内联展开与推荐会消失。
- 若只在现有 FunGrid 内嵌 `ResourceCollectionGrid`，会形成嵌套网格并破坏现有缩放、宽度、间距与资源/文件夹顺序。
- 若拆成资源网格和文件夹网格，则已改变现有共存顺序与布局，不符合行为保持。

第一阶段必须先定义唯一共存方案。推荐保持最小批次：扩展 `ResourceCollectionGrid` 的 section/尾部 slot，使 GRV 把现有文件夹模板原样投影到同一集合布局；或者明确第一阶段只接入不会改变文件夹结构的最小外壳。必须给出 DOM 顺序、key、scale、拖拽容器、空态判定和递归展开的等价测试。

### P1-3｜第一阶段设计了当前状态所有者不存在的 error 状态

`useResourceCollection` 当前只公开 `isLoadingData`、`hasLoadedData`、`loadData/loadScoped` 和 `dispose`，没有 error ref；GRV 加载失败会受控记录后重新抛出，也没有可直接传给集合层的持久 error 状态。v3 却要求第一阶段把 loading/empty/error 和 retry 全部移入集合层，同时又禁止改变 GRV 数据、回调和状态所有权。

下一版必须二选一：

1. 第一阶段只接入当前真实可派生的 loading/ready/empty 表现，error/retry 留待单独状态契约设计；或
2. 单独增加“集合错误状态契约”设计阶段，明确唯一所有者、失败保留、重试、normal/scoped 差异及 generation/dispose 行为。

不得在第一阶段用表现组件私自保存第二套 error 状态，也不得写一个生产上没有来源的 prop。

### P2-1｜报告事实与交付声明仍自相矛盾

- 报告声称 GRV 实测 5412 行；Codex 对当前同一文件 `Get-Content` 实测为 **5713 行**、241621 bytes。
- 阶段十二又写“GRV 不再作协调器”，与 v3 的唯一架构决策直接冲突。
- §8.3 声称新增并登记 ERR-013，账本也确有 ERR-013；§9.1 却写“本轮无新增错误，未追加入口”。
- `git diff --check` 报告 `DEEPSEEK-ERROR-LEDGER.md` 存在新增 EOF 空行。

上述问题说明 ERR-012 的一致性门禁仍未闭环。下一版必须使用当前真实命令重新取证，并对“架构关键词、错误编号、修改文件声明、行数、diff-check”做交叉一致性检查。

## 3. 安全与范围核对

- HEAD 与 `backup/main`：`08bd79981a0cc4573a27905d8f9bcf80e84fc4f1`。
- `origin.pushurl=DISABLED`，`push.default=nothing`；私人备份 remote 为 `https://github.com/sukeyase/resourcemanage.git`。
- 数据库仍为 SHA-256 `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`、450560 bytes、UTC `2026-08-25T20:28:11.5803442Z`。
- Backups 为 670 files / 65863680 bytes；`pet-data.json` 不存在。
- 无生产代码 diff；`src/fun-ui` 仅为用户既有脏子模块，本轮未触碰。
- 本轮为只读设计验收，未运行 TypeScript、Vitest、Build 或 Electron。

## 4. 裁定

v3 已关闭“替换 GRV”与跨路由状态未定两项核心方向问题，但阶段二至十的真实接线白名单、第一阶段文件夹共存结构和 error 状态来源仍不可执行，不能批准阶段一。

下一唯一任务：**第23阶段｜公共表现组件逐阶段真实接线白名单与中央网格文件夹共存契约修订**。只修订设计报告、CURRENT-STATE、MASTER-PLAN 状态说明和错误账本；禁止修改生产代码或测试。
