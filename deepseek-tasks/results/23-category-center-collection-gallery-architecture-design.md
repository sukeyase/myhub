# 第23阶段｜分类中心父子层级契约、迁移序列与无回退批次重排设计修订（Round 23C 设计 v4）

- 日期：2026-08-25（v4 修订版；v1 被 ACCEPT-104 否决、v2 被 ACCEPT-105 否决、v3 被 ACCEPT-106 否决；本版关闭其两项阻断：合法宽树被固定遍历上限误拒、移动错误优先级未定稿）
- 性质：**只读设计返工**。本轮仅原地修订本报告并同步 CURRENT-STATE.md；未修改任何生产代码、测试、样式、语言文件、IPC、数据库、迁移、package.json/lockfile、tsconfig、视觉资产或桌宠代码；未安装依赖；未 commit/push/publish/PR；未 reset/checkout/restore/clean/stash；未访问或修改真实 SaveData。
- 视觉事实来源声明：实施方（DeepSeek）无法识图，未查看且不得声称查看 d-categories-target-v1.png 像素内容。D 分类中心全部布局、层级、卡片、毛玻璃、留白、响应式与交互要求以 deepseek-tasks/assets/visual-baselines/d-categories-target-v1-text-spec.md（240 行，下称「D 文字规格」）为完整视觉事实来源，本报告 §9 逐项映射。
- 权威输入：MASTER-PLAN.md、CURRENT-STATE.md（ACCEPT-104 后状态）、d-categories-target-v1-text-spec.md、results/23-category-center-collection-gallery-architecture-design-codex-acceptance.md（ACCEPT-104，不通过）、results/23-category-center-collection-gallery-architecture-design-v2-codex-acceptance.md（ACCEPT-105，不通过）、results/23-category-center-collection-gallery-architecture-design-v3-codex-acceptance.md（ACCEPT-106，不通过）、真实 git 状态与代码（含 category-repository.js 与 resource-folder-tree-repository.spec.ts 夹具范式核对）。

---

## 1. 执行摘要（v4）

1. **三项 P1 全部关闭。**（a）父子层级完整纳入 Round 23C：parentId 数据契约、迁移 008、repository 行为、renderer 与 preload 类型契约、对话框父级选择、面包屑与父路径、中央树形呈现、右栏子分类区、多窗口广播一致性、数据迁移与兼容测试，全部安排在最终分类中心整体验收（新批 10）之前完成；（b）迁移编号依真实仓库修正为 008-category-parent-hierarchy.js（返工时重新扫描迁移目录：001～007 实存，最新为 007-tag-search-index.js）；（c）批次全面重排为 10 批，任一批结束时创建、进入、编辑、排序、隐藏、恢复、删除等既有适用能力一律不减少，卡面改造与权限更多菜单同批落地。
2. **层级契约为定稿而非草案。** 仅自定义分类可作为父级与子级；系统分类恒为根且不可有子级；移动深度门禁为整棵子树公式 newParentDepth + subtreeHeight ≤ CATEGORY_MAX_DEPTH(=3)——v2 的 parentDepth+1 口径作废，它只校验被移动节点自身，无法阻止「三层子树挂到非根后最深后代变四层」的反例；该上限是路径深度限制而非节点数量限制，subtreeHeight 取事务内权威后代遍历的最大相对深度（百个直接叶子的父分类高度仍为 2），遍历唯一节点数以事务内 categories 总数为安全上界、合法宽树一律放行；新增环/深度/非法父级三个公开错误码；名称全局唯一口径不变；categoryReorder 载荷不变（渲染端提交 DFS 先序全集）；移动父级唯一通道为 update；删除含子分类采用确定性的「子分类提升」策略且每个被提升直接子行 version+1、updatedAt 以同事务时间戳刷新；乐观并发为「首个成功提交者生效，陈旧写入收 VERSION_CONFLICT」，不是 last-writer-wins；getCategory 返回 ancestors 供面包屑与返回。
3. **两处事实错误已更正。** migration 004 创建的是 1 张 categories 主表 + 4 张配套表（共 5 张表），v1 误写为「categories 单表 + 5 张配套表」；CURRENT-STATE 私人备份状态统一为当前事实——ACCEPT-103 闭环提交 b70a649 已成功显式推送到私人 backup/main 并补齐 ACCEPT-102 提交链（该事实已由 ACCEPT-104 验收轮先行收口，本轮同步保持一致且不改写历史记录）。
4. **MASTER-PLAN.md 不修改。** 把层级纳入 Round 23C 属 Round 内实施范围调整，不改变阶段结构、Round 边界或完成标准；如未来需要在 MASTER-PLAN Round 23C 描述中补一行层级要点，应由用户/Codex 在验收后处理，本轮仅在报告中说明而不代改。
5. 本轮交付物：本修订报告（原地覆盖）+ CURRENT-STATE.md 最小同步（§1/§4/§6/§7/§8）。此外零改动。

---
## 2. 验收问题关闭对照表

### 2.1 ACCEPT-104 关闭对照（v1 否决项，ACCEPT-105 已确认关闭）

| 编号 | 原问题 | 根因 | 修订章节 | 新的确定契约 | 对应实施批次 | 对应测试门禁 |
|---|---|---|---|---|---|---|
| P1-1 | 强制父子层级被排除在九批之外，整体验收又先于层级落地；按该计划执行，Round 23C 完成时确定性违反 D 文字规格 | v1 把层级误判为「可延期决策项」，在 §14.1 自行缩减强制产品范围，批次排序再把整体验收放在层级之前 | §7 全节、§8 全节、§9 映射更新、§15 批次重排 | parentId 全链路契约定稿：kind 规则、深度 3、环检测、排序语义、隐藏不级联、提升式删除、ancestors 面包屑、搜索父路径、3 个新公开错误码、四语言文案；层级 UI 于批 6、批 7 完成，早于批 10 整体验收 | 批 1（契约+迁移+repository+类型）、批 4（搜索父路径）、批 5（对话框父级选择）、批 6（中央树+面包屑）、批 7（右栏子分类区）、批 8（移动父级+拖拽）、批 10（整体验收含层级专项） | migration-008-category-parent-hierarchy.spec、category-repository.spec 层级矩阵扩展、category-i18n-contract.spec 三键四语言、round23-category-hierarchy-tree.spec、round23-category-move-reorder.spec、round23-category-context-rail.spec、批 10 Electron 层级专项清单 |
| P1-2 | 新层级迁移被命名为 migration 005，与实存 005-folder-parent-index.js 冲突 | v1 未重新扫描迁移目录，沿用过期的 Phase 13 记忆编号 | §8 全节 | 返工实测迁移目录：001-initial-baseline、002-resource-activity、003-resource-folders、004-category-registry、005-folder-parent-index、006-media-groups、007-tag-search-index；新迁移定名 008-category-parent-hierarchy.js，并写明 runner 与 user_version 接入、旧行全部为根、外键与部分索引、幂等护栏、事务回滚、升级与旧库兼容测试；若实施前再出现新迁移则按实际最新编号顺延 | 批 1 | migration-runner 注册表严格递增/无断档校验回归 + migration-008 spec（升级/幂等/回滚/旧库兼容/user_version 断言） |
| P1-3 | 批 2～批 6 有意让编辑、排序、隐藏等现有能力不可达（v1 §14.3-R5 与交接附录登记的「临时回退」） | v1 把视觉一步到位置于能力连续性之上，用登记代替避免 | §15 批次重排（尤其批 3）、§17 删除原 R5 | 卡面/分类行改造与受权限矩阵约束的更多菜单**同批**落地（批 3）；菜单出现前不改动卡面；任何批次结束时创建/进入/编辑/排序/隐藏/恢复/删除全部可达 | 批 3（卡片+菜单同批）；其余各批均为纯增量 | round23-category-card-menu.spec 权限矩阵逐格断言 + 既有 category-center-view/category-edit-dialog/category-delete-confirm 测试全程持续全绿 |
| F-1 | migration 004 表数描述错误（v1 写成主表 + 5 张配套表） | 摘要笔误未复核 migration 004 全文 | §3.3、§6.0 | 更正为：categories 主表 + category_members / category_legacy_units / category_legacy_sources / category_pending_members 共 5 张表（1 主 + 4 配套） | 不适用（事实更正） | 既有 migration-004-category-registry.spec 持续全绿 |
| F-2 | CURRENT-STATE §1 曾残留 ACCEPT-102 推送失败的过期表述 | v1 同步时未复核同文件后文已记录的成功事实 | 本轮 CURRENT-STATE 同步（§1/§4/§6） | 统一为当前事实：ACCEPT-103 闭环提交 b70a649 已成功显式推送到私人 backup/main 并补齐 ACCEPT-102 提交链；origin.pushurl=DISABLED、push.default=nothing 保持 | 不适用（状态同步） | 不适用 |

### 2.2 ACCEPT-105 关闭对照（v2 否决项，本轮关闭）

