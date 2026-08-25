# 第23阶段｜分类中心工作区外壳与数据加载状态收口 实施报告

- 日期：2026-08-26
- 阶段/Round：第 23 阶段 Round 23C 批 2（设计 v4 §15 批 2｜分类中心工作区外壳与数据加载状态收口）
- 性质：生产实施（白名单内），未进入后续卡片/菜单/搜索/树/右栏详情等批 3～批 10 功能。
- 权威输入：MASTER-PLAN.md、CURRENT-STATE.md、results/23-category-center-collection-gallery-architecture-design.md（§6/§7/§8/§15）、results/23-category-hierarchy-required-type-test-db-leak-rework-codex-acceptance.md、assets/visual-baselines/d-categories-target-v1-text-spec.md、真实 git 状态与代码。
- 视觉事实来源声明：实施方无法识图，未查看且不得声称查看 d-categories-target-v1.png 像素内容；本批视觉与布局要求以 d-categories-target-v1-text-spec.md 为完整事实来源（本批只建结构与状态，不提前重做卡面）。

---

## 1. 实际修改文件（精确白名单内）

生产代码：
- `src/composables/useCategories.ts`（修改）：计数归一化、countsUnknown 暴露、互斥状态机 status、刷新失败保留旧列表、hasLoaded 跟踪。
- `src/pages/CategoryCenterView.vue`（修改）：接入三栏工作区薄壳、工具行布局槽位、loading/listError/emptyAll/loaded 状态机、未知计数占位、countsUnknown 提示条。
- `src/pages/HomeView.vue`（修改）：仅新增 categories-changed 订阅接线（防抖 + alive 门禁 + 幂等注销），未改任何其它逻辑。
- 新增 `src/components/category/center/CategoryCenterWorkspace.vue`：三栏工作区薄壳（AdaptiveWorkspaceShell + ResourceContextPanel），右栏稳定引导态，工具行槽位槽。

语言与测试：
- `src/locales/zh-CN/categories.json`、`zh-TW`、`en`、`ja`（修改）：新增 categories.center 批 2 键共 11 个（countUnknown / countsUnknown / emptyAll / emptyAllHint / workspaceRightLabel / workspaceRightTitle / workspaceRightGuide / workspaceRightClose / toolbarLabel / scopePlaceholder / searchPlaceholder），四语言键树一致。
- 新增 `src/tests/round23-category-center-workspace.spec.ts`（21 例）。
- `src/tests/category-counts.spec.ts`（扩展）：新增 useCategories 计数纪律 describe（4 例）。
- `src/tests/round5b-component-behavior.spec.ts`（修改 1 处断言）：空分类列表（系统+自定义均为空）从「emptyCustom 文案」更新为「emptyAll 文案」。原因：批 2 引入 emptyAll 主状态（设计 v4 §10.2 / §15 批 2），空分类列表现进入 emptyAll（folder 空语义 + 新建入口），原断言文本过期；测试仍验证 folder 空插画语义，未删除、未弱化、未绕过。

文档：
- 新增 `deepseek-tasks/results/23-category-center-workspace-loading-state-report.md`（本文件）。
- 同步 `deepseek-tasks/CURRENT-STATE.md`（§1/§4/§6/§7/§8 最小同步）。
- `deepseek-tasks/MASTER-PLAN.md` 未修改（阶段结构与产品决策无变化，批次拆分记录于结果报告，Round 23C 边界未变）。

白名单外无生产文件改动。若需修改白名单外文件即停机说明——本批未发现需要改白名单外生产文件的场景。

---

## 2. 工作区组件结构与工具行槽位

### 2.1 CategoryCenterView.vue（页面所有者）

