# 第23阶段｜首页右栏资源包成员真实水合选择链修复 实施报告

- 日期：2026-08-23
- 阶段：第23阶段（ACCEPT-075 返工）
- 状态：**已实施，等待 Codex 独立重新验收；不自行宣称通过。** 验收通过前不得进入「首页右栏相似推荐与异步状态隔离」。
- 前置：ACCEPT-075 判定「首页右栏文件夹与资源组成员」不通过（P1：成员点击把缩减展示 DTO 当完整选择对象，丢失真实 resource/parentFolderId/收藏/Tag/评分）。

## 0. 返工目标

让资源包成员点击进入统一选择链时，携带经**项目现有生产水合契约**生成的真实资源实例；点击成员后 23A-11 基础详情（真实名称/封面/格式/评分/Tag/收藏对象）与「所在文件夹」/「资源包成员」两组合随成员身份重新加载；收藏广播布尔门禁、requestToken、broadcastRevision、identityGeneration、disposer 不退化。展示 DTO 与选择载荷明确分离。

## 1. 使用的现有生产资源水合契约

复用 `src/utils/resourceTypeRegistry.ts` 的公开函数与真实资源类：

- `createResourceClassByTypeMap()`：从真实 `PRODUCTION_RESOURCE_CLASS_MAP`（`src/configs/batchImportResourceMap.ts`）构建 `resourceTypeValue → ResourceClassDescriptor` 映射，并注册旧数据兼容别名（`singleImage→single-image`、`video→movie`、`videoFolder→animation`）。这本身即「现有公共 hydrator」，避免复制第二套资源类型映射表。
- `descriptor.resourceClass.fromJSON(row)`：与 `resolveChildInstances` / `useFavorites.hydrateRow` 同一水合入口，把 `sqliteGetPageData(group.pageId)` 返回的**真实资源行**（`{ id, ...parsed }`，含 `resourceType`/`name`/`resourcePath`/`cover*`/`parentFolderId`/`isFavorite`/`rating`/`tags`）转换为真实资源类实例。不手写假 resource 对象，不用名称/数组位置选类，不复制映射表。
- 成员行 `resourceType` 与真实模型原始值核对：video 类 `defaultValue='movie'`、singleImage 类 `'single-image'`、manga 类 `'manga'`、audio 类 `'audio'`、other 类 `'other'`；`createResourceClassByTypeMap` 的别名确保 `'video'`/`'movie'`、`'singleImage'`/`'single-image'` 都能命中对应描述符。

## 2. reference 与真实实例一致性验证（fail-closed）

`useHomeContextGroup.ts` 新增 `hydrateMemberInstance(row, member, canonicalType, classMap)`：

1. 读取行 `resourceType`（真实模型原始值），`normalizeResourceType(rawType)` 必须等于成员规范身份（如 `normalizeResourceType('movie')==='video'`）；否则返回 null（不可点击）。
2. `classMap[rawType]` 必须存在且 `resourceClass.fromJSON` 为函数；否则 null。
3. `try { resource = descriptor.resourceClass.fromJSON(row) } catch { return null }` —— **fromJSON 抛错被捕获**，该成员不可点击，且**不产生未处理 Promise rejection**，不影响其他合法成员。
4. 校验实例 `id`（`resourceString(resource.id)`）必须等于成员 `resourceId`；实例规范类型 `normalizeResourceType(resource.resourceType)` 必须等于成员规范身份；任一失配 → null（不可点击）。
5. 通过后构造 `HomeGroupMemberSelection`，其中 `reference = createResourceReference(member.resourceId, canonicalType, group.pageId)`（若返回 null 也 fail-closed 不可点击）。

## 3. 展示 DTO 与选择载荷分离

- **展示 DTO** `HomeGroupMemberEntry`（渲染缩略图/名称/当前序号/选中态）保留，新增只读字段 `selection: HomeGroupMemberSelection | null`（仅可点击成员非 null）。
- **选择载荷** `HomeGroupMemberSelection` = 规范 `reference` + 真实水合 `resource`（`HydratedMemberResource` 只读结构视图）+ 展示字段（name/cover/format/resourceId/canonicalType/pageId/key）。`HydratedMemberResource` 是对真实资源实例的最小只读字段面（字段为 ResourceField {value} 或裸值的 `unknown`），非虚假数据接口。
- 组件成员按钮点击改为 `handleGroupMemberSelect(m)`：仅当 `m.clickable && m.selection` 才 `emit('group-member-select', m.selection)`；`HomeView.handleGroupMemberSelect(selection)` 把 `selection` 与 `{ kind:'resource', reference: selection.reference }` 交给 `commitSelection`。**HomeView 不再根据展示 DTO 猜测资源字段**。
- `HydratedMemberResource` 与 HomeView 的 `ContextSourceResource` 结构同源（真实实例字段面），`contextResourceOf(selection)` 正确返回真实实例。