| 编号 | ACCEPT-105 问题 | 根因 | 修订章节 | 确定公式或事务语义 | 对应实施批次 | 对应测试断言 | 防止回归的验收门槛 |
|---|---|---|---|---|---|---|---|
| D-1（P1-1） | 移动带后代节点未校验整棵子树新最大深度：v2 只用 parentDepth+1 仅校验被移动节点自身；反例 A(根)→B→C 移到根 X 下后 C 变第 4 层仍被放行 | 深度公式只覆盖被移动节点遗漏后代链路；eligibleParentsOf 与批 1 批 8 测试同样只写「深度合规」未锁定子树高度 | §7 行 3/4/8、§7-A、§7-B、§15 批 1/批 5/批 8/批 10 | 唯一公式：newParentDepth + subtreeHeight ≤ CATEGORY_MAX_DEPTH=3。根深度=1；移到根级 newParentDepth=0；叶 subtreeHeight=1；非叶=从当前节点到最深后代的节点数量。目标父级深度与 subtreeHeight 都从事务内权威数据库状态计算；renderer eligibleParentsOf 仅提前过滤与提示（同款数学口径），repository 是最终安全门禁；遍历以事务内分类总数为唯一安全上界并结合 visited 判定，损坏环/异常深链 fail-closed 折叠 DATABASE_ERROR 绝不无限循环（遍历上界口径在 v4 经 ACCEPT-106 修正，见 §7-B） | 批 1（repository/ipc 测试）、批 5（候选规则）、批 8（移动会话）、批 10（Electron 层级专项人工用例） | moveLeafToSecondLevelSucceeds；moveTwoLevelSubtreeKeepsMaxDepthThreeSucceeds；moveThreeLevelSubtreeToNonRootReturnsCategoryParentDepthExceeded；moveRejectedLeavesParentIdVersionUpdatedAtSortOrderUnchanged；failedMoveEmitsZeroBroadcast；moveToRootUsesNewParentDepthZero；corruptAncestorCycleFailsClosedWithoutHanging／corruptDescendantCycleFailsClosedWithoutHanging／duplicateDescendantVisitFailsClosed／descendantTraversalVisitsEachUniqueCategoryOnce／descendantTraversalNeverExceedsAuthoritativeCategoryCount／parentWith33LeafChildrenComputesSubtreeHeightTwo／parentWith100LeafChildrenComputesSubtreeHeightTwo（v4 细化）；forgedRendererRequestStillUsesRepositoryTraversal；round23-category-move-reorder.spec 的 eligibleParentsOfExcludesInvalidTargets | 批 1 验收逐条核对上述命名断言存在且真实驱动 repository/ipc；批 10 以临时库人工构造三层子树挂非根场景复核拒绝路径；后续触碰层级校验的改动必须同步本表与 §7-B 公式 |
| D-2（P1-2） | 删除提升子分类未规定被修改子行 version/updatedAt：结构身份变化后旧 expectedVersion 仍可能通过破坏乐观并发门禁 | v2 只定义 parentId 改写与成员保全漏掉逐行 version 这一既有并发权威 | §7 行 10、§7-C、§12、§13、§15 批 1/批 9 | 同一 IMMEDIATE 事务内对每个直接子分类执行 parentId=deleted.parentId、version=version+1、updatedAt=同一次事务生成的 now 随后才删除父分类；每个直接子分类恰好递增一次；孙级及更深后代 parentId 未被修改故不得额外递增；被删父分类沿用既有 expectedVersion 门禁（NOT_FOUND → SYSTEM_CATEGORY_UNDELETABLE → VERSION_CONFLICT 顺序不变）；提升后子分类以新 version 出现在权威 list/get；他窗旧 expectedVersion 更新或移动该子分类一律 VERSION_CONFLICT；除三列外不改子分类任何字段；任一步失败整体回滚（含提升成员清理 pending tombstone 与父删除）；成功恰广播一次 delete；删除红线不变（零资源记录/文件/resource_folders/页面索引触碰） | 批 1（repository/ipc）、批 9（广播后三投影与详情页读取新版本） | deleteWithoutChildrenReturnsPromotedZero；deletePromotesSingleChildBumpsVersionOnceAndRefreshesUpdatedAt；deletePromotesEachDirectChildExactlyOnce；grandchildRowsNotIncremented；staleExpectedVersionUpdateAfterPromotionGetsVersionConflict；staleExpectedVersionMoveAfterPromotionGetsVersionConflict；promotionFailureRollsBackAllStructureVersionsAndRelations；deleteBroadcastsExactlyOnce；postBroadcastProjectionsReadNewChildVersion（批 9）；deletePathMakesZeroResourceOrFileDeleteCalls | 批 1 验收核对提升版本断言逐条存在；批 9 核对广播后投影读到新版本；删除红线 spy 断言持续全绿 |
| D-3（P2） | §7 行 14 写「并发移动同一节点：后写者胜先写者收 VERSION_CONFLICT」与真实 category-repository.js 相反 | 表述误用 last-writer-wins 直觉未对照仓储在事务内比较 row.version === expectedVersion 的真实时序 | §7 行 8/14、§7-D、§13、§16 | 首个携带当前 expectedVersion 并成功提交的写入生效且 version+1；后续携带旧 expectedVersion 的陈旧写入返回 VERSION_CONFLICT 并整体回滚；失败方还原本地乐观状态并触发权威整表重载；不自动覆盖首个成功写入；不采用 last-writer-wins；全文已复扫删除该错误表述 | 批 8 | firstCommittedMoveSucceeds；staleSecondMoveGetsVersionConflict；staleWriterRestoresAndReloads | 批 8 验收核对三个时序命名用例；§16 断言纪律明文禁止该措辞再进入测试名或注释 |

### 2.3 ACCEPT-106 关闭对照（v3 否决项，本轮关闭）

| 编号 | ACCEPT-106 问题 | 根因 | 修订章节 | 唯一算法或错误优先级 | 实施批次 | 测试断言 | 验收门槛 |
|---|---|---|---|---|---|---|---|
| E-1（P1） | 固定遍历上限把合法宽树误判为损坏数据：真实仓储对自定义分类总数与单父子数均无上限，createCategory 持续以 MAX(sortOrder)+1 创建，拥有 33/100 个直接叶子的合法父分类会被步数类上限误报 DATABASE_ERROR | v3 为损坏环诊断设想的固定步数上界被错误地应用于全部祖先与后代遍历，混淆了「路径深度」与「访问节点总数」两个量 | §7 行 3/4、§7-B 全节重写、§7-A 步骤 7/9 引用更新、§15 批 1/批 5/批 8/批 10、§16、§17 R8、附录 | 路径深度与访问规模分离：MAX_DEPTH=3 只是路径深度限制；祖先链沿单一 parentId 上行用 visitedIds，重复遇己=CATEGORY_PARENT_CYCLE、遇他环=fail-closed DATABASE_ERROR；后代遍历队列项含 nodeId+relativeDepth、唯一节点处理一次、二次出现即损坏 fail-closed；两类遍历唯一节点数上界=事务内 SELECT COUNT(*) FROM categories（仅终止安全上界，非产品数量上限）；subtreeHeight=最大 relativeDepth（当前=1、百叶父=2）；公式保持 newParentDepth+subtreeHeight≤3；renderer eligibleParentsOf 同口径仅提示，repository 在 IMMEDIATE 同一快照重算 | 批 1（repository/ipc）、批 5（候选过滤）、批 8（移动会话）、批 10（Electron 宽树专项） | parentWith33LeafChildrenComputesSubtreeHeightTwo；parentWith100LeafChildrenComputesSubtreeHeightTwo；wideTwoLevelSubtreeMovesWithoutDatabaseError；wideSubtreeDepthFormulaUsesMaxPathNotNodeCount；descendantTraversalVisitsEachUniqueCategoryOnce；descendantTraversalNeverExceedsAuthoritativeCategoryCount；corruptDescendantCycleFailsClosedWithoutHanging；corruptAncestorCycleFailsClosedWithoutHanging；duplicateDescendantVisitFailsClosed；rendererEligibleParentsKeepsLegalWideSubtreeTargets（批 5）；forgedRendererRequestStillUsesRepositoryTraversal（批 8）；宽树拒绝场景并入 moveRejectedLeavesParentIdVersionUpdatedAtSortOrderUnchanged 与 failedMoveEmitsZeroBroadcast 的零副作用断言 | 批 1 验收必须见到以不少于 33 与 100 个直接叶子真实构造的夹具运行证据（参照 resource-folder-tree-repository.spec 的批量建树夹具模式），不得以文字断言替代；批 10 以预置临时库启动应用复核宽树移动成功且无数据库异常误报 |
| E-2（P2） | 移动校验顺序与公开错误优先级自相矛盾：v3 步骤表把 expectedVersion 放第 9 步文字却声明 VERSION_CONFLICT 第二优先还保留实施期前移选项——未构成唯一可测契约 | 为回应上一轮「可调整」许可保留了灵活性未向既有仓储纪律收敛出单一顺序 | §7-A 全节重写、§7 行 8、§13、§15 批 1、§16 | 唯一顺序定稿：事务外五步形状校验失败即 INVALID_INPUT 零触库；事务内 SELECT → NOT_FOUND → VERSION_CONFLICT → CUSTOM_ONLY_OPERATION → parentId=null 视作 newParentDepth=0 进入子树校验 / 非空目标缺失或非 custom 即 INVALID_PARENT → 祖先环 CYCLE 或损坏 DATABASE_ERROR → 计算 newParentDepth → 后代遍历算 subtreeHeight → DEPTH_EXCEEDED → 其他字段业务校验 → 原子 UPDATE version+1 → 提交后恰一次 update 广播。公开优先级链唯一：INVALID_INPUT → CATEGORY_NOT_FOUND → VERSION_CONFLICT → CUSTOM_ONLY_OPERATION → CATEGORY_INVALID_PARENT → CATEGORY_PARENT_CYCLE → CATEGORY_PARENT_DEPTH_EXCEEDED → 其他字段业务错误 → DATABASE_BUSY / DATABASE_ERROR；实施期不得调整实现被迫改变即停止实施重新设计验收 | 批 1 | staleVersionAndInvalidParentReturnsVersionConflict；staleVersionAndCycleTargetReturnsVersionConflict；staleVersionAndDepthExceededReturnsVersionConflict；currentVersionAndMissingParentReturnsInvalidParent；currentVersionAndCycleReturnsParentCycle；currentVersionAndDepthExceededReturnsDepthExceeded；missingCategoryReturnsNotFoundBeforeVersionCheck；invalidInputTouchesDatabaseZeroTimes；failedValidationEmitsZeroBroadcast；每种失败均断言 parentId/version/updatedAt/sortOrder 不变 | 批 1 实施报告必须按该顺序逐步对应并附组合错误用例输出；偏离顺序即验收不通过并触发重新设计 |

---
## 3. 实际入口与调用链（代码证据核实，v1 结论维持）

### 3.1 可见入口 → 分类中心

| 入口 | 链路 |
|---|---|
| 侧栏「管理」分组 | src/App.vue navGroups 分组 B 含 id=category-center 项（约 L461）→ AppSidebar.vue / AppNavMenu.vue 渲染 → 统一导航 → router push { name: 'category-center' } |
| 首页「主要分类」 | HomeView.vue HomeCategoryEntries @select=handleCategorySelect（约 L1025）→ buildCategoryLocation(entry.id) |
| 自定义分类侧栏子项 | App.vue customCategoryNavItems = visibleCustomCategories(registryCategories) → navigateToCustomCategory（useNavigation.ts L122-132）：push category-detail，失败回退 category-center |

### 3.2 路由层

router/index.ts：/category-center 固定路由懒加载 CategoryCenterView.vue；/category/:categoryId 为 category-detail（props:true，meta.skipLastView=true）；动态资源路由以 pageConfig.id 为路由 name——即系统分类「稳定 pageId 即路由名」的来源。

### 3.3 页面 → 数据 → 主进程完整链

- CategoryCenterView.vue → composables/useCategories.ts（页面本地实例）：读 categoryList + categoryResourceCounts 并行；写 create/Update/Delete/ResetSystem/Reorder 五通道；订阅 onCategoriesChanged → 300ms 防抖整表重载。
- electron/preload.js L347-364（14 invoke + 1 订阅）→ ipc-main（electron/ipc/category-handlers.js）：secureHandle + validateSenderFrame；携 categoryId 通道先过 validateCategoryId；写成功向所有存活窗口广播 categories-changed。
- electron/database/category-repository.js：IMMEDIATE 写事务、version 乐观并发、脱敏错误码；better-sqlite3 → SaveData/database.db。
- 表结构来源（v2 更正表述）：migration 004-category-registry.js 创建 **categories 主表 + 4 张配套表（category_members、category_legacy_units、category_legacy_sources、category_pending_members），共 5 张表**，并 INSERT OR IGNORE 写入 10 个系统分类种子。
- 迁移基础设施：electron/database/migrations/migration-runner.js 以 PRAGMA user_version 为唯一权威 schema 版本；注册表 migrations/index.js 须严格递增且无断档；检出待执行迁移先创建 SQLite 一致性备份；每个迁移在事务内执行，失败整体回滚并保留备份；user_version 由 runner 在事务成功提交后写入，迁移文件自身不得设置。

### 3.4 进入具体分类与成员链

