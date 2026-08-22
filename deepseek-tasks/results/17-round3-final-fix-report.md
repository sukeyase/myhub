# 第 17 阶段 Round 3 修复报告（最终整改）

- **依据**：Round 3 修复任务书（8 项修复）
- **日期**：2026-08-03
- **状态**：8 项修复全部完成，等待 Codex 验收
- **基线**：HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；pushurl `DISABLED`；push.default `nothing`

---

## 一、八项修复逐项说明

### 1. 搜索结果真实打开必须经过存储守卫 ✅

**修复**（`src/pages/SearchView.vue` + 测试）：
- 语义拆分：结果**主体点击 / 键盘 Enter** = 「查看详情」→ `openResource()` 深链（reference 契约，仅 router.push）；动作区**「打开」按钮** = `launchResource()` → `openResourceHit()` → `executeActionHandler()` → `executeGuardedResourceAction()`（含 InsertDriveDialogCoordinator），**不在页面直接调用 shell**。
- `showInFolder` 继续经 `executeResourceFolderAction` → `executeGuardedResourceAction` + `openFileFolder`。
- **SV-17 真实集成测试**（挂载真实 SearchView + mock electronAPI）：点击结果主体不触发守卫；点击「打开」按钮断言 `resolveResourcePath`（守卫链必经 IPC）被调用、守卫通过后 `launchGame` 被执行。非仅工具函数测试。

### 2. 补齐排除 Tag 的用户入口 ✅

**修复**（`src/components/SearchFacetPanel.vue` + `useGlobalSearch.ts` + `SearchView.vue`）：
- FacetPanel 每个 tag 三枚明确按钮：**AND/包含、OR/任一、排除**（原生 button + aria-label，键盘可访问），事件 `facet-include` / `facet-any` / `facet-exclude`。
- SearchView 三个事件 → `search.applyFacetAction(facet, action)`；exclude 动作 → `toggleExcludeTag`（含 canonical 冲突拒绝）。
- **SV-03b 测试**：点击排除按钮 → `excludeTags` 请求 + 条件条排除 chip + URL 携带 `excludeTags`（刷新后恢复契约，TV-04 重挂载恢复亦覆盖）。**禁止只靠手写 URL**——入口在 UI 三按钮。
- UC-12c / FP-04 补充 composable 与组件级测试。

### 3. 正确显示 Facet 计数 ✅

**修复**（`SearchFacetPanel.vue`）：
- 三动作按钮分别显示：AND 动作 → `includeCount`；OR 动作 → `anyCount`；排除动作 → `excludeCount`（`data-facet-count` 属性 + 文本）。
- **SV-03c 组件级集成测试**：断言三个 `data-facet-count` 分别为 4/7/6 且互不相同，非只断言文本存在；FP-01 组件测试同样断言精确数值。

### 4. 修复 URL 契约（tagMode） ✅

**修复**（`src/utils/searchQueryRoute.ts`）：
- `tagMode=all` 与 `tagMode=any` 均合法；显式 `tagMode=all` **不再进入 invalidKeys**；仅非法值（如 `weird`）回退 `all` 并报告。
- **R-14b 测试**：parse/serialize/round-trip（显式 all 不写 tagMode 参数、解析回 all）。

### 5. 统一 Tag 规范化与冲突消解 ✅

**修复**（新增 `src/utils/tagCanonical.ts` + `searchQueryRoute.ts` + `useGlobalSearch.ts`）：
- 前端建立**无 Node 依赖的 TS 规范化管线**（NFC/trim/C0-C1 拒绝/100cp/空白折叠/全角→半角 ASCII/ASCII 小写），与后端 `electron/utils/tag-normalization.js` 逐字一致。
- 选择理由（不直接 import electron CJS）：tsconfig `include` 仅 `src/**` 且未开 allowJs——导入无类型声明的 electron JS 会新增 tsc 错误；生产 vite build 对源码外 CJS 存在 interop 风险。
- **防漂移**：`tag-canonical-consistency.spec.ts`（TC-01~04）用同一批夹具（大小写 RPG/rpg、全角ＲＰＧ/ｒｐｇ、NFC、空白、控制字符、超长、emoji、非字符串、混合数组）同时喂前后端，断言输出完全一致。
- 冲突消解全面 canonical 化：`cleanTags` 去重按 canonical（RPG/rpg/ＲＰＧ 只保留首个 display）；`buildSearchLocation` 的 include/exclude 冲突剔除按 canonical；`toggleTag`/`toggleExcludeTag`/`applyFacetAction` 均按 canonical 判断（UC-13b、R-23 测试覆盖大小写与 Unicode 兼容）。

