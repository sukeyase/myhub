# 第23阶段｜首页分类广播失败保留与删除确认未知计数修复 实施报告

- 日期：2026-08-26
- 阶段/Round：第 23 阶段 Round 23C 返工（关闭 ACCEPT-110 两项阻断：P1-1 首页广播重载 categoryList 失败保留旧入口；P1-2 删除确认未知成员数不显示为 0）
- 性质：窄范围返工；只关闭两项阻断，不重写已通过主体，不进入「收藏馆卡片行重构与权限更多菜单同批落地」。
- 权威输入：MASTER-PLAN.md、CURRENT-STATE.md、results/23-category-center-collection-gallery-architecture-design.md、results/23-category-center-workspace-loading-state-report.md、results/23-category-center-workspace-loading-state-codex-acceptance.md（ACCEPT-110）、真实 git 状态与代码。

---

## 1. 结论

ACCEPT-110 的两项阻断均已关闭：

- P1-1：`useHomeCategoryEntries` 新增保留式刷新入口 `refreshPreservingSnapshot()`，与首次加载 `load()` 语义清楚区分。已有成功快照后，广播刷新在请求期间不清空旧 entries；categoryList 的 ok:false / reject / 无效结构均保留旧快照并置 `refreshFailed=true`（非阻断刷新失败）；下一次成功刷新原子替换快照并清除失败状态。generation 与卸载门禁与 `load()` 一致。
- P1-2：`CategoryDeleteConfirmDialog` 的 `memberCount` 改为 `number | null`；`null` 显示独立四语言未知文案（`categories.delete.bodyUnknown`），绝不插入 0；真实 0 仍显示 0；正数显示真实数量。`CategoryCenterView` 直接传 `countOf(categoryId)`（number|null），不再用 `?? 0` 猜成 0。

未实现：收藏馆卡片行、更多菜单、范围切换、分类搜索、父级选择、分类树、面包屑、右栏分类详情、移动父级、拖拽排序重构、promotedChildren 删除提示。

---

## 2. P1-1 关闭：首页广播重载失败保留旧分类入口

### 2.1 现状问题复现

`HomeView.vue` 的广播 handler 防抖后直接调 `categoryEntries.load()`；`load()` 在请求开始时 `entries.value = []`、`status='loading'`；categoryList ok:false / 抛错 / 无效结构后 `commitError()` 再次清空 entries。因此已有成功入口时，广播刷新会先让入口消失，失败后入口持续消失并进入 error。

### 2.2 修复方案

在 `useHomeCategoryEntries.ts` 中新增两个语义上互斥、类型上区分的入口，并共享同一套纯投影构建与代次/卸载门禁：

- `load()`：首次加载 / 显式错误重试语义——请求开始 `entries=[]`、`status='loading'`；首次 categoryList 失败 → `status='error'` + `entries=[]`（可重试，绝不伪装为空分类）。
- `refreshPreservingSnapshot()`：已有成功快照后的广播刷新语义——请求期间不触碰 `entries/status`（旧入口始终可见，不置 loading、不清空）；categoryList 成功后才原子替换；失败保留旧快照并置 `refreshFailed=true`。

### 2.3 首次加载与保留式刷新的状态区别

| 维度 | load()（首次/重试） | refreshPreservingSnapshot()（广播刷新） |
|---|---|---|
| 请求开始 | entries=[]、status='loading'、loading=true | 不触碰 entries/status/loading（旧入口保留显示） |
| categoryList 成功 | 原子替换、status=ready/empty、counts 派生 | 原子替换、status=ready/empty、清除 refreshFailed |
| categoryList ok:false | status='error'、entries=[]、errorCode 设置 | 已有快照：entries/status 保留、refreshFailed=true、errorCode 不变；无快照：走首次加载失败（error+[]） |
| categoryList reject | 同上（error+[]） | 同上（保留快照 / 首次失败） |
| categoryList 无效结构 | 同上（error+[]） | 同上（保留快照 / 首次失败） |
| counts 失败 | entries 由成功列表重建，countsUnknown=true（占位非 0） | 同上（countsUnknown=true，占位非 0） |
| generation 门禁 | 沿用 | 沿用（gen 递增 + isCurrent 校验） |
| 卸载门禁 | 沿用（disposed） | 沿用（disposed） |

### 2.4 categoryList 三类失败如何保留旧快照