- 唯一路由构造器 buildCategoryLocation（utils/categoryRoute.ts）：系统 ID → { name: pageId }；合法 custom-* 形状 → category-detail；其余回退 category-center。前端形状常量与主进程逐字镜像并由 category-route-utils.spec 锁定；安全闸永远在主进程 validateCategoryId。
- CategoryResourceView.vue 挂载守卫：系统 ID → replace 进既有资源页；非法形状 → toast + 回分类中心；广播 delete 命中自身 → toast + 退回分类中心。
- 成员链：GenericResourceView 右键/多选 → CategoryPickerDialog（内嵌 CategoryEditDialog 就地新建）→ membersApply/Add/Remove → 广播 members。
- 全局批量导入打开通道：window CustomEvent home-open-batch-import → App.vue 监听（所有权 ACCEPT-040）→ GlobalBatchImportHost.openBatchImport()；侧栏 batch-import 动作转发同一方法。

---

## 4. 当前组件和状态所有权

| 状态域 | 所有者 | 说明 |
|---|---|---|
| 分类中心列表/计数/写操作 | CategoryCenterView 本地 useCategories() 实例 | 页面私有非全局单例；alive flag 丢弃晚到结果；VERSION_CONFLICT 自动整表重载 |
| 侧栏注册表投影 | App.vue registryCategories + useCategoryRegistryOverlay 纯函数 | decorateResourcePages / visibleCustomCategories 只读投影；App 自订阅广播防抖重载；路由仍用稳定 pageId |
| 首页主要分类入口 | HomeView 内 useHomeCategoryEntries() | 代次门禁；count null 占位纪律；未订阅广播（批 2 接线修复） |
| 右栏骨架与开关 | AdaptiveWorkspaceShell + ResourceContextPanel（壳层拥有） | HomeWorkspaceShell 展示标准接入：页面注入 rightOpen（useWorkspacePanels），right-content 插槽填充内容 |
| 页头 | 页面自渲染 AppPageHeader；App.vue currentViewOwnsHeader 含 category-center | 无双页头 |
| 对话框 | CategoryEditDialog / CategoryDeleteConfirmDialog / CategoryPickerDialog | 焦点陷阱、ESC、previousFocus 恢复已实现 |

结论：不存在第二套分类注册表状态；层级引入后此格局不变——树是「已加载列表 + parentId」的纯派生投影，不新建第二套模型，不把 Tag 当子分类。

---

## 5. 功能能力矩阵（15 项，v4 复核）

图例：「已实现」直接复用；「部分」缺口契约已在 §7 定稿；「缺失」由批次补齐。

| # | 能力 | 判定 | 说明 |
|---|---|---|---|
| 1 | 系统/自定义统一数据模型 | 已实现 | 单一 categories 表 kind 二值；rowToRecord 单一投影 |
| 2 | 受信图标/名称/简介/真实数量 | 部分 | 图标经受信注册表解析未知回退 placeholder（VNode 渲染不用 v-html）；数量来自聚合查询但渲染层把缺失猜成 0；封面图无字段采用受信主题图标方案 |
| 3 | 系统+自定义都进资源页 | 已实现 | buildCategoryLocation 双分支 + category-detail 零资源可进 |
| 4 | 零资源自定义进稳定空页并可添加资源 | 部分 | 稳定空态已有；空页添加动作由批 2 工作区与既有批量导入通道补齐 |
| 5 | 新建真实保存与失败关闭语义 | 已实现 | submitting/serverError/nameTaken/dirty 关闭确认齐备（原生 confirm 待批 5 替换） |
| 6 | 编辑字段真实持久化 | 已实现 | expectedVersion 乐观并发；allowedResourceTypes 收窄同事务成员类型冲突检查 |
| 7 | 搜索分类真实过滤 | 缺失 | 批 4 补齐（范围+名称过滤+父路径） |
| 8 | 排序持久化 + 拖拽 | 部分 | 后端全集重排已实现；前端仅上移下移；拖拽与键盘替代批 8 补齐 |
| 9 | 键盘可访问排序替代 | 部分 | 上移下移按钮已可键盘达；批 8 升级为同级语义 + Alt+方向键 |
| 10 | 隐藏恢复默认删除边界 | 已实现 | isHidden 切换；resetSystemCategory 仅系统且保留 sortOrder/isHidden；删除仅 custom |
| 11 | 系统分类禁止删除 | 已实现 | SYSTEM_CATEGORY_UNDELETABLE 硬闸；UI 无删除入口 |
| 12 | 删除不误删资源真实文件 | 已实现 | 单事务仅解除关系+tombstone；确认框强制勾选；spy 断言延续 |
| 13 | 多窗口并发 | 已实现 | VERSION_CONFLICT 协议+广播+防抖权威重载；reorder 快照全集冲突面为已接受取舍 |
| 14 | 计数聚合查询 | 已实现 | getResourceCounts 单连接一次调用零 N+1；层级化后仍为直属成员计数不做后代聚合 |
| 15 | 国际化现状 | 已实现 | categories.* 四语言键树+i18n 契约测试守护；层级新增错误码文案随批 1 落地 |
| 附 | 父子层级（原缺失项） | 缺失转纳入 | v1 的「缺失且延期」判定已被 ACCEPT-104 否决；现为 Round 23C 强制范围，见 §7/§8 与批 1/4/5/6/7/8 |

---
## 6. 数据、IPC、repository 与路由契约（含层级增量定稿）

### 6.0 既有基座

14 个 invoke 通道 + onCategoriesChanged 订阅；15 个既有公开错误码；envelope 结构统一；categories 表族共 5 张（1 主 + 4 配套）；keyset 成员分页；聚合计数。

### 6.1 层级增量契约（Round 23C 批 1 落地）

| 项 | 定稿 |
|---|---|
| CategoryRecord | 新增 parentId: string 或 null（NULL=根） |
| CategoryCreateInput | 新增可选 parentId（省略或 null=创建为根） |
| CategoryUpdateInput.updates | 新增可选 parentId（显式 null=移动到根）；update 允许字段集增加 parentId |
| getCategory 输出 | data 扩展为 { category, ancestors }——ancestors 按「根 → 直接父」排列，根分类为空数组；单次往返，不引入第二个模型 |
| categoryDelete 输出 | data 扩展 promotedChildren 数量 |
| categoryReorder | 载荷结构**不变**（orderedIds 全集 + expectedVersions）；语义文档化为「渲染端提交树的 DFS 先序」；reorder 永不修改 parentId |
| preload | 零改动（input 对象透传 invoke，无需新增包装） |
| global.d.ts / types/category.ts | 与上述一一同步；禁止组件重复声明近似接口 |
| 计数 | 直属成员计数，不含后代聚合；系统分类口径与 tooltip 不变 |

### 6.2 新增公开错误码（3 个，总计 18 个）

| 码 | 触发 |
|---|---|
| CATEGORY_INVALID_PARENT | parentId 指向不存在的分类、形状非法，或指向 system 分类（父级必须是 custom） |
| CATEGORY_PARENT_CYCLE | 移动时新父级为自身或自身的任一后代（含直接自引用） |
| CATEGORY_PARENT_DEPTH_EXCEEDED | 变更后将超过最大深度 3（根=第 1 层） |

既有 DATABASE_BUSY / VERSION_CONFLICT / CATEGORY_NAME_TAKEN / CUSTOM_ONLY_OPERATION / SYSTEM_CATEGORY_UNDELETABLE 沿用既有语义。四语言 categories.errors.* 各新增三条 + fallback 语义不变；category-i18n-contract.spec 键树同步扩展。

### 6.3 路由契约

不变。层级不新增路由；子分类与根分类同为 category-detail（params.categoryId），面包屑由数据推导而非路由嵌套。

---

## 7. 父子层级行为矩阵（定稿）

