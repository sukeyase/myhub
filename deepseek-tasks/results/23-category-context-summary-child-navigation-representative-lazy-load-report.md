# 第23阶段｜右栏分类上下文摘要子分类区与代表资源懒加载 实施报告（Round 23C v4 批 7）

- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。**
- 依据：设计 v4 §15 批 7 白名单与 §7 行为矩阵、§9 右栏映射、§13 广播矩阵；任务书「第23阶段｜右栏分类上下文摘要子分类区与代表资源懒加载」。
- 未进入批 8～批 10：移动父级菜单、拖拽与 Alt+Arrow、删除提升收口、Electron 整体验收均未触碰。

## 1. 实际改动文件

生产改动（白名单内）：

| 文件 | 改动 |
|---|---|
| src/components/category/center/CategoryContextContent.vue（新增） | 右栏分类上下文组件：摘要卡（真实图标/名称/描述/直属数量、custom 完整编辑入口、system 受限配置入口）+ 子分类紧凑列表（多层缩进、数量、进入箭头）+ 代表资源小卡（加载/错误/空/选中四态 + 可用性徽标 + 查看全部）。只渲染真实数据；不渲染递进 Tag / 最近使用（留 23E）。 |
| src/composables/useCategoryContextMembers.ts（新增） | 右栏代表资源懒加载会话：小 limit（默认 5）、categoryId/generation 会话门禁、同 id 幂等合并、失败重试、可用性逐项解析、广播身份过滤、dispose。只封装读取/generation/合并/重试/dispose，不复制 category repository / IPC 或任何写操作。 |
| src/components/category/center/myCategoryTree.ts | 新增纯函数 contextDescendantRows：从已加载列表派生当前分类的真实后代子分类行（DFS 先序 + 绝对深度 ≤3 不制造第四层 + visited/唯一节点数上界安全降级，零 IPC）。 |
| src/pages/CategoryCenterView.vue | contextCategoryId（页面 UI 态）+ contextMembers 单例；#right-content 插槽：未选中保留引导态，选中渲染 CategoryContextContent；#main 树行/@select 与 CategoryCard @select 触发选为右栏上下文；watcher：当前分类被删除/消失 → 退回引导态；广播订阅改为页面唯一单次订阅 → 路由 store + contextMembers（避免 store 与成员会话各自订阅叠加，并满足多次切换不叠加订阅、卸载释放）。 |
| src/components/category/center/MyCategoryTreeRow.vue | 行体点击（及行聚焦 Enter/Space）新增 select 事件（与 toggle/enter 并存）；批 6 的 toggle/enter/胶囊/菜单行为逐字保留。 |
| src/components/category/center/CategoryCard.vue | 卡体点击（及 Enter）新增 select 事件（与 enter 并存）；系统分类可被选为右栏上下文。 |
| src/locales/{zh-CN,zh-TW,en,ja}/categories.json | 新增 categories.context 组 14 键；四语言键树一致（category-i18n-contract 持续绿）。 |

测试：新增 src/tests/round23-category-context-rail.spec.ts（26 例）；未修改任何既有测试文件（白名单外零适配）。

未改动：App.vue、GenericResourceView.vue、CategoryResourceView.vue、useCategories 写封装与排序逻辑、CategoryEditDialog/ParentSelector/CategoryPickerDialog、CategoryDeleteConfirmDialog、repository、IPC handlers、preload、Electron 主进程、数据库/迁移/SaveData、主题、桌宠、src/fun-ui。

## 2. 为什么新增 useCategoryContextMembers 而非复用 useCategoryMembers