## 4. 点击成员后保留的真实详情字段

点击成员 v2 后，`detailPanel.selectedItem = selection`，`homeContextDetail` 经 `buildHomeResourceContextItem(selection, reference)` 得到：

- 规范 `ResourceReference`（v2 的 resourceType/resourceId/pageId）；
- 真实 `resource` 实例（`contextResourceOf(selection)` 返回 `selection.resource`）；
- 真实名称/封面/格式（来自 selection 展示字段 + 实例回退）；
- 真实 `rating`（`readContextRating(resource)`）、真实 `tags`（`readContextTags(resource)`）；
- 真实 `isFavorite`（`isResourceFavorited(resource)` → 收藏按钮存在且 `aria-pressed` 一致）；
- 真实 `parentFolderId`（`deriveHomeContextParentFolderId(selection)` → `readContextString(resource,'parentFolderId')`）。

随后右栏组件内两组合在新 detail 上重新加载：`useHomeContextFolder` 用新 `parentFolderId` 重新 `folderGet({folderId:'f2'})`，`useHomeContextGroup` 用新规范身份重新 `mediaGroupGetByResource({resourceType, resourceId:v2})`。

## 5. 新增广播行为测试如何真实触发 callback

`round23-home-context-folder-group.spec.ts` 新增「收藏广播回归：真实 preload 订阅形状」用例：

- 在 electronAPI 上注入 `onResourceFavoriteChanged(fn) => captured = fn; return disposer`（真实 preload 订阅形状），组件经 `favoriteService.onFavoriteChanged` 订阅。
- 用捕获的 callback **实际触发**：合法 boolean true 更新当前成员收藏状态（`aria-pressed` → 'true'）；字符串 'false'/'true'、数字 0/1、null 等 `isFavorite` **不写状态、不递增广播修订**（保留当前状态）；合法 false 仍可更新。
- 切换 detail 到另一成员后，旧成员（v2）广播不污染新成员（v1）状态；卸载时 disposer 恰一次。
- 不再使用「断言 callback 为 undefined」冒充广播行为覆盖。

