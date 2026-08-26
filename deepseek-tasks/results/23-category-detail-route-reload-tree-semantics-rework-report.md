# 第23阶段｜分类详情同路由切换重载与树语义修复 实施报告（ACCEPT-119 返工）

- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。**
- 依据：ACCEPT-119 三项阻断（P1 同路由参数切换不重载；P1 不完整 ARIA tree；P2 调试探针产物残留）。
- 未进入批 7～批 10：右栏上下文/代表资源懒加载、移动父级、拖拽、删除提升、Electron 验收均未触碰。
- 未触碰：App.vue、GenericResourceView.vue、router/index.ts、repository/IPC/preload/electron/迁移/数据库、myCategoryTree.ts 树算法、useCategories.ts 同级 DFS 排序、CategoryMoreMenu.vue、useCategoryRegistryOverlay.ts、useHomeCategoryEntries.ts、ParentSelector/CategoryEditDialog/CategoryPickerDialog/ConfirmService、src/fun-ui、桌宠冻结区。四语言 JSON 无新增文案（本返工无需新键）。types/category.ts 无需修改（已确认未改动）。

## 1. 阻断一｜同路由参数切换重载完整会话

### 根因（ACCEPT-119 §2）
CategoryResourceView 在同 category-detail 路由只改变 categoryId 参数时被 Vue Router 复用；原实现只在 setup/onMounted 以初始字符串捕获 ID，无 props.categoryId 监听，导致 URL 变化后标题/面包屑/成员/广播身份仍停留旧分类。

### useCategoryMembers.ts（仅限会话切换相关）
- 新增可变当前会话分类 sessionCategoryId（初始 = 构造入参）与 generation 代次。
- 新增 switchCategory(nextId)：相同 ID 幂等；否则递增代次、取消待执行防抖重载定时器、resetSessionState() 清零全部累积/分页/错误/删除状态。
- fetchPage(cursor) 在请求发起时刻绑定 sessionCategoryId（请求报文以当前会话 ID 为准），并把 const input: any 改为类型化 { categoryId: string; limit: number; cursor?: string }（消除一处既有 any 扩散）。
- load() / loadMore() 在发起时捕获 generation，每个 await 后校验 alive && gen === generation 才写入状态——旧会话晚到结果零写入。
- handleBroadcast 改与 sessionCategoryId 比较（旧分类 delete/members 广播不再影响已切换的新分类）。
- subscribe() 幂等：已订阅则直接返回，同实例多次路由切换不叠加全局订阅。
- dispose() 递增 generation（卸载后全部晚到结果零写入）并完整释放订阅。
- 新增段落注释明确会话切换契约；未触碰 hydrateMemberRow / 水合逻辑。

### CategoryResourceView.vue
- 新增 metaGeneration 代次 + resetMetaSession()（清空 category、ancestors、chainWarned、当前页码回 1、右键菜单目标清空）。
- loadCategoryMeta()：请求发起时捕获 metaGeneration 与 requestedCategoryId；返回后校验 gen === metaGeneration && props.categoryId === requestedCategoryId 才写入——旧分类晚到 categoryGet 零写入；并把 (window as any).electronAPI 改为全局类型化的 window.electronAPI（net 改进，消除该行 any）。
- 新增 watch(() => props.categoryId)：同路由参数变化时触发 metaGeneration++ → resetMetaSession() → members.switchCategory() → members.load() → loadCategoryMeta()。
- onBeforeUnmount：metaGeneration++（卸载后晚到 categoryGet 零写入）。
- 保留 onMounted 初始化与参数守卫；守卫仅处理系统/非法 ID（初次进入），会话切换仅针对合法 custom-* 目标发起请求。
- 未使用 location.reload、未给 router-view 加 key、未改 App.vue。

## 2. 阻断二｜ARIA 最小诚实语义

- CategoryCenterView.vue 树容器：role="tree" → role="list"（默认视图树形分支；筛选激活的平铺分支不改角色）。
- MyCategoryTreeRow.vue 真实分类行：article 增加 role="listitem"。
- 保留既有行 tabindex=0、Enter/Space 展开、展开按钮 aria-expanded 与可访问名称、更多菜单与胶囊点击隔离、叶子分类进入详情。
- 未虚构 treeitem / aria-level，也未扩张为完整 ARIA TreeView 方向键系统（minimal & honest）。

## 3. 阻断三（P2：探针残留）诚实记录与清理

- 上一批（批 6）实施报告 §7 曾表述「grm-probe* 均为 0」——该表述对应检查发生在调试探针产物产生之前，未复核终态，构成失实，特此更正。
- 实际残留：C:\Users\34036\AppData\Local\Temp\grm-probe2.log（内容明确来自已删除的 src/tests/zzz-probe2.spec.ts，含 STEP0/STEP1/STEP2 names 等输出）。
- 本轮处理：仅删除该确切文件（未清理其他不相关临时文件）。
- 清理后实测：grm-test-*、grm-smoke-*、grm-cdp-*、grm-probe* 目录与文件均为 0；项目内不存在 zzz-probe2.spec.ts。
- 说明：完整套件运行期间曾瞬时出现 2 个 grm-test-* 临时目录（磁盘 DB 自检用临时库），套件结束后复核为 0；终态四类均为 0。