1. limit 契约冲突：useCategoryMembers 的 PAGE_LIMIT=200 是详情页 keyset 分页契约（loadMore/hasMore/loadedCount），且为私有常量不可覆盖；右栏只需 5 条展示级预览且不得加载整个分类。改小 limit 会破坏详情页分页会话。
2. 累积语义冲突：useCategoryMembers 逐页累积并支持 loadMore；右栏是截断预览，不需要 then 也不需要 nextCursor/loadMore。复用会产生右栏出现加载更多或详情页被预览限制的错误契约。
3. 广播身份与作用域不同：useCategoryMembers 内部 subscribe() 订阅 onCategoriesChanged，其 members 广播=整表重载、delete=deleted 标记，是详情页语义。右栏需要当前上下文分类 + 代次的身份门禁（旧分类广播不污染当前）、删除→引导态、类别切换不叠加订阅。共用订阅会在分类中心与详情页之间产生双重/歧义响应。
4. 缺少可用性解析：useCategoryMembers 不计算逐条可用性（缺盘/离线）；右栏代表资源需要保留名称 + 不可用徽标（任务书二.3/#19）。
5. 唯一所有权：本组合只封装读取 categoryMembersHydrate、generation、同 id 幂等合并、重试、dispose；不复制 category repository、IPC 或写操作；水合过滤纪律（身份白名单 + fromJSON）逐字遵循 useCategoryMembers.hydrateMemberRow 口径。

## 3. 右栏状态机

右栏由页面 contextCategoryId（Ref<string|null>）驱动；CategoryCenterWorkspace 在未提供 #right-content 时保留既有稳定引导态。

| 状态 | 触发 / 判定 | 呈现 |
|---|---|---|
| 未选中引导态 | contextCategoryId === null | 引导文案（稳定，无假数据） |
| 正在加载 | contextCategoryId 非 null 且 contextMembers.loading | 摘要卡立即显示新分类；代表资源区正在加载 |
| 已加载且有代表资源 | loading=false 且 items.length>0 | 代表资源小卡列表 + 查看全部 |
| 已加载但无成员 | loading=false 且 items.length===0 | 此分类还没有成员真实空态（不造假封面） |
| 加载失败可重试 | error !== '' | 代表资源加载失败 + 重试按钮（真实重新请求） |
| 分类切换后的新会话 | setCategory(新 id) | 代次递增 → 旧资源/旧错误/旧选中高亮立即清除，新会话重新请求（不闪旧内容） |
| 当前分类被删除 | delete 广播命中当前分类 / contextCategoryId 从权威列表消失 | 退回引导态 |

切换不闪旧内容：setCategory 在代次递增后立即 resetSessionState（清空 items/error/selected），摘要卡随 contextCategoryId 即时切换，代表资源区进入 loading，不会展示旧分类内容。

## 4. 请求触发、合并、generation 与 dispose 契约

- 只经既有 categoryMembersHydrate 读取，limit = CATEGORY_CONTEXT_REPRESENTATIVE_LIMIT（=5），绝不读取整个分类。
- 触发：仅在 setCategory(nonNull)（选择/展开树行为当前上下文）时发起；未选中不请求。
- 合并：setCategory 同 id 幂等（early-return，不重复请求）；不同 id 切换以 generation 门禁丢弃旧会话晚到。同一有效会话至多一次 categoryMembersHydrate 请求。
- generation 会话门禁：每次 setCategory 递增 generation；load 在发起时捕获 (generation, categoryId)，返回后任一不匹配即零写入。A pending→切 B→A 晚到只显示 B；A→B→C 只提交 C；卸载后 dispose 递增 generation + alive=false，晚到零写入。
- 失败与重试：ok:false / 抛错 → error 稳定错误码；retry() 递增 generation 后真实重新请求。
- 广播：handleBroadcast 按当前上下文分类过滤身份——delete 命中当前分类 → deleted（页面退回引导态）；members 广播无 categoryId（apply）或命中当前分类 → 防抖重载。旧分类的 members/delete 广播不影响当前分类。
- 订阅与释放：页面唯一订阅 onCategoriesChanged（onMounted 一次，onBeforeUnmount 成对 dispose）；路由到 store.handleBroadcast（列表/计数刷新）与 contextMembers.handleBroadcast（右栏会话）。多次切换不叠加订阅；卸载释放。contextMembers.dispose() 额外递增 generation + 清 timer。

## 5. 子分类导航规则