### 6. 恢复空条件搜索契约 ✅

**修复**（`src/composables/useGlobalSearch.ts` + `SearchView.vue`）：
- 删除空查询短路：空条件 = 全集 U，仍调用 `searchQuery` 返回第一页；`clearAll` 后同样请求全集；`SearchView.mounted` 无 URL 条件时 `refresh()` 请求全集第一页。
- `toQuery` 空数组不发送（`includeTags`/`anyTags` 空数组 → undefined），请求体干净。
- **分页契约不变**：pageSize 50 + cursor，绝不一次加载全部（UC-04 测试断言 total=100 时 hasMore + cursor 续页）。
- 更新旧锁定行为测试：UC-04、SV-01、TV-07（由"不发起请求"改为"请求全集第一页"）。

### 7. 修正索引协调 UI ✅

**修复**（`SearchView.vue`）：
- `DATABASE_BUSY` / `RECONCILE_BUSY` 错误区**只显示「稍后重试」重试按钮**——不再显示会再次启动协调的「修复索引」按钮（SV-14 断言错误区无 btn-primary、无修复按钮、不触发 reconcile）。
- 手工索引协调作为**独立维护动作**保留在页头（`search-maintain-btn`）：运行中按钮禁用（`:disabled` + `reconciling` 状态）防止重复调用；完成后 toast + `refresh()` 重查第一页（SV-14b：运行中重复点击只调用一次 reconcile）。

### 8. 收紧 search-tag-reconcile IPC ✅

**修复**（`electron/ipc/search-handlers.js` + `src/types/search.ts`）：
- **revision 一律由主进程生成**（`rebuild-${crypto.randomUUID()}`）；renderer 传入的任意值（含超长/控制字符/非字符串）被忽略，**不允许 renderer 指定持久化 revision**。
- 删除 `SearchTagReconcileInput.revision` 类型字段（preload 契约仅剩 sourceOpId）。
- **SI-10 / SI-10b 测试**：renderer 指定 revision 被忽略且返回主进程生成值；恶意 revision（5000 字符 + 控制字符 + 路径穿越串）不产生 INVALID_INPUT、不泄漏、不影响结果。sourceOpId UUID v4 校验保持（SI-04）。

---

## 二、真实修改文件清单

| 文件 | 类型 | 内容 |
|------|------|------|
| `src/utils/tagCanonical.ts` | 新增 | 前端共享 Tag 规范化管线（与后端逐字一致，防漂移由一致性测试锁定） |
| `src/utils/searchQueryRoute.ts` | 修改 | sanitizeTag 委托 tagCanonical；cleanTags/build 冲突消解 canonical 化；tagMode=all 合法 |
| `src/composables/useGlobalSearch.ts` | 修改 | 删除空查询短路（全集 U）；toQuery 空数组省略；toggleTag/ExcludeTag/applyFacetAction canonical 化；新增 refresh() |
| `src/components/SearchFacetPanel.vue` | 修改 | 三动作按钮 + 三计数（include/any/exclude）分离渲染 |
| `src/pages/SearchView.vue` | 修改 | 详情/打开语义拆分（launchResource 守卫链）；facet 三事件；busy 错误区只留重试；独立维护按钮 + reconciling 禁用；mounted 空条件请求全集 |
| `electron/ipc/search-handlers.js` | 修改 | reconcile revision 主进程生成，renderer 输入忽略 |
| `src/types/search.ts` | 修改 | 删除 SearchTagReconcileInput.revision |
| `src/locales/{zh-CN,zh-TW,en,ja}/search.json` | 修改 | +facet.includeLabel/anyLabel/excludeLabel/includeHint/anyHint/excludeHint、busy.repairRunning |
| `src/tests/use-global-search.spec.ts` | 修改 | UC-04 全集契约；UC-12/12b/12c 三动作；UC-13b canonical 冲突 |
| `src/tests/search-query-route.spec.ts` | 修改 | R-14b tagMode=all；R-23 canonical 冲突去重 |
| `src/tests/search-ipc.spec.ts` | 修改 | SI-10 revision 主进程生成；SI-10b 恶意输入 |
| `src/tests/search-view-integration.spec.ts` | 修改 | SV-01 全集；SV-02 调用序；SV-03/03b/03c 三动作与计数；SV-14/14b 忙状态与维护；SV-17 守卫链 |
| `src/tests/search-view-tag-placeholder.spec.ts` | 修改 | TV-07 全集契约 |
| `src/tests/tag-canonical-consistency.spec.ts` | 新增 | 前后端规范化一致性（4 用例） |
| `src/tests/search-facet-panel.spec.ts` | 新增 | 三动作/三计数/事件/可访问性（6 用例） |

