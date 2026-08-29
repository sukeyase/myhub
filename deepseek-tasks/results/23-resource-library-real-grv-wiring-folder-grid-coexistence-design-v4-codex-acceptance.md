# 第23阶段｜公共表现组件逐阶段真实接线白名单与中央网格文件夹共存契约修订 v4 Codex 独立验收

- 验收编号：ACCEPT-135
- 日期：2026-08-29
- 结论：**不通过；五阶段结构保留，但禁止开始阶段一**
- 验收对象：`23-resource-library-real-grv-wiring-folder-grid-coexistence-design-v4.md`

## 1. 已通过并继续有效的方向

- 原 14 个阶段已经实际压缩为 5 个完整语义阶段，不是只改标题：资源集合与文件夹导航、全部资源聚合、详情推荐资源组与安全动作、App 导航与 D 主题、最终 Electron 验收。
- GRV 继续作为十类类型路由和文件夹窗口生产协调器；公共组件只通过 props/events/slots 消费既有状态。
- 第一阶段选择 `ResourceCollectionGrid` supplemental 槽作为资源和文件夹同网格共存的唯一总体方向；不嵌套两个网格、不拆成独立资源网格和文件夹网格。
- 第一阶段已取消没有生产来源的集合 error/retry 接线；loading/empty/error 暂时保留现有所有者。
- 阶段五保持纯验收，不夹带生产功能。

## 2. 阻断项

### P1-1｜压缩后的阶段二仍漏掉类型页胶囊的 GRV 接线

阶段二要让“全部”胶囊进入 `/resource-library`、具体类型胶囊进入十类类型路由。`LibraryPageFrame #categories` 的真实类型页入口在 GRV 内，但阶段二白名单只允许新增聚合组件、`TypeCapsuleBar.vue` 和修改 router，同时禁止 GRV 结构。

结果是 `/resource-library` 可以渲染胶囊，十类类型页却没有生产接入位置。阶段二必须把 `GenericResourceView.vue` 列入允许文件，并精确限定只在既有 `LibraryPageFrame #categories` 槽接入 `TypeCapsuleBar`，当前类型由 pageConfig/route 派生，点击只走 router；不得新增筛选状态。

### P1-2｜第一阶段仍没有唯一左栏布局和正确空态谓词

- 文件夹树设计仍写成“与 FilterSidebar 并列（或可折叠）……或按 activeRange 切换”，实际保留了三个互斥候选，不能直接实施。
- 报告示意的集合挂载条件仍为 `paginatedItems.length > 0 || folders.length > 0`，但 supplemental 可见条件是 `hasVisibleFolders = !favoritesFilterActive && folders.length > 0`。当仅看收藏开启、资源为零但文件夹存在时，集合仍被挂载，内部却既无 items 又无 supplemental 内容，会触发报告声称不使用的内建空态，和 §2.6 的结论冲突。

下一版必须定稿：GRV `#left` 使用同一纵向滚动列，文件夹树在上、现有 FilterSidebar 在下，两者同时挂载，不新增 activeRange 或第二套折叠状态；整个左栏仍由既有 workspaceLeftOpen 控制。集合挂载条件必须统一使用 `paginatedItems.length > 0 || hasVisibleFolders`。

### P1-3｜FunGrid 等价迁移契约不完整

当前 FunGrid 除动态 minWidth、gap、padding 外，还应用 `customLayoutStyle`（真实可包含 `justifyContent`）和 `singleColumnOnMobile` 响应式类。v4 的 ResourceLibraryCollection 契约没有传递 customLayoutStyle，也只笼统宣称 gridTemplateColumns “等价”，没有写出与 FunGrid 完全相同的 clamp 算法和响应式行为。

下一版必须把真实算法写死：`round(baseWidth * scale / 100)`，再按 minScaledWidth/maxScaledWidth clamp，生成 `repeat(auto-fill, minmax(<px>, 1fr))`；同时传递/合并 `customLayoutStyle`，定义移动端单列等价 CSS，并为三种 pageConfig 宽度、scale 边界、justifyContent 和 800px 窄窗提供测试。

### P1-4｜正确硬盘提示仍缺少可执行的异步状态所有者

v4 一面要求复用首页 availability generation/request id/disposed 语义，另一面又写“不允许新增探测状态”。真实 `HomeResourceContextContent.vue` 明确持有 `availabilityState`、`availabilityGeneration`、`probeRequestId` 和 alive/dispose 门禁；GRV 当前只有 `getFileExists/fileExists`，没有这些状态。

仅传 `resourceType/resourceId` 给 `AvailabilityHint` 无法完成异步探测、loading、driveHint、重试和晚到隔离。下一版必须指定唯一方案：抽取并复用一个无 IPC listener 的 `useResourceAvailabilityProbe` composable，由 GRV/右栏内容创建每个挂载实例唯一的探测 controller；首页和资源页逐步共享同一契约。必须定义输入（known/resourcePath/storageBinding/isWebsite/canonical identity）、输出、generation/request id/dispose、重试及不写回 resolvedPath。不得只写“复用语义”。

### P1-5｜五阶段内部缺少顺序门禁，第三阶段仍可能一次性大改

阶段三同时包含右栏、推荐、资源组、动作、可用性五个高风险域，但只写“按小步还原”，没有固定内部实施顺序和每一步停止条件。压缩阶段数不能取消行为门禁。

五个阶段保持不变，但每个阶段必须列出内部顺序清单。阶段三固定顺序建议为：右栏壳与选择链 → 推荐投影 → 资源组表现 → 动作事件适配 → 可用性探测。每一步完成定向测试后才能继续下一步；任一步失败则停止该阶段，不把这些内部步骤重新命名为额外阶段。

### P2-1｜事实取证和报告细节仍不准确

- v4 声称 `Get-Content ... .Count` 返回 5412；Codex 在当前同一文件实测 `Get-Content`、LF 数均为 5713，split count 5714。241621 bytes 正确。
- 第一阶段示意继续出现 `(this as any).showDetail(item)`，与报告自己的“无 any/as any”门禁冲突；新接线应直接调用现有 typed callback。
- 报告存在 `G RV`、多余反引号等文字错误，说明一致性扫描仍只覆盖旧代号，没有覆盖关键事实与契约词。

## 3. 安全与范围核对

- HEAD 与 `backup/main`：`08bd79981a0cc4573a27905d8f9bcf80e84fc4f1`。
- `origin.pushurl=DISABLED`、`push.default=nothing`；私人备份 remote 为 `https://github.com/sukeyase/resourcemanage.git`。
- 数据库：SHA-256 `97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7`、450560 bytes、UTC `2026-08-25T20:28:11.5803442Z`。
- Backups：670 files / 65863680 bytes；`pet-data.json` 不存在。
- 生产代码零 diff；`src/fun-ui` 仅为用户既有脏子模块。
- `git diff --check` 通过；本轮为只读设计验收，未运行 tsc、测试、Build 或 Electron。

## 4. 裁定

五阶段压缩得到认可，不需要恢复为 14 阶段。v4 仍需一次小范围设计修订，关闭类型胶囊入口、左栏与空态、FunGrid 等价布局、availability controller 及五阶段内部顺序门禁后，才能批准阶段一。

下一唯一任务：**第23阶段｜五阶段资源库实施计划入口接线、布局等价与可用性状态定稿**。只修订设计和交接文档，不修改生产代码或测试。
