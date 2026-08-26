# 第23阶段｜中央我的分类树化与详情页面包屑返回 实施报告（Round 23C v4 批 6）

- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。**
- 依据：设计 v4 §15 批 6 白名单与 §7 行为矩阵；任务书「第23阶段｜中央我的分类树化与详情页面包屑返回」。
- 未进入批 7～批 10：右栏摘要/子分类区/代表资源懒加载、移动父级菜单、拖拽与 Alt+Arrow、删除提升收口、Electron 整体验收均未触碰。

## 1. 实际代码路径（生产改动）

| 文件 | 改动 |
|---|---|
| src/components/category/center/myCategoryTree.ts（新增） | 树纯函数集：buildMyCategoryForest（仅 custom 入树、sortOrder+id 排序、孤儿/自指/环降级根、visited+唯一节点数上界、防御性三层深度上限）、childCapsuleProjection（至多 4 枚真实胶囊+真实溢出计数）、siblingPositionOf（同级兄弟定位）、buildDfsPreorderIds（全集 DFS 先序）、compareBySortOrderThenId（§7 行 6 唯一比较器口径）。零 IPC、零全局状态、不新增第二套分类模型。 |
| src/components/category/center/MyCategoryTreeRow.vue（新增） | 收起父行=图标/名称/真实直属计数/至多 4 枚真实子分类胶囊/溢出 +N 计数徽标/既有更多菜单/展开箭头（aria-expanded+可访问名称）；行 tabindex=0，Enter/Space 仅在事件目标为行本身时切换展开；内部控件 @click.stop/@keydown.stop 隔离；叶子行点击进入详情；展开面板=代表资源挂载点（空置，无假封面/假数量）+查看全部入口；展开态主题主色弱描边；隐藏徽标+降透明保留。 |
| src/pages/CategoryCenterView.vue | 自定义分区双形态：默认视图（无筛选）渲染 MyCategoryTreeRow 平铺 DFS 行序列（role=tree）；筛选激活（范围≠all 或搜索非空）走既有 CategoryRow 平铺命中投影并显示父路径（批 4 契约原样保留）。expandedIds 为页面内存 Set（零写 IPC、不写设置），toggleExpanded/enterChild 新增；menuActions 以 siblingPositionOf 计算 moveUp/moveDown 的 disabled（首项禁上移、末项禁下移）；树输入过滤 isHidden（隐藏项默认视图不可见，被隐藏节点的后代以降级根保持可见，不级联隐藏也不静默消失）。 |
| src/components/category/center/CategoryMoreMenu.vue | 禁用动作改 aria-disabled + --disabled 弱化样式表达（原生 disabled 会破坏菜单方向键漫游聚焦）；activate()/activateOnKey() 的 disabled 守卫拦截激活路径（零 IPC）。 |
| src/composables/useCategories.ts | 仅 moveCategory 同级语义及其必要辅助（compareSibling/buildDfsPreorderIds）：兄弟集合=同 parentId（根集合含 system 与 custom 根），交换相邻一位后从完整树生成唯一 DFS 先序 orderedIds 全集 + expectedVersions 提交既有 categoryReorder 契约；边界拒绝 INVALID_INPUT 零写 IPC；失败语义不变（VERSION_CONFLICT 由 runWrite 权威整表重载）；顺带消除了旧实现中的一处历史 as any（净改进，未新引入）。 |
| src/pages/CategoryResourceView.vue | categoryGet 已返回的 ancestors 捕获使用（不另造读取 IPC）；新增面包屑 nav（分类中心段回中心、祖先段进对应 category-detail、当前段 span+aria-current=location 不可点）；goBack 有可确认直接父→父详情、否则→中心；confirmedAncestors 渲染端校验（首祖 parentId===null 起链、相邻链接续、末位须为当前直接父、排除自身/重复/system），断链时空前缀+当前按根级回退+一次性脱敏 console.warn('grm-category-breadcrumb-chain-invalid')（固定标签，无数据值）；返回按钮文案随目标动态化。资源列表/members/open/移出关系等既有行为零改动。 |
| src/composables/useCategoryRegistryOverlay.ts | visibleCustomCategories 增加 root-only 过滤：kind==='custom' 且 !isHidden 且根级；根判定用 (parentId ?? null) === null——迁移后权威数据恒输出 parentId，缺失字段的兼容输入按根处理（undefined 不是合法子级指针），仅非空 parentId（真实子分类）被排除。system 投影（decorateResourcePages）零改动。 |
| src/composables/useHomeCategoryEntries.ts | filterVisibleCategories 相同 root-only 语义（同 overlay 口径）；load/refreshPreservingSnapshot/generation/dispose 门禁、广播刷新失败保留旧快照全部未动。 |
| src/locales/{zh-CN,zh-TW,en,ja}/categories.json | center 新增 5 键（childChipsLabel/childOverflowAria/expandAria/collapseAria/viewAll）+ detail 新增 3 键（breadcrumbLabel/breadcrumbCenter/backToParent）；四语言键树一致（167 键，实测一致=true）。 |