---

## 三、测试真实结果

### 定向测试（25 文件 / 363 用例）

```
search-ipc(18) use-global-search(18) search-query-route(24) search-view-tag-placeholder(8)
search-view-integration(20) category-search-entry(6) search-facet-panel(6)
tag-canonical-consistency(4) preload-contract(45) global-search-*(7 文件)
tag-index-write-path(16) tag-query-route(10) category-center-view category-route-utils
media-group-search-contract media-group-ui-integration resource-route-reference
storage-ipc-binding resource-folder-tree-delete

Test Files  25 passed (25)
     Tests  363 passed (363)
```

### 全量测试（任务要求 npm run test:run，实际运行 5 次）

| 次数 | 结果 |
|------|------|
| 第 1 次 | 1 failed（偶发，非本阶段文件；未复现） |
| 第 2 次 | **120 files / 2430 passed / 1 skipped / 0 failed** |
| 第 3 次 | **120 files / 2430 passed / 1 skipped / 0 failed** |
| 第 4 次 | **120 files / 2430 passed / 1 skipped / 0 failed** |

（修复前基线 118 files / 2410 passed；本轮 +2 文件、+20 用例，0 failed 连续 3 次确认。）

---

## 四、Build / TypeScript / node --check / git

```
npm run build                → ✓ built in 4.84s
npx tsc --noEmit --pretty false → 35 项诊断（与历史基线一致）
                               历史：全部位于 src/composables/* 与 src/utils/NotificationService.ts
                               本轮新增：0（新增/修改文件均无 tsc 错误）
node --check electron/ipc/search-handlers.js           → OK
node --check electron/services/global-search-service.js → OK
node --check electron/main.js                           → OK
node --check electron/preload.js                        → OK
node --check public/preload.js                          → OK
git diff --check                                       → exit 0（仅既存 LF/CRLF warning）
```

---

## 五、Git 安全状态与真实数据库指纹

| 项 | 期望 | 实测 |
|---|---|---|
| HEAD | `4643cb00e9717c13cdae53de51c5aa62c31c86a2` | 一致 ✅ |
| `git config --get remote.origin.pushurl` | `DISABLED` | 一致 ✅ |
| `git config --get push.default` | `nothing` | 一致 ✅ |
| 工作树 | 保留全部未提交修改 | 完整保留 ✅ |
| 真实 `SaveData/database.db` SHA-256 | `7E0D918075DA9FE3ED405A65E15CECFB7DD0AC16D4A29BD9FABF479FF797DAAA` | 一致 ✅ |
| Size | 200704 bytes | 一致 ✅ |
| LastWriteTimeUtc | 2026-07-27T09:25:41.1778380Z | 一致 ✅ |

---

## 六、安全声明

- [x] **未 commit、未 push、未 publish、未创建 PR**（pushurl 保持 `DISABLED`，push.default 保持 `nothing`）
- [x] **未访问或修改真实 SaveData**——全部测试仅用 `:memory:` / 临时目录；search-handlers `openDb()` fail-closed 守卫（SI-16 断言 `getDatabasePath` 从未被调用）
- [x] 未安装/删除/升级依赖；未修改 package.json / package-lock.json
- [x] 未 reset / checkout / restore / stash / clean；未创建分支/工作树
- [x] 搜索打开动作全部经 `executeGuardedResourceAction` 守卫链（本报告不以"router.push"冒充守卫打开）
- [x] 未复制后端搜索/规范化实现——前端规范化与后端逐字一致且由一致性测试锁定，防漂移
- [x] 未启动自动更新、发布或网络上传流程；**未开始第 18 阶段**——等待 Codex 重新验收

（完）
