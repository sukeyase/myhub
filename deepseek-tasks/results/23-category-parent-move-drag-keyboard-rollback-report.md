# 第23阶段｜移动父级交互与拖拽排序键盘替代及失败回滚（Round 23C 批 8）实施报告

- 日期：2026-08-27
- 性质：**实施报告**。依据设计 v4 §7/§13/§15 批 8/§16/§17 与任务书（本批唯一任务），只实现「移动父级交互与拖拽排序键盘替代及失败回滚」。未进入删除父分类时的子分类提升 UI 收口（批 9）、Electron 整体验收（批 10）、23D/23E、第 24 阶段或桌宠。
- 权威输入：MASTER-PLAN.md、CURRENT-STATE.md（ACCEPT-122 后）、23-category-center-collection-gallery-architecture-design.md（v4，§7/§13/§15 批 8/§16/§17）、真实 git 状态与代码。
- 安全：HEAD 前后一致（b68c498ea6fcc6c22c391e7659ece88037a072dc）；origin.pushurl=DISABLED、push.default=nothing；真实 database.db 严格匹配 97BE8CB3…87EF7 / 450560 / UTC 2026-08-25T20:28:11.5803442Z；主 Backups 670 / 65863680；pet-data.json 不存在；四类系统临时项 0；src/fun-ui 既有脏子模块原样；桌宠冻结区零改动；未 commit/push/reset/install。

---

## 1. 实际修改文件

生产代码：

| 文件 | 改动 |
|---|---|
| src/components/category/center/reorderPlan.ts（新） | 批 8 纯函数集：CategoryMoveWrite / CategoryDropIntent / DropPlacement；dfsPreorderIds（全集 DFS 先序）、dfsPreorderIdsWithOverride（受影响组覆盖序）、computeSiblingMoveOrderedIds（同级上移/下移，菜单与键盘共用）、resolveDropPlan（拖拽放置 → 全集 DFS + 目标父级；含自身/后代/非 custom/深度门禁）、applyWritesOptimistic（乐观展示派生）、computeExpectedVersions。 |
| src/composables/useCategoryMoveSession.ts（新） | 单会话操作队列 + 乐观更新 + 失败回滚 + VERSION_CONFLICT 真实时序 + dispose 晚到丢弃。 |
| src/composables/useCategories.ts | 新增 reorderFull(orderedIds, expectedVersions)（既有 categoryReorder 契约）与 fetchAuthoritative()（权威全集拉取，不弹 loading）；moveCategory 改写为复用 computeSiblingMoveOrderedIds（唯一排序算法）。 |
| src/components/category/center/MoveCategoryDialog.vue（新） | 「移动到其他父级…」对话框；复用 ParentSelector（eligibleParentsOf）；确认经 emit('move', { categoryId, parentId })。 |
| src/components/category/center/MyCategoryTreeRow.vue | 新增行首拖拽握把（仅 pointerdown 开始拖拽）、拖拽期间 before/into/after 放置区（含 active/illegal 高亮）、行聚焦 Alt+ArrowUp/Down 同级移动；保留行体 select/toggle 与既有 @click.stop 事件隔离；新增 prefers-reduced-motion 静态放置指示。 |
| src/pages/CategoryCenterView.vue | 接入 useCategoryMoveSession；渲染来源改为会话乐观展示列表 categories（system/custom 拆分派生）；新增 move 对话框状态/处理、拖拽会话状态机（dragState/activeDropZone/dropValid）、Alt+方向键处理（含操作后焦点恢复）；custom 更多菜单新增「移动到其他父级…」；右栏身份在成功移动/排序后保持。 |

语言与测试：

| 文件 | 改动 |
|---|---|
| src/locales/{zh-CN,zh-TW,ja,en}/categories.json | 新增 card.moveToParent、center.dragGripAria、moveParent.{title,hint,confirm,cancel}（四语言键树一致）。 |
| src/tests/round23-category-move-reorder.spec.ts（新） | 本批定向测试（48 例）。 |
| src/tests/category-center-view.spec.ts | 自定义菜单动作列表更新为含 moveParent（批次 8 新增入口）。 |
| src/tests/round23-category-card-menu.spec.ts | 同上：custom 菜单含 moveParent、无恢复默认；移除「无移动父级」断言。 |
| deepseek-tasks/CURRENT-STATE.md | 本轮同步（§1/§4/§7/§8 追加）。 |
| deepseek-tasks/results/23-category-parent-move-drag-keyboard-rollback-report.md（新） | 本报告。 |