## 2. 树形行为

- 仅 custom 分类进入「我的分类」树；system 分类留在系统横向卡区域（测试一.2 锁定）。
- 根节点与各级子节点均按 sortOrder 升序、相同以 id 升序稳定排序（测试一.3）。
- 三层结构逐层进入：默认视图仅根级行 → 展开根见二级行 → 展开二级见三级行（DOM 顺序即 DFS 先序；测试一.1）。
- 合法宽树安全：33 叶与 100 叶真实构造夹具有限时间渲染，胶囊恒 4 枚+溢出 +29/+96，展开后全量子行可达，无误判超深（测试二.1/二.2）。
- 孤儿 parentId/自指/环：降级根身份保持可见可达，不伪造父名、不挂起（复用批 4 降级哲学；scope-search 既有环/孤儿用例持续绿）。
- 展开/收起：行体点击、行聚焦 Enter/Space 均可切换；更多菜单打开与子分类胶囊点击不误触发展开（测试三.1/三.3）；aria-expanded 与可访问名称随状态准确（测试三.2）。
- 展开集合页面内存态：多次切换零写 IPC、categoryList 计数不变；清除搜索恢复树形排序且保留合理展开状态（测试四.1/四.2）。
- 代表资源挂载点存在但空置，零 hydrate 请求、零 img/假封面；查看全部进入既有 category-detail（测试十.3/十.4）。

## 3. 同级上移、下移与 DFS 全集

- 根级下移 P：orderedIds=[games,videos,R2,P,C1,G,C2]（受影响组换序、其余组比较器口径、父紧邻后代先序；测试五.1）。
- 二级上移 C2：仅 P 子组 [C1,C2]→[C2,C1]，G 随 C1 跟随，载荷键恰为 orderedIds+expectedVersions（绝不含 parentId）、categoryUpdate 零调用（测试五.2）。
- 三级同级：首项上移被禁用（aria-disabled），末项上移产生 [..,C1,G2,G,C2,..]（测试五.3）。
- 边界禁用：首个根 moveUp、末个根 moveDown、二级末位 moveDown 均 aria-disabled=true 且点击零 IPC；中间项双向可用（测试六.1/六.2）。
- 失败恢复：DATABASE_ERROR 原树展示不变+错误 toast；VERSION_CONFLICT 触发权威整表重载（categoryList 再取）+冲突 toast（测试七.1/七.2）。

## 4. 详情页面包屑与返回

- ancestors 顺序渲染：分类中心 / 根合集 / 中合集 / 当前合集；当前段 span+aria-current 不可点击、无重复导航（测试八.1）。
- 祖先段→对应 category-detail；中心段→分类中心（测试八.2）。
- 返回：有直接父→父详情（文案「返回 {name}」）；无父→分类中心（测试八.3）。
- 断链容错：parentId 指向缺失或首祖非根时只渲染可确认前缀（此处为空前缀=当前按根级回退），不伪造缺失父名、console.warn 固定脱敏标签一次、页面正常渲染并可安全返回中心（测试八.4/八.5）。

## 5. root-only 投影

- overlay：visibleCustomCategories 仅输出根级可见 custom；子分类/隐藏根不再进侧栏（category-sidebar-overlay.spec 新增用例 + hierarchy spec 九.1）。
- 首页：filterVisibleCategories 相同语义，entries=[games,父合集]，子分类不再重复出现，system 行为与顺序不变（round23-home-category-entries.spec 新增用例 + hierarchy spec 九.2）。
- 子分类可达性：父行胶囊/展开行「进入资源」/category-detail 深链三条通路锁定（测试十.1）；App 导航回归（nav-icon-integration 全绿）确认投影收紧未破坏侧栏渲染。
- 广播刷新、失败保留旧快照、generation/dispose 门禁未回退（round23-home-category-entries 既有 22 例全绿）。