- 列表 = 当前分类的后代子分类（contextDescendantRows，仅 custom 有子级；system 恒为根 → 空）。
- 顺序 = DFS 先序（与中央树一致），兄弟按 sortOrder 升序、id 升序决胜。
- 缩进 = 相对当前分类的层级深度（直接子分类 0，孙 1，曾孙 2）。
- 绝对深度 ≤ CATEGORY_MAX_DEPTH=3：contextDepth+relativeDepth+1 > 3 的节点一律不返回，不制造第四层。
- 点击行 → openCategory(child) 进入对应 category-detail（不只在本地改选中态）。
- 孤儿/自指/环/重复：visited + 唯一节点数上界有限时间返回，绝不挂起或伪造父级。
- system 无子分类 → 真实空态（category-context-no-children）。

## 6. 权限矩阵（右栏摘要卡编辑入口）

| 分类 | 编辑入口 | 依赖 |
|---|---|---|
| custom | 完整编辑入口（编辑，data-testid=category-context-edit-custom） | 复用既有 CategoryEditDialog（openEditDialog + useCategories 写封装）；父级控件/全部字段可用。 |
| system | 受限配置入口（配置，data-testid=category-context-edit-system） | 同一编辑对话框，但其内部按既有权限矩阵禁用父级控件并只读允许资源类型（CUSTOM_ONLY_OPERATION / SYSTEM 只读）；无删除、无移动父级。 |

除开关按钮外，摘要卡不新增第二套更新逻辑；编辑/权限/写路径 100% 走既有对话框与 useCategories 封装。

## 7. 每条新增测试对应的真实行为

round23-category-context-rail.spec.ts（26 例，全部真实挂载 CategoryCenterView + createMemoryHistory + i18n，驱动事件与 Promise 时序）：

| # | 测试 | 真实行为断言 |
|---|---|---|
| 1 | 未选择分类显示引导态且零成员请求 | guide 可见、无 category-context、categoryMembersHydrate 未调用。 |
| 2 | 选择 custom 显示摘要/数量/完整编辑入口 | 摘要含名、数量 11 项资源、edit-custom 存在、edit-system 不存在。 |
| 3 | 选择 system 显示受限入口 + 无子分类空态 | 摘要含游戏、edit-system 存在、edit-custom 不存在、no-children 空态。 |
| 4 | 数量未知显示占位不显示 0 | 计数文本 === countUnknown，不等于 countLabel({count:0})。 |
| 5 | 子分类按真实层级与顺序显示 | 后代行 data-category-id=[C1,G,C2]、data-child-depth=[0,1,0]。 |
| 6 | 点击子分类进入正确 category-detail | 点击 C1 后路由 name=category-detail、params.categoryId=C1。 |
| 7 | 三层可达不制造第四层 | contextDescendantRows(P, 四层损坏链) 仅返回 C1(0)/G(1)，不含第四层。 |
| 8 | 无子分类显示稳定空态 | 叶子根选中 → no-children 空态。 |
| 9 | 选择后才调用 categoryMembersHydrate | 挂载后 0 次；选中 P 后 1 次。 |
| 10 | 同一有效会话至多一发请求 | 连续两次选中同一分类 → 仍 1 次。 |
| 11 | 小额 limit 不读整个分类 | 调用 input.limit === 5（≠200）。 |
| 12 | A pending、B 先成、A 晚到只显示 B | 手动解析：B 完成 → 显示 B；A 晚到 → B 保持、A 不出现。 |
| 13 | A→B→C 只提交 C | 三次切换，只解析 C；A/B 晚到被丢弃。 |
| 14 | 卸载后晚到零写入 | 卸载后解析旧请求 → 不抛错、无 console.error。 |
| 15 | 切换清除旧资源/旧错误/旧选中高亮 | P 错误 → R2 资源+选中 → R3：错误清除、旧资源消失、高亮清除、新资源出现。 |
| 16 | 失败错误空态；重试恢复 | 首次失败 → error 空态；retry → 资源恢复。 |
| 17 | 无成员真实空态不造假封面 | 空数组 → rep-empty；rep 区无 img。 |
| 18 | 孤儿/身份不匹配按 hydrate 纪律拒绝 | 合法显示；身份不符/未知类型被跳过。 |
| 19 | 缺盘不可用保留名称并显示不可用 | 卡显示名称 + data-status=missing 徽标。 |
| 20 | 单击代表资源只选中高亮 | 点击后路由不变、categoryList 调用数不变、aria-pressed=true（无播放/阅读/打开/启动）。 |
| 21 | 查看全部进入当前 category-detail | 点击后路由 category-detail + P。 |
| 22 | 当前分类 delete 广播退回引导态 | 广播后 category-context 消失、guide 出现。 |
| 23 | 旧分类广播不影响当前分类 | 旧 delete/members 广播后当前分类摘要保持不变。 |
| 24 | 多次切换不叠加订阅、卸载释放 | onCategoriesChanged 仅 1 次；卸载后 broadcastHandler 为空。 |
| 25 | 四语言键树一致 + DOM 可访问名称正确 | zh-CN/en 摘要 aria-label 随语言切换；四语言 context 键树一致。 |
| 26 | timer/订阅/异步会话无泄漏 | 切换 + 广播后卸载：broadcastHandler 空、无 console.error。 |