- `CategoryCenterWorkspace` 薄壳三栏接入（对照 HomeWorkspaceShell 先例）：
  - `left-open=false`、无 #left 插槽：本页不渲染左导航（不复制 App 全局导航），由壳层能力决定。
  - `#header`：页面自绘 AppPageHeader（标题 + description + 图标）；#actions 插槽保留「新建分类」主按钮与「显示隐藏分类」开关（既有能力与 AppPageHeader 所有权不变）。
  - `#toolbar`：工具行布局槽位——范围胶囊占位（`data-testid="category-scope-slot"`、`aria-disabled="true"`）、搜索长胶囊占位（`data-testid="category-search-slot"`、`aria-disabled="true"`）、elast spacer。范围/搜索为批 4 槽位占位（非交互、弱化样式），不伪装为已完成能力；新建分类为本批可用主操作且保留在页头 actions。
  - `#main`：中央分类内容（现有分类网格与全部操作能力原样保留）。
  - `#right`：ResourceContextPanel，未选中分类阶段展示稳定引导态（`data-testid="category-workspace-right-guide"` + `workspaceRightGuide` 文案 + 文件夹图标），不显示虚假分类详情；批 7 起经 #right-content 替换为真实上下文。
- 右栏开关由 `useWorkspacePanels({ leftOpen: false, rightOpen: true })` 唯一管理（默认打开以展示引导态）。

### 2.2 CategoryCenterWorkspace.vue（新增，纯结构薄壳）

- props：rightOpen / rightLabel / rightTitle / rightGuide / rightCloseLabel / toolbarLabel。
- emits：update:rightOpen、close（右栏内部关闭按钮只发出关闭意图，不清理任何选择/数据状态）。
- slots：header（页头）、toolbar（工具行）、main（中央）、right-content（右栏内容；缺省渲染稳定引导态）。
- 全部图标走 AppIcon 受信注册表（folder / search / chevron-down / plus / close），无 Emoji 正式图标；样式只引用设计令牌。

---

## 3. 互斥数据加载状态机（loading / listError / emptyAll / loaded）

useCategories 暴露 `status: Ref<CategoryCenterStatus>`（'loading' | 'listError' | 'emptyAll' | 'loaded'），互斥且确定：

| 状态 | 进入条件 | UI |
|---|---|---|
| loading | 请求进行中（首次或刷新），或未成功前的初始态 | AppStateBlock loading 骨架 |
| listError | 首次加载失败且无历史成功数据（hasLoaded=false 且 loadError 非空） | AppStateBlock error + 重试 |
| emptyAll | 成功且系统分类与自定义分类均为空（hasLoaded=true 且 categories.length===0） | AppStateBlock empty（folder 插画 + 新建入口） |
| loaded | 成功且列表非空（hasLoaded=true 且 categories.length>0） | 系统/自定义分类网格 + 计数 + 操作按钮 |

判定顺序（互斥）：
1. loading=true → 'loading'
2. !hasLoaded → loadError ? 'listError' : 'loading'（防御性默认 loading）
3. categories.length===0 → 'emptyAll'
4. 否则 → 'loaded'

- listError 仅在「首次加载失败且无历史成功」进入；已有成功列表后任何重载失败都保留旧列表并以 `reloadFailed`（非阻断提示条）表达，绝不切换成 listError/emptyAll，也绝不清空旧列表/旧计数。
- emptyAll 的 folder 空语义与新建入口，与空分类列表语义一致；「自定义分类为空」仍走 loaded 态内的 emptyCustom 分区空态（仅当系统分类非空而自定义为空）。

---

## 4. unknown 与真实 0 的类型和 UI 区分

### 4.1 类型与状态

- `counts` 只保存归一化后的权威值（`normalizeCategoryCount`：仅接受 `number` 且有限且 >=0，否则 null），缺失/非法值不写回、不猜 0。
- `countOf(categoryId): number | null`：null=未知（counts 接口失败、缺该分类 key、值非法）；0=真实权威值，不视为未知。
- `countsUnknown: Ref<boolean>`：任意已加载分类 `countOf(c.id) === null` 时为 true（含 counts 接口整体失败的全局未知）。
- 未知与真实 0 在 type（null vs number 0）、state（countsUnknown true/false）、UI（占位符 vs 数字）三者同时可区分。