## 4. 新增测试证据

### category-resource-view.spec.ts 新增「ACCEPT-119 P1 返工｜真实 router-view 同路由参数切换（批 6）」7 例
1. 真实 createRouter + 真实 <router-view> + 真实 CategoryResourceView：初始三级叶分类 → 点击直接父面包屑 → URL 参数变父ID → categoryGet/categoryMembersHydrate 重新以父ID调用 → 标题/面包屑-current/成员内容同步为父分类 → 返回目标变成父分类的父级（并再次切换）。不只断言 router.currentRoute；未手工改 props（页面实例由路由复用）。
2. A 的 categoryGet/hydrate 为 pending，B 先完成，A 晚到 → 页面保持 B、A 零写入；A→B→C 连续切换只提交 C（B 晚到亦零写入）。
3. 卸载后 A 晚到结果零写入 + 广播订阅释放（off 被调用、broadcastHandler 置空）。
4. 同路由多次切换：onCategoriesChanged 始终调用 1 次（订阅不叠加），卸载后释放。
5. 状态重置：A 先形成 hasMore/分页与右键菜单目标 → 切 B 后从第一页重新加载（hydrate 无 cursor、无「加载更多」）、右键菜单清空、不再泄漏 A 内容。
6. 错误状态不跨分类泄漏：A 先显示加载失败 → 切 B 后错误块消失且显示 B 内容。
7. 广播身份：旧分类 delete/members 不影响当前；无 categoryId 的 members apply 广播触发当前分类重载；当前分类 delete 正确退出（按返回语义回其直接父详情）。fake timers 驱动防抖。

### round23-category-hierarchy-tree.spec.ts 新增「十一、ARIA 最小诚实语义（ACCEPT-119 P2）」2 例
1. 容器 role=list、每个真实分类行 role=listitem；不再存在 role="tree" 空壳（且无 aria-level 虚构）。
2. list/listitem 语义下 Enter 展开、展开按钮 aria-expanded 与可访问名称准确、胶囊点击进入子分类详情且不误触发（真实 DOM 挂载断言，非源码字符串）。

## 5. 门禁与全量证据

- 新增/返工定向：category-resource-view.spec + round23-category-hierarchy-tree.spec = **48 passed / 0 failed**；再含 round23-category-card-menu 三文件 = **96 passed / 0 failed**。
- 必需定向 13 文件全绿：category-resource-view（含新增）、round23-category-hierarchy-tree（含新增）、category-center-view、category-sidebar-overlay、round23-home-category-entries、round23-category-card-menu、round23-category-scope-search、category-route-utils、category-router、category-edit-dialog、category-tree-parents、category-repository、category-ipc（11 文件一批 = **287 passed / 0 failed**，加两返工文件 48 例）。
- npx tsc --noEmit --pretty false：**exit 0 / 0 diagnostics**（在消除 loadCategoryMeta 的 any 后复跑仍 0）。
- npm run test:run --silent=passed-only：**296 files / 6055 passed / 4 skipped / 0 failed**（复跑二次同结果 296/6055/4/0，PERF 本轮未复现超时）。
- npm run build：**exit 0**（built in 6.13s）。
- node scripts/check-ui-emoji.js：**exit 0**。
- git diff --check：**exit 0 干净**。
- node --check：本轮零 .js 新增或修改（git status 实证 0 个 .js），**不适用**。
- 新增行禁用模式扫描：git diff -U0 新增行 + 未跟踪新文件扫描 as any/: any/<any>/@ts-ignore/@ts-nocheck/unknown as/as unknown = **0 处**；其中 loadCategoryMeta 先因复用既有 (window as any) 表达式被扫描标记，已重写为全局类型化的 window.electronAPI 并复扫清晰。

## 6. 安全证据（开始前与结束前实测一致）

- HEAD：8f0d03ea7ae78996e83b83b41311fc16b2722b6c（未变化）。
- origin.pushurl=DISABLED；push.default=nothing。
- 真实数据库：SHA-256 97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7 / 450560 bytes / UTC 2026-08-25T20:28:11.5803442Z（严格匹配权威基线；测试只用 mock electronAPI 或内存数据，未触碰 SaveData）。
- 主 Backups：670 files / 65863680 bytes。
- pet-data.json：不存在。
- grm-test-* / grm-smoke-* / grm-cdp-* / grm-probe*：结束前复核均为 0（含 grm-probe2.log 已删除；全量套件运行期瞬时 grm-test-* 为 2，结束后回落 0）。
- src/fun-ui 用户既有脏子模块原样（仍为 M，内容零触碰）。
- 桌宠冻结区零改动。
- 未 commit/push/publish/GitHub 操作；未 reset/checkout/restore/clean/stash；未安装依赖。
