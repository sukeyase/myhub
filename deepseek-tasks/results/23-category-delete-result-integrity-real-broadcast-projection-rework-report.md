# 第23阶段｜分类删除成功回执完整性与真实广播投影测试修复（ACCEPT-126 定向返工）实施报告

- 日期：2026-08-27
- 性质：**ACCEPT-126 定向返工**。只关闭两项阻断：① 删除成功回执 fail-closed（畸形成功响应不再伪造 promotedChildren）；② 提升子分类详情响应父分类 delete 广播（详情元数据真实刷新）。未进入批 10（Electron 整体验收）、23D/23E、第 24 阶段或桌宠。
- 权威输入：MASTER-PLAN.md、CURRENT-STATE.md（ACCEPT-125 后）、v4 设计（§7-C/§13/§15 批 9）、23-category-delete-promotion-projection-consistency-report.md（批 9 实施报告）、23-category-delete-promotion-projection-consistency-codex-acceptance.md（ACCEPT-126）、真实 git 状态与代码。
- 安全：HEAD 前后一致（3fe83dcf21e893ef353c8af8ec45021d79cacf7a）；origin.pushurl=DISABLED、push.default=nothing；真实 database.db 严格匹配 97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7 / 450560 / UTC 2026-08-25T20:28:11.5803442Z；主 Backups（green-resources-manager\\Backups）670 files / 65863680 bytes；pet-data.json 不存在；四类系统临时项终态 0；src/fun-ui 既有脏子模块原样；桌宠冻结区零改动；未 commit/push/reset/install。

---

## 1. 阻断一：删除成功回执运行时守卫（逐字段 fail-closed）

### 1.1 追加的守卫规则

CategoryDeleteConfirmDialog.vue 新增两个类型谓词守卫（不用 unknown as X，与 useCategoryMoveSession 同款）：

- isRecord(value): value is Record<string, unknown> —— value 非 null、typeof === 'object' 且非数组。
- isFiniteNonNegativeInt(value): value is number —— typeof === 'number' && Number.isFinite && Number.isInteger && value >= 0。
- isCategoryDeleteResult(value): value is CategoryDeleteResult —— 先 isRecord，再逐字段 isFiniteNonNegativeInt(removedMembers) / isFiniteNonNegativeInt(removedPending) / isFiniteNonNegativeInt(promotedChildren)。

### 1.2 逐字段拒绝规则

以下任一情况一律判为不合法（畸形 ok:true 按 DATABASE_ERROR 处理，绝不把缺失的 promotedChildren 伪装成 0）：

- result.data 缺失 / null / 数组（isRecord 失败）；
- removedMembers / removedPending / promotedChildren 任一缺失；
- 任一字段为字符串 / 布尔 / 对象 / 数组 / null；
- 任一字段为负数；
- 任一字段为小数（非整数）；
- 任一字段为 NaN / Infinity（Number.isFinite 拦截）。

### 1.3 畸形 ok:true 的统一处理

confirmDelete() 在 result && result.ok 分支先走 isCategoryDeleteResult(result.data)：

- 合法 → emit('confirmed', result.data) + emit('close')（三类字段均为 0 亦正常成功）；
- 不合法 → serverError = errorText('DATABASE_ERROR')：保留对话框、显示稳定 DATABASE_ERROR 文案、不 emit confirmed / close / conflict、不显示成功 toast、不触发后续刷新或重复删除（categoryDelete 只调用一次）。
- window.electronAPI 从 (window as any) 改为既有类型访问 window.electronAPI?.categoryDelete(...)，能力缺失时落入 catch → DATABASE_ERROR。

### 1.4 CategoryCenterView.handleDeleted 仅消费已验证数值

handleDeleted(data: CategoryDeleteResult) 的 toast 改为：count: data.removedMembers、promoted: data.promotedChildren。**删除了 ?? 0 / || 0 默认值**——因为对话框只在回执通过完整守卫后才 emit confirmed，故 handleDeleted 只会收到已验证的真实数值；任何缺失/畸形回执根本不会到达 handleDeleted，页面绝不会伪造成功提示。

## 2. 阻断二：提升子分类详情响应父分类 delete 广播（单一订阅路由扩展）

### 2.1 现有 gap

主进程删除父分类只广播 { changeType:'delete', categoryId:父分类ID }。useCategoryMembers.handleBroadcast 只对 delete.categoryId === 当前会话分类时置 deleted；当前子分类的父分类被删除并提升当前子分类时，广播 ID 是父分类而非当前分类，事件被忽略，已打开的详情继续显示旧 ancestors / 旧返回目标 / 旧 version。

### 2.2 修复：useCategoryMembers 广播路由