| # | 问题 | 定稿契约 |
|---|---|---|
| 1 | 哪些 kind 可以成为父级 | 只有 custom 分类可以作为父级（拥有子分类）。 |
| 2 | system 与 custom 是否互为父子 | 不允许。system 分类 parentId 恒为 NULL、不可被挂载子分类，也不可作为父级被选择；试图给 system 分类设置 parentId 返回 CUSTOM_ONLY_OPERATION（kind 门禁，与 allowedResourceTypes 先例一致）；parentId 指向 system 返回 CATEGORY_INVALID_PARENT。理由：系统分类是稳定 pageId 路由的一对一媒体入口（categoryRoute 直接映射页面路由），嵌套会破坏「点击进入对应资源页，不造类型别名」与侧栏装饰投影契约；D 文字规格中的层级也只出现在「我的分类」。 |
| 3 | 最大深度与子树高度 | CATEGORY_MAX_DEPTH = 3（根为第 1 层）。移动与挂载的唯一合法判据是整棵子树公式：newParentDepth + subtreeHeight ≤ CATEGORY_MAX_DEPTH。移到根级时 newParentDepth=0；叶节点 subtreeHeight=1；非叶节点 subtreeHeight=从当前节点到最深后代的节点数量。v2 的 parentDepth+1 口径作废——它只校验被移动节点自身，无法阻止三层子树挂到非根后最深后代变四层（ACCEPT-105 反例）。目标父级深度与 subtreeHeight 均从事务内权威数据库状态计算；UI 缩进至多两级、面包屑至多三段由合同上限保证。定义与遍历安全详见 §7-A/§7-B。 |
| 4 | 创建/编辑/移动时的环检测 | 同一 IMMEDIATE 写事务内、基于同一权威快照执行。祖先链检测：从候选新父级沿单一 parentId 向根上行并维护 visitedIds；再次遇到同一 id 时，若是被移动节点自身 → CATEGORY_PARENT_CYCLE，若是数据库原有的其他损坏环 → fail-closed 折叠 DATABASE_ERROR 并记录脱敏日志标签。终止保障是「visited 集合 + 事务内 categories 总数上界」（见 §7-B），不使用任何固定步数或固定节点数限制，合法宽树不受影响。创建新分类时节点尚无后代、数学上不可能成环，但仍复用同一校验函数保持单一实现。等价表述：当前分类及其全部后代都不可能出现在候选父级的祖先链上，「新父级=自己或任一后代」必然被拒绝。 |
| 5 | 名称唯一性口径 | 维持现状：displayName 规范化后的 nameKey 全局 UNIQUE 不变——不同层级出现同名同样被拒（CATEGORY_NAME_TAKEN）。理由：搜索消歧、零额外 schema 变更、与既有 UX 一致；不放宽为同级唯一。 |
| 6 | 根级与同级排序语义 | sortOrder 保留全局扁平序；兄弟集合内相对顺序 = 全局序中相对顺序（并列以 id 升序决胜）。根级排序即根集合内排序。渲染树由 parentId + sortOrder + id 重建。迁移后全部旧行为根，行为与升级前完全一致。 |
| 7 | categoryReorder 是否扩展 | 不扩展载荷（全集 orderedIds + expectedVersions 原样）。渲染端在树形模式下提交 DFS 先序（父紧邻其全部后代之前）；上移/下移语义升级为「在同级兄弟序列中前移/后移一位」（构造目标 DFS 序后提交全集）。reorder 永不改 parentId——移动父级只能经 update，读写职责单一。冲突面沿用已接受取舍：快照全集、任一版本不符整体回滚、无自动重试循环。 |
| 8 | 移动到其他父级的冲突与回滚 | 唯一通道 updateCategory({ categoryId, expectedVersion, updates:{ parentId } })；服务端校验顺序定稿于 §7-A，其中深度门禁必须使用整棵子树公式 newParentDepth + subtreeHeight ≤ 3（§7-B）而非只校验被移动节点。渲染端 eligibleParentsOf 仅做提前过滤与提示（排除自身、全部后代、非 custom 目标以及会导致深度超限的目标），不能代替主进程校验——即使伪造 renderer 请求绕过 UI，repository 仍然拒绝。乐观流程：本地先把节点摘下挂到新父级（后代以 parentId 链接自然跟随）→ 提交 → 成功以权威列表覆盖；失败（VERSION_CONFLICT 或三类层级码或 DATABASE_ERROR）立即还原本地树 + toast，VERSION_CONFLICT 额外触发权威整表重载。成功后 version+1 并广播 update；节点在新兄弟组按既有全局 sortOrder 落位，可立即拖拽或键盘微调。UI 入口：更多菜单「移动到其他父级…」（仅 custom，批 8 接入），对话框列出合格父级（同款 eligibleParentsOf 口径），服务端再校验兜底。并发胜负语义见 §7-D。 |
| 9 | 父分类隐藏后子分类的显示与可达性 | 不级联。isHidden 只作用于自身：子分类保持各自可见性与可达性（中心内随展开呈现、深链与详情页始终可达、搜索仍可命中并显示父路径）。隐藏父行仅在「隐藏项目」范围下出现（隐藏徽标+降透明）。侧栏与首页投影收紧为「仅根级可见 custom 分类」（visibleCustomCategories 与 useHomeCategoryEntries 过滤增加 parentId 为空条件），子分类经父级行或详情页进入。理由：静默级联隐藏不可发现、不可预期。 |
| 10 | 删除含子分类的确定策略 | 采用唯一确定性策略：**子分类提升**。删除某分类时其直接子分类的 parentId 原子地改为被删者的父 id（被删者为根则改为 NULL），同一 IMMEDIATE 事务内先改子后删本尊（兼容外键顺序），并照旧清理 category_members、category_pending_members、tombstone legacy units；返回 removedMembers、removedPending、promotedChildren。被提升的每个直接子分类在同一事务内执行 parentId=deleted.parentId、version=version+1、updatedAt=同一次事务生成的 now（每子行恰好递增一次；孙级及更深后代的 parentId 未被修改，不得额外递增）；提升后子分类以新 version 出现在权威 list/get，另一窗口持旧 expectedVersion 对其更新或移动必得 VERSION_CONFLICT；除该三列外不改子分类任何字段（名称图标描述成员 sortOrder allowedResourceTypes 原样）；任一步失败时提升、成员清理、pending、tombstone 与父删除整体回滚（完整事务语义见 §7-C）。确认对话框明示「将解除 N 条关系，M 个子分类上移一级」（四语言新键）。推荐理由：递归删子树会静默销毁用户建立的整理结构；阻止删除把整理成本转嫁用户；提升保数据、可预期、与「删除只解除关系」的产品哲学一致。绝不保留「以后再决定」的二选一。 |
| 11 | 删除与资源红线 | 删除永远只影响分类行、分类成员关系、pending 关系与 legacy 导入单元标记；不触碰任何资源表、resource_folders、页面索引表或磁盘文件。 |
| 12 | 详情页面包屑返回与失效父级 | categoryGet 返回 ancestors。CategoryResourceView 头部渲染面包屑「分类中心 / 祖先… / 当前」，每段可点击导航（祖先段走 category-detail，第一段走分类中心）；「返回」按钮回直接父分类详情，无父则回分类中心。失效父级容错：提升策略理论上保证不断链，但若读取到断链（数据库损坏防御）以可得前缀渲染并将当前分类按根处理，记录脱敏 warn 标签，不崩溃、不伪造父名。 |
| 13 | 搜索同名子分类的父路径 | 分类中心范围搜索命中非根分类时显示「父路径 / 名称」（路径由已加载列表构建的树计算），同名子分类不再平铺成无法区分的条目；清空搜索恢复原有展开与排序。全局搜索的分类筛选口径不在本轮范围（23E）。 |
| 14 | 多窗口广播陈旧响应与 generation 门禁 | 机制不变：写成功广播 categories-changed；订阅方 300ms 防抖整表权威重载；alive flag 丢弃晚到响应。树是已加载列表的纯函数，重载到达后覆盖一切乐观态；右栏与展开行成员请求保留代次门禁。同一节点的并发移动遵循乐观并发真实时序：首个携带当前 expectedVersion 并成功提交的写入生效且 version+1；后续仍携带旧 expectedVersion 的陈旧写入收到 VERSION_CONFLICT，失败方还原本地乐观状态并触发权威整表重载；不自动覆盖首个成功写入，不采用 last-writer-wins（见 §7-D）。首页入口订阅广播由批 2 补齐。 |
| 15 | 错误码与四语言文案 | 见 §6.2。zh-CN / zh-TW / ja / en 的 categories.errors.* 同步三键；fallback 语义不变；category-i18n-contract.spec 键树一致性测试扩展为每批门槛。 |
| 16 | 测试矩阵 | 见 §16：repository 层级行为矩阵、迁移升级幂等回滚旧库兼容、对话框候选资格、树渲染、面包屑、搜索父路径、移动与拖拽回滚、删除提升、广播一致性、i18n 键树。 |
### 7-A repository 移动校验顺序（唯一定稿，ACCEPT-106 修正；取消一切实施期调整条款）

采用与现有 category-repository.js 乐观锁纪律最一致的唯一顺序。本节即最终契约：实施期不得调整顺序、不得保留任何二选一或「安全上等价故以后再决定」条款；批 1 实施报告只能按本顺序逐条对应实施，如真实代码证明必须改变，必须立即停止实施并重新走设计验收，不得现场改契约。

事务外（纯输入层，任一失败返回 INVALID_INPUT 且不访问数据库）：

1. input 必须是普通对象；
2. categoryId 通过 validateCategoryId；parentId 存在时必须为合法分类 id 形状；
3. expectedVersion 为正整数；
4. updates 字段白名单过滤与普通字段规范化（NFC、码点长度、控制字符、#RRGGBB 等，与既有 updateCategory 相同）；
5. 形状失败返回 INVALID_INPUT，不触库。

同一 IMMEDIATE 写事务内（基于同一权威快照）：

1. SELECT 当前分类行；
2. 当前分类不存在 → CATEGORY_NOT_FOUND；
3. 当前 row.version !== expectedVersion → VERSION_CONFLICT；
4. system 分类尝试设置 parentId → CUSTOM_ONLY_OPERATION；
5. updates.parentId=null：目标父深度按 0 处理，直接进入子树高度校验（第 9-10 步）；
6. parentId 非空但目标不存在或目标 kind 非 custom → CATEGORY_INVALID_PARENT；
7. 权威祖先链环检测（算法见 §7-B）：遇被移动节点自身 → CATEGORY_PARENT_CYCLE；遇数据库原有其他损坏环 → fail-closed DATABASE_ERROR；
8. 计算 newParentDepth（事务内权威状态）；
9. 权威后代树遍历并计算 subtreeHeight（算法见 §7-B）；
10. newParentDepth + subtreeHeight > 3 → CATEGORY_PARENT_DEPTH_EXCEEDED；
11. 执行其他依赖数据库状态的字段业务校验（如 allowedResourceTypes 收窄的同事务成员类型冲突检查）；
12. 原子 UPDATE parentId 及其他提交字段、version+1、updatedAt；
13. 成功提交后由 handler 广播恰好一次 update。

公开错误优先级（唯一写法，全文以此为准）：

INVALID_INPUT → CATEGORY_NOT_FOUND → VERSION_CONFLICT → CUSTOM_ONLY_OPERATION → CATEGORY_INVALID_PARENT → CATEGORY_PARENT_CYCLE → CATEGORY_PARENT_DEPTH_EXCEEDED → 其他字段业务错误 → DATABASE_BUSY / DATABASE_ERROR

说明：
- VERSION_CONFLICT 先于全部新增层级语义错误，保持现有仓储乐观锁纪律（事务内在读取当前行之后立即比对版本）；
- DATABASE_ERROR 可在遍历发现原有损坏环时直接 fail-closed 返回（脱敏，不含路径/SQL/token/原始异常）；
- 本节整体取代 v3 的十步列表及其「允许实施时调整」段落，v3 该段全部作废。

### 7-B 子树深度公式与遍历安全（v4 修正：区分路径深度与节点总数，合法宽树不受限）

两个必须分开的量：

- 路径深度：沿 parentId 链的层数。CATEGORY_MAX_DEPTH=3 是路径深度限制，不是节点数量限制。
- 访问规模：一次遍历接触的唯一节点总数。它只受「分类表是有限表」这一事实约束，安全上界取事务内权威计数 totalCategoryCount = SELECT COUNT(*) FROM categories；该计数只是遍历终止的安全上界，绝不是产品数量上限——真实仓储没有自定义分类总数上限、没有单父分类子数上限，createCategory 持续以 MAX(sortOrder)+1 创建。

祖先链遍历（向上、单一父指针）：

- 使用 visitedIds，每次只沿单一 parentId 向上；
- 再次遇到同一 id：若是被移动节点自身 → CATEGORY_PARENT_CYCLE；若是数据库原有的其他损坏环 → fail-closed 折叠 DATABASE_ERROR（脱敏日志标签）；
- 访问的唯一节点数不得超过 totalCategoryCount，超过即视为损坏或实现错误 → DATABASE_ERROR；
- 不使用固定 32 步或其他固定节点数上限（v3 的固定步数遍历上界全文作废——它会把拥有 33、100 或更多直接叶子的合法宽树误判为异常数据）。

后代子树遍历（自被移动节点向下，BFS 或 DFS 等价）：

- 队列项包含 nodeId 与 relativeDepth；使用 visitedIds，每个唯一节点只处理一次；
- 任一节点第二次出现说明数据库存在环或不可能的重复路径 → fail-closed 折叠 DATABASE_ERROR；
- 最大允许访问唯一节点数 = 事务内 totalCategoryCount；不得以任何固定节点数限制合法宽度；
- subtreeHeight = 访问节点中的最大 relativeDepth；当前节点 relativeDepth=1；叶节点 subtreeHeight=1；拥有 33 或 100 个直接叶子的父分类 subtreeHeight=2（不是 33/101）。

深度公式保持不变：newParentDepth + subtreeHeight ≤ CATEGORY_MAX_DEPTH(=3)。反例锁定（ACCEPT-105）继续有效并保留在测试矩阵：A(根,深1)→B(深2)→C(深3) 移到另一根 X 下时 newParentDepth=1、subtreeHeight=3，1+3=4>3 → CATEGORY_PARENT_DEPTH_EXCEEDED 整体拒绝。

权威来源与分工：newParentDepth 与 subtreeHeight 一律在 IMMEDIATE 事务内由数据库状态计算；renderer 的 eligibleParentsOf 用客户端树缓存做同样的数学口径（含宽度安全语义）仅用于提前过滤提示，不能代替也不削弱主进程校验。损坏结构必须终止并以脱敏结果返回，绝不无限循环；合法宽树（任意宽度的同级叶子集合）不得被拒绝。

### 7-C 删除提升的事务语义（version/updatedAt 定稿）

同一 IMMEDIATE 事务内按序执行：