### 4.2 UI

- 卡片计数：`countLabel(cat)` 在 `countOf === null` 时返回 `categories.center.countUnknown`（稳定占位「—」），否则返回 `categories.card.countLabel`（「N 项资源」）。
- 计数元素携带 `data-count-unknown="true|false"` 属性。
- 任意计数未知且处于 loaded 态时，显示 `data-testid="category-counts-unknown"` 非阻断提示条。
- 全部计数已知时不显示 countsUnknown 提示条。

（说明：删除确认对话框的 `member-count` 为 `CategoryDeleteConfirmDialog.vue` 的 Number 类型预估计值；该组件在冻结白名单内不可改，且删除操作最终以 `categoryDelete` 返回的 `removedMembers` 权威回执写入成功 toast。卡片网格计数与 countsUnknown 提示条严格遵循上述纪律，绝不把未知显示为 0。）

---

## 5. 刷新失败保留旧列表的实现

- `fetchAll()`：先取 list 与 counts；list 失败返回 false（不触碰 categories/counts）；list 成功才 `categories.value = list` 并置 `hasLoaded=true`；counts 成功才写归一化 counts（否则保留上一条权威 counts，绝不清空/归零）。
- `load()`（首次/重试/冲突重载）：失败时按 `hasLoaded` 分流——!hasLoaded → listError；hasLoaded → reloadFailed=true（保留旧列表，非阻断）。
- `scheduleReload()`（广播触发）：list 失败 → reloadFailed=true，categories/counts 保留；成功 → reloadFailed=false。
- 验证用例：已有列表时 showCategoryList 失败 → status 仍 'loaded'、categories 长度不变、reloadFailed=true（新测试 round23-category-center-workspace.spec.ts『已有列表时刷新失败仍保留旧列表』）。

---

## 6. HomeView categories-changed 订阅、去重、防抖与注销

- 订阅时机：`setup()` 内 `onMounted` 订阅一次 `window.electronAPI.onCategoriesChanged`（仅当 API 存在且为函数）。
- 防抖：收到广播后 300ms 防抖调用 `categoryEntries.load()`（load 内部自带代次/陈旧响应门禁，晚到结果零写入）。
- 去重为一次刷新：连续多个广播在防抖窗口内合并为一次 `load()`（防抖 timer 重置）。
- 幂等订阅：只在挂载时注册一次；卸载（`onBeforeUnmount`）时清防抖 timer、置 `categoryRefreshAlive=false`、精确调用 disposer 注销。`categoryRefreshAlive` 门禁确保卸载后晚到的广播 handler 为 no-op（不再触发 load）。
- 重载失败保留旧入口：`load()` 在 counts 源失败时保留已加载分类入口并置 countsUnknown（遵守既有 useHomeCategoryEntries 契约，未被修改）。
- 未修改 `useHomeCategoryEntries.ts` 业务逻辑（在冻结白名单内）；未修改 `useCategoryRegistryOverlay.ts`。

---

## 7. 未进入后续批功能证明

- 未改卡面/更多菜单/卡片行（批 3 权限更多菜单）——现有卡片网格与按钮墙原样保留。
- 未实现范围切换（批 4）——范围仅有 `aria-disabled` 槽位占位，无分类/系统/自定义/隐藏项目真实过滤逻辑。
- 未实现分类搜索/父路径过滤（批 4）——搜索仅有 `aria-disabled` 槽位占位。
- 未改 CategoryEditDialog 父级选择（批 5）；未改 CategoryPickerDialog；未实现应用内确认替换 window.confirm（保留既有 confirm）。
- 未实现中央「我的分类」树化/子分类胶囊/展开（批 6）；未改 CategoryResourceView 面包屑（批 6）。
- 未实现右栏分类详情/子分类区/代表资源懒加载（批 7）；右栏仅稳定引导态。
- 未实现移动父级/拖拽排序会话（批 8）。
- 未改 CategoryDeleteConfirmDialog（冻结）；未实现提升数量明示（批 9）；三投影一致性（批 9）未展开。
- 未进入 Round 23D 资源页、23E 搜索收藏、第 24 阶段主题精修、桌宠冻结区。

