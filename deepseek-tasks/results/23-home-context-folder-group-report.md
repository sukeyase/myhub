# 第23阶段｜首页右栏文件夹与资源组成员 实施报告（23A-12）

- 日期：2026-08-23
- 阶段：第23阶段（23A-12）
- 状态：**已实施，等待 Codex 独立验收；不自行宣称通过。** 验收通过前不得进入 23A-13「首页右栏相似推荐与异步状态隔离」。
- 前置：23A-11 系列已由 ACCEPT-074 独立验收通过；当前 HEAD `4a0da678fb91cffd0bd22b1f2e0aa0e30df1b477`。

## 1. 实际修改文件（严格在白名单内）

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/composables/useHomeContextFolder.ts` | 新增 | 「所在文件夹」只读组合（folderGet + folderAncestors 路径语义 + 代次/卸载门禁）。 |
| `src/composables/useHomeContextGroup.ts` | 新增 | 「资源包成员」只读组合（mediaGroupGetByResource + sqliteGetPageData 水合 + 代次/卸载门禁）。 |
| `src/components/home/HomeResourceContextContent.vue` | 修改 | 增加「所在文件夹」与「资源包成员」两个只读分区；保持收藏广播布尔门禁、订阅/卸载 disposer、竞态门禁全部不变。 |
| `src/pages/HomeView.vue` | 修改 | deriveHomeContextParentFolderId + detail.parentFolderId；HomeGroupMemberEntry 并入统一选链；接线 group-member-select / folder-open 事件与 handler。 |
| `src/locales/en/home.json`、`ja/home.json`、`zh-CN/home.json`、`zh-TW/home.json` | 修改 | 各 +11 键（contextFolder* 4 + contextGroup* 7），键树完全一致。 |
| `src/tests/round23-home-context-folder-group.spec.ts` | 新增 | 36 例行为测试（组件/composable），覆盖任务目标 1～25 + i18n 一致性 + 源码门禁。 |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 增量更新（本报告同步）。 |
| `deepseek-tasks/results/23-home-context-folder-group-report.md` | 新增 | 本报告。 |

未修改任何白名单之外文件。未修改 `App.vue`、`GenericResourceView.vue`、`DetailPanel.vue`、`useFolderTree.ts`、`useMediaGroups.ts`、`useHomeSelection.ts`、`useDetailPanelState.ts`、`useWorkspacePanels.ts`、`HomeWorkspaceShell.vue`、`ResourceActionHandlers.ts`、Electron main/preload/IPC、数据库/迁移/Repository、成员管理对话框本体、StorageBinding/路径解析链、推荐引擎、批量导入、主题、桌宠、package.json/lock/tsconfig/vite。未新增 IPC、数据库字段、虚假数据结构或新的状态所有者。

## 2. 真实数据来源（本阶段第一步实测/核对）

- 所在文件夹权威输入：当前选中资源的规范 ResourceReference + 真实资源对象的 `parentFolderId`（`ResourcesDataBase` saveable 字段，`ResourceField<string|null>`，`toJSON` 输出 `this.parentFolderId.value ?? null`；`fromJSON` 把空白/非字符串归一为 null）。
- 文件夹：`electronAPI.folderGet({ folderId })` → `{ ok, data?: any, code?, message? }`（data 为真实 folder 行 `{ id, name, pageId, parentFolderId } `，`global.d.ts:335`）；`electronAPI.folderAncestors({ folderId })` → `{ ok, data?: Array<{id,name,pageId,parentFolderId,recovered?}>, code?, message? }`（`global.d.ts:345`）。主进程 `getFolderAncestors`（`resource-folder-repository.js:2496`）与 `_getAncestorsTx`（:1980）返回 root→leaf、**不含当前文件夹**；遇到循环/孤儿/跨页父级/超深即中断。folder id 合法形状 = `FOLDER_ID_RE = /^[a-z0-9]{1,128}$/`（:38）。
- 资源包成员：`electronAPI.mediaGroupGetByResource({ resourceType, resourceId })` → `{ ok: true; data: MediaGroupData | null } | { ok: false; code; message }`（`global.d.ts:547`）。`MediaGroupData`（`types/MediaGroup.ts`）含 `id/pageId/canonicalGroupKey/displayName/version/hasMain/members/...`；`MediaGroupMemberData` 含 `id/groupId/resourceType/resourceId/role/sortOrder/addedAt/updatedAt`，**不含 name/cover/pageId**。成员身份白名单 `MEMBER_IDENTITIES = {video,singleImage,manga,audio,other}`（`media-group-repository.js:352`）；角色 `main/cover/gallery/alternateVideo/audioTrack/subtitle/attachment`。
- 成员水合：`electronAPI.sqliteGetPageData(pageId)`（`global.d.ts:318`；主进程 `sqlite.js:690 getPageData`）返回该页真实资源行（`{ id, ...parsed, timestamp?, version? }`，含 `resourceType`、`name`、`resourcePath`、`cover*`、`parentFolderId` 等真实字段）。
- 文件夹点击公开契约：`electronAPI.openFolderWindow({ folderId })`（`global.d.ts:506`；`window/folder-window.js:350` 主进程守卫，非 shell 打开真实路径）。

## 3. 文件夹路径算法

1. 读取并规范化 `parentFolderId`：仅接受非空且 `^[a-z0-9]{1,128}$` 的字符串；否则（null/undefined/空白/非法）→ 状态 idle，分区不渲染，**零 IPC**。
2. `folderGet({ folderId })` 取当前文件夹（资源直接所在父文件夹）。校验返回 `id === folderId`、可选 `pageId === reference.pageId`，失配 → `IDENTITY_MISMATCH` 错误态。
3. `folderAncestors({ folderId })` 取真实祖先；仅当 `ok===true && Array.isArray(data)` 时按真实字段映射；否则降级为 []（沿用 B-6「只显示直接父文件夹名」回退）。
4. 组装 root→leaf 完整路径 `[ ...ancestors, current ]`（不重复当前文件夹，current 为 folderGet 的直接父文件夹），并做 fail-closed 校验：
   - 任一 id 为空 → 畸形；
   - 出现重复 ID（含循环）→ 畸形；
   - 顶层祖先仍带非空 parentFolderId（缺失祖先/跨页/超深截断）→ 畸形；
   - 相邻层级 parentFolderId !== 前一（父）层 id（断链）→ 畸形。
   - 畸形时退化为 `[current]`（degraded=true），不伪造完整链。
5. 长路径截断显示：展示层取最近 `FOLDER_PATH_MAX=5` 个层级；每个层级保留 `title`（完整名称）、单行省略、容器 `min-width:0; overflow:hidden`，不撑破右栏。
6. 层级顺序稳定：root→leaf；点击任一 crumb → `emit('folder-open', crumb)` → HomeView `electronAPI.openFolderWindow({ folderId: crumb.id })`。

## 4. 资源组成员身份与水合方式

- 调用 `mediaGroupGetByResource({ resourceType: reference.resourceType, resourceId: reference.resourceId })`（规范身份）。
- `data===null` → 状态 empty（分区不渲染）；不构造假资源包。
- `data` 有效 → 按 `group.members` 真实数组顺序遍历（不按名称重排）。对每个成员：
  - `resourceType` 经 `normalizeResourceType` 规范化；若为空或不在数据层白名单（video/singleImage/manga/audio/other）→ fail-closed：clickable=false + 类型占位回退图 + 名称留空。
  - 调用 `sqliteGetPageData(group.pageId)` 一次，按真实 `id` 建索引；成员 `id`（=resourceId）命中且行 `resourceType`（规范化后）与成员一致 → 水合成功：取真实 name/cover（cover 候选序列 `coverPath/cover/thumbnail/coverImage/image/favicon/icon` + singleImage 用 resourcePath）/format（resourcePath 扩展名）。
  - 水合失败 / id 不命中 / 类型不一致 → clickable=false + 稳定回退（类型占位图标）。
  - 当前成员 = 与 reference 的 `resourceType+resourceId` 精确匹配者；`currentIndex`（1-based）用于「当前成员序号 / 总成员数」。
- 成员点击：仅 clickable 成员可点（disabled 否则）。点击 → `emit('group-member-select', member)` → HomeView `commitSelection(member, { kind:'resource', reference:{ resourceId, resourceType: canonicalType, pageId } })`（group.pageId 为水合所用页面）。先 `useHomeSelection.select` 再 `useDetailPanelState.show(member)`（R-2 先选后开）。
- 「添加成员」加号：本阶段无既有、类型安全、可从首页右栏作为“跳转入口”触达的成员管理公开入口（`MediaGroupDetailPanel` 是 SearchView/GRV 承载的模态编辑器，非路由入口）。按 §6.7 白名单与“禁止造假入口”要求，**不渲染**加号，如实记录。

## 5. 异步代次与卸载门禁

两个 composable 均采用独立单调递增 `generation`（operationId）+ `disposed` 标记：

- 身份变化（A→B）→ 递增 generation → watch 触发 `load()` 重新请求。
- 所有异步 `await` 之后、任何写入前先 `commit(gen)` 校验 `gen === generation && !disposed`；失配即丢弃：
  - A→B 切换后 A 的晚到 folderGet / mediaGroupGetByResource 不写入 B；
  - A→B→A 时第一轮 A（旧 generation）不覆盖第二轮 A（新 generation）；
  - 旧请求失败不覆盖新实体成功状态；
  - 组件卸载（`onScopeDispose` → dispose 置 disposed=true + generation++）后晚到回调零写入、零通知、零异常。
- 文件夹与资源组是两个独立 composable 实例，互不污染。
- 身份只用规范 `resourceType + resourceId`（文件夹另计入合法 `parentFolderId` 组成的身份键）；不用名称/数组位置/非权威 key。
- 不用 `setTimeout` / 强制刷新 / 重新挂载掩盖竞态。
- 特别核对：`HomeResourceContextContent.vue` 的收藏广播 `typeof isFavorite === 'boolean' ` 门禁、`broadcastRevision`、`requestToken`、`identityGeneration`、订阅及卸载 disposer、A→B 隔离全部保持不变；新增异步逻辑未退化任何既有收藏行为。

## 6. 空 / 加载 / 错误 / 重试状态

- 所在文件夹：idle（无合法 parentFolderId，分区不渲染）；loading（进度占位）；error（错误文案 + 重试按钮，真实重新请求 = 新 generation + 真实 IPC 重发）；ready（root→leaf 路径条；folderAncestors 失败/畸形 → 降级为当前文件夹；长路径截断）。
- 资源包成员：idle（无 reference）/empty（不属于任何组，分区不渲染）；loading（进度占位）；error（错误文案 + 重试）；ready（成员条目；缺封面/名称 → 类型占位回退图；畸形/不可水合成员 disabled）。
- 错误/重试：仅本地 error 态提供重试；重试调用 `retry()=load()` 递增 generation 并真实重新发 IPC，不是只切 UI。

## 7. 危险行为零调用证据

- 两个新 composable / HomeResourceContextContent.vue / HomeView.vue 均不 import `ResourceActionHandlers`、`GenericResourceView`、`DetailPanel`、`saveData`，不调用 `sqliteSaveResource`/`sqliteSavePageResources`/`sqliteDeleteResource`、`launch`/`launchGame`、`GlobalAudioPlayer`、`screenshot`、`.` remove、文件移动/删除、真实 filesystem、DB 直接访问；不把 resolvedPath 写回。
- 行为断言（HomeView 选择资源 → 点击成员/文件夹后）：`launchGame`、`launch`、`activityAdd`、`sqliteSaveResource`、`sqliteSavePageResources`、`sqliteDeleteResource`、`screenshot`、`moveFile`、`deleteFile`、`resolveResourcePath`、`resolveResourcePathWriteback`、`dbDirect` 全部 0 次。
- 成员点击只进统一选链（先选后开，`commitSelection`）；文件夹点击只进 `openFolderWindow`（主进程守卫，非 shell 真实路径）；不启动游戏/程序、不自动播放、不记录活动、不写资源、不删除文件。

## 8. 服务/状态零改动核对

服务与状态所有者零改动：`favoriteService`、`useFavorites`、`useHomeSelection`、`useDetailPanelState`、`useWorkspacePanels`、`HomeWorkspaceShell`、`ResourceActionHandlers`、`useFolderTree.ts`、`useMediaGroups.ts`、Electron main/preload/IPC、数据库/迁移/Repository、StorageBinding。首页右栏右侧未引入第三套类型词表，未新增状态所有者，未新增 IPC。

## 9. 验证结果（本轮真实命令输出）

| 命令 | 结果 |
|---|---|
| `npx tsc --noEmit --pretty false` | exit 0，0 diagnostics |
| `npx vitest run src/tests/round23-home-context-folder-group.spec.ts` | 1 file / **36 passed / 0 failed** |
| `npx vitest run round23-home-context-detail ... round23-home-selection ... home-workspace-shell ...` | 4 files / **141 passed / 0 failed** |
| `npm run test:run -- --silent=passed-only` | **278 files / 5558 passed / 4 skipped / 0 failed** |
| `npm run build` | exit 0（✓ built in 6.00s） |
| `npm run electron:smoke` | **PASS**（真实窗口 + 页面 + preload 235 键 + 正常退出 + 临时数据隔离；显式绝对临时根，真实 database.db 后 SHA/大小/mtime 不变，临时目录已清理） |
| `git diff --check` | exit 0 |
| 本轮新增/修改 JS/CJS/MJS `node --check` | 不适用（本批无纯 .js/.cjs/.mjs 修改） |

## 10. 数据库与 Git 安全核对（前后复核）

- 真实 `green-resources-manager/SaveData/database.db`（实施前/后均核对，三项一致）：
  - SHA-256 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A`
  - 大小 `446464 bytes`
  - UTC mtime `2026-08-22T06:49:23.0632836Z`