## 6. 测试证据

- 新增 src/tests/round23-category-hierarchy-tree.spec.ts：**28 passed / 0 failed**（覆盖任务要求 1～22 逐条；夹具 id 全部满足 custom-[0-9]{10}-[0-9a-f]{8} 形状，避免 buildCategoryLocation 防御回落干扰断言）。
- 定向持续运行（12 文件组合分两批）：category-center-view、category-resource-view、category-sidebar-overlay、round23-home-category-entries、round23-category-card-menu、round23-category-scope-search、category-route-utils、category-router、category-edit-dialog、category-tree-parents = **10 files / 216 passed / 0 failed**；category-repository、category-ipc = **2 files / 82 passed / 0 failed**。
- 白名单外必要适配（如实披露，均为行为断言更新而非削弱）：
  - round23-category-scope-search.spec 3 例：默认视图由平铺全集改为父子树根级行呈现（['我的合集','Anime Collection','孤儿合集','环甲']，子分类经展开到达；环乙随降级根环甲的子树呈现）；「清除筛选恢复」两例同步按树形恢复形态断言。批 4 的范围语义、搜索规范化、父路径、空态互斥、零 IPC 纪律、语言响应等其余用例逐字保留全绿。
  - category-sidebar-overlay.spec / round23-home-category-entries.spec 各新增 1 例 root-only 用例（设计 §15 批 6 明示的扩展点）。
- npm run test:run --silent=passed-only：**296 files / 6044 passed / 4 skipped / 2 failed**。两条失败均为 recommendation-performance.spec.ts 的 PERF-03（9245ms vs 6000ms）与 PERF-12（5721ms 分层预算），与本批改动零接触（git status 全量变更清单中无任何 recommendation/electron/App/GenericResourceView 文件）；同轮次 PERF-02 通过、首轮 PERF-02 也曾失败（3979ms/4807ms/4325ms 波动），冷却+隔离复跑多次仍稳定超出预算，判定为本机当日墙钟状态整体慢于该文件预算假设（历史上该文件已多次记录同类抖动与隔离复跑豁免口径）。另 nav-icon-integration.spec 首轮因本批 root-only 过滤暴露其遗留夹具缺 parentId 字段而超时，已按「缺失字段按根处理」口径修复（非放宽子分类排除：非空 parentId 仍被排除），隔离复跑 **10 passed**。
- npx tsc --noEmit --pretty false：**exit 0 / 0 diagnostics**。
- npm run build：**exit 0**（built in 14.96s）。
- node scripts/check-ui-emoji.js：**exit 0**。
- git diff --check：**exit 0 干净**。
- node --check：本轮零 .js 新增或修改（git status 实证 0 个 .js），**不适用**。
- 新增行禁用模式扫描：git diff 新增行 + 3 个未跟踪新文件全文扫描 as any/: any/<any>/@ts-ignore/@ts-nocheck/unknown as = **0 处**。

## 7. 安全证据（开始前与结束前实测一致）

- HEAD：8f0d03ea7ae78996e83b83b41311fc16b2722b6c（全程未变化）。
- origin.pushurl=DISABLED；push.default=nothing。
- 真实数据库 green-resources-manager/SaveData/database.db：SHA-256 97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7 / 450560 bytes / UTC mtime 2026-08-25T20:28:11.5803442Z（严格匹配权威基线；测试只用 mock electronAPI 或内存数据，未触碰 SaveData）。
- 主 Backups：670 files / 65863680 bytes。
- pet-data.json：不存在。
- grm-test-*、grm-smoke-*、grm-cdp-*、grm-probe*：均为 0。
- src/fun-ui 用户既有脏子模块原样保留（仍为 M，内容零触碰）。
- 桌宠冻结区零改动（pet 相关文件不在任何 diff 中）。
- 未 commit/push/publish/GitHub 操作；未 reset/checkout/restore/clean/stash；未安装依赖。

## 8. 文档同步

- deepseek-tasks/CURRENT-STATE.md：§1 当前定位与 §4 最新证据条目已更新。
- MASTER-PLAN.md：无阶段结构/Round 边界变化，未修改。