能力连续性：批 1、批 2 完全不触碰卡面与菜单（旧按钮墙原样保留）；任何批次结束时创建、进入、编辑、同级排序、隐藏/取消隐藏、恢复默认（系统）、删除（自定义）全部可用。新增 round23-category-center-workspace.spec.ts 断言现有卡片与操作按钮仍可达。

---

## 8. 新增与修改测试及断言

### 8.1 新增 round23-category-center-workspace.spec.ts（21 例）

互斥状态机：
1. 首次加载进行中 → loading（deferred categoryList，检查 loading/status）
2. 成功非空 → loaded
3. 成功且系统/自定义均为空 → emptyAll
4. 首次失败且无历史数据 → listError（可重试）
5. 已有列表时刷新失败仍保留旧列表（status loaded、categories 长度不变、reloadFailed true）

计数纪律：
6. normalizeCategoryCount 仅接受有限非负数字，其余 null
7. 未知计数 → countOf null（占位），不猜 0
8. 真实计数 0 → countOf 0（非 unknown）
9. 多分类部分未知 → countsUnknown=true
10. 全部权威计数返回 → countsUnknown=false
11. 刷新失败（计数源失败）不把旧权威计数覆盖为未知或 0

CategoryCenterView 工作区与加载状态：
12. 未知计数显示占位符而不是 0，且显示 countsUnknown 提示条
13. 真实计数 0 仍正确显示 0，且不显示 countsUnknown
14. 右栏在未选分类阶段显示稳定引导态
15. 现有卡片和操作按钮仍可达（工作区封装不吞能力）
16. 三栏工作区与工具行槽位真实组件契约（shell / context panel / scope slot / search slot / create button）

HomeView 订阅 categories-changed：
17. 收到 categories-changed 后防抖刷新主要分类入口
18. 连续多个广播合并刷新，不产生重复请求风暴
19. 重复挂载/刷新不累积订阅
20. 卸载后注销监听，晚到结果不写回
21. 首页重载失败保留旧分类入口（计数源失败不把入口清空）

### 8.2 扩展 category-counts.spec.ts（+4 例）

- unknown 与真实 0 在类型与计数上区分（countOf：0 是真实值，NaN/缺 key 是 null）
- 多分类部分未知 → countsUnknown=true
- 全部权威计数返回后 → countsUnknown=false
- 刷新失败（计数源失败）不把旧权威计数覆盖为未知或 0
- 全部为行为测试（真实驱动 useCategories + mock electronAPI），未使用只扫描源码字符串的弱断言。

### 8.3 修改既有测试

- round5b-component-behavior.spec.ts：空分类列表断言从 emptyCustom 文案改为 emptyAll 文案（见 §1），仍验证 folder 空插画语义。

---