保持单一 categories-changed 订阅所有权（仍是 members.subscribe() 的唯一全局订阅），新增 metaRefreshToken ref + metaRefreshTimer + scheduleMetaRefresh()（300ms 防抖递增 token）。handleBroadcast 路由改为：

- 当前分类自身 delete（payload.changeType==='delete' && payload.categoryId === sessionCategoryId）→ deleted.value=true 并 return（沿用既有安全退出路径，不刷新成不存在的详情，不发起无意义 categoryGet）；
- members 广播 → 只 scheduleReload()（成员列表刷新）并 return（绝不触发元数据 categoryGet，阻断二要求）；
- 其他结构变化（create / update / reorder / reset，或非当前分类的 delete——含父分类删除导致当前子分类提升）→ scheduleMetaRefresh()（仅元数据刷新，不加载成员）。

### 2.3 修复：CategoryResourceView 消费 token

新增 watch(() => members.metaRefreshToken.value)：满足 isCustomCategoryIdShape(props.categoryId) 且 members.deleted 非真时调用 loadCategoryMeta()。refresh 机制全部沿用既有 loadCategoryMeta 的门禁：

- metaGeneration 代次门禁：loadCategoryMeta 发起时捕获 metaGeneration，返回时任一变化即零写入（旧代次晚到不覆盖新会话）；
- props.categoryId 门禁：请求报文绑定发起时刻的 props.categoryId，返回时 props.categoryId 变化则丢弃；
- dispose/卸载门禁：onBeforeUnmount 递增 metaGeneration，卸载后晚到 categoryGet 零写入；metaRefreshTimer 在 switchCategory / dispose 中清理；
- 重复广播防抖：metaRefreshTimer 300ms 合并为一次 token 递增 → 一次 loadCategoryMeta；
- 不重复加载成员列表：结构变化只走 loadCategoryMeta，绝不动 members.load()；
- 不创建新的路由实例：仍复用当前 category-detail 实例，只刷新 category/ancestors。

父分类 delete → 提升当前子分类时，组件真实 categoryGet({ categoryId: 当前子分类ID })，使用服务端新 parentId / version / ancestors 更新 category、ancestors、breadcrumbSegments、backTargetCategoryId 与 backLabel。

## 3. 投影测试改为真实广播消费者（round23-category-projection-consistency.spec.ts 重写）

删除旧「文档性锚点」空测试与「直接调用 loadRegistryCategories / home.load / mock categoryGet 自证」的写法，变为真实挂载消费者 + 捕获实际注册回调：

- center：真实 useCategories.handleBroadcast → 防抖 300ms 权威整表重载 → 父消失、子分类以 parentId=null + version=6 出现（真实 store 状态链）。
- sidebar：真实挂载 App（nav-icon 同款夹具：vi.resetModules + SaveManager/appearance/coordinator 隔离 + pinia/router/i18n + STUBS），捕获 App 实际注册的 onCategoriesChanged 回调，触发 delete 广播 → 推进 300ms 防抖 → 断言 w.vm.customCategoryNavItems 由「含父分类、不含子分类」更新为「不含父分类、含提升后子分类」；测试主体在广播后绝不主动调用 loadRegistryCategories 自证。
- home：真实挂载 HomeView，捕获其实际注册的 onCategoriesChanged 回调；触发父分类 delete 广播 → 防抖 → 父入口从 DOM 消失、被提升子分类成为根级入口；连续两次同类型广播合并为一次保留式刷新（categoryList 只 +1）。
- detail：真实挂载 CategoryResourceView（含路由 + MediaCard stub），先以删除前结构确认旧父面包屑（祖先段含父分类）存在；切换到删除后结构后触发组件实际注册的父分类 delete 广播 → 推进防抖 → 断言 categoryGet 再次被真实调用且参数为当前子分类 ID，且旧父面包屑从 DOM 消失（使用新 records）；不再直接调用 mock categoryGet 后断言其返回。
- 当前分类自身 delete：detail 用例验证只退出一次、不发起无意义 categoryGet（categoryGet 调用数不增加）。
- 删除「文档性锚点」空测试；后端单次广播与零文件删除由真实 category-repository / category-ipc 测试证明（本轮未改后端）。

## 4. 修改文件

生产代码（均在允许范围）：

- green-resources-manager/src/components/category/CategoryDeleteConfirmDialog.vue —— isRecord / isFiniteNonNegativeInt / isCategoryDeleteResult 守卫 + confirmDelete 合法回执校验 + 改用 window.electronAPI 类型访问。
- green-resources-manager/src/pages/CategoryCenterView.vue —— handleDeleted 改用 data.removedMembers / data.promotedChildren（删除 ?? 0 / || 0 默认回退）。
- green-resources-manager/src/composables/useCategoryMembers.ts —— 新增 metaRefreshToken / metaRefreshTimer / scheduleMetaRefresh，handleBroadcast 结构变化路由，switchCategory / dispose 清理 metaRefreshTimer，返回 metaRefreshToken。
- green-resources-manager/src/pages/CategoryResourceView.vue —— 新增 watch(members.metaRefreshToken) → loadCategoryMeta()（带 isCustomCategoryIdShape 与 deleted 门禁）。