在 `refreshPreservingSnapshot()` 中，先捕获 `const preserve = hasSnapshot()`（status 为 ready 或 empty），再 await 并做：

- `listResult === null`（Promise reject 被 IIFE 吞为 null）→ preserve ? 保留快照+refreshFailed=true : commitError。
- `listResult.ok !== true`（ok:false）→ 同上。
- `!Array.isArray(categories)`（data.categories 非数组/无效结构）→ 同上。

保留快照分支不触碰 `entries` / `status` / `countsUnknown` / `errorCode`（旧 entries 的名称、顺序、路由身份、已有权威计数全部原封不动），只置 `refreshFailed=true` 与 `loading=false`。下一次成功刷新走 `commitSuccess`（`refreshFailed=false`、entries 原子替换、status/counts 派生）。

### 2.5 generation 与卸载门禁

- `refreshPreservingSnapshot()` 与 `load()` 都在开头 `const gen = ++generation`，每次 await 之后 `if (!isCurrent(gen)) return`（gen === generation && !disposed）。
- 旧请求晚到（已被新代次覆盖）→ isCurrent 为 false → 零写入。
- 卸载后 → disposed=true → isCurrent 为 false → 晚到结果零写入（旧快照保留在被 dispose 时的状态）。
- 广播仍由 HomeView 保持 300ms 防抖；连续广播合并为一次刷新（防抖 timer 重置）；监听器卸载时精确注销 + alive 门禁；挂载只注册一次（不重复订阅）。这些为批 2 已通过部分，本轮未改动，仅把 handler 内的 `categoryEntries.load()` 换成 `categoryEntries.refreshPreservingSnapshot()`。

---

## 3. P1-2 关闭：删除确认不得把未知成员数显示为 0

### 3.1 修复

- `CategoryDeleteConfirmDialog.vue`：`memberCount` prop 从 `Number` 改为 `{ type: Number as PropType<number | null>, default: null }`。
- 模板正文：`memberCount === null` → 显示 `categories.delete.bodyUnknown`（独立四语言未知文案），否则显示 `categories.delete.body`（真实数量）。
- `CategoryCenterView.vue`：`:member-count="deleteDialog.category ? countOf(deleteDialog.category.id) : null"`——直接传 `countOf` 的 number|null，删除 `?? 0` 猜测。

### 3.2 unknown / 0 / 正数的区别

| memberCount | UI 正文 | 语义 |
|---|---|---|
| null | `categories.delete.bodyUnknown`（未知文案/占位） | 不确定数量；不得显示/插入 0；不得声称「将解除 0 条关系」 |
| 0 | `categories.delete.body`，显示「将解除 0 条分类关系」 | 真实权威 0 |
| >0 | `categories.delete.body`，显示真实数字 | 真实权威数量 |

删除成功后的 `removedMembers` 权威回执语义不变（成功 toast 使用 categoryDelete 返回的真实回执）。

### 3.3 四语言文案

`categories.delete.bodyUnknown` 四语言（与既有 `categories.delete.body` 同键树）：

- zh-CN：`确定删除分类「{name}」吗？分类关系数量暂不可用。删除只会解除分类关系，不会删除任何资源记录或磁盘上的文件。`
- zh-TW：`確定刪除分類「{name}」嗎？分類關係數量暫不可用。刪除只會解除分類關係，不會刪除任何資源記錄或磁碟上的檔案。`
- en：`Delete category “{name}”? The membership count is currently unavailable. Deleting only removes membership relations and does not delete any resource records or files on disk.`
- ja：`カテゴリ「{name}」を削除しますか？カテゴリ関係の件数は現在取得できません。削除ではカテゴリ関係のみを解除し、リソース記録やディスク上のファイルは削除しません。`

四语言键树一致性由 `category-i18n-contract.spec.ts` 锁定（通过）。

---

## 4. 修改文件（窄范围白名单内）