- `green-resources-manager/Backups`：670 files / 65863680 bytes（未变化）。
- `pet-data.json`：不存在。
- HEAD：`4a0da678fb91cffd0bd22b1f2e0aa0e30df1b477`（与任务给定一致，未回退）。
- `origin.pushurl`=DISABLED；`push.default`=nothing；未 commit / push / 修改 remote / reset / checkout / restore / clean / stash。
- 测试与 Electron smoke 只使用 mock、内存 i18n / effectScope、独立绝对临时数据根；未访问真实 `SaveData`。
- 无 `grm-smoke-*`、`grm-cdp-*`、`coverage`、新增 `tmp`、`bak`/`orig`/`rej` 或调试产物（`node_modules/tmp` 为既有依赖目录，不计入）。
- `src/fun-ui` 既有脏子模块保留原样（未触碰、未回退、未覆盖）。
- 桌宠冻结区零改动。

## 11. 明确声明

- 本阶段**未进入**相似推荐（23A-13）与资源完整可用性/缺盘状态（23A-14）。
- 未进入 App.vue / GenericResourceView.vue / 文件夹树 / DetailPanel 旧架构 / 主题 / 页面 UI 重构。
- 未新增 IPC、数据库字段、虚假数据结构或新的状态所有者。
- 「添加成员」加号因无既有安全跳转入口而**暂不渲染**（如实记录，未造假入口）。
- 成员水合采用 `sqliteGetPageData(group.pageId)`（既有只读入口）；成员若不在该页/类型不匹配/缺行则 clickable=false + 稳定回退（fail-closed，不拼造资源对象）。
- 不自行宣称通过，等待 Codex 独立验收。