## 9. 验证结果（真实执行）

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 定向受影响的 8 个测试文件（round4b-header-ownership / round5b-component-behavior / category-center-view / round23-category-center-workspace / category-counts / r5-navigation / round23-home-category-entries / category-i18n-contract）：124 passed / 0 failed。
- `npm run test:run` 标准全量：**291 files / 5888 passed / 4 skipped / 0 failed**（较批 1 后的 290 files / 5863 / 4 skipped 增加：新测试文件 round23-category-center-workspace 21 例 + category-counts 扩展 4 例）。
- recommendation-performance PERF-12：标准全量首轮出现一次墙钟抖动（13146ms > 6000ms 预算，非本轮代码相关）；按既有豁免口径隔离复跑 `recommendation-performance.spec.ts` **14 passed / 0 failed**（PERF-12 隔离下 9921ms 通过）。未修改性能预算 / timeout / Vitest 配置。
- `npm run build`：exit 0，**992 modules transformed，built in 6.51s**（Sass legacy-js-api 与 prism-themes externalized 为既有提示，非错误）。
- `node scripts/check-ui-emoji.js`：exit 0（正式 UI 无 Emoji/符号图标）。
- `git diff --check`：干净（曾检出 CategoryCenterView.vue 尾部多余空行，已修复为单换行 EOF）。
- node --check：**不适用**——本批未新增/修改任何 `.js` 生产文件（修改均为 .vue / .ts / locale .json），无 JS 需语法检查。
- 无 any / as any / as unknown / unknown as X / @ts-ignore / @ts-nocheck / 虚假 interface / 仅绕过测试的类型断言；未改 tsconfig / Vite / Vitest 配置；未放宽测试 timeout；未删除或弱化既有测试（round5b 仅更新为 batch 2 新契约的预期文案）。

---

## 10. 数据库、Backups、Git、pet-data、fun-ui、桌宠及临时产物核对

- 真实数据库 `SaveData/database.db` 三项指纹与基线完全一致：
  - SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F`
  - 大小 `446464` bytes
  - UTC mtime `2026-08-23T08:43:58.4133014Z`
  - 本轮所有测试仅使用 `:memory:` 或 `createTempDir` 临时目录，未打开真实库。
- 主 Backups：**670 files / 65863680 bytes**（与基线一致）。
- `pet-data.json`：不存在（True 校验为 False）。
- Git：HEAD `47657a281ab6e96c7e8993f60b8290533cb0e17b`（与验收前一致，未变）；`origin.pushurl=DISABLED`、`push.default=nothing` 保持；仅 `src/fun-ui`（脏子模块，原样保留）与白名单内改动。
- `src/fun-ui`：既有脏状态原样保留，未触碰。
- 桌宠冻结区（src/components/pet/**、src/composables/pet/**、electron/window/pet-window.js、electron/preload/pet-preload.js、shared/pet-layout.json、src/config/petActivity.ts、src/tests/**/pet*.spec.*）：零改动（git status 无相关文件）。
- 临时/调试产物：无 `grm-test-*`、`grm-smoke-*`、`grm-cdp-*` 残留；本轮调试探针（__debug.spec.ts / __debug2.spec.ts）已全部删除；系统 TEMP 无 grm-test-*（计数 0）。
- 未 `reset`、`checkout`、`restore`、`clean`、`stash`；未覆盖用户既有修改；未修改 package.json / lockfile / tsconfig / Vite / Vitest。
- 未运行真实 Electron 或真实 SaveData 访问。

---

## 11. 交付物

- 新增 `deepseek-tasks/results/23-category-center-workspace-loading-state-report.md`（本文件）。
- 同步 `deepseek-tasks/CURRENT-STATE.md`。
- 未修改 `deepseek-tasks/MASTER-PLAN.md`。

---

## 12. 安全与 Git 声明

- 本阶段**未 commit、未 push、未 publish、未创建 PR、未修改任何 remote**。
- 未执行任何 Git 写操作（reset/checkout/restore/clean/stash）；未安装依赖。
- 正式 UI 无 Emoji/符号图标；无 window.confirm 新增；正式 UI 图标全部走受信 AppIcon 注册表。
- 本报告完成，等待 Codex 独立验收；未自行进入批 3（卡片/菜单）、批 4（范围/搜索）、批 5（父级选择/确认）、批 6（树/面包屑）、批 7（右栏详情）、批 8（移动/拖拽）、批 9（删除提升/三投影）、批 10（整体验收），也未进入 Round 23D/23E 或第 24 阶段。