说明：应用目录与仓库根均在白名单内；未触碰 electron、category-repository.js、migrations/schema/database、preload、CategoryEditDialog 表单逻辑、CategoryResourceView、GenericResourceView、App.vue、资源管理/批量导入/搜索收藏、删除提升 UI、第 24 阶段、桌宠、src/fun-ui。

## 2. 移动父级调用链

「移动到其他父级…」（仅 custom）→ 更多菜单动作 menuActions（system 分支不提供该动作）→ openMoveDialog(cat) → MoveCategoryDialog（复用 ParentSelector，其内部调用 utils/categoryTree.eligibleParentsOf 做候选过滤）→ 用户选择目标父级（含根级 parentId=null）→ confirmMove（与当前父级相同则零写关闭）→ emit('move', { categoryId, parentId }) → 页面 handleMoveConfirm → session.moveToParent(categoryId, parentId) → 队列入队 { kind:'moveParent', categoryId, targetParentId } → 串行执行：store.updateCategory({ categoryId, expectedVersion: <lastCommitted 版本>, updates:{ parentId } })（既有 updateCategory 契约，无新 IPC）→ 成功以返回的权威 category 推进快照并刷新展示；失败（层级码/DATABASE_ERROR/VERSION_CONFLICT/无效结构/reject）回滚 + 稳定错误/冲突提示。

候选过滤（eligibleParentsOf）排除：自身、全部后代、system 分类、会使整棵子树超过最大深度 3 的目标（newParentDepth + subtreeHeight > CATEGORY_MAX_DEPTH）、损坏/无法安全判定目标。UI 过滤仅为提示；repository 在 IMMEDIATE 事务内经权威祖先/后代遍历与深度公式重算并最终拒绝（批 1 forgedRendererRequestStillUsesRepositoryTraversal 契约继续有效）。

## 3. DFS orderedIds 计算方式

唯一算法（reorderPlan.ts）：
- dfsPreorderIds(categories)：根集合（parentId===null，含 system 与 custom 根）按 compareBySortOrderThenId（sortOrder 升序、id 升序决胜）排序后逐棵先序遍历；子集合相同；visited 断开损坏回边；未达节点按输入顺序兜底收尾——结果为全部输入 id 的无重复排列（重复 id 首个生效）。
- computeSiblingMoveOrderedIds(categories, categoryId, direction)：同级交换相邻两位后，用 dfsPreorderIdsWithOverride（受影响组覆盖序、其余组按比较器）生成全集先序；首项上移/末项下移/缺失返回 null（零 IPC）。
- resolveDropPlan(categories, intent)：把拖拽意图解析为「提议树」（被移动分类移出旧组，插入目标组 before/after/into 指定位置）后 DFS 先序；返回 { orderedIds, targetParentId }；非法目标（自身/后代/非 custom/超深）返回 null。
- 提交形态：categoryReorder({ orderedIds, expectedVersions })。orderedIds 为完整分类全集；expectedVersions 用 computeExpectedVersions(lastCommitted) 从权威快照读取，绝不读取乐观展示态。载荷绝不携带 parentId（reorder 永不改 parentId——跨父级移动只经 updateCategory parentId，随后以权威结果计算排序）。

## 4. pointer 拖拽事件边界

- 行体 click → select（选中右栏上下文）+ 叶子行不导航；父行同时 toggle 展开（既有 ACCEPT-122 契约）。
- 行首握把 @pointerdown.stop.prevent → emit('dragstart')（仅开始拖拽，绝不触发行 select/toggle）；握把 @click.stop.prevent 隔离点击。
- 拖拽激活期间每行渲染三个放置区（@pointerenter = 更新预览，@pointerup.stop.prevent = 落下并 @dragend）。落下意图由 intentFor(kind) 构造（before/after 参照本行，into 使本行成为父级），页面用 dragState.categoryId 补齐被拖拽分类 id。
- 树容器 @pointerup/@pointercancel → cancelDrag（放置区 .stop 阻止冒泡，落下后容器取消不再触发）。
- 菜单按钮、展开箭头、进入资源按钮均保留既有 @click.stop/@keydown.stop，绝不触发拖拽或重复选择；更多菜单 @click.stop 在组件根部，浮层 @keydown 自成体系。
- 放置预览高亮：activeDropZone（页面派生，含 kind + categoryId）命中本行对应放置区时加 category-drop-zone--active；若 resolveDropPlan 对该意图返回 null（非法目标）则加 --illegal（resolveDropPlan 在 previewDrag 中计算）。

## 5. Alt+方向键行为