1. SELECT 被删分类 → 不存在 CATEGORY_NOT_FOUND；kind=system → SYSTEM_CATEGORY_UNDELETABLE；version !== expectedVersion → VERSION_CONFLICT（维持现有 deleteCategory 的既有顺序）。
2. now = 本次事务内生成的一次性时间戳。
3. 对每个直接子分类（parentId = 被删 id）执行 UPDATE categories SET parentId = 被删者的parentId（被删者为根则 NULL）, version = version + 1, updatedAt = now WHERE id = 子id；计数 promotedChildren。每个直接子分类恰好递增一次；孙级及更深后代的 parentId 未被修改，不得额外递增。
4. 照旧清理：DELETE category_members → DELETE category_pending_members → legacy units 置 tombstone。
5. 最后 DELETE FROM categories WHERE id = 被删者（先提升后删除，兼容外键顺序）。
6. 返回 { removedMembers, removedPending, promotedChildren }；handler 在 ok 后恰好广播一次 delete。

约束：除 parentId/version/updatedAt 三列外不对子分类修改任何字段（displayName/icon/color/description/sortOrder/allowedResourceTypes/members 全部原样）；提升后的子分类以新 version 出现在后续权威 list/get；另一窗口持有的旧 expectedVersion 对其更新或移动必得 VERSION_CONFLICT；删除红线不变（零资源记录/资源文件/resource_folders/页面索引触碰）；任一步失败整体回滚——子分类三列、成员关系、pending、tombstone 与父删除全部还原。

### 7-D 乐观并发胜负语义（ACCEPT-105 修正）

- 正确契约：首个携带当前 expectedVersion 并成功提交的写入生效，该事务把 version 加一；后续仍携带旧 expectedVersion 的陈旧写入返回 VERSION_CONFLICT；失败方还原本地乐观状态并触发权威整表重载；系统不自动覆盖首个成功写入，不采用 last-writer-wins。
- 与实现一致：category-repository.js 在事务内比较 row.version === expectedVersion，先提交者的 version+1 使后来者的旧期望必然失配。
- 测试命名纪律：并发与时序类用例一律按真实时序命名——firstCommittedMoveSucceeds / staleSecondMoveGetsVersionConflict / staleWriterRestoresAndReloads（批 8）；staleExpectedVersionUpdateAfterPromotionGetsVersionConflict / staleExpectedVersionMoveAfterPromotionGetsVersionConflict（批 1）；禁止「后写者胜」「先写者冲突」类措辞再出现在测试名或注释中。

---
## 8. 迁移 008 设计（编号依真实仓库定稿）

前置事实（返工时重新扫描 electron/database/migrations/migrations/ 实测）：001-initial-baseline.js、002-resource-activity.js、003-resource-folders.js、004-category-registry.js、005-folder-parent-index.js、006-media-groups.js、007-tag-search-index.js；最新为 007。**新迁移定为 008-category-parent-hierarchy.js**；若实施前目录再出现新迁移，必须按实际最新编号顺延，不得写死 008 造成冲突。

### 8.1 文件与内容

- 路径：electron/database/migrations/migrations/008-category-parent-hierarchy.js；导出 { version: 8, name: 'category-parent-hierarchy', up(db) }，头注遵循 007 等既有文件范式，并注明 user_version 由 runner 写入。
- up() 步骤：
  1. 幂等护栏：PRAGMA table_info('categories') 检查 parentId 列是否已存在；已存在则跳过加列（幂等升级）；否则执行 ALTER TABLE categories ADD COLUMN parentId TEXT REFERENCES categories(id)。SQLite 允许以默认 NULL 新增带 REFERENCES 的列；全部现存行自动取得 NULL——**旧分类升级后全部为根分类**，无需数据回填。
  2. CREATE INDEX IF NOT EXISTS idx_categories_parent ON categories(parentId) WHERE parentId IS NOT NULL（部分索引，天然幂等）。
  3. 自检断言：升级前后 categories 行数不变（防误删）。
- 外键与索引：应用层校验是主闸（事务内验证父级存在、kind、环、深度，fail-closed）；REFERENCES 与部分索引为纵深防御与查询加速。删除含子分类时先提升子级再删除本尊，使语句顺序在任何 PRAGMA foreign_keys 设置下都安全。
- 注册：migrations/index.js 的 MIGRATIONS 数组按 version 升序追加 008；runner 的重复版本/乱序/断档校验自动把关。

### 8.2 migration runner 与 user_version 接入

runner 读取 PRAGMA user_version 作为唯一权威版本；发现待执行迁移时先创建 SQLite 一致性备份；随后在事务内按版本顺序执行 008.up()；任一语句失败则整体回滚、user_version 保持 7、备份保留供恢复；成功提交后才由 runner 将 user_version 推进到 8。迁移文件自身不得设置 PRAGMA user_version（007 头注同款约束）。

### 8.3 升级与兼容测试（migration-008-category-parent-hierarchy.spec.ts）

1. 全新库顺序执行 001→008：parentId 列存在、部分索引存在、user_version=8、种子 10 个系统分类全部 parentId 为 NULL。
2. 旧库夹具（v7 形态：含 categories 与若干 custom 行）升级后：全部行 parentId 为 NULL（全为根）、行数不变、既有元数据逐字段不变。
3. 幂等：对已升级库再次执行 up()（模拟列已存在）不报错、不加列、不因重建索引失败。
4. 失败回滚：预置使 up() 中途失败的条件（例如预先创建与后续语句冲突的对象），断言事务回滚、user_version 仍为 7、备份文件生成。
5. runner 注册表回归：MIGRATIONS 严格递增无断档；004 建表语句不含 parentId 的既有断言保持（层级增量归 008 专责）。
6. 兼容：既有 migration-004-category-registry.spec 与 category-repository.spec 全量持续通过。

---

## 9. D 分类中心文字基准逐项映射（v4 更新）

| 规格 条目 | 要求摘要 | 现状 | 目标架构决策（v2） |
|---|---|---|---|
| §2 整体结构 | 壳层拥有左右栏；页面只拥有中央内容与右栏分类上下文 | 页面未接右栏 | 批 2 薄壳 CategoryCenterWorkspace 复用 AdaptiveWorkspaceShell + ResourceContextPanel（照 HomeWorkspaceShell 先例） |
| §3 逐区坐标 | 比例参考不得硬编码像素 | — | 间距/栅格令牌表达比例；1672×941 仅构图对照 |
| §4 首屏阅读顺序 | 标题→工具行→系统卡→我的分类→右栏→装饰；数量/角色/新建按钮/九张等大白卡最醒目即为错误 | 平铺网格无层级 | 信息层级按规格实现；数量小号灰蓝弱化 |
| §5 背景玻璃 | 左右最高乳白度；我的分类二级玻璃；系统卡三级玻璃；单一高强调主按钮；数量非 KPI | 单层卡片；danger 按钮同级暴露 | 主题令牌透明度分档；danger 只存在于更多菜单与确认对话框 |
| §6.1 标题 | 单一标题约 34-40px 字重 700，与工具行左对齐 | AppPageHeader 已有 | 保留页面自绘页头所有权 |
| §6.2 范围与搜索 | 范围下拉至少 全部/系统/用户自定义/隐藏项目；搜索名称别名 Tag；结果保留父路径；清空恢复展开排序 | 无范围搜索；showHidden 复选框 | 批 4：范围四项 + displayName 过滤（别名/Tag 字段不存在，诚实降级登记 §17.2）+ 父路径显示（层级数据批 1 已下发） |
| §6.3 新建分类 | 校验名称父级排序可见性；失败保输入 | 无父级字段 | 批 5：父级选择器（仅 custom 候选，排除自身与后代，深度合规提示）；其余语义保持 |
| §7 系统分类 | 横向媒体入口卡；注册表决定顺序可见性；不可删除；无数量显示稳定空态或省略不显示随机数 | 网格竖卡按钮堆叠；计数猜 0 | 批 2 计数纪律、批 3 横向卡+菜单；系统分类恒为根与「卡片即媒体入口」一致 |
| §8 我的分类 | 纵向父分类行；收起行图标名称真实数+子分类胶囊+溢出更多图标+展开箭头整行键盘聚焦；展开行弱蓝描边+代表资源小卡+查看全部；单击资源只选择进右栏 | 完全平铺 | 批 6 全量落地（胶囊来自真实子分类，溢出项为「更多」图标而非伪分类）；代表资源批 7 懒加载 |
| §9.1 右栏摘要 | 图标名称项目数编辑按钮权限感知；系统分类受限配置入口 | 无右栏 | 批 7 |
| §9.2 子分类 | 紧凑文件夹行；多层嵌套；进入后面包屑可返回；全部展开只控视图 | 无层级模型 | 批 7 右栏子分类区（缩进至深度 3）+ 批 6 详情页面包屑返回 |
| §9.3 递进标签 | Tag 追加移除条件 | 无 | 归 Round 23E；本轮不渲染假 Tag 区块 |
| §9.4 最近使用代表资源 | 代表资源小封面；离线缺盘保留名称准确存储状态 | 无 | 代表资源=批 7（真实 hydrate 懒加载+代次门禁）；最近使用 Tag 行归 23E |
| §10 管理语义 | 加载创建重命名编辑排序隐藏恢复默认；删除说明仅删关系；拖拽需键盘替代与明确落点；循环父子非法父级重复规范名保存前拒绝 | 后端全备 UI 待建 | 循环=CATEGORY_PARENT_CYCLE、非法父级=CATEGORY_INVALID_PARENT、深度=CATEGORY_PARENT_DEPTH_EXCEEDED、重复名=nameKey 唯一（全部保存前事务内拒绝）；拖拽键盘替代=批 8 |
| §11 状态反馈 | 加载骨架无分类无成员搜索无结果局部失败保存失败库忙权限不足离线成员长名称；错误不清空列表；身份代次门禁；全交互态 | 部分具备 | §10.2 状态机细化；generation 门禁批 7；交互态列入各批验收 |
| §12 响应式 | ≥1440 三栏全量；1101-1439 列数递减；801-1100 左导航图标栏右栏 overlay 系统卡约三列；≤800 单列右栏抽屉新建搜索返回始终可达零横向滚动 | 无页面级断点 | AdaptiveWorkspaceShell 三档复用；批 10 断点矩阵验收 |
| §13 产品映射 | 我的分类=分类仓储 useCategories 成员查询；子分类层级=parentId 排序隐藏与分类路由 | — | 完全按此执行；不新增第二套分类模型不虚构计数字段不绕开分类 IPC |
| §14 禁止误读 | 我的分类必须有父子层级不得退化为平铺 Tag；Tag 不是分类别名 | v1 曾延期层级已被否决 | v2 层级为本轮强制范围；Tag 区块留空给 23E 不以假胶囊伪装 |
| §15 实施自检 | 十问清单 | — | 全部纳入批 10 清单，其中层级问项（父子层级/查看全部/循环拒绝/失效处理）逐问核对 |

---

## 10. 目标信息架构和页面状态

### 10.1 组件树

- CategoryCenterView.vue（页面所有者）
  - CategoryCenterWorkspace.vue【批 2 薄壳】：AdaptiveWorkspaceShell（left-open=false；right-open 注入）+ header 工具行（范围胶囊【批4】搜索长胶囊【批4】新建分类 primary）+ main + right-content
    - main：SystemCategoryGallery【批3】横向系统卡；MyCategoriesPanel【批6】纵向父分类行树（收起行=图标/名称/真实数/子分类胶囊与溢出/更多菜单/展开箭头；展开行=弱蓝描边+代表资源挂载点+查看全部卡）；状态块组
    - right-content：CategoryContextContent【批7】摘要卡（权限感知编辑入口）+ 子分类紧凑列表（多层缩进）+ 代表资源小卡懒加载；递进 Tag 与最近使用留给 23E 不渲染
    - 对话框宿主：CategoryEditDialog（含父级选择器【批5】）/ CategoryDeleteConfirmDialog（含提升提示【批9】）
  - 状态：useCategories()（列表计数写封装唯一所有者）+ 页面 UI 态（范围/关键词/展开集合/右栏选中）；树运算纯函数 utils/categoryTree.ts：buildCategoryTree / flattenDfs / ancestorsOf / eligibleParentsOf

