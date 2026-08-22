# 第 17 阶段 Round 3 实施报告：统一搜索跨进程与真实 UI 集成

- **依据**：`17-design-report.md` (v4) + 本任务书（Round 3 补缺）
- **日期**：2026-08-03
- **状态**：跨进程链路（IPC/preload/类型/UI）全部接线完成，等待 Codex 重新验收
- **基线**：HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；pushurl `DISABLED`；push.default `nothing`

---

## 一、真实修改文件清单

### 新增（生产/类型，8 个）

| 文件 | 职责 |
|------|------|
| `electron/ipc/search-handlers.js` | `search-query` / `search-tag-reconcile` 两个 IPC handler（senderFrame 校验、reconcile 互斥、脱敏、fail-closed、可测试注册） |
| `src/types/search.ts` | SearchQuery/Result/Hit×3/Facet/Sort/Availability/Cursor/TagMode/Reconcile 全契约类型（与 global-search-service 返回逐字段一致） |
| `src/utils/searchQueryRoute.ts` | URL ⇄ 搜索条件唯一事实来源（tags/tagMode/excludeTags/keyword/categoryIds/resourceTypes/favorite/availability/sort/日期；string/string[]；非法参数安全忽略标记） |
| `src/composables/useGlobalSearch.ts` | 渲染端搜索 composable（requestSeq 丢弃晚到、卸载忽略、cursor loadMore、INVALID_CURSOR 重置、BUSY 状态、不碰 sqliteGetPageData） |
| `src/components/SearchConditionBar.vue` | 渐进条件条（多 Tag 默认 AND / OR / 排除 / 逐项移除 / 清除全部 / 键盘可访问按钮） |
| `src/components/SearchFacetPanel.vue` | Facet 面板（动态数量、点击继续叠加、button 可访问性） |
| `src/utils/searchResultActions.ts` | 结果动作：资源深链 / openResourceHit（executeActionHandler→executeGuardedResourceAction）/ showInFolder（executeResourceFolderAction→守卫）/ 文件夹定位（openFolderWindow）/ 媒体组详情（mediaGroupGet） |

### 修改（生产，10 个）

| 文件 | 内容 |
|------|------|
| `electron/main.js` | require + `searchHandlers.registerSearchIpcHandlers(ipcMain)`（在媒体组 handler 注册之后，不破坏既有 IPC） |
| `electron/preload.js` | +`searchQuery` / `searchTagReconcile`（通道 `search-query` / `search-tag-reconcile`） |
| `public/preload.js` | 同上（逐字一致） |
| `src/global.d.ts` | +`./types/search` 类型导入 + 两个真实 API 声明（不依赖 `[key:string]:any` 掩盖） |
| `src/utils/tagQueryRoute.ts` | 改为委托 `searchQueryRoute`（buildTagSearchLocation/parseTagQuery/removeTagQueryFields 签名不变，旧契约 10 测试全绿） |
| `src/pages/SearchView.vue` | 彻底移除前端遍历搜索，重写为 useGlobalSearch + 条件条 + Facet + 三态结果 + loadMore + 错误/修复索引 + 结果动作接线 |
| `src/pages/CategoryCenterView.vue` | 分类卡片新增「在搜索中查看」→ SearchView 携带 categoryIds（系统/自定义均可） |
| `src/pages/CategoryResourceView.vue` | 工具栏新增「在搜索中查看」→ categoryIds；Tag 点击经 tagQueryRoute 委托自动生效 |
| `src/locales/{zh-CN,zh-TW,en,ja}/search.json` | 新增 conditionBar/facet/kinds/status/busy/errors/actions/mediaGroup/availability 全部四语言文案 |
| `src/locales/{zh-CN,zh-TW,en,ja}/categories.json` | +`card.searchIn` 键（四语言） |

### 新增测试（5 个文件）+ 修改测试（4 个文件）