测试：

- green-resources-manager/src/tests/category-delete-confirm.spec.ts —— 新增 ACCEPT-126 回执守卫 describe：22 个表驱动畸形响应（data 缺失 / null / 数组 / 三字段缺失 / 字符串 / 布尔 / 负数 / 小数 / NaN / Infinity）+ 合法 {0,0,0} 成功 + 合法正整数成功。
- green-resources-manager/src/tests/category-center-view.spec.ts —— 新增批9-9：畸形成功回执（缺失 promotedChildren）→ 无 success toast、对话框保持、显示 DATABASE_ERROR、categoryDelete 只一次；保留批9-4 的「toast 使用服务端 promotedChildren 而非估算值」。
- green-resources-manager/src/tests/round23-category-projection-consistency.spec.ts —— 重写为真实广播消费者测试（center/sidebar/home/detail，5 例）。

四语言 categories.json 本轮未修改（键已在批 9 落地）。

未进入白名单外文件：repository / IPC / preload / electron / main.js / migrations / App.vue / HomeView.vue / 侧栏生产代码 / GenericResourceView.vue / 资源导入搜索收藏推荐 / 主题 / fun-ui / 桌宠 / SaveData/Backups/database.db 零改动。

## 5. 工程门禁结果

| 门禁 | 结果 |
|---|---|
| npx tsc --noEmit --pretty false | exit 0，0 diagnostics |
| 定向 4 文件（delete-confirm / center-view / resource-view / projection-consistency） | **99 passed / 0 failed**（46 + 30 + 18 + 5） |
| 分类关联回归 7 文件（repository / ipc / sidebar-overlay / home-category-entries / context-rail / move-reorder / card-menu） | **290 passed / 0 failed** |
| npm run test:run --silent=passed-only（标准全量） | **299 files / 6214 passed / 4 skipped / 2 failed**——两条失败均为 recommendation-performance PERF-03（6513ms>6000）与 PERF-12（3008ms>3000）墙钟抖动；按既有豁免口径隔离复跑 recommendation-performance.spec.ts **14/14 通过**（PERF-03 7425ms、PERF-12 11789ms 在隔离下均通过预算），与本批代码零接触。 |
| npm run build | exit 0（9.67s；仅既有 Vite/Sass 警告） |
| node scripts/check-ui-emoji.js | exit 0 |
| git diff --check | exit 0 |
| node --check（本轮新增/修改 JavaScript） | **不适用**（本轮仅改 .vue / .ts，无 .js 生产或测试文件） |
| 新增行扫描（any / as any / unknown as X / @ts-ignore / @ts-nocheck） | 0 处实际类型逃逸（仅文档与注释提及禁止项文字，ACCEPT-125 明确不计代码使用；测试仅用 as never 作非逃逸型强转来注入畸形载荷） |

ACCEPT-125 已通过的移动父级、拖拽、排序队列与权威响应守卫零改动；批 1 的 promotionFailureRollsBack / deleteBroadcastsExactlyOnce / deletePathMakesZeroResourceOrFileDeleteCalls 由 category-repository（62）/ category-ipc（20）持续通过。

## 6. 安全核对（开始与结束）

- HEAD 开始与结束均为 3fe83dcf21e893ef353c8af8ec45021d79cacf7a（未 commit）。
- origin.pushurl = DISABLED；push.default = nothing；未 push / publish / PR / 修改 remote / worktree / reset / checkout / restore / clean / stash / 安装依赖。
- 真实 database.db：SHA-256 97BE8CB3EA3F6AF722C7D26A57E4C092B82E8DA1BDD8D97F53AF6E096BA87EF7、450560 bytes、UTC 2026-08-25T20:28:11.5803442Z（前后一致）。
- 主 Backups：green-resources-manager\\Backups 670 files / 65863680 bytes。
- pet-data.json：不存在；grm-test-* / grm-smoke-* / grm-cdp-* / grm-probe* 终态 0。
- src/fun-ui 用户既有脏子模块原样（未进入本轮改动、未进入暂存）；桌宠冻结区零改动。

## 7. 未进入范围

批 10（Electron 整体验收）、Round 23D（资源页）、23E（搜索收藏）、第 24 阶段（主题精修）、第 29 阶段桌宠均未进入；未修改任何后端来迎合测试。