### 10.2 页面状态机

主状态：loading 骨架无假数据；listError 错误+真实重试；ready 正交提示并存；emptyAll 真没分类+新建入口。
正交提示：reloadFailed 保旧列表非阻断条；countsUnknown 计数接口失败显示占位绝不显示 0；searchNoResult 过滤作用域空态区别于 emptyAll 并提供清除筛选；行级 busy 只锁该行动作不冻全局导航。

### 10.3 所有权裁决

列表计数写封装归 useCategories() 页面本地；范围关键词展开集合右栏选中为页面 UI 态；树面包屑合格父级均为纯函数派生；侧栏与首页保持独立只读投影（层级化后仅根级 custom 入导航）。禁止全局分类 store、第二套模型、Tag 冒充层级、虚假胶囊。

---

## 11. 卡片字段及操作权限矩阵

### 11.1 统一字段（两种 kind 同构）

主题图标（resolveIconKey 受信解析）、名称、简介（空则不占位）、资源数量（null=未知→稳定占位文案，绝不显示随机数或伪 0；0 是真实值照常显示；系统卡 tooltip 沿用既有口径）、kind/isHidden 徽标、色条（#RRGGBB 服务端校验）、主动作「进入分类」（整卡可点+显式按钮 Enter 等效均经 buildCategoryLocation）、更多菜单（低频操作收纳）。

### 11.2 更多菜单权限矩阵（批 3 起生效）

| 动作 | 系统分类 | 自定义分类 | 后端依据 |
|---|---|---|---|
| 在搜索中查看 | 可用 | 可用 | buildSearchLocation categoryIds |
| 编辑… | 可用（受限：允许资源类型只读；批 5 起父级控件禁用） | 可用（全字段+父级） | updateCategory 允许集 + CUSTOM_ONLY_OPERATION |
| 上移 / 下移（同级） | 可用 | 可用 | categoryReorder 全集（同级语义自批 6 起） |
| 隐藏 / 取消隐藏 | 可用 | 可用 | updateCategory isHidden 不级联 |
| 移动到其他父级… | 不出现 | 批 8 接入（复用批 5 选择器） | updateCategory parentId + 三类层级码 |
| 恢复默认 | 可用 | 不出现 | resetSystemCategory SYSTEM_ONLY_OPERATION |
| 删除… | 不出现（后端硬闸） | 可用（确认对话框；批 9 起含提升提示） | deleteCategory SYSTEM_CATEGORY_UNDELETABLE |

菜单交互：aria-haspopup 与 menu 角色、Esc 关闭焦点返回、方向键漫游、Tab 关闭、危险项尾部 status-error 色加分隔线隔离。

---
## 12. 新建、编辑、排序、移动、隐藏、恢复、删除行为契约

- 新建：表单校验（NFC/码点长度/控制字符/#RRGGBB/父级资格）→ categoryCreate → saved+close → scheduleReload + 广播刷新三投影；CATEGORY_NAME_TAKEN 内联；层级三码内联展示（批 5）；失败输入保留对话框不关；禁止乐观插入。
- 编辑：expectedVersion 取打开时版本；VERSION_CONFLICT 保持 v3 §3.4 协议（不关、保输入、categoryGet 刷新版本、conflict 通知父级重载）；parentId 变更走 §7.8 乐观回滚流程。
- 排序：拖拽与 Alt+ArrowUp/Down（批 8）及菜单上移下移（批 3 起，批 6 升级同级语义）统一走 categoryReorder 全集提交；本地乐观 → 约 300ms 防抖提交一次 → 成功权威覆盖；失败立即还原展示序 + toast，VERSION_CONFLICT 额外权威重载；进行中再操作排队最后一次；落点指示高对比，prefers-reduced-motion 退静态。
- 隐藏取消隐藏：updateCategory isHidden；不级联；系统隐藏后侧栏消失路由仍可达（overlay 契约不变）。
- 恢复默认仅系统：应用内确认（批 5 替换 window.confirm，文案沿用 resetConfirm）→ resetSystemCategory（保留 sortOrder/isHidden 且 parentId 保持 NULL）。
- 删除仅 custom：确认框（关系数+提升子分类数明示+强制勾选「只解除关系不删除资源和文件」）→ categoryDelete → 提升与清理单事务 → 成功 toast 真实回执；VERSION_CONFLICT 关闭确认框+整表重载+冲突 toast。红线：任何路径不得调用资源删除或文件删除 API。

---

## 13. 并发、失败回滚、广播与安全边界

广播一致性矩阵：

| 变更 | 分类中心 | 侧栏投影 | 首页入口 | 右栏展开行 |
|---|---|---|---|---|
| create/update（含移动父级）/reorder/reset/delete | 防抖整表权威重载（既有） | App.vue 订阅重载（既有）；批 6 起投影仅根级 custom | 批 2 新增订阅幂等 load（自带代次门禁） | 命中当前选中分类时防抖重载 meta 与成员（批 7 generation 门禁） |
| members | counts 随重载刷新 | 不涉及 | 计数随 load 刷新 | 命中则重载成员 |

- 刷新一律权威整表重载不做客户端 merge；晚到响应由 alive/generation 丢弃；树为纯函数派生，乐观态必被权威数据收敛。
- 失败回滚：排序与移动乐观可回滚（§12）；隐藏恢复编辑删除非乐观（busy 态+错误反馈）；重载失败 reloadFailed 保旧列表。
- 失败语义遵循 §7-A 唯一错误优先级：组合失败（如版本过期且目标父级非法/成环/超深）一律按优先级返回 VERSION_CONFLICT 并整表重载，层级修正由用户在最新状态下重试；任何校验失败零广播、零持久化变更。
- 安全边界：图标仅受信注册表 VNode 渲染（不渲染任意 HTML 远程资源未校验类名）；IPC 全部仍过 secureHandle+validateSenderFrame+validateCategoryId；不写 resolvedPath；description/icon/color 服务端校验；正式 UI 禁 Emoji（emoji 门禁脚本每批必跑）。

---

## 14. 响应式、键盘和可访问性

- ≥1440：三栏全量系统卡一行约五张右栏固定展开资源至多 6。
- 1101-1439：角色缩隐；列数 auto-fill 递减；右栏保持但压缩留白父行不压成不可读堆。
- 801-1100：tablet 档右栏 overlay；系统卡约三列；子分类胶囊受控换行或横滚。
- ≤800：compact 档右栏抽屉化；中央单列；系统卡两列或紧凑列表；搜索新建返回始终可达零页面横向滚动。
- 键盘：行 tabindex=0 Enter 进入分类；展开箭头独立按钮 aria-expanded；更多菜单完整键盘漫游；同级排序 Alt+ArrowUp/Down 加菜单项；focus-visible 主题 outline；44px 命中目标；prefers-reduced-motion 静态位移。

---

## 15. 实施小批次拆分（10 批，全程无功能回退；批次结构自 v3 起保持稳定）