- 行聚焦时 @keydown 判断 event.altKey && (ArrowUp/ArrowDown)：preventDefault → emit('moveSibling', record, direction) → 页面 handleMoveSibling → session.moveSibling(record.id, direction)。direction 与菜单上移/下移完全一致（同一 computeSiblingMoveOrderedIds 排序函数，无第二套算法）。
- 首位 Alt+ArrowUp / 末位 Alt+ArrowDown：computeSiblingMoveOrderedIds 返回 null → session.moveSibling 直接返回（零 IPC）。
- 操作后焦点保持：handleMoveSibling 在 nextTick 后 focusCategory(record.id) 重新聚焦同分类行，绝不丢到 document.body。
- 内部控件（菜单/胶囊/箭头/进入按钮）的按键各自语义，绝不触发行移动/选择。

## 6. 操作队列状态机

useCategoryMoveSession 内部：
- lastCommitted：最后一次成功提交后的完整权威状态快照（乐观回滚目标，随每次成功推进）。
- queue：排队写（CategoryMoveWrite = moveParent | reorder）。
- categories：乐观展示列表（页面渲染来源）= applyWritesOptimistic(lastCommitted, queue)。
- 状态：isProcessing / pendingCount。

流程：
1. enqueue(write)：连发合并（新 reorder 覆盖尚未提交的上一枚 reorder，全集有序号、最后一枚为准）；刷新展示；void processQueue()。
2. processQueue：串行 while——同一时间只取队首写执行，等待其完成；每次成功 queue.shift() + applySuccess（用服务端返回的权威 categories 覆盖快照与 store，更新后续队列使用的版本）；任一失败（含无效返回结构）→ rollback()（清空依赖队列 + refreshDisplay 恢复到 lastCommitted）+ 稳定提示；VERSION_CONFLICT → fetchAuthoritative() 重载权威全集 + 冲突提示 + 回滚。
3. dispose()：置 disposed，清空队列；processQueue 每次 await 后检查 disposed，晚到结果不再写状态或弹提示。

## 7. 每种失败的回滚目标

| 失败形态 | 回滚目标 | 提示 |
|---|---|---|
| moveParent / reorder 的 VERSION_CONFLICT | 恢复本地状态 + fetchAuthoritative() 重载权威分类全集（以成功方为准，不覆盖），lastCommitted 更新为该全集；队列清空 | 固定冲突 toast |
| 层级错误码（CATEGORY_INVALID_PARENT / CATEGORY_PARENT_CYCLE / CATEGORY_PARENT_DEPTH_EXCEEDED） | 回滚到 lastCommitted（最后一次成功提交状态），队列清空 | errors. 对应文案 toast |
| DATABASE_ERROR / DATABASE_BUSY | 回滚到 lastCommitted，队列清空 | errors.DATABASE_… toast |
| CATEGORY_NOT_FOUND / CATEGORY_NAME_TAKEN / 其他 ok:false | 回滚到 lastCommitted，队列清空 | errors. 对应文案 toast |
| 普通 reject（Promise 抛错） | 折叠为 DATABASE_ERROR → 回滚 lastCommitted，队列清空 | errors.DATABASE_ERROR toast |
| 无效返回结构（ok:true 但 data.categories/data.category 缺失或形状非法） | isValidResult 判失败 → 回滚 lastCommitted，队列清空 | errors.DATABASE_ERROR toast |
| dispose 后晚到 | 不写页面状态、不弹任何提示（disposed 检查） | 无 |

任何失败都恢复到「最后一次成功提交后的完整权威状态」，绝不恢复到本批开始时的过旧快照；失败后尚未提交、依赖失败乐观状态的队列项一律取消。

## 8. VERSION_CONFLICT 的真实时序

- 首个携带当前 expectedVersion 并成功提交的写入生效，lastCommitted 推进（version+1 进入权威快照）。
- 后续仍携带旧 expectedVersion 的陈旧写入在 repository 事务内比对失败 → 返回 VERSION_CONFLICT；会话层 fetchAuthoritative() 重载权威全集（成功方状态），以成功方为准，不自动覆盖；不采用 last-writer-wins；失败方回滚 + 冲突提示。
- 不无限自动重试：冲突后队列清空并停止。

（批 1 category-repository.spec 已锁定 firstCommittedMoveSucceeds / staleSecondMoveGetsVersionConflict / staleWriterRestoresAndReloads 的真实时序；本批会话层在 renderer 侧复现同序并已由 round23-category-move-reorder.spec 覆盖。）