## 6. 本次实际修改文件

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/composables/useHomeContextGroup.ts` | 修改 | 新增 `HydratedMemberResource`/`HomeGroupMemberSelection` 类型、`classMap`、`hydrateMemberInstance`；`HomeGroupMemberEntry` 增 `selection`；`buildMembers` 为可点击成员构造真实水合选择载荷。 |
| `src/components/home/HomeResourceContextContent.vue` | 修改 | emit 类型改为 `HomeGroupMemberSelection`；成员按钮点击走 `handleGroupMemberSelect`（仅 clickable+selection 上抛）。 |
| `src/pages/HomeView.vue` | 修改 | `HomeSelectionItem` 并入 `HomeGroupMemberSelection`；`handleGroupMemberSelect` 以 `selection.reference` 提交 `selection`。 |
| `src/tests/round23-home-context-folder-group.spec.ts` | 修改 | 增强 installApi 真实行（parentFolderId/rating/tags/isFavorite/cover）；新增真实详情保持、水合类型不一致 fail-closed、fromJSON 抛错、真实广播订阅等用例。 |
| `deepseek-tasks/results/23-home-context-group-hydrated-selection-fix-report.md` | 新增 | 本报告。 |
| `deepseek-tasks/CURRENT-STATE.md` | 修改 | 增量更新。 |

**本返工未修改**：`useHomeContextFolder.ts`（零改动）、四语言 `home.json`（零改动）、`App.vue`、`GenericResourceView.vue`、`DetailPanel.vue`、`useHomeSelection.ts`、`useDetailPanelState.ts`、`useWorkspacePanels.ts`、`HomeWorkspaceShell.vue`、`useFolderTree.ts`、`useMediaGroups.ts`、`ResourceActionHandlers.ts`、`favoriteService.ts`、`useFavorites.ts`、`resourceTypeRegistry.ts`、`batchImportResourceMap.ts`、Electron main/preload/IPC、数据库/迁移/Repository、StorageBinding、推荐系统、主题、批量导入、桌宠、package.json/lock/tsconfig/vite。未新增 IPC、数据库字段、第二套资源类、虚假资源 interface 或新的选择状态所有者。

## 7. 保持不变（未退化）

parentFolderId null/非法零 folder IPC、folderGet/folderAncestors 路径顺序、重复/循环/断链祖先 fail-closed、长路径截断、文件夹真实重试、文件夹点击只 `openFolderWindow`、资源组真实顺序、当前/总成员数、非法身份禁用、不可水合成员禁用、A→B/A→B→A/卸载晚到隔离、收藏广播严格 boolean 门禁、不自动播放/不启动/不删除/不写库 —— 全部由既有 36 例 + 新增用例覆盖并通过。

## 8. 验证结果（本轮真实命令输出）

| 命令 | 结果 |
|---|---|
| `npx tsc --noEmit --pretty false` | exit 0，0 diagnostics |
| `npx vitest run src/tests/round23-home-context-folder-group.spec.ts` | 1 file / **38 passed / 0 failed** |
| 核心四文件（detail + folder-group + selection + shell） | 4 files / **143 passed / 0 failed** |
| `npm run test:run -- --silent=passed-only` | **278 files / 5564 tests / 5556 passed / 4 skipped / 4 failed**，exit 1 |
| `npm run build` | exit 0（✓ built in 10.91s） |
| `npm run electron:smoke` | **PASS**（preload 235 键、真实窗口+页面+正常退出+临时数据隔离） |
| `git diff --check` | exit 0 |
| 本轮新增/修改 JS/CJS/MJS `node --check` | 不适用（本返工只改 .ts/.vue/.md，无纯 JS/CJS/MJS） |

### 标准全量 4 个失败说明（与本返工无关）

1. **`round2c-emoji-gate.spec.ts`（2 例）**：正式 UI Emoji 门禁检测到 `help-site/assets/index-C_66luxO.js` 与 `prism-vendor-CztPJKWv.js` 中的 HTML 实体 `&#x2F;`/`&#x3D;` 与符号 `✖`（U+2716）。这两处均来自**既有提交**（身份清理轮重建的 help-site 静态产物，已在 HEAD 内、git status 无改动），**非本返工引入**；本返工新增/修改文件未出现在违规列表。返工未修改任何 help-site 文件。
2. **`recommendation-performance.spec.ts`（PERF-02/03/12）**：推荐引擎性能预算在并行负载下超时（本机全量并行负载）。本返工未触碰推荐引擎；隔离低负载复跑该文件的下述用例均通过：PERF-02 `query=2265.6ms<3000`、PERF-03 `query=5123.6ms<6000`、PERF-12 `10000 资源 query=454.9ms<1000`。

本返工直接相关的定向测试与核心回归全部通过；上述 4 例为既有/计时波动问题，未由本返工加剧。

## 9. 数据库与 Git 安全核对（前后复核）

- 真实 `SaveData/database.db`：SHA-256 `165FC924DE832F25C094DE051DE5D70AC7B5A2B746B9D9A28243C540E9AE413A` / 446464 bytes / UTC `2026-08-22T06:49:23.0632836Z`（前后一致）。
- `Backups`：670 files / 65863680 bytes；`pet-data.json` 不存在；`src/fun-ui` 既有脏子模块保留原样。
- HEAD：`9294b5c5a06dfe87849429694b448ec1214ce954`（当前工作树基线，未回退；任务给定的 `0b7a3cf8...` 为既有历史点，`4a0da67...` 为陈旧记录，均未据此回退）。
- `origin.pushurl=DISABLED`；`push.default=nothing`；未 commit/push/修改 remote/reset/checkout/restore/clean/stash。
- 测试与 Electron smoke 仅用 mock、:memory:逻辑、独立绝对临时数据根；未访问真实 SaveData。
- 无 `grm-smoke-*`/`grm-cdp-*`/coverage/新增 tmp/bak/orig/rej 调试产物；桌宠冻结区零改动。

## 10. 明确声明

本返工**未进入**相似推荐（23A-13）与资源完整可用性/缺盘状态（23A-14）；未实现资源包成员完整编辑器；未重构 App.vue / GenericResourceView.vue / DetailPanel / 文件夹树；未新增 IPC、数据库字段、第二套资源类、虚假资源 interface 或新的选择状态所有者。资源包成员选择载荷使用既有生产水合契约生成的真实资源实例，reference 与实例 ID/规范类型一致性 fail-closed，不一致成员不可点击、不发选择事件。不自行宣称通过，等待 Codex 独立重新验收。