| 文件 | 用例数 |
|------|--------|
| `src/tests/search-ipc.spec.ts`（新） | 17 |
| `src/tests/use-global-search.spec.ts`（新） | 14 |
| `src/tests/search-query-route.spec.ts`（新） | 22 |
| `src/tests/search-view-integration.spec.ts`（新） | 16 |
| `src/tests/category-search-entry.spec.ts`（新） | 6 |
| `src/tests/search-view-tag-placeholder.spec.ts`（改写：占位→真搜索） | 8（原 5） |
| `src/tests/preload-contract.spec.ts`（扩展） | 45（原 42，+3） |
| `src/tests/media-group-ui-integration.spec.ts`（适配新 SearchView API） | 29（原 29） |
| `src/tests/tag-index-write-path.spec.ts`（TW-14 注入修复） | 16（原 16） |

**本轮新增用例：86 项；净增（扣除占位改写）：81 项。**

---

## 二、IPC / preload / types / UI 完整调用链

```
SearchView.vue ──条件──▶ useGlobalSearch ──window.electronAPI.searchQuery──▶
  preload.js/public/preload.js ──ipcRenderer.invoke('search-query')──▶
    electron/ipc/search-handlers.js
      ├─ validateSenderFrame(event) → UNAUTHORIZED
      ├─ reconcileRunning → DATABASE_BUSY（快速失败）
      ├─ createGlobalSearchService({ acquireDb: openDb, availabilityResolver })   ← 复用现有服务
      │    └─ availabilityResolver = createAvailabilityResolver({ listVolumes: listStorageVolumes })  ← 复用现有实现，不复制
      └─ mapPublicError → INVALID_INPUT / INVALID_CURSOR / DATABASE_BUSY / DATABASE_ERROR（脱敏）

SearchView「修复索引」──▶ window.electronAPI.searchTagReconcile ──invoke('search-tag-reconcile')──▶
  search-handlers
    ├─ validateSenderFrame + sourceOpId（UUID v4）
    ├─ reconcileRunning → RECONCILE_BUSY（互斥）
    ├─ tag-index-repository.createTagIndexRepository({ acquireDb: openDb }).rebuildAll(revision)   ← 复用现有 Repository
    └─ finally 释放互斥
```

- **结果动作守卫链路**：资源「打开」→ `searchResultActions.openResourceHit` → PRODUCTION_RESOURCE_CLASS_MAP 构造真实实例 → `executeActionHandler`（既有 ResourceActionHandlers 注册表）→ `executeGuardedResourceAction`（含 InsertDriveDialogCoordinator）；「显示所在文件夹」→ `executeResourceFolderAction` → `executeGuardedResourceAction` + `openFileFolder`。`resolvedPath` 仅用于本次调用，绝不写回数据库或模型。
- **文件夹定位**：`openFolderWindow({folderId})`（folder-window.js 既有主进程守卫入口，不直接 shell.openPath）。
- **媒体组详情**：`mediaGroupGet({groupId})` → 既有 `MediaGroupDetailPanel`；失败回退 `{name: pageId, query:{groupId}}`。组成员由服务端折叠为单条，前端不重复展示、不执行未守卫成员动作。

---

## 三、删除/停用的旧前端遍历逻辑（SearchView.vue）

| 旧逻辑 | 状态 |
|--------|------|
| `performSearch()` 中 `sqliteGetPageData` 7 pageId 并行拉取 + 前端 `matchesQuery` 遍历 | **已删除**（无任何 sqliteGetPageData 调用，测试断言锁定） |
| `foldMediaGroups()` 中 `mediaGroupList` 分页拉全量组 + `buildGroupIndex`/`foldSearchResults` 前端折叠 | **已删除**（无任何 mediaGroupList 调用，测试断言锁定） |
| `handleResultClick` 仅跳大类页面（无深链） | 替换为 reference 深链（resourceId/resourceType/pageId） |
| Phase 14 占位 `tagQueryTags` 无过滤 | 替换为真实 search-query 过滤 |
| 旧的 `toggleExpand` 组内展开 | 服务端折叠 + matchedMembers 内联展示取代 |

---

## 四、测试真实结果

### 定向测试（22 文件 / 314 用例）