## 8. 门禁结果

- npx tsc --noEmit --pretty false：exit 0 / 0 diagnostics。
- 新增 round23-category-context-rail.spec.ts：26 passed / 0 failed。
- 规定定向（14 文件组合）：299 passed / 0 failed。
- npm run test:run -- --silent=passed-only：297 files / 6078 passed / 4 skipped / 3 failed。
  - 3 条失败全部为 recommendation-performance.spec.ts 的 PERF-02（3037ms vs 3000ms）、PERF-03（7102ms vs 6000ms）、PERF-12（3199ms vs 3000ms）——墙钟性能预算超标。该文件经 git status 核实不在本批任何变更清单中（本批改动零接触 recommendation/electron/App/GenericResourceView），依赖图隔离（useRecommendations 不 import useCategories/CategoryCenterView），属既有性能墙钟类豁免口径（历史多次记录同类抖动：如 ACCEPT-119 报告记录 PERF-03 9245ms vs 6000ms、PERF-12 5721ms）。本机当日墙钟状态慢于该文件预算假设；隔离跑仍稳定超预算（非本批回归）。
- npm run build：exit 0（1013 modules transformed / built in 10.72s）。
- node scripts/check-ui-emoji.js：exit 0（正式 UI 无 Emoji/符号图标）。
- git diff --check：exit 0 干净（仅 LF→CRLF 工作树提示，无空白错误）。
- node --check：不适用（git status 实证 0 个新增或修改 .js 文件）。

## 9. 安全终态（开始前与结束前实测一致）

- HEAD：5b5316238d85549b2f7398969a00c5be4ed4c9a1（全程未变化）。
- origin.pushurl=DISABLED；push.default=nothing（未解除）。
- 真实 green-resources-manager/SaveData/database.db：SHA-256 97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7 / 450560 bytes / UTC mtime 2026-08-25T20:28:11.5803442Z（严格匹配权威基线；测试只用 mock electronAPI / 内存数据，未触碰 SaveData，未打开读写复制该库）。
- 主 Backups：670 files / 65863680 bytes。
- pet-data.json：不存在。
- %TEMP% 下 grm-test-* / grm-smoke-* / grm-cdp-* / grm-probe*：均为 0。
- src/fun-ui 用户既有脏子模块原样保留（m，内容零触碰）；桌宠冻结区零改动（无 pet 文件在 diff）。
- 未 commit/push/publish/GitHub 操作；未 reset/checkout/restore/clean/stash；未安装依赖。
- 本轮零 .js 新增或修改 → node --check 不适用；新增行与未跟踪新文件扫描 as any/: any/<any>/@ts-ignore/@ts-nocheck/unknown as = 0 处。

## 10. 文档同步

- deepseek-tasks/CURRENT-STATE.md：§1 当前定位与 §4 最新证据条目已更新。
- MASTER-PLAN.md：无阶段结构 / Round 边界变化，未修改。