## 9. 宽树与深度公式证据

- 唯一公式：newParentDepth + subtreeHeight ≤ CATEGORY_MAX_DEPTH(=3)；根=第 1 层；移到根级 newParentDepth=0。
- subtreeHeight = 当前节点到最深后代的节点数量：叶=1；33 或 100 个直接叶子的父分类 = 2（绝不把后代数量当作高度）。
- measureSubtreeHeight（utils/categoryTree）BFS 队列项含 relativeDepth、visited 判环、唯一节点数以去重节点总数为终止安全上界；无任何固定步数/固定节点数上限。
- 证据（定向测试 round23-category-move-reorder.spec）：eligibleParentsOf 对 33/100 叶宽父返回 ownSubtreeHeight=2、候选不含自身叶子、其他根仍为合法候选；resolveDropPlan 对超深目标（P 高度 3 挂非根）返回 null；宽树不被误判损坏。repository 端批 1 既有 parentWith33LeafChildrenComputesSubtreeHeightTwo / parentWith100LeafChildrenComputesSubtreeHeightTwo 仍全绿。

## 10. reduced-motion 行为

- MyCategoryTreeRow.vue 新增 @media (prefers-reduced-motion: reduce)：关闭放置区与行的 transition/animation。
- 放置指示为静态高亮（category-drop-zone--active 边框 + 背景色、--illegal 错误色），不依赖持续位移/闪烁/弹跳即可看懂目标位置；普通模式保持短促、克制的过渡。
- 未引入任何动画库或新依赖。

## 11. 验证结果

- npx tsc --noEmit --pretty false：0 diagnostics。
- 新增测试 src/tests/round23-category-move-reorder.spec.ts：**48 passed / 0 failed**。
- 相关规定定向组合（hierarchy-tree、tree-parents、card-menu、context-rail、center-view、edit-dialog、repository、ipc、preload-contract、resource-view、sidebar-overlay、home-category-entries、search-entry、scope-search、route-utils、move-reorder）：**15 files / 479 passed / 0 failed**。
- 全量 npx vitest run --silent=passed-only：**298 files / 6139 passed / 4 skipped / 3 failed**（3 项均为 recommendation-performance.spec.ts 的 PERF-02/03/12 墙钟超标：3333>3000、7117>6000、3368>3000）。该文件与本批改动零接触（本批未触碰任何 recommendation/electron 文件），且为 CURRENT-STATE 与多份历史报告反复记录的既有性能墙钟豁免口径；隔离复跑 1 failed（PERF-12 墙钟）/ 13 passed，证明是机器负载下的时间预算抖动而非逻辑失败。
- npm run build：exit 0，**1018 modules / 11.03s**。
- node scripts/check-ui-emoji.js：exit 0（正式 UI 无 Emoji/符号图标）。
- git diff --check：干净（exit 0）。
- 新增/修改文件均为 .ts/.vue/.json/.md；无 .js 文件新增或修改，node --check 不适用。
- 新增行扫描（as any / unknown as / @ts-ignore / @ts-nocheck / : any / any[] / <any>）：新增文件与新增行为 0 处；useCategories.ts 的 (window as any).electronAPI 与 function api(): any 为既有行（非本批新增），未新增。
- 安全：HEAD b68c498…072dc 前后一致；origin.pushurl=DISABLED、push.default=nothing；真实 database.db SHA-256 97BE8CB3…87EF7 / 450560 / UTC 2026-08-25T20:28:11.5803442Z；主 Backups 670 / 65863680；pet-data.json 不存在；grm-test/grm-smoke/grm-cdp/grm-probe 终态均为 0；src/fun-ui 既有脏子模块原样；桌宠冻结区零改动；未 commit/push/reset/install。
- 未越出白名单：如产出临时日志文件，已删除；repo 内无残留。

## 12. 明确未进入下一批

本轮只实施「移动父级交互与拖拽排序键盘替代及失败回滚」（设计 v4 §15 批 8）。未进入删除父分类时的子分类提升 UI 收口（批 9）、Electron 整体验收（批 10）、Round 23D（资源页）、23E（搜索收藏）、第 24 阶段（主题精修）或桌宠。未修改 categoryReorder 的 IPC/preload/global 载荷结构、electron/main.js、category-repository.js、migrations/schema/database、CategoryEditDialog 表单业务逻辑、CategoryResourceView、GenericResourceView、App.vue、资源管理/批量导入/搜索收藏、删除提升 UI、桌宠、src/fun-ui。

不自行宣称通过；等待 Codex 独立验收。