```
search-ipc / use-global-search / search-query-route / search-view-tag-placeholder /
search-view-integration / category-search-entry / preload-contract /
global-search-service / global-search-facet / global-search-category-media-group /
global-search-contract-complete / global-search-public-pipeline /
global-search-availability / global-search-db-safety / tag-index-write-path /
tag-query-route / category-center-view / category-route-utils /
media-group-search-contract / resource-route-reference / storage-ipc-binding /
resource-folder-tree-delete

Test Files  22 passed (22)
     Tests  314 passed (314)
```

### 全量测试（最终两轮全绿）

```
Test Files  118 passed (118)      ← 基线 113
     Tests  2410 passed | 1 skipped (2411)   ← 基线 2330 passed | 1 skipped
```

0 failed。**全量测试按任务要求实际运行 3 次**（首轮暴露 media-group-ui-integration 3 个旧方法测试 → 适配新 API 后两次全绿）。

### 回归要求逐项确认

- `global-search-*.spec.ts`（7 个）✅ 全部通过
- `tag-index-*.spec.ts`（tag-index-write-path 含 TW-14 修复）✅
- `category-*.spec.ts`（含 category-center-view、category-search-entry、category-route-utils）✅
- `media-group-*.spec.ts`（media-group-search-contract、media-group-ui-integration）✅
- `storage-guard*.spec.ts`（storage-ipc-binding）✅
- `resource-route-reference.spec.ts` ✅
- `preload-contract.spec.ts` ✅

---

## 五、Build / TypeScript / node --check / git

```
npm run build                → ✓ built in 4.41s
npx tsc --noEmit --pretty false → 35 项诊断（与历史基线完全一致）
                               历史：全部位于 src/composables/* 与 src/utils/NotificationService.ts（22 个既有文件）
                               本轮新增：0（新增/修改文件均无 tsc 错误）
node --check electron/ipc/search-handlers.js          → OK
node --check electron/services/global-search-service.js → OK
node --check electron/main.js                          → OK
node --check electron/preload.js                       → OK
node --check public/preload.js                         → OK
git diff --check                                       → exit 0（仅既存 CRLF/LF warning）
```

---

## 六、Git 安全状态与真实数据库指纹

| 项 | 期望 | 实测 |
|---|---|---|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` | 一致 ✅ |
| `git config --get remote.origin.pushurl` | `DISABLED` | 一致 ✅ |
| `git config --get push.default` | `nothing` | 一致 ✅ |
| 工作树 | 保留第 1-17 阶段全部未提交修改 | 完整保留，未覆盖未删除 ✅ |
| 真实 `SaveData/database.db` SHA-256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | 一致 ✅ |
| Size | 200704 bytes | 一致 ✅ |
| LastWriteTimeUtc | 2026-07-27T09:25:41.1778380Z | 一致 ✅ |

---

## 七、安全声明

- [x] **未 commit、未 push、未 publish、未创建 PR**（pushurl 保持 `DISABLED`，push.default 保持 `nothing`）
- [x] **未访问或修改真实 SaveData**——所有测试仅用 `:memory:` 或独立临时目录数据库；search-handlers `openDb()` 带 `TEST_DB_NOT_CONFIGURED` fail-closed 守卫（SI-16 测试断言 `getDatabasePath` 从未被调用）
- [x] 未安装/删除/升级依赖，未修改 package.json / package-lock.json
- [x] 未 reset / checkout / restore / stash / clean；未创建分支/工作树
- [x] 未创建第二套搜索引擎——IPC 仅调用既有 `createGlobalSearchService` / `createAvailabilityResolver` / `listStorageVolumes` / tag-index-repository `rebuildAll`
- [x] reconcile 互斥（DATABASE_BUSY / RECONCILE_BUSY）经真实 handler 断言；未知异常统一脱敏（SI-14 断言不泄漏 SQL/路径/堆栈）
- [x] 用户输入不进入 SQL 表名/身份（服务层白名单派生，handler 仅做形状校验）
- [x] 未启动自动更新、发布或网络上传流程；**未开始第 18 阶段推荐引擎**——等待 Codex 重新验收

（完）