- `src/composables/useHomeCategoryEntries.ts`（修改）：新增 `refreshFailed`、`refreshPreservingSnapshot`、`buildProjection`、`hasSnapshot`、`commitSuccess`；`load()` 复用共享成功/错误提交并清除 `refreshFailed`；接口新增两个字段。
- `src/pages/HomeView.vue`（修改）：广播 handler 内 `categoryEntries.load()` → `categoryEntries.refreshPreservingSnapshot()`（仅此一处）。
- `src/components/category/CategoryDeleteConfirmDialog.vue`（修改）：`memberCount` 类型 `number | null` + `bodyUnknown` 分支。
- `src/pages/CategoryCenterView.vue`（修改）：删除确认 `:member-count` 传 `countOf` 直接值。
- 四语言 `categories.json`（修改）：`categories.delete.bodyUnknown` 每语言新增。
- 测试：
  - `src/tests/round23-home-category-entries.spec.ts`（扩展）：新增 `refreshPreservingSnapshot` 8 例。
  - `src/tests/category-delete-confirm.spec.ts`（扩展）：新增 unknown/0/正数 3 例。
  - `src/tests/category-center-view.spec.ts`（扩展）：`makeApi` 增加可选 counts 覆盖参数 + 新增未知计数删除确认 1 例；既有测试零改动。
  - `src/tests/round23-category-center-workspace.spec.ts`（扩展）：新增首页广播 categoryList 失败保留旧入口 1 例。
- 文档：本报告 + `deepseek-tasks/CURRENT-STATE.md`（最小同步）。

未修改（冻结区与已通过主体）：`useCategories.ts`（批 2 已通过状态机与计数纪律，本轮零改动）、`CategoryCenterWorkspace.vue`、`CategoryEditDialog.vue`、`CategoryPickerDialog.vue`、`CategoryResourceView.vue`、`useCategoryRegistryOverlay.ts`、`GenericResourceView.vue`、`App.vue`、Electron/preload/IPC/数据库/repository/迁移、package.json/lockfile/tsconfig/Vite/Vitest、src/fun-ui、主题视觉资产、桌宠冻结区。未实现 promotedChildren 提示或重构确认交互。

---

## 5. 新增测试与真实断言（行为测试，非纯字符串扫描）

### 5.1 round23-home-category-entries.spec.ts（+8，共 38）

1. 首次 categoryList ok:false → status=error、entries=[]、refreshFailed=false（首次失败不伪装为空分类）。
2. 已有成功快照后，广播刷新 categoryList ok:false → status 仍 ready、旧 entries 保留（id=['games']）、entry.count 保留 3（不被清空/猜 0）、refreshFailed=true、errorCode=''。
3. 已有成功快照后，广播刷新 categoryList reject → 旧 entries 保留 + refreshFailed=true。
4. 已有成功快照后，广播刷新返回无效 categories（data.categories='not-array'）→ 旧 entries 保留 + refreshFailed=true。
5. 刷新请求进行期间旧 entries 仍可见（deferred categoryList 挂起时 status=ready、entries=['games'] 不清空）。
6. 失败后下一次成功刷新原子替换快照并清除刷新失败状态（refreshFailed true→false、entries=['games']→['games','novels']、count 5）。
7. 旧请求晚到不覆盖新成功结果（generation 门禁：晚到结果 A 不覆盖新结果 B）。
8. 卸载后晚到刷新结果不写回（dispose 后 resolve，entries 保留被 dispose 时快照、refreshFailed=false）。

### 5.2 category-delete-confirm.spec.ts（+3，共 11）

9. memberCount=null → 显示未知文案（含「暂不可用」）、不含「将解除 0 条」/「0 条」；确认按钮仍要求知情勾选。
10. memberCount=0 → 显示「0 条」、不含「暂不可用」。
11. memberCount=9 → 显示真实「将解除 9 条分类关系」、不含「暂不可用」。

### 5.3 category-center-view.spec.ts（+1）+ makeApi 兼容扩展

12. 未知计数分类打开删除确认 → memberCount 传 null（删除正文含「暂不可用」、不含「将解除 0 条」）。`makeApi` 增加第二可选参数 `counts`（默认与批 2 相同），仅新增调用用到，既有调用零改动；删除成功 `removedMembers` toast 语义不变。

### 5.4 round23-category-center-workspace.spec.ts（+1，共 23）

13. 首页广播刷新 categoryList ok:false 仍保留旧分类入口（P1-1 修复，HomeView 集成层）。

上述断言全部为行为断言（真实驱动 composable / 组件 / mock electronAPI），未使用只扫描源码字符串的弱断言。

---

## 6. 验证结果（真实执行）

- `npx tsc --noEmit --pretty false`：exit 0，0 diagnostics。
- 本轮新增与受影响定向（7 文件：round23-home-category-entries / category-delete-confirm / category-center-view / round23-category-center-workspace / category-i18n-contract / category-counts / r5-navigation）：**121 passed / 0 failed**。
- 原批 2 的 8 文件定向（round4b-header-ownership / round5b-component-behavior / category-center-view / round23-category-center-workspace / category-counts / r5-navigation / round23-home-category-entries / category-i18n-contract）：**134 passed / 0 failed**。
- `npm run test:run` 标准全量：**291 files / 5901 passed / 4 skipped / 0 failed**（较批 2 后 5888 passed 增加 13 例新增测试）。
- `npm run build`：exit 0，**992 modules transformed，built in 8.47s**。
- `node scripts/check-ui-emoji.js`：exit 0（正式 UI 无 Emoji/符号图标）。
- `git diff --check`：干净（曾检出 useHomeCategoryEntries.ts 尾部多余空行，已修复为单换行 EOF）。
- node --check：**不适用**——本轮修改/新增文件均为 `.vue` / `.ts` / locale `.json`，无 `.js` 文件需语法检查。
- 无 `any` / `as any` / `as unknown` / `unknown as X` / 双重断言 / `@ts-ignore` / `@ts-nocheck` 新增；未改 tsconfig / Vite / Vitest 配置 / timeout / 性能预算；未删除或弱化既有测试（仅新增与窄范围扩展）。

---

## 7. 数据库、Backups、Git、pet-data、fun-ui、桌宠及临时产物核对

- 真实数据库 `SaveData/database.db` 三项指纹与基线一致：SHA-256 `A332B1769F392C0C1E7D83454EFC627053E3592FC4DA7BCB05131DF94AE90D2F`；`446464` bytes；UTC `2026-08-23T08:43:58.4133014Z`。未打开真实库。
- 主 Backups：**670 files / 65863680 bytes**（一致）。
- `pet-data.json`：不存在（Test-Path False）。
- Git：HEAD `47657a281ab6e96c7e8993f60b8290533cb0e17b`（与验收前一致，未变）；`origin.pushurl=DISABLED`、`push.default=nothing` 保持；仅白名单内改动与 `src/fun-ui`（脏子模块，原样保留）。
- `src/fun-ui`：既有脏状态原样保留。
- 桌宠冻结区（src/components/pet/**、src/composables/pet/**、electron/window/pet-window.js、electron/preload/pet-preload.js、shared/pet-layout.json、src/config/petActivity.ts、src/tests/**/pet*.spec.*）：零改动。
- 临时/调试产物：`grm-test-*` 0、`grm-smoke-*` 0、`grm-cdp-*` 无；无调试探针残留。
- 未安装依赖；未触发 `npm install` / `npm ci`；未 reset/checkout/restore/clean/stash；未覆盖用户既有修改。

---

## 8. 未进入后续功能证明

未进入：收藏馆卡片行重构与权限更多菜单同批落地（批 3）、范围切换（批 4）、分类搜索/父路径（批 4）、新建/编辑父级选择与应用内确认（批 5）、中央我的分类树化与面包屑（批 6）、右栏分类详情/子分类区/代表资源（批 7）、移动父级/拖拽排序会话（批 8）、promotedChildren 删除提示/三投影一致性（批 9）、整体真实验收（批 10）。也未进入 Round 23D 资源页、23E 搜索收藏、第 24 阶段主题精修、桌宠。

`CategoryDeleteConfirmDialog.vue` 本轮仅修改 `memberCount` 的 unknown 表达（未加 promotedChildren 提示、未改确认流程、未重构对话框）；`useHomeCategoryEntries.ts` 本轮仅新增保留式刷新语义（未加入层级 root-only 过滤，那属后续批次）；`useCategories.ts` 本轮零改动。

---

## 9. 交付物

- 新增 `deepseek-tasks/results/23-home-category-refresh-preservation-delete-unknown-count-rework-report.md`（本文件）。
- 同步 `deepseek-tasks/CURRENT-STATE.md`。
- `deepseek-tasks/MASTER-PLAN.md` 未修改（阶段结构/产品决策无变化）。

---

## 10. 安全与 Git 声明

本阶段**未 commit、未 push、未 publish、未创建 PR、未修改任何 remote**。未执行任何 Git 写操作。正式 UI 无 Emoji/符号图标；无 window.confirm 新增。完成后停止，等待 Codex 独立重新验收。