全局冻结（每一批适用）：src/App.vue 架构与 src/components/GenericResourceView.vue（任何一轮都不得同时重构两者）；electron/preload.js；除批 1 白名单外的其余 electron/**；数据库既有表结构与既有迁移文件；package.json/lockfile/tsconfig/vite 配置；src/fun-ui 既有脏子模块；桌宠冻结区；A/B/D 主题精修；资源页重构（23D）、搜索收藏（23E）、第 24 阶段。

能力连续性总承诺：批 1、批 2 完全不触碰卡面与菜单（旧按钮墙原样保留）；批 3 卡面与更多菜单**同批**替换且替换当批全部动作可达；此后各批只增不减。任何批次结束时：创建、进入、编辑、同级排序、隐藏取消隐藏、恢复默认（系统）、删除（自定义）全部可用。

### 批 1｜第23阶段｜分类父子层级数据契约与迁移008仓储落地
- 目标：§6.1 契约 + §7 矩阵的服务端与类型层全量落地；§8 迁移 008；UI 行为零变化（现 UI 不发送 parentId，升级后全部为根）。
- 允许修改（精确白名单）：electron/database/migrations/migrations/008-category-parent-hierarchy.js（新）；electron/database/migrations/index.js（注册）；electron/database/category-repository.js（层级逻辑 ancestors promotedChildren 三错误码）；src/types/category.ts；src/global.d.ts；四语言 categories.json 的 errors 三键；新增 src/tests/migration-008-category-parent-hierarchy.spec.ts；扩展 category-repository.spec / category-ipc.spec / category-i18n-contract.spec。
- 冻结与禁止：全局冻结 + preload.js 零改动 + 全部 renderer 页面组件 composables 生产代码 + 既有迁移文件 + 其余 electron/**。
- 生产行为：现有全部 UI 操作结果与升级前一致；categoryGet 多返回 ancestors（现 UI 忽略）；delete 多返回 promotedChildren（现 UI 忽略）。
- 测试关键断言：§8.3 六项迁移断言；repository 基础矩阵——合法 custom 父创建移动成功且 version+1 广播；system 设父拒 CUSTOM_ONLY_OPERATION；父指向 system 或缺失或形状非法拒 CATEGORY_INVALID_PARENT；自引用与三代链环拒 CATEGORY_PARENT_CYCLE；nameKey 全局唯一保持；ancestors 顺序根到父；i18n 三键四语言齐备。子树深度专项（§7-A/§7-B）：moveLeafToSecondLevelSucceeds（叶移第二层成功）；moveTwoLevelSubtreeKeepsMaxDepthThreeSucceeds（两层子树移动后最深仍第三层）；moveThreeLevelSubtreeToNonRootReturnsCategoryParentDepthExceeded（三层子树挂非根形成第四层，原子拒绝）；moveRejectedLeavesParentIdVersionUpdatedAtSortOrderUnchanged（拒绝后所有 parentId/version/updatedAt/sortOrder 不变）；failedMoveEmitsZeroBroadcast（category-ipc.spec：失败的移动零广播）；moveToRootUsesNewParentDepthZero（移到根级按 newParentDepth=0 正确计算）；corruptAncestorCycleFailsClosedWithoutHanging；corruptDescendantCycleFailsClosedWithoutHanging（分别注入祖先链与后代链损坏环，fail-closed 折叠 DATABASE_ERROR 不悬挂）；duplicateDescendantVisitFailsClosed（后代遍历任一节点二次出现即失败）；descendantTraversalVisitsEachUniqueCategoryOnce；descendantTraversalNeverExceedsAuthoritativeCategoryCount（遍历唯一节点数以事务内 categories 总数为上界）；forgedRendererRequestStillUsesRepositoryTraversal（伪造 renderer 请求绕过 UI 仍触发 repository 权威遍历并被拒绝）。宽树专项（§7-B）：parentWith33LeafChildrenComputesSubtreeHeightTwo；parentWith100LeafChildrenComputesSubtreeHeightTwo（夹具真实构造不少于 33 与 100 个直接叶子，参照 resource-folder-tree-repository.spec 批量建树夹具模式）；wideTwoLevelSubtreeMovesWithoutDatabaseError；wideSubtreeDepthFormulaUsesMaxPathNotNodeCount。组合错误优先级专项（§7-A 唯一顺序）：staleVersionAndInvalidParentReturnsVersionConflict；staleVersionAndCycleTargetReturnsVersionConflict；staleVersionAndDepthExceededReturnsVersionConflict；currentVersionAndMissingParentReturnsInvalidParent；currentVersionAndCycleReturnsParentCycle；currentVersionAndDepthExceededReturnsDepthExceeded；missingCategoryReturnsNotFoundBeforeVersionCheck；invalidInputTouchesDatabaseZeroTimes（形状非法零触库）；failedValidationEmitsZeroBroadcast（各失败零广播）。删除提升专项（§7-C）：deleteWithoutChildrenReturnsPromotedZero；deletePromotesSingleChildBumpsVersionOnceAndRefreshesUpdatedAt；deletePromotesEachDirectChildExactlyOnce（多个直接子各恰 +1）；grandchildRowsNotIncremented（孙级不额外递增）；staleExpectedVersionUpdateAfterPromotionGetsVersionConflict；staleExpectedVersionMoveAfterPromotionGetsVersionConflict；promotionFailureRollsBackAllStructureVersionsAndRelations（中途失败全量回滚）；deleteBroadcastsExactlyOnce（成功恰一次 delete 广播）；deletePathMakesZeroResourceOrFileDeleteCalls（资源删除与真实文件删除 API 调用为 0）。以上服务端断言全部落在 category-repository.spec 与 category-ipc.spec 扩展中。
- 门槛：tsc --noEmit 0；定向全绿；check-ui-emoji 通过；npm run build 通过；git diff --check 干净；测试仅用内存库或临时目录真实数据库指纹不变。
- 下一批准入：本批 Codex 独立验收通过。

### 批 2｜第23阶段｜分类中心工作区外壳与数据加载状态收口
- 目标：接通三栏工作区（右栏稳定引导态）；工具行布局槽位；useCategories 计数未知纪律（null 占位+countsUnknown 提示条）；loading/listError/emptyAll 状态机；首页主要分类入口订阅 categories-changed 幂等刷新。
- 允许修改：src/pages/CategoryCenterView.vue；新增 src/components/category/center/CategoryCenterWorkspace.vue 与骨架容器件；src/composables/useCategories.ts（计数归一化 countsUnknown ancestors 暴露）；src/pages/HomeView.vue 仅订阅接线一处；四语言 center 新键；测试。
- 冻结与禁止：全局冻结 + 对话框三件套 + CategoryResourceView.vue + useHomeCategoryEntries.ts 逻辑 + useCategoryRegistryOverlay.ts。
- 生产行为：卡面仍为现有网格卡与按钮能力不减；未知计数显示占位绝不显示 0；重载失败保旧列表；首页在其他窗口变更后防抖刷新。
- 测试：新增 round23-category-center-workspace.spec（状态机×计数未知×首页订阅幂等）；扩展 category-counts.spec。
- 下一批准入：验收通过。

### 批 3｜第23阶段｜收藏馆卡片行重构与权限更多菜单同批落地
- 目标：统一 CategoryCard/CategoryRow 组件与更多菜单一次性替换按钮墙（矩阵 §11.2 除「移动到其他父级」与「删除提升提示」外全部就位）；系统区横向媒体入口卡（注册表顺序可见性投影）；进入主动作保留；隐藏徽标降透明。
- 允许修改：CategoryCenterView.vue；components/category/center/* 卡片行菜单组件；四语言 menu 新键；测试。
- 冻结与禁止：全局冻结 + useCategories 写封装本体 + 对话框三件套 + CategoryResourceView.vue。
- 生产行为：替换当批起编辑上移下移隐藏恢复默认删除搜索查看全部全部经菜单可达（零回退）；菜单键盘漫游 Esc 焦点返回危险项隔离。
- 测试：新增 round23-category-card-menu.spec——权限矩阵逐格可达断言（system：编辑上下移隐藏恢复默认搜索查看；custom：编辑上下移隐藏删除搜索查看；双方无越权项）、菜单动作 spy 走既有 store 封装、键盘漫游；既有 category-center-view.spec 持续全绿。
- 下一批准入：验收通过。

### 批 4｜第23阶段｜分类范围切换与名称搜索父路径过滤
- 目标：范围胶囊（全部/系统/用户自定义/隐藏项目取代 showHidden 复选框）+ displayName 归一化过滤 + 命中结果父路径显示（树由已加载列表构建）+ searchNoResult 独立空态与清除筛选；清空恢复展开排序。
- 允许修改：CategoryCenterView.vue；components/category/center/*；新增 src/utils/categoryTree.ts 纯函数；四语言键树；测试。
- 冻结与禁止：全局冻结 + useCategories 本体（过滤为视图派生）+ 对话框 + CategoryResourceView.vue。
- 生产行为：过滤纯前端投影不触 IPC；同名子分类以父路径区分；emptyAll 与 searchNoResult 互斥可辨。
- 测试：新增 round23-category-scope-search.spec（四范围过滤矩阵父路径断言清空恢复）。
- 下一批准入：验收通过。

### 批 5｜第23阶段｜新建编辑对话框父级选择与应用内确认替换
- 目标：CategoryEditDialog 增加父级选择器（仅 custom 候选；编辑模式经 eligibleParentsOf 排除自身与全部后代并按 §7-B 子树高度公式显示剩余深度；系统行打开时父级控件禁用）；层级三码错误内联呈现；两处 window.confirm（放弃编辑恢复默认）替换为 ConfirmService 应用内确认；CategoryPickerDialog 内嵌快捷创建保持根级快速创建（父级默认根，完整选择走分类中心对话框）。
- 允许修改：src/components/category/CategoryEditDialog.vue；CategoryPickerDialog.vue 仅内嵌创建默认值与文案；CategoryCenterView.vue reset 确认调用点；components/category/center 内 ParentSelector 共享件；四语言键树；测试。
- 冻结与禁止：全局冻结 + 表单校验规则提交冲突协议本体 + CategoryDeleteConfirmDialog。
- 生产行为：创建编辑可指定合法父级；ParentSelector 与 eligibleParentsOf 仅做提前过滤与提示（排除自身、全部后代、非 custom 目标及 newParentDepth+subtreeHeight>3 的目标——高度按最大路径深计算而非后代数量，宽子树只要最深路径合规即为合法候选；客户端树缓存同款数学口径），不代替主进程校验；环深度非法父级错误被服务端拒绝并内联展示对应文案；确认交互为应用内模态（Esc Enter 焦点管理）。
- 测试：扩展 category-edit-dialog.spec（候选资格含后代排除、按子树高度的剩余深度提示、三码文案映射、ConfirmService 交互）；fix1-category-create-chain.spec 保持全绿；rendererEligibleParentsKeepsLegalWideSubtreeTargets（不少于 33 个直接叶子的宽子树父分类仍出现在合法候选中）。
- 下一批准入：验收通过。
### 批 6｜第23阶段｜中央我的分类树化与详情页面包屑返回
- 目标：MyCategoriesPanel 树化——收起父行（图标名称真实数+子分类胶囊至多 4 枚+溢出更多图标+展开箭头整行键盘聚焦）、展开行（弱蓝描边+代表资源挂载点+查看全部卡）；展开集合为页面内存态；上移下移升级为同级兄弟语义（DFS 全集提交）；CategoryResourceView 面包屑（ancestors 渲染分段可点返回回父级失效父级容错）；侧栏与首页投影收紧为仅根级可见 custom。
- 允许修改：CategoryCenterView.vue；components/category/center/*；src/composables/useCategories.ts 仅 moveCategory 同级语义；src/composables/useCategoryRegistryOverlay.ts root-only 过滤；src/composables/useHomeCategoryEntries.ts root-only 过滤；src/pages/CategoryResourceView.vue 面包屑返回容错；四语言键树；测试。
- 冻结与禁止：全局冻结 + 对话框 + 写封装其余部分 + GenericResourceView.vue。
- 生产行为：用户可首次建立两层三层结构；胶囊溢出展开符合规格 §8；面包屑与返回符合 §7.12；侧栏首页不出现子分类重复项。
- 测试：新增 round23-category-hierarchy-tree.spec（三层链胶囊溢出展开切换同级上移下移 DFS 断言面包屑导航失效父级降级 overlay home root-only）；扩展 category-sidebar-overlay.spec 与 round23-home-category-entries.spec。
- 下一批准入：验收通过。

### 批 7｜第23阶段｜右栏分类上下文摘要子分类区与代表资源懒加载
- 目标：CategoryContextContent——摘要卡（图标名称直属计数权限感知编辑入口 custom 完整编辑 system 受限配置入口）；子分类紧凑列表（多层缩进数量进入箭头点击进入子级详情）；代表资源小卡经 categoryMembersHydrate 懒加载（小额 limit generation 门禁失败稳定空态重试离线保留名称）；查看全部进 category-detail；单击代表资源仅选中高亮不自动播放阅读启动。
- 允许修改：components/category/center/*；CategoryCenterView.vue；四语言键树；测试。
- 冻结与禁止：全局冻结 + useCategories 写封装 + 对话框 + CategoryResourceView.vue。
- 生产行为：每次展开或选中成员请求至多一发防抖合并；晚到零写入；无成员稳定空态不造假封面；递进 Tag 与最近使用区块不渲染留 23E。
- 测试：新增 round23-category-context-rail.spec（门禁失败空态权限子分类导航）。
- 下一批准入：验收通过。

### 批 8｜第23阶段｜移动父级交互与拖拽排序键盘替代及失败回滚
- 目标：更多菜单接入「移动到其他父级…」（复用批 5 ParentSelector 排除自身与后代深度合规目标含根级）；指针拖拽重排（DFS 先序全集提交同级与跨组落点指示 Alt+ArrowUp/Down 键盘替代连续操作排队最后一次失败百分之百还原 VERSION_CONFLICT 冲突重载）。
- 允许修改：CategoryCenterView.vue；components/category/center/*；src/composables/useCategories.ts moveToParent 与 reorder 会话管理；styles 相关文件如需新样式档；四语言键树；测试。
- 冻结与禁止：全局冻结 + categoryReorder IPC 契约本体 + 对话框表单逻辑。
- 生产行为：移动与拖拽全程可撤销失败还原；reduced-motion 静态落点；移动后新兄弟组按既有全局序落位可立即微调。
- 测试：新增 round23-category-move-reorder.spec——eligibleParentsOfExcludesInvalidTargets（候选排除自身、全部后代、非 custom 与深度超限目标）；firstCommittedMoveSucceeds；staleSecondMoveGetsVersionConflict；staleWriterRestoresAndReloads（三个并发时序用例按真实时序命名，禁用「后写者胜」措辞）；三层子树挂非根的 UI 路径收到 CATEGORY_PARENT_DEPTH_EXCEEDED 且本地树还原；DFS 提交结构断言；连发合并不丢末次；键盘替代与 reduced-motion；forgedRendererRequestStillUsesRepositoryTraversal——伪造请求绕过 UI 时仍触发 repository 权威祖先/后代遍历并被兜底拒绝（配合批 1 ipc 用例）。
- 下一批准入：验收通过。

### 批 9｜第23阶段｜隐藏恢复默认安全删除收口与三投影一致性验证
- 目标：删除确认框加入「M 个子分类将上移一级」明示（promotedChildren 真实回执入 toast）；隐藏恢复默认在菜单与新布局下端到端收口；验证删除移动隐藏后 center、sidebar 根级投影、home 三方与 category-detail 存活路由一致（被删父级的子分类上移后在侧栏按新层级呈现右栏选中被删分类退引导态）。
- 允许修改：CategoryCenterView.vue；components/category/center/*；src/components/category/CategoryDeleteConfirmDialog.vue childrenCount 属性与文案；四语言键树；测试。
- 冻结与禁止：全局冻结 + repository 与 IPC 本体 + DeleteConfirmDialog 确认交互骨架。
- 生产行为：系统分类永不可删（无入口加 spy 断言）；删除红线 spy 扩展到菜单与提升路径；三投影刷新时序符合 §13 矩阵。
- 测试：扩展 category-delete-confirm.spec（提升数量明示与确认文案）与 category-center-view.spec；新增 round23-category-projection-consistency.spec——三方刷新一致性 + postBroadcastProjectionsReadNewChildVersion（广播后中心、侧栏、首页、详情页读取到提升子分类的新 version）；配合批 1 的 promotionFailureRollsBackAllStructureVersionsAndRelations、deleteBroadcastsExactlyOnce、deletePathMakesZeroResourceOrFileDeleteCalls 断言。
- 下一批准入：验收通过。

### 批 10｜第23阶段｜分类中心 Electron 真实验收响应式与层级整体收口
- 目标：真实 Electron（临时数据根迁移链 001→008 真实执行）逐项核对 D 规格 §15 自检十问含层级问项；断点矩阵 800/1100/1440；键盘全链；四语言键树一致性；Emoji 门禁；层级专项——三层创建胶囊展开面包屑返回环深度非法父级 UI 错误路径含子删除提升（核对被提升子行以新 version 呈现且旧期望写入提示 VERSION_CONFLICT）移动父级（含三层子树挂非根被拒与宽树人工用例：临时数据根预置不少于 33 与 100 个直接叶子的合法宽分类后启动应用，验证移动成功、subtreeHeight 按最大路径计算、无数据库异常误报）多窗口广播一致性旧临时库升级演练。
- 允许修改：仅测试与明显缺陷最小修补超限须拆独立返工批。
- 冻结与禁止：全局冻结。
- 验收门槛：tsc 0；定向与全量测试基线不劣化性能墙钟类既有豁免口径不变；build 通过；check-ui-emoji 通过；electron smoke 通过且真实数据库三项指纹前后一致；无 grm-smoke cdp test 残留。
- 不得提前进入：Round 23D 资源页、23E 搜索收藏、第 24 阶段主题精修、桌宠。

---

## 16. 每批测试与验收门槛汇总

- 共同门槛：npx tsc --noEmit 零诊断；新增受影响定向测试全绿；node scripts/check-ui-emoji.js exit 0；npm run build exit 0；git diff --check 干净；无 any/as unknown as/@ts-ignore/@ts-nocheck（AST 门禁含测试自身）；不修改 JS 文件时 node --check 不适用；测试仅用内存库或临时目录真实 database.db SHA-256 A332B176 前缀 90D2F 后缀 446464 字节 UTC mtime 前后一致。
- 必须持续全绿的既有资产：category-repository / category-ipc / category-route-utils / category-router / category-center-view / category-edit-dialog / category-delete-confirm / category-picker-dialog / category-members 及 apply hydrate / category-counts / category-allowed-types / category-i18n-contract / category-sidebar-overlay / category-search-entry / category-resource-view / grv-category-menu / migration-004 / fix1-category-create-chain / round23-home-category-entries。
- 新增资产：migration-008-category-parent-hierarchy.spec 与 round23-category-{workspace,card-menu,scope-search,hierarchy-tree,context-rail,move-reorder,projection-consistency}.spec 及既有 spec 的层级扩展。
- 断言纪律：每个新行为契约至少一条真实行为断言（事件路由 spy 状态机），禁止仅字符串匹配；并发与时序类用例必须使用真实时序命名（firstCommittedXxxSucceeds、staleSecondXxxGetsVersionConflict、staleWriterRestoresAndReloads 等），禁止「后写者胜」「先写者冲突」类错误措辞进入测试名或注释；宽树用例必须在夹具中真实构造不少于 33 与 100 个直接叶子（参照 resource-folder-tree-repository.spec 的批量建树夹具模式），不得以文字断言替代。

---

## 17. 风险缺口和明确不做事项

### 17.1 风险清单

- R1 拖拽在半透明玻璃上的可视反馈不足 → 高对比落点指示加 reduced-motion 静态方案（批 8 验收项）。
- R2 reorder 快照全集冲突面 → 已接受的安全取舍语义不变；移动父级走 update 通道缩小高频冲突场景。
- R3 批 2 触碰 HomeView 大文件 → 白名单限定仅订阅接线一处 diff 审查聚焦。
- R4 系统计数含失效索引 → 沿用既有 tooltip 口径不另造数字。
- R5 层级使侧栏首页投影从全部可见 custom 收紧为仅根级 → 属信息架构修正而非能力削减（子分类经父级进入），批 6 以测试锁定并已在报告明示。
- R6 迁移在用户真实库首启执行 → runner 已有一致性备份事务回滚 user_version 权威；批 10 用旧临时库演练升级路径；真实库指纹验收前后比对。
- R7 四语言新增键漏译 → category-i18n-contract.spec 扩展为每批门槛。
- R8 子树深度校验引入对被移动子树的遍历 → 复杂度 O(分类总数)，个人工具体量下成本可控；正确性由「路径深度公式 + 唯一节点数以事务内 categories 总数为安全上界」保证：合法宽树（任意多同级叶子）不会被任何步数类上限误拒，损坏环经 visited 判定 fail-closed 折叠 DATABASE_ERROR 而非悬挂；公式与遍历集中在 repository 单一函数便于审计，renderer 同款口径仅作提示。
- R9 删除提升改变子行 version 可能令用户在其他窗口的未提交编辑冲突 → 属乐观并发的正确行为；确认对话框明示提升数量，冲突 toast 引导刷新重试。

### 17.2 功能缺口（诚实降级登记不掩盖）

- 分类搜索仅支持名称（alias tag 字段不存在）；规格 §6.2 的别名 Tag 搜索待后续字段契约另行立项。
- 右栏递进标签与最近使用依赖 23E 标签条件链本轮对应区块不渲染。
- 封面图模型无字段采用受信主题图标方案（规格 §7 允许线性图标路线）；未来引入封面必须走受信存储绑定路径。
- 计数为直属成员数不做后代聚合（防伪造口径）；如需聚合另行立约。

### 17.3 明确不做事项

- 不重构 GenericResourceView 或资源页（23D）、不动全局搜索收藏（23E）、不做主题精修（24）、不碰桌宠冻结区。
- 除批 1 精确白名单外不新增 IPC 迁移数据库字段；不修改 preload.js。
- 不建全局分类 store；不复制路由构造器；不虚构计数种子层级；不加 KPI 图表；正式 UI 不用 Emoji。
- 不删除移动用户文件；不触碰 SaveData Backups pet-data。

---

## 18. 完整修改文件清单

本轮（设计返工批）实际改动：

- 原地覆盖 deepseek-tasks/results/23-category-center-collection-gallery-architecture-design.md（本文件 v4：关闭 ACCEPT-106 两项阻断——宽树遍历安全与移动错误优先级定稿）。
- 修改 deepseek-tasks/CURRENT-STATE.md（§1 定位、§4 证据置顶条目、§6 门禁、§7 总表第 23 行、§8 追加日志——最小同步；不删除不改写任何既有历史记录）。
- MASTER-PLAN.md 未修改（无阶段结构 Round 边界完成标准变化）。
- 其余零改动：src electron tests styles locales package.json lockfile tsconfig 数据库视觉资产桌宠全部未动。

后续实施批次文件触碰面见 §15 各批白名单此处不重复。

---

## 19. Git、数据库和冻结区安全声明

以下为本轮开始前与结束前用只读命令实测（git rev-parse/status/config/diff stat、Get-ChildItem、Get-FileHash；未运行任何写入命令）：

- HEAD：80f57d91c3784371a2d512c713abf90798f588a9（与 ACCEPT-104 验收 HEAD 一致）；remote.origin.pushurl=DISABLED；push.default=nothing。
- 迁移目录实测（返工中重新扫描）：001 至 007 实存最新 007-tag-search-index.js；本设计采用 008-category-parent-hierarchy.js。
- 工作树改动仅为：M deepseek-tasks/CURRENT-STATE.md（本轮同步）与本报告原地覆盖写入；green-resources-manager/src/fun-ui 既有脏子模块指针原样内部 16 项嵌套修改保持。
- 真实数据库 green-resources-manager/SaveData/database.db：SHA-256 A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F / 446464 bytes / UTC 2026-08-23T08:43:58.4133014Z，结束前复核一致；本轮未打开读写或复制该库。
- Backups 目录 670 files / 65863680 bytes；pet-data.json 不存在。
- 本轮只是设计返工：未开始 Round 23C 任何生产实施；未 commit push publish PR；未修改 remote；未 npm install ci；未运行测试或构建（只读静态审计不需要也避免写盘副产物）；src/fun-ui 既有修改保持原样；桌宠冻结区零改动。
- GitHub 备份由 Codex 在本设计返工通过独立验收后处理；DeepSeek 不自行宣称验收通过。

---

## 附：给下一轮实施对话的最小交接

1. 先读本报告 §6 §7 §8 §15；实施从批 1「第23阶段｜分类父子层级数据契约与迁移008仓储落地」开始严格按批序推进。
2. 层级唯一参照：§7 行为矩阵 + §7-A 校验顺序（含错误码优先级说明）+ §7-B 子树深度公式 newParentDepth + subtreeHeight ≤ 3（路径深度限制；两类遍历的唯一节点数以事务内 categories 总数为安全上界，合法宽树不受限，损坏环经 visited 判定 fail-closed） + §7-C 删除提升版本语义（直接子行 version+1、updatedAt 同事务刷新、恰一次递增）+ §7-D 乐观并发真实时序；迁移唯一编号 008（实施前若出新迁移须顺延并在批次报告登记）；树运算唯一实现 utils/categoryTree.ts 纯函数——仅提示用途，repository 是最终安全门禁。
3. 能力连续性是硬门禁：批 3 起卡面与更多菜单必须同批可用；任何批次结束时七类既有适用能力不可减少（验收按 §15 各批生产行为逐条核对）。
4. 层级 UI 必须在批 10 整体验收前完成（批 6 批 7 落地）；批 10 验收清单含层级专项与旧临时库升级演练。
5. 本版（v3）相对 v2 的差异集中于子树深度公式（§7-A/§7-B）、删除提升版本语义（§7-C）与并发时序表述修正（§7-D）；实施评审按 §2.2 ACCEPT-105 关闭对照表逐项核验。
6. 本版（v4）相对 v3 的差异集中于宽树遍历安全（废除固定步数上限、改用事务内 categories 总数上界与相对深度高度）与移动错误优先级唯一定稿（取消实施期调整条款）；实施评审按 §2.3 ACCEPT-106 关闭对照表逐项核验。