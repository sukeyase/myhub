# 第 15 阶段设计报告 v4：多层嵌套文件夹与树形搜索管理

- 任务文件：`deepseek-tasks/15-nested-folder-tree.md`
- 报告路径：`deepseek-tasks/results/15-design-report.md`
- **版本：v4（最终设计稿——解决所有实施级矛盾）**
- 基线：HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin` pushurl = `DISABLED`，`push.default = nothing`
- 状态：本轮**只做源码审计与设计修订**，未修改任何生产代码、测试、package.json、package-lock.json 或数据库。待 Codex 审批本报告后再实施。

---

## 〇、审计方法与数据来源声明

本报告所有"现状"结论均来自当前工作树的真实文件（含第 2～14 阶段未提交修改）。实际逐行阅读的关键文件：

| 层 | 文件（相对 `green-resources-manager/`） |
|---|---|
| 数据层 | `electron/database/resource-folder-repository.js`、`resource-table-map.js`、`category-ids.js`、`category-repository.js`、`resource-identity.js`、`favorites-repository.js`、`resource-activity.js`、`sqlite.js`、`migrations/index.js`、`migrations/migration-runner.js`、`migrations/migrations/003-resource-folders.js`、`004-category-registry.js`、`002-resource-activity.js` |
| IPC/主进程 | `electron/ipc/resource-folder-handlers.js`、`electron/ipc/category-handlers.js`、`electron/window/folder-window.js`、`electron/main.js`、`electron/utils/validate-sender-frame.js`、`electron/utils/folder-cover-cache.js` |
| preload/类型 | `electron/preload.js`、`public/preload.js`、`src/global.d.ts`、`src/types/ResourceFolder.ts`、`src/types/category.ts`、`src/constants/folderConstants.ts` |
| 渲染层 | `src/composables/useResourceFolders.ts`、`useResourceFolderActions.ts`、`useInlineFolderExpansion.ts`、`useInlineFolderMutationRefresh.ts`、`src/components/GenericResourceView.vue`、`FolderChildrenGrid.vue`、`FolderPickerDialog.vue`、`ExpandableResourceFolderCard.vue`、`src/pages/FolderWindowPage.vue`、`src/utils/CoverManager.ts` |
| 测试 | `src/tests/resource-folder-repository.spec.ts`、`resource-folder-ipc.spec.ts`、`resource-folder-model.spec.ts`、`folder-window-manager.spec.ts`、`folder-window-phase11.spec.ts`、`folder-inline-expand.spec.ts`、`migration-003-resource-folders.spec.ts`、`generic-resource-folder-guard.spec.ts`、`preload-contract.spec.ts`、`folder-cover-ui.spec.ts`、`resource-folder-ui.spec.ts` |

运行时基线（按给定值采信）：全量测试连续两次 1584 passed / 0 failed / 1 skipped；Build 通过；TypeScript 历史诊断 35 条。

---

## 一、现状审计

### 1.1 resource_folders 表与 parentFolderId

迁移 003（`003-resource-folders.js`）建表，`ensureTable()` 幂等重建：

```sql
CREATE TABLE IF NOT EXISTS resource_folders (
  id TEXT PRIMARY KEY,
  pageId TEXT NOT NULL,
  resourceType TEXT NOT NULL,
  jsonData TEXT NOT NULL,
  timestamp TEXT,
  version TEXT
);
CREATE INDEX IF NOT EXISTS idx_resource_folders_page
  ON resource_folders(pageId, resourceType);
```

`parentFolderId` 不在列中，存放于 `jsonData.$.parentFolderId`。当前被第 8 阶段策略全链路强制为 null，强制点共 8 处：

| # | 位置 | 代码 |
|---|---|---|
| 1 | `insertFolderTx()` L260 | `parentFolderId: null` 写入 |
| 2 | `updateFolderTx()` L363 + L377 | `merged.parentFolderId = null` 后 jsonData 再次写 null |
| 3 | `createFolder()` L889 | `parentFolderId != null` → `NESTING_NOT_SUPPORTED` |
| 4 | `assignResourceToFolderTx()` L404 | 目标文件夹 `parentFolderId != null` → `NESTING_NOT_SUPPORTED` |
| 5 | `assignManyResources()` L1710 | 同上 |
| 6 | `src/types/ResourceFolder.ts` `sanitizeParentFolderId()` | 任何输入返回 `null` |
| 7 | `serializeFolder()` | `parentFolderId: null` |
| 8 | `deserializeFolder()` | `parentFolderId: null` |

`version` 列恒为 `null`；文件夹侧无乐观并发机制。文件夹 ID 由 `generateId()` 生成，字符集 `[a-z0-9]`。资源侧归属存于各资源表 `jsonData.$.parentFolderId`。

### 1.2 不存在 favorites 表

`favorites-repository.js` 的真实架构：收藏状态存储在叶子资源的 `jsonData.isFavorite` 字段中。`listFavorites()` 跨表使用 `json_valid(jsonData)=1` 保护式 CASE 表达式查询。`setFavorite()` 是唯一权威入口。容器身份不可收藏。删除资源行后 `jsonData.isFavorite` 自然消失——不存在 `DELETE FROM favorites`。

### 1.3 category_members 的身份结构

迁移 004 建表，主键 `PRIMARY KEY (categoryId, resourceType, resourceId)`。`resourceType` 列存储规范身份（经 `canonicalResourceIdentity` 归一）。所有写入经 `assertMemberResolvable` 严格校验。purge-records 可按 `(resourceType, resourceId)` 直接精确删除。

### 1.4 category_pending_members 身份

同样以 `(categoryId, resourceType, resourceId)` 为主键。但旧数据导入路径可能绕过 `assertMemberResolvable`，`resourceType` 不保证为规范身份。purge-records 采用候选读取 + `canonicalResourceIdentity` 归一 + 按完整主键删除。

### 1.5 页面索引的真实写入

`savePageResources`（`sqlite.js` L1010–1014）写入 `dbTableName`（数据库表名）到 `<pageId>_page.resourceType`。`addResourceToPage`（L859）写入调用方透传的 `resourceType` 参数——可能是表名、规范身份或历史别名。**页面索引的 resourceType 列不保证存储规范身份**。purge-records 必须采用候选读取 + `canonicalResourceIdentity` 归一 + 按主键 id 删除。

### 1.6 resource_activity 的 resourceType

`addActivity`（`resource-activity.js` L201–257）对 resourceType 仅做 `validateStringField`（非空 ≤255 字符），**不做** `canonicalResourceIdentity` 归一。因此 resource_activity.resourceType 可能存储历史别名。purge-records 必须采用候选读取 + `canonicalResourceIdentity` 归一 + 按主键 id 删除。

`queryActivities()`（L268–309）直接返回活动行，不检查资源表是否存在——因此被删除资源的活动记录若不清理，会产生幽灵记录（UI 显示活动但资源已不存在）。

### 1.7 Repository 现状

- 连接模型：`acquireDb()` → `finally { db.close() }`；`*Tx` 助手接收调用方连接。
- 白名单：`ALLOWED_PAGE_IDS` 固定 10 个系统页；`PAGE_COMPATIBLE_RESOURCE_TYPES` 页面→兼容 resourceType 集。
- 表名解析：`resolveTableName()` 别名归一 + `RESOURCE_TABLES` 双重白名单。`audioFolder → audio`，`animation → videoFolder`。
- 现有公开 API：`createFolder / getFolderById / getFoldersByPage / updateFolder / assignResourceToFolder / unassignResourceFromFolder / deleteFolder / getChildResources`；封面五件套；`syncFolderTags`；`assignManyResources`。
- `deleteFolderTx()` 现状为"仅删外壳"扁平版。
- `findCompatibleResourceByIdTx` / `resolveAssignableResourceTx` 已实现多表 Ambiguous 检测、jsonData.resourceType 复核、TABLE_MISMATCH 校验。
- `sanitizeParentFolderId()`（L202–206）存在但未被引用。

### 1.8 资源身份规范

`resource-identity.js` 提供：`canonicalResourceIdentity`（别名→规范身份）、`LEAF_IDENTITIES`（9 个叶子身份）、`CONTAINER_IDENTITIES`（`{audioFolder, videoFolder}`）、`identityToTableName`（身份→表名，`audioFolder→audio`、`videoFolder→videoFolder`）、`TABLE_LEGACY_DEFAULT_TYPE`（旧数据默认身份）。

### 1.9 IPC 与 preload

`resource-folder-handlers.js` 注册 15 个通道：

1. `folder-create` 2. `folder-update` 3. `folder-get` 4. `folder-list`
5. `folder-delete` 6. `folder-assign` 7. `folder-unassign` 8. `folder-children`
9. `folder-cover-stage` 10. `folder-cover-finalize` 11. `folder-cover-discard`
12. `folder-cover-clear` 13. `folder-cover-staging-preview`
14. `folder-sync-tags` 15. `folder-assign-many`

**全部 15 个通道均未做 senderFrame 校验**。对照组：所有 14 个 category 通道已全部校验。两份 preload 与 `src/global.d.ts` 需三处同步。广播现状仅有 `categories-changed` 和 `resource-favorite-changed`，文件夹域零跨窗口广播。

### 1.10 渲染层现状

- `useResourceFolders.ts`：平铺列表 CRUD，`deserializeFolder` 强制 `parentFolderId: null`。
- `useInlineFolderExpansion.ts`：单文件夹展开状态机，`loadChildrenToken` + `isDisposed` 双闸防旧异步覆盖。
- `GenericResourceView.vue`：根级 `ExpandableResourceFolderCard` + `FolderChildrenGrid`。顶层资源网格**不过滤**已归属资源（保持此语义）。
- `FolderChildrenGrid.vue`：仅渲染资源 MediaCard，24 条分批，200ms 防抖搜索（NFC 归一）。
- `FolderPickerDialog.vue`：平铺单选列表，无树。
- `FolderWindowPage.vue`：scoped 模式只一层资源，无面包屑、无子文件夹导航。
- `folder-window.js`：`Map<folderId, entry>` 一 folderId 一窗口。
- `src/utils/CoverManager.ts`：folderCoverFinalize 和 folderCoverClear 当前未生成 sourceOpId。

### 1.11 第 13/14 阶段分类注册表

五表：`categories / category_members / category_legacy_units / category_legacy_sources / category_pending_members`。乐观并发 = `categories.version` + `expectedVersion` → `VERSION_CONFLICT`。系统分类 ID 恰为 10 个 pageId。自定义分类不承载文件夹树。

### 1.12 测试基线

8 个文件夹相关 spec 共 199 个用例。三种 DB 注入惯例：临时文件库 + `__setDbFactory` / 裸 `:memory:` + `*Tx` / `:memory:` + `runMigrations`。

---

## 二、数据模型和约束

### 2.1 单一事实来源

树结构以 `resource_folders.jsonData.$.parentFolderId` 为唯一事实来源。不新增树表、不新增列、不做物化路径。根文件夹 `parentFolderId === null`。资源归属语义不变。

### 2.2 身份规则

沿用 `generateId()` 产生的 base36 非空字符串。`FOLDER_ID_RE = /^[a-z0-9]{1,128}$/`。`parentFolderId` 入参 = `null` 或匹配 `FOLDER_ID_RE`。

### 2.3 共表身份严格区分

`audio` 和 `audioFolder` 共用 `audio` 表，但**是不同身份**。`videoFolder` 和 `animation` 归一为同一规范身份 `videoFolder`（`canonicalResourceIdentity('animation') = 'videoFolder'`）。

对每个 `ResourceMoveItem` 的校验流程：

1. `requestedIdentity = canonicalResourceIdentity(item.resourceType)`
2. `table = identityToTableName(requestedIdentity)`
3. `SELECT id, jsonData FROM "<table>" WHERE id = ?`
4. `actualIdentity = canonicalResourceIdentity(jsonData.resourceType ?? TABLE_LEGACY_DEFAULT_TYPE[table])`
5. **`actualIdentity === requestedIdentity`** 必须成立
6. 不相等 → `RESOURCE_TYPE_MISMATCH`，零写入

Renderer 提供的 resourceType 不能成为权威事实。

### 2.4 保存 / 读取 / 更新改造点

- `insertFolderTx`：接受 `folderData.parentFolderId`，写入 jsonData。
- `updateFolderTx`：保留 `existing.parentFolderId`，拒绝 `updates.parentFolderId`（移动只能走专用 `moveFolder`）。
- `createFolder`：删除 `NESTING_NOT_SUPPORTED` 拒绝，改为完整父校验链。
- `assignResourceToFolderTx` / `assignManyResources`：删除"目标是子文件夹即拒绝"。
- `ResourceFolder.ts`：`parentFolderId: string | null`；`serializeFolder`/`deserializeFolder` 透传 sanitize 结果。
- `NESTING_NOT_SUPPORTED` 整体退役。

### 2.5 旧数据兼容、孤儿与损坏数据

- 旧行 `parentFolderId: null` → 根，零迁移、零改写。
- 读取期归一（不写库）：非法值 → `null` + `console.warn`。
- 孤儿/跨页父：树查询时按"恢复为根"呈现，附 `recovered: true` 标记。
- 自环/环：visited 集合 + 步数上限，不死循环。

### 2.6 禁止的移动

| 场景 | 错误码 |
|---|---|
| 非法入参 | `INVALID_INPUT` |
| 文件夹不存在 | `FOLDER_NOT_FOUND` |
| 目标父不存在 | `TARGET_NOT_FOUND` |
| pageId 不同 | `PAGE_MISMATCH` |
| resourceType 不兼容或身份不符（共表） | `RESOURCE_TYPE_MISMATCH` |
| 目标父 === 自身 | `SELF_PARENT` |
| 目标父在自身子树内 | `DESCENDANT_TARGET` |
| 深度超限 | `MAX_DEPTH_EXCEEDED` |
| expectedOldParentFolderId 不符 | `CONCURRENT_MODIFICATION` |

后代判定：从目标父向上迭代走，visited 集 + 步数上限。O(depth) ≤ 64 次点查。

### 2.7 最大深度：64 层

`MAX_FOLDER_DEPTH = 64`。创建和移动时校验。

### 2.8 路径、深度、祖先链与计数

- `getFolderAncestors(folderId)`：迭代向上。
- 直接子文件夹数：CASE 表达式 COUNT 走新索引。
- 直接子资源数：逐表 COUNT，Set 去重。
- `getFolderChildCounts(pageId, folderIds[])` 批量接口。
- 递归后代计数：BFS + 分块 IN。

### 2.9 元数据不丢失

`moveFolder` 仅用 `json_set(jsonData,'$.parentFolderId',?)` 单点写，不重建整个 jsonData。移动不影响资源 `isFavorite`、tags、元数据。

---

## 三、Repository 与事务

### 3.1 Repository 方法总表

| 方法 | 新增/修改 | 事务 | 说明 |
|---|---|---|---|
| `createFolder(folderData)` | 修改 | 单事务 | 接受 `parentFolderId` |
| `updateFolderTx` | 修改 | 调用方事务 | 保留 `parentFolderId`；拒绝经 updates 修改 |
| `moveFolder({folderId, targetParentFolderId, expectedOldParentFolderId})` | 新增 | 单事务 IMMEDIATE | `expectedOldParentFolderId` 必传 |
| `moveResourcesToFolder(input: MoveResourcesInput)` | 新增 | 单事务 IMMEDIATE | 每个资源携带 `expectedOldParentFolderId`；整批原子 |
| `unassignResourceFromFolder` | 修改 | 委托 moveResourcesToFolder | 委托统一 CAS 路径 |
| `deleteFolder({folderId, strategy?, previewToken?})` | 修改 | 单事务 IMMEDIATE | 非叶子必传 strategy+previewToken；token 由本模块消费 |
| `getFolderDeletePreview(folderId)` | 新增 | 只读单连接 | 收集权威子树状态→计算 fingerprint→生成 previewToken→写入模块级 Map |
| `listFolderChildren(pageId, parentFolderId\|null)` | 新增 | 只读 | 直接子文件夹（含孤儿恢复语义） |
| `getFolderAncestors(folderId)` | 新增 | 只读 | 迭代向上，visited+上限 |
| `getFolderChildCounts(pageId, folderIds[])` | 新增 | 只读单连接 | 批量子项计数 |
| `searchFolderTree({pageId, query, limit?})` | 新增 | 只读 | 同时搜索文件夹与资源，JS 层匹配（§6） |
| `getChildResources(folderId)` | 保留 | 现状 | 任意层级文件夹均可查 |

所有新写方法遵守既有约定：`RepositoryError`、`{ok,...}` 封套、`finally close`、未知异常折叠 `DATABASE_ERROR`。新增写事务统一使用 `db.transaction(fn).immediate()`。所有树遍历一律迭代。

### 3.2 创建子文件夹

`createFolder` 事务内序：`ensureTable` → 若 `parentFolderId != null`：`getFolderByIdTx(parent)` 存在性 → pageId 匹配 → `depth(parent)+1 ≤ 64` → `insertFolderTx`。

### 3.3 删除文件夹——策略与并发快照

#### 3.3.1 策略强制规则

接口签名：

```
deleteFolder({ folderId, strategy?, previewToken? })
```

**叶子文件夹**（无直属子文件夹且无直属子资源）：`strategy` 缺省 = `'promote'`，无需 `previewToken`。但进入 IMMEDIATE 事务后必须重新确认仍是叶子——若在预览和确认之间出现了子项，返回 `DELETE_STRATEGY_REQUIRED`。

**非叶子文件夹**（包含任意直属或后代子文件夹/子资源）：`strategy` 必须显式传入 `'promote' | 'purge-records'`。缺失或非法 → `DELETE_STRATEGY_REQUIRED`。必须提供有效的 `previewToken`。

两种策略均不得调用真实资源文件的删除、移动或重命名 API。

#### 3.3.2 策略 A `promote`（仅删外壳，子项上移到父级）

1. 读 folder；记 `parentId = folder.parentFolderId ?? null`。
2. 若含子项，必须核对 `previewToken`（§3.3.4）。
3. 直属子文件夹：`UPDATE resource_folders SET jsonData=json_set(..., '$.parentFolderId', ?parentId) WHERE ...`。
4. 直属资源：兼容表集合逐表 `json_set` 到 `?parentId`。
5. `DELETE FROM resource_folders WHERE id=?`。
6. 全程一个事务。提交后 best-effort 清封面缓存。

promote **不删除** resource_activity——资源仍存在，只修改了 parentFolderId。

#### 3.3.3 策略 B `purge-records`（递归删除管理器记录）

1. 读 folder；BFS 收集子树 folderId 全集 `S`（超 10000 → `SUBTREE_TOO_LARGE`）。
2. **核对 previewToken**（§3.3.4）。
3. 收集子树资源：兼容表集合逐表 `SELECT id, jsonData FROM "<t>" WHERE CASE WHEN json_valid(jsonData)=1 THEN json_extract(jsonData,'$.parentFolderId') ELSE NULL END IN (chunk)`。`S` 按 400/块分块。
4. 每个候选资源行：`canonicalResourceIdentity(jsonData.resourceType ?? TABLE_LEGACY_DEFAULT_TYPE[table])` 得到规范身份。
5. 同一 IMMEDIATE 事务内级联清理：

   **a. 资源行**：`DELETE FROM "<table>" WHERE id IN (chunk)`（按表分组批量删除）

   **b. 收藏状态**：自动随资源行删除消失。不执行任何 `DELETE FROM favorites`。

   **c. category_members**：
   ```
   DELETE FROM category_members WHERE resourceType = ? AND resourceId = ?
   ```
   使用从资源行读取的规范身份。category_members.resourceType 经 assertMemberResolvable 归一，可直接匹配。

   **d. category_pending_members**：
   ```
   SELECT categoryId, resourceType, resourceId FROM category_pending_members WHERE resourceId = ?
   ```
   对每行候选执行 `canonicalResourceIdentity(resourceType)`，仅归一身份匹配时：
   ```
   DELETE FROM category_pending_members WHERE categoryId = ? AND resourceType = ? AND resourceId = ?
   ```
   resourceType 使用候选行的**原始值**（主键存储的即为原始值）。

   **e. 页面索引 `<pageId>_page`**：
   对每个系统 pageId，派生页面索引表名（`legacyPageIdToPageTableName`），表存在则：
   ```
   SELECT id, resourceType FROM "<pageTable>" WHERE resourceId = ?
   ```
   对每行候选执行 `canonicalResourceIdentity(resourceType)`，仅归一身份匹配时：
   ```
   DELETE FROM "<pageTable>" WHERE id = ?
   ```

   **f. resource_activity**（固定规则，无备选方案）：
   ```
   SELECT id, resourceType FROM resource_activity WHERE resourceId = ?
   ```
   对每行候选执行 `canonicalResourceIdentity(resourceType)`，仅当归一身份等于待删除资源真实身份时：
   ```
   DELETE FROM resource_activity WHERE id = ?
   ```
   原因：`queryActivities()` 直接返回活动行，不检查资源表是否存在。保留被删除资源的活动记录会产生幽灵记录（UI 显示活动但资源已不存在）。

   **g. 文件夹行**：`DELETE FROM resource_folders WHERE id IN (chunk)`

6. 提交后 best-effort：逐 folderId 清封面缓存目录；通知主进程关闭 `S` 中所有已开的文件夹窗口。
7. 磁盘不变量：整个事务内不调用 fs API（封面缓存清理在事务外且仅限 `cover/folders/` 命名空间）。

**资源移动（moveResourcesToFolder）和文件夹移动（moveFolder）均不删除 resource_activity**——资源仍存在，仅归属变更。

**promote 不删除 resource_activity**——资源仍存在，仅 parentFolderId 变更。

#### 3.3.4 删除预览令牌（previewToken）

##### 所有权

previewToken 的**全部生命周期**（创建、存储、校验、消费）属于：

```
electron/database/resource-folder-repository.js
```

`resource-folder-handlers.js` **不持有** Token Map，**不计算**权威 fingerprint。handler 仅负责：senderFrame 校验 → 输入形态校验 → sourceOpId 校验 → 调用 Repository → 成功提交后广播。

##### Renderer 接收的 DeletePreview

```ts
interface DeletePreview {
  folderId: string
  folderName: string
  isLeaf: boolean
  counts: {
    directChildFolders: number
    directResources: number
    descendantFolders: number
    descendantResources: number
  }
  /** 不透明令牌 */
  previewToken: string
  generatedAt: string
}
```

##### 主进程 Token 记录（Repository 模块级 Map）

```ts
interface PreviewTokenRecord {
  folderId: string
  pageId: string
  snapshotFingerprint: string   // SHA-256 hex
  expiresAt: number             // Date.now() + TTL
  used: boolean
}

// 模块级（非 export），Map<string, PreviewTokenRecord>
const previewTokens = new Map()
```

##### fingerprint 计算（确定性序列化）

```js
const crypto = require('crypto')

function compareTuple(a, b) {
  const len = Math.min(a.length, b.length)
  for (let i = 0; i < len; i++) {
    const sa = String(a[i])
    const sb = String(b[i])
    if (sa < sb) return -1
    if (sa > sb) return 1
  }
  return a.length - b.length
}

function computeSnapshotFingerprint(folderId, pageId, folders, resources) {
  // folders: Array<{id: string, parentFolderId: string|null}>
  // resources: Array<{canonicalResourceType: string, resourceId: string, parentFolderId: string|null}>
  const sortedFolderEdges = folders
    .map(f => [f.id, f.parentFolderId ?? null])
    .sort(compareTuple)

  const sortedResourceEdges = resources
    .map(r => [r.canonicalResourceType, r.resourceId, r.parentFolderId ?? null])
    .sort(compareTuple)

  const fingerprintInput = JSON.stringify([
    folderId,
    pageId,
    sortedFolderEdges,
    sortedResourceEdges
  ])

  return crypto.createHash('sha256').update(fingerprintInput, 'utf8').digest('hex')
}
```

`compareTuple` 使用代码点字符串比较，不依赖系统 locale。相同逻辑状态始终产生相同 fingerprint。资源等量交换（移出 A、移入 B）→ sortedResourceEdges 不同 → fingerprint 不同。文件夹等量替换（删除 X、新建 Y）→ sortedFolderEdges 不同 → fingerprint 不同。

##### getFolderDeletePreview

1. 获取数据库连接。
2. BFS 收集子树 folderId 全集 + 每个 folder 的 parentFolderId。
3. 收集子树资源三元组 `(canonicalResourceType, resourceId, parentFolderId)`。
4. `computeSnapshotFingerprint(folderId, pageId, folders, resources)`。
5. `previewToken = crypto.randomUUID()`。
6. `previewTokens.set(previewToken, { folderId, pageId, snapshotFingerprint, expiresAt: Date.now() + 120000, used: false })`。
7. `db.close()`。
8. 返回 `{ ok: true, data: DeletePreview }`。

##### deleteFolder 事务内 Token 消费

进入 IMMEDIATE 事务**之前**：

1. 从模块级 `previewTokens` Map 读取 record。
2. token 不存在 → `{ ok: false, code: 'CONCURRENT_MODIFICATION' }`。
3. `Date.now() > record.expiresAt` → `previewTokens.delete(token)` → `CONCURRENT_MODIFICATION`。
4. `record.used === true` → `CONCURRENT_MODIFICATION`。
5. `record.folderId !== folderId` → `CONCURRENT_MODIFICATION`。
6. **立即标记 `record.used = true` 并从 Map 删除**（`previewTokens.delete(token)`）——此步骤在事务开始前完成。后续无论 fingerprint 是否一致、事务是否成功，token 均已消费。

进入 IMMEDIATE 事务：

7. 重新 BFS 收集 `S'` 和资源三元组 `R'`。
8. `currentFingerprint = computeSnapshotFingerprint(folderId, pageId, ...)`。
9. `currentFingerprint !== record.snapshotFingerprint` → `CONCURRENT_MODIFICATION`，零写入。
10. 指纹一致 → 执行 §3.3.2 或 §3.3.3 的级联删除。

**无论删除成功还是失败，token 均已被消费。UI 收到任何非 ok 结果后必须重新调用 `folder-delete-preview` 获取新 token。**

##### Token 生命周期管理（机会式 + 有界，无定时器）

- Map 最大容量：**500 条**。
- TTL：**120 秒**。
- **每次** `getFolderDeletePreview` 调用时，遍历 Map 删除所有过期条目（机会式清理）。清理后再插入新 token。
- **每次** `deleteFolder` 读取 token 时，若发现过期则立即删除并返回 `CONCURRENT_MODIFICATION`。
- 插入时若 Map.size ≥ 500：遍历找出 `expiresAt` 最小的条目删除（最早到期淘汰），然后插入。
- **不使用 `setInterval`**——不引入定时器生命周期问题。进程退出时 Map 自然释放。
- Repository 测试通过注入 `__setNowFn` 控制时间，**禁止真实等待 120 秒**。

##### Leaf-token 简化

叶子文件夹的 `getFolderDeletePreview` 同样生成 previewToken，fingerprint 仅含 folderId 自身。删除时事务内重新确认仍是叶子——若出现子项 → `DELETE_STRATEGY_REQUIRED`。

### 3.4 移动资源——强制逐项乐观并发

#### 3.4.1 核心接口

```ts
interface ResourceMoveItem {
  resourceType: string
  resourceId: string
  /** 必传，含 null 显式 */
  expectedOldParentFolderId: string | null
}

interface MoveResourcesInput {
  items: ResourceMoveItem[]
  targetFolderId: string | null
  sourceOpId: string
}
```

`expectedOldParentFolderId` 键必须显式存在（`'expectedOldParentFolderId' in item`），缺失 → `INVALID_INPUT`。

#### 3.4.2 事务流程

单 IMMEDIATE 事务内：

1. 输入校验：`items` ≤ 500、去重。
2. 目标校验：null 合法或 folder 存在。
3. **逐资源 CAS**：`requestedIdentity` → `table` → 读真实行 → `actualIdentity` → `actualIdentity === requestedIdentity` → `expectedOldParentFolderId` 比对 → pageId 兼容。多表命中 → `AMBIGUOUS_RESOURCE_ID`。任一失败 → `CONCURRENT_MODIFICATION`/`RESOURCE_TYPE_MISMATCH`/...。
4. 全部通过：逐资源 `json_set(jsonData,'$.parentFolderId', ?targetFolderId)`。
5. 整批原子。

**资源移动不删除 resource_activity**。

#### 3.4.3 既有 assign 的兼容路径

现有 `assignResourceToFolder` / `assignManyResources` 内部委托 `moveResourcesToFolder` 统一 CAS 路径，传递 `expectedOldParentFolderId: null`。

### 3.5 audio/audioFolder 共表与非资源表防线

- 所有表名仅经 `resolveTableName` / `legacyPageIdToPageTableName` 派生。
- 兼容表集合 `Set` 去重。
- `settings` / `user` 不可能出现在 PAGE_COMPATIBLE_RESOURCE_TYPES 派生集中。

---

## 四、IPC 与公开契约

### 4.1 通道全表

| 通道 | 状态 | 输入 | sourceOpId | senderFrame | 广播 |
|---|---|---|---|---|---|
| `folder-create` | 修改 | `{pageId, resourceType, folder{..., parentFolderId?}, sourceOpId}` | **必填** | **必校验** | `create` |
| `folder-update` | **修改** | `{folderId, updates, sourceOpId}` | **必填** | **必校验** | `update` |
| `folder-get` | 不变 | `{folderId}` | 不需要 | **必校验** | 无 |
| `folder-list` | 不变 | `{pageId, resourceType}` | 不需要 | **必校验** | 无 |
| `folder-delete` | 修改 | `{folderId, strategy?, previewToken?, sourceOpId}` | **必填** | **必校验** | `delete-promote`\|`delete-purge` |
| `folder-move` | **新增** | `{folderId, targetParentFolderId: string\|null, expectedOldParentFolderId: string\|null, sourceOpId}` | **必填** | **必校验** | `move` |
| `folder-move-resources` | **新增** | `MoveResourcesInput` | **必填** | **必校验** | `resources-moved` |
| `folder-tree-children` | **新增** | `{pageId, parentFolderId: string\|null}` | 不需要 | **必校验** | 无 |
| `folder-ancestors` | **新增** | `{folderId}` | 不需要 | **必校验** | 无 |
| `folder-child-counts` | **新增** | `{pageId, folderIds: string[]}` | 不需要 | **必校验** | 无 |
| `folder-delete-preview` | **新增** | `{folderId}` | 不需要 | **必校验** | 无 |
| `folder-tree-search` | **新增** | `{pageId, query, limit?}` | 不需要 | **必校验** | 无 |
| `folder-children` | 不变 | `{folderId}` | 不需要 | **必校验** | 无 |
| `folder-assign` | **修改** | `{resourceId, resourceType, folderId, sourceOpId}` | **必填** | **必校验** | `resources-moved` |
| `folder-unassign` | **修改** | `{resourceId, resourceType, sourceOpId}` | **必填** | **必校验** | `resources-moved` |
| `folder-assign-many` | **修改** | `{resourceIds, folderId, sourceOpId}` | **必填** | **必校验** | `resources-moved` |
| `folder-cover-stage` | 不变 | `{folderId, coverMode, operationId, ...}` | 不需要 | **必校验** | 不广播 |
| `folder-cover-finalize` | **修改** | `{folderId, stagingToken, expectedOperationId, sourceOpId}` | **必填** | **必校验** | `update` |
| `folder-cover-discard` | 不变 | `{folderId, stagingToken, expectedOperationId}` | 不需要 | **必校验** | 不广播 |
| `folder-cover-clear` | **修改** | `{folderId, sourceOpId}` | **必填** | **必校验** | `update` |
| `folder-cover-staging-preview` | 不变 | `{folderId, stagingToken}` | 不需要 | **必校验** | 无 |
| `folder-sync-tags` | **修改** | `{folderId, targetResourceIds, sourceOpId}` | **必填** | **必校验** | `update` |

全部 22 个通道强制执行 senderFrame 校验。采用 `validate-sender-frame.js` 的 `validateSenderFrame(event)` 统一函数。

**11 个最终数据库写通道**（均须 sourceOpId + 广播）：

| # | 通道 | changeType |
|---|---|---|
| 1 | `folder-create` | `create` |
| 2 | `folder-update` | `update` |
| 3 | `folder-delete` | `delete-promote`\|`delete-purge` |
| 4 | `folder-assign` | `resources-moved` |
| 5 | `folder-unassign` | `resources-moved` |
| 6 | `folder-assign-many` | `resources-moved` |
| 7 | `folder-cover-finalize` | `update` |
| 8 | `folder-cover-clear` | `update` |
| 9 | `folder-sync-tags` | `update` |
| 10 | `folder-move` | `move` |
| 11 | `folder-move-resources` | `resources-moved` |

标记"修改"的存量通道（update/assign/unassign/assign-many/cover-finalize/cover-clear/sync-tags）是因为**输入新增 sourceOpId 字段**且成功后新增广播——即使 Repository 调用逻辑不变，IPC 契约已变。

### 4.2 每个输入的校验规则

- **senderFrame**：所有 22 通道第一行执行，失败 → `UNAUTHORIZED` 封套，零 Repository 调用、零数据库访问、零广播。
- **形态**：`isPlainObject`；`folderId`/`parentFolderId`/`targetFolderId` 必须 `null` 或匹配 `FOLDER_ID_RE`；`pageId` ∈ `ALLOWED_PAGE_IDS`；`resourceType` 必须过 `resolveTableName`。
- **数组**：`Array.isArray` + 去重 + 上限（resourceIds/folderIds ≤500）+ 逐元素 ≤128 字符。
- **`expectedOldParentFolderId`**：键必须显式存在。
- **`strategy`**：∈ `{'promote', 'purge-records'}`。
- **`previewToken`**：`typeof === 'string' && length > 0 && length <= 256`。
- **`query`**：trim 后 1–128 字符。
- **`sourceOpId`**：11 个写通道必填，UUID v4 格式（36 字符）。
- **Renderer 永不提供表名**。

### 4.3 公开错误码

| 错误码 | 含义 |
|---|---|
| `UNAUTHORIZED` | senderFrame 校验失败 |
| `INVALID_INPUT` | 参数形态/长度/白名单/必填缺失 |
| `INVALID_RESOURCE_TYPE` | resourceType 无法通过白名单 |
| `RESOURCE_TYPE_MISMATCH` | 资源真实类型与目标不兼容，或请求身份与库内真实身份不一致 |
| `AMBIGUOUS_RESOURCE_ID` | 同一 resourceId 在多个表中命中 |
| `FOLDER_NOT_FOUND` | 文件夹不存在 |
| `TARGET_NOT_FOUND` | 目标父文件夹不存在 |
| `PAGE_MISMATCH` | 跨页面操作 |
| `SELF_PARENT` | 目标父为自身 |
| `DESCENDANT_TARGET` | 目标在自身子树内 |
| `MAX_DEPTH_EXCEEDED` | 操作将导致深度超 64 层 |
| `CONCURRENT_MODIFICATION` | CAS 冲突 / previewToken 指纹不一致 / token 过期或已使用 |
| `DELETE_STRATEGY_REQUIRED` | 非叶子文件夹删除缺少 strategy 或 previewToken |
| `SUBTREE_TOO_LARGE` | 子树节点数超过 10000 |
| `DATABASE_BUSY` | SQLite 写锁竞争 |
| `DATABASE_ERROR` | 未知异常（脱敏） |

`NESTING_NOT_SUPPORTED` 退役。

### 4.4 folders-changed 广播

```ts
interface FoldersChangedPayload {
  changeType:
    | 'create'
    | 'update'
    | 'move'
    | 'delete-promote'
    | 'delete-purge'
    | 'resources-moved'
  pageId: string
  folderId?: string
  affectedFolderIds?: string[]
  invalidateScope: 'nodes' | 'page'
  sourceOpId: string
  seq: number
}
```

**广播规则**：

1. 写事务成功提交后恰好广播一次。事务失败/CAS 失败/参数失败/UNAUTHORIZED 均不广播。
2. **seq**：`let broadcastSeq = 0`，每次广播前 `++broadcastSeq`，严格单调。
3. `affectedFolderIds` ≤ 200。超限时 `affectedFolderIds` 设为 `[]`，`invalidateScope = 'page'`，`changeType` 保持原枚举值不变。
4. 正常情况：`invalidateScope = 'nodes'`。
5. **pendingOpIds 管理**（Renderer 端）：
   - 写 IPC 调用前 `pendingOpIds.add(sourceOpId)`
   - 收到匹配广播后 `pendingOpIds.delete(sourceOpId)`
   - 写 IPC 返回错误时 `pendingOpIds.delete(sourceOpId)`
   - 30 秒超时兜底：`setTimeout(() => pendingOpIds.delete(sourceOpId), 30000)`
6. 防回声环：广播处理只触发读刷新。
7. **lastSeq 初始化**：注册时 `lastSeq = 0`。
8. **disposer**：`onFoldersChanged(callback)` 返回 disposer。`onBeforeUnmount` 必须调用。
9. **unmount 后安全**：disposer + `isDisposed` 闸门。

### 4.5 preload / global.d.ts / composable 增量

两份 preload 同步新增：

- `folderMove(input)` / `folderMoveResources(input)` / `folderTreeChildren(input)` / `folderAncestors(input)` / `folderChildCounts(input)` / `folderDeletePreview(input)` / `folderTreeSearch(input)` / `onFoldersChanged(callback)` → disposer

全部现有写通道的 preload 函数签名增加 `sourceOpId` 参数。

`src/global.d.ts`：所有新类型（`MoveResourcesInput`、`ResourceMoveItem`、`DeletePreview`、`FolderTreeSearchHit`、`BreadcrumbNode`、`FoldersChangedPayload` 等）。全部现有写通道的 global 签名增加 `sourceOpId`。

composables：`useResourceFolders` 增薄封装；新增 `useFolderTree.ts`。

---

## 五、树形 UI

### 5.1 总体形态

- **分类页**：保留"根级文件夹卡片 + 资源网格"。文件夹卡展开区升级为 `FolderTreeChildren`（子文件夹卡区 + 子资源网格区）。顶层资源网格语义不变（已归属资源仍显示），树是叠加的导航结构。
- **独立文件夹窗口**：同一套 `FolderTreeChildren` + 新增 `FolderBreadcrumb` 头部。
- `FolderTreeChildren` 自引用渲染子层，只渲染已展开节点，深度受 `MAX_FOLDER_DEPTH` 硬上限。

### 5.2 展开状态与懒加载

`useFolderTree.ts`：`expandedIds: Set<folderId>`、`childrenCache: Map`、每节点独立 `loading/error/warning` + 递增 `token`、`dispose()`。展开时才拉取；折叠不清缓存。`folders-changed` 精准失效。

### 5.3 面包屑、路径定位与高亮

- `FolderBreadcrumb`：`folder-ancestors` 渲染"页面根 / A / B / 当前"。
- `locateFolder(folderId)`：祖先链 → 逐级 `expandedIds` → `scrollIntoView` + 高亮 2s。
- 窗口模式面包屑尾段加粗；分类页展开节点沿用 `folder-card--expanded` 样式。

### 5.4 创建子文件夹、移动、解除归属入口

- 文件夹卡右键菜单新增：`createSubfolder`（携带 `parentFolderId`）、`moveFolderAction`（树形 Picker）。
- 资源卡菜单：`assignToFolder / moveToFolder / unassignFromFolder`；多选 `batchMoveToFolder` / `batchUnassignFromFolder`。

### 5.5 FolderPickerDialog 升级与删除确认

**Picker**：懒加载树，禁用自身/已展开后代/超深目标。UI 禁用是体验优化，主进程校验是安全边界。

**删除确认**：`FolderDeleteConfirmDialog` 替换 `confirm()`。

- 打开即调 `folder-delete-preview` 显示预览数据。
- **叶子**："删除此文件夹？"→ `deleteFolder({folderId, strategy: 'promote'})`。
- **非叶子**：选项 A"仅删除此文件夹（子项上移到父级）"（`promote`）。选项 B"从管理器移除整个子树"（`purge-records`），必须勾选"我了解这只删除管理器记录，磁盘文件不受影响"。确认时携带 `previewToken`。
- 失败（`DELETE_STRATEGY_REQUIRED` / `CONCURRENT_MODIFICATION`）→ toast + 重新预览（新 token）。
- 文案明确"不会删除、移动或修改磁盘上的任何真实文件"。

### 5.6 两种 defaultOpenMode

| 场景 | `expand` | `window` |
|---|---|---|
| 分类页点击文件夹卡 | 原位展开/折叠 | 开/聚焦专属窗口 |
| 文件夹窗口内点击子文件夹卡 | 窗口内原位展开 | 为子文件夹开另一专属窗口 |
| 面包屑点击祖先 | —（面包屑与 openMode 无关） | 窗口内 scope 切换到该祖先 |
| 右键菜单 | `expandFolderInline` | `openFolderInWindow` |

窗口身份 = 打开时的锚定 folderId 不变，窗口内导航只是视图 scope 变化。

### 5.7 其它 UI 约定

新增文案走 i18n 四语言 key（`folders.tree.*`）。拖拽不在第 15 阶段范围。磁盘目录不变量。空节点/加载中/错误/并发冲突态复用现有骨架屏/错误/重试分支。

---

## 六、搜索

### 6.1 架构：SQL 预筛选 + JS 层 Unicode 匹配

SQLite 的 `lower()` 仅处理 ASCII，`LIKE` 无法 NFC/NFD 等价。实际文本匹配移至 Repository JavaScript 层，数据库仅做安全结构性过滤。

### 6.2 搜索入口

```
searchFolderTree({ pageId, query, limit? })
```

- `query`：Render 端 `trim().normalize('NFC')` 后传入，1–128 字符
- `limit`：默认 100，上限 200

### 6.3 统一结果类型

```ts
type FolderTreeSearchHit =
  | {
      kind: 'folder'
      folder: ResourceFolderData
      ancestors: BreadcrumbNode[]
    }
  | {
      kind: 'resource'
      resourceType: string
      resourceId: string
      resource: Record<string, unknown>
      parentFolderId: string | null
      ancestors: BreadcrumbNode[]
      recovered?: boolean
    }

interface BreadcrumbNode {
  id: string
  name: string
  pageId: string
  parentFolderId: string | null
  recovered?: boolean
}
```

### 6.4 数据库查询

**文件夹候选**：`SELECT id, pageId, resourceType, jsonData FROM resource_folders WHERE pageId = ? AND json_valid(jsonData) = 1`。malformed JSON 跳过，计入 `skippedInvalidRows`。

**资源候选**：表集合由 `PAGE_COMPATIBLE_RESOURCE_TYPES[pageId]` → `resolveTableName` → `Set` 去重产生。对每个去重后的表名 `t`：`SELECT id, jsonData FROM "t" WHERE json_valid(jsonData) = 1`。malformed JSON 跳过，计入 `skippedInvalidRows`。

better-sqlite3 是同步 API。候选收集在同一连接内按表顺序依次执行——非并行。

### 6.5 JS 层匹配

```
const normalizedQuery = query.normalize('NFC').toLocaleLowerCase()

function matches(text) {
  return String(text).normalize('NFC').toLocaleLowerCase().includes(normalizedQuery)
}
```

对文件夹候选：匹配 `matches(jsonData.name)` 或 `jsonData.tags` 中任一 tag 满足 `matches(tag)`。

对资源候选：匹配 `matches(jsonData.name)` 或 `jsonData.tags` 中任一 tag 满足 `matches(tag)`。

特点：`%`/`_`/`\` 天然作为普通字符（`String.includes` 不解释为通配符）。`normalize('NFC')` 保证组合型字符等价。`toLocaleLowerCase()` 覆盖 ASCII 大小写。

### 6.6 祖先链构建

- **文件夹命中**：迭代上溯（memo Map 共享前缀 + visited + 步数上限）。
- **资源命中**：`parentFolderId === null` → 祖先链为空 `[]`。合法 parent → 迭代上溯。孤儿/损坏 → 祖先链为空 + `recovered: true`，不死循环。

### 6.7 截断与排序

文件夹命中 + 资源命中合并 → 按相关度排序（名称精确 > 前缀 > 包含 > tag 匹配）→ 总命中超过 `limit` → `truncated: true`。limit 在合并排序后应用。

### 6.8 搜索态交互

点击命中 → 退出搜索态 → 恢复快照 → `locateFolder`。搜索期间收到 `folders-changed` → 以相同 query 重发（带 requestId 防陈旧）。清除搜索 → 恢复进入前展开状态。

### 6.9 搜索测试覆盖

| 场景 | 预期 |
|---|---|
| 数据库存 NFC、查询 NFC | 命中 |
| 数据库存 NFD、查询 NFC | 命中 |
| 数据库存 NFC、查询 NFD | 命中 |
| 中文 "学习资料" | 命中 |
| 日文 "アニメ" | 命中 |
| ASCII 大小写 "README" vs "readme" | 命中 |
| literal `%` 搜索 "100% 完成" | 精确匹配 |
| literal `_` 搜索 "a_b" | 精确匹配 |
| literal `\` 搜索 "C:\path" | 精确匹配 |
| malformed 文件夹 jsonData | 安全跳过，计入 skippedInvalidRows |
| malformed 资源 jsonData | 安全跳过，计入 skippedInvalidRows |
| 根资源（parentFolderId=null） | 命中、祖先链为空 |
| 嵌套资源 | 命中、完整祖先链 |
| 孤儿资源（parent 不存在） | recovered: true、不死循环 |
| 循环损坏路径 | visited 检测、不死循环 |
| 同 ID 不同资源类型在各自 pageId 搜索 | 各自独立 |
| 快速连续搜索 A→B→C | 仅 C 写入（requestId 防陈旧） |

---

## 七、跨窗口同步

### 7.1 广播实现

复用 `category-handlers.broadcast` 模式。`seq` 主进程单调递增。`sourceOpId` 回声抑制 + 30s 超时兜底。`affectedFolderIds` ≤200 → `invalidateScope: 'nodes'`，>200 → `invalidateScope: 'page'`。

### 7.2 防旧异步覆盖

每节点 token + `dispose()`；搜索请求 `requestId`；广播重载带新 token。

### 7.3 同一节点并发行为

- 写-写：IMMEDIATE 事务序列化；后到者 CAS 失败 → `CONCURRENT_MODIFICATION`，不自动重试。
- 写-读：已提交状态；晚到读被 token 丢弃。
- 已被删除：`FOLDER_NOT_FOUND` → 节点从本地树移除。

### 7.4 窗口生命周期

- purge 成功后：`onFoldersDeleted(folderIds[])` 关闭子树所有窗口。
- 渲染端：`onBeforeUnmount` 清理 disposer + debounce timer。
- **无 setInterval**：previewToken 使用机会式清理，不引入定时器。

---

## 八、兼容和迁移

### 8.1 现有数据零损迁移

所有既有行 `parentFolderId: null` → 自动为根，零改写。

### 8.2 迁移 005：`005-folder-parent-index.js`（版本 5）

文件路径：`electron/database/migrations/migrations/005-folder-parent-index.js`

#### up(db)

```sql
CREATE INDEX IF NOT EXISTS idx_resource_folders_parent
  ON resource_folders(
    pageId,
    CASE
      WHEN json_valid(jsonData) = 1
      THEN json_extract(jsonData, '$.parentFolderId')
      ELSE NULL
    END
  );
```

#### validate(db)

```js
// 1. sqlite_master 中索引存在且 SQL 含 json_valid
// 2. PRAGMA index_list 确认
// 3. PRAGMA index_xinfo 确认列序 [pageId, <expr>]
// 4. idx_resource_folders_page 未被破坏
// 5. resource_folders 表存在
// 6. REQUIRED_RESOURCE_TABLES 10 表仍存在
```

validate() 不校验行数。数据不改写由测试前后对比证明。

#### 查询与索引一致性

新增树查询使用 CASE 表达式命中新索引。既有裸 `json_extract` 查询路径保持不变（仍走 `idx_resource_folders_page` 前缀 + 行内过滤）。

#### 迁移约束

迁移脚本不设置 `PRAGMA user_version`（由 runner 设置）。测试仅用 `:memory:` 或临时文件库。

#### 注册

在 `electron/database/migrations/index.js` 中 `MIGRATIONS` 数组追加 005。

---

## 九、测试方案

### 9.1 总原则

延续三种既有 DB 注入惯例。所有数据库测试仅用 `:memory:` 或独立临时目录库。每文件 SaveData 隔离断言。

### 9.2 测试矩阵

#### `resource-folder-tree-repository.spec.ts`（新，≈45 例）

**多层构建**（4 例）：1/2/10/64 层成功；65 层 `MAX_DEPTH_EXCEEDED`。

**移动文件夹**（8 例）：根↔子、子树迁移、移动后改名不丢 parentFolderId、全元数据保留。SELF_PARENT / DESCENDANT_TARGET / TARGET_NOT_FOUND / PAGE_MISMATCH / 超深。

**移动并发**（3 例）：expectedOldParentFolderId 不符 → CONCURRENT_MODIFICATION 零写入；两次顺序移动第二次失败；删除后移动 → FOLDER_NOT_FOUND。

**共表身份**（4 例）：请求 audioFolder 库内 audio → MISMATCH；请求 audio 库内 audioFolder → MISMATCH；animation 归一 videoFolder 通过；伪造身份被拒绝。

**资源移动**（5 例）：单个/批量跨层、null 批量解除、CAS 冲突、批内失败全体回滚、isFavorite/tags/metadata 保留。

**旧数据兼容**（3 例）：缺失键视为根、非法值归一 null、孤儿 recovered。

**删除策略强制**（3 例）：非叶子缺 strategy → DELETE_STRATEGY_REQUIRED；叶子缺省 promote 成功；叶子预览后有子项插入 → DELETE_STRATEGY_REQUIRED。

**previewToken**（9 例）：
- token 不存在/过期/已使用 → CONCURRENT_MODIFICATION
- 资源等量交换（移出 A、移入 B）→ fingerprint 不同 → CONCURRENT_MODIFICATION
- 文件夹等量替换（删除 X、新建 Y）→ fingerprint 不同 → CONCURRENT_MODIFICATION
- token 重放（同一 token 两次提交）→ 第二次 CONCURRENT_MODIFICATION（事务前已删除）
- 进程重启 token 失效
- 确认后成功删除，token 已消费
- 修改任意 folderId/parentId/resourceType/resourceId/resource parent 均改变 fingerprint
- 不同数据库返回顺序产生相同 fingerprint
- 删除失败后 token 已消费，UI 需重新预览

**计数与深链**（6 例）：`getFolderChildCounts` 批量正确；audio 共表只计一次；2000 节点 + 64 深链；祖先查询 ≤65 次点查；损坏自环不死循环。

#### `resource-folder-tree-delete.spec.ts`（新，≈26 例）

**promote**（4 例）：子项上移；根级等价旧语义；单事务回滚；不删除 resource_activity。

**purge-records 预览快照**（5 例）：previewToken 不存在/过期/已使用/重放；资源等量交换 + 文件夹等量替换 → fingerprint 不一致。

**purge-records 级联清理**（10 例）：
- 子树文件夹行 + 资源行删除
- isFavorite 自动消失（无需额外 DELETE）
- category_members 按 (resourceType, resourceId) 删除
- category_pending_members 候选读取 + 规范化 + 按主键删除
- 页面索引候选读取 + 规范化 + 按主键删除（含历史别名 resourceType='game'/'games'）
- resource_activity 候选读取 + 规范化 + 按主键 id 删除
- 同 resourceId 不同 resourceType 隔离删除（各关联记录独立保留）
- 资源移动不删除 resource_activity
- promote 不删除 resource_activity

**磁盘不变量**（3 例）：零文件系统调用；封面缓存仅限 `cover/folders/`；超大子树分块。

**策略校验与 Token 生命周期**（4 例）：未知 strategy → INVALID_INPUT；叶子缺省 promote 成功；TTL 过期；Map 超容量 LRU 淘汰。

#### `migration-005-folder-parent-index.spec.ts`（新，≈12 例）

- v4 临时库含 malformed JSON → v4→v5 成功；坏行保持原样
- 合法行可正常使用 CASE 索引查询
- 索引 SQL 含 `json_valid` 保护
- `PRAGMA index_xinfo` 验证表达式列
- `PRAGMA index_list` 验证索引名
- `idx_resource_folders_page` 未被破坏
- `user_version` 由 runner 设置（迁移体不设，失败回滚仍为 4）
- 数据不改写前后对比；空库 0→v5；幂等重复运行

#### `resource-folder-tree-ipc.spec.ts`（新，≈34 例）

**senderFrame 全通道**（22 例）：每条通道逐一非法 sender → UNAUTHORIZED + 零 Repository 调用 + 零数据库访问。

**参数校验**（8 例）：`expectedOldParentFolderId` 键缺失 → INVALID_INPUT；`sourceOpId` 非法（非 UUID/长度不对/非法字符）→ INVALID_INPUT 不触库；resourceType 伪造 settings/user → INVALID_RESOURCE_TYPE 零 SQL；非法形态/pageId 含 `custom-*` → INVALID_INPUT 不触库。

**错误脱敏**（2 例）：注入 SQL 错误/路径异常 → 不含 SQL 关键词/盘符/堆栈；SQLITE_BUSY → DATABASE_BUSY。

**批量原子性**（2 例）：部分失败 → 全体回滚 + `failedResourceId`。

#### `folder-tree-ui.spec.ts`（新，≈34 例）

**useFolderTree**（8 例）：多节点独立展开/折叠；懒加载只发一次；A/B 并发互不覆盖；晚到按 token 丢弃；`dispose()` 全丢弃；`folders-changed` 精准失效。

**搜索**（8 例）：文件夹/资源名命中含祖先链；根资源祖先空；孤儿 recovered；点击定位恢复快照；requestId 防陈旧；truncated 提示；malformed JSON 跳过。

**面包屑**（3 例）：祖先链渲染/点击/64 层中段折叠。

**FolderTreeChildren**（3 例）：三层嵌套展开；1000 子资源 24/批；子文件夹 >48 分批。

**Picker**（4 例）：树形懒加载；禁用自身/已展开后代/超深；未展开后代主进程拒绝 toast；"页面根"选项。

**删除确认对话框**（5 例）：叶子简化确认；非叶子预览计数 + 策略 B 勾选；两策略各自 emit（含 previewToken）；CONCURRENT_MODIFICATION 后重新预览。

**defaultOpenMode**（3 例）：expand 原位展开；window 开新窗口；窗口内面包屑导航切 scope。

#### `folder-tree-sync.spec.ts`（新，≈18 例）

- 广播 fan-out：写成功恰好一次、全窗口收到、destroyed 跳过
- seq 单调：乱序/重复事件丢弃
- sourceOpId 回声抑制（发起窗口不重复刷新）
- pendingOpIds 超时兜底 30s（不泄漏）
- affectedFolderIds 超 200 → invalidateScope:'page' 全页失效
- changeType 不拼接后缀
- Renderer 重载后 lastSeq=0 初始化
- purge 后 onFoldersDeleted 关闭子树全部窗口
- unmount 后广播不再触发状态写
- cover-stage/discard 不触发广播
- cover-finalize/clear/sync-tags 触发 changeType='update' 广播
- folder-update/assign/unassign/assign-many 新增 sourceOpId 后正确广播

#### 契约与安全回归（≈12 例）

- 渲染端常量与主进程同步
- 两份 preload 与 global.d.ts 新增 API 同名同集
- 全部旧写通道 preload 签名增加 sourceOpId 参数
- `resource-folder-model.spec.ts`：sanitizeParentFolderId/serialize/deserialize 新语义
- `preload-contract.spec.ts`：新 API 及两份 preload 契约
- `folder-cover-ui.spec.ts`：finalize/clear 的 sourceOpId 和广播回归
- `resource-folder-ui.spec.ts`：sync-tags/assign-many 等输入新增 sourceOpId 后期望

#### 既有测试更新（≈14 例）

- `resource-folder-repository.spec.ts`：删除/改写 NESTING_NOT_SUPPORTED 相关 5 例
- `resource-folder-ipc.spec.ts`：存量通道 sourceOpId 新增后参数校验更新 ≈4 例
- `folder-inline-expand.spec.ts`：单展开 → 多展开语义改写 ≈5 例

### 9.3 估算汇总

新增 ≈**169** 例 + 更新 ≈14 例；新增测试文件 6 个；修改既有测试文件 ≥6 个（含 preload-contract、folder-cover-ui、resource-folder-ui）。覆盖全部场景。

---

## 十、实施清单

### 10.1 完整文件清单

**批次 1：数据层 + 迁移**

| # | 路径 | 状态 | 职责 |
|---|---|---|---|
| 1 | `electron/database/resource-folder-repository.js` | 修改 | 8 处 null 强制解除；新增 moveFolder/moveResourcesToFolder/listFolderChildren/getFolderAncestors/getFolderChildCounts/getFolderDeletePreview/searchFolderTree/deleteFolder 双策略；迭代遍历助手；**previewToken Map（模块级）+ fingerprint 计算**；常量 |
| 2 | `electron/database/migrations/migrations/005-folder-parent-index.js` | **新增** | CASE 表达式索引迁移 + validate |
| 3 | `electron/database/migrations/index.js` | 修改 | 注册 005 |

**批次 2：IPC + preload + 类型**

| # | 路径 | 状态 | 职责 |
|---|---|---|---|
| 4 | `electron/ipc/resource-folder-handlers.js` | 修改 | 新增 7 通道 + folder-create/delete 扩展；全部 22 通道 senderFrame 校验；sourceOpId 校验（11 个写通道）；folders-changed broadcast。**不持有** previewToken Map |
| 5 | `electron/main.js` | 修改 | lifecycleCallbacks 扩展 onFoldersDeleted（子树关窗） |
| 6 | `electron/window/folder-window.js` | 修改 | 暴露批量关闭 |
| 7 | `electron/preload.js` | 修改 | +8 新 API + 全部写通道增加 sourceOpId 参数 + onFoldersChanged |
| 8 | `public/preload.js` | 修改 | 同上镜像 |
| 9 | `src/global.d.ts` | 修改 | 全部新类型 + 全部写通道签名增加 sourceOpId |
| 10 | `src/types/ResourceFolder.ts` | 修改 | parentFolderId: string\|null；sanitize/serialize/deserialize 改造 |
| 11 | `src/constants/folderConstants.ts` | 修改 | +MAX_FOLDER_DEPTH、FOLDER_ID_RE 镜像 |

**批次 3：渲染层**

| # | 路径 | 状态 | 职责 |
|---|---|---|---|
| 12 | `src/composables/useFolderTree.ts` | **新增** | 树状态机：多节点展开/懒加载缓存/每节点 token/搜索快照恢复/locateFolder/广播失效/pendingOpIds 管理 |
| 13 | `src/composables/useResourceFolders.ts` | 修改 | 新 IPC 薄封装 +7；全部写调用增加 sourceOpId 生成 |
| 14 | `src/composables/useResourceFolderActions.ts` / `useInlineFolderMutationRefresh.ts` | 修改 | 移动/删除动作接新语义；写调用增加 sourceOpId |
| 15 | `src/components/FolderTreeChildren.vue` | **新增** | 子文件夹卡区 + 子资源网格自引用递归 |
| 16 | `src/components/FolderBreadcrumb.vue` | **新增** | 面包屑 |
| 17 | `src/components/FolderDeleteConfirmDialog.vue` | **新增** | 双策略确认 + previewToken 传递 |
| 18 | `src/components/FolderPickerDialog.vue` | 修改 | 平铺列表 → 懒加载树 |
| 19 | `src/components/ExpandableResourceFolderCard.vue` | 修改 | 菜单 +createSubfolder/moveFolderAction（含 sourceOpId 生成） |
| 20 | `src/components/ResourceFolderEditDialog.vue` | 修改 | 可选 parentFolderId 上下文 |
| 21 | `src/components/GenericResourceView.vue` | 修改 | 展开区换 FolderTreeChildren；菜单分发 + 批量移动；删除确认换对话框；计数换批量接口；全部写调用增加 sourceOpId；onFoldersChanged 接入 |
| 22 | `src/pages/FolderWindowPage.vue` | 修改 | 面包屑 + scope 内导航重载 |
| 23 | `src/locales/*`（4 语言文件） | 修改 | `folders.tree.*` 新 key |
| 24 | `src/utils/CoverManager.ts` | 修改 | folderCoverFinalize 和 folderCoverClear 生成并传递 sourceOpId |

**批次 4：测试**

| # | 路径 | 状态 | ≈用例 |
|---|---|---|---|
| 25 | `src/tests/resource-folder-tree-repository.spec.ts` | **新增** | 45 |
| 26 | `src/tests/resource-folder-tree-delete.spec.ts` | **新增** | 26 |
| 27 | `src/tests/migration-005-folder-parent-index.spec.ts` | **新增** | 12 |
| 28 | `src/tests/resource-folder-tree-ipc.spec.ts` | **新增** | 34 |
| 29 | `src/tests/folder-tree-ui.spec.ts` | **新增** | 34 |
| 30 | `src/tests/folder-tree-sync.spec.ts` | **新增** | 18 |
| 31 | `src/tests/resource-folder-repository.spec.ts` | 修改 | 更新 ≈5 |
| 32 | `src/tests/resource-folder-ipc.spec.ts` | 修改 | 更新 ≈4 |
| 33 | `src/tests/folder-inline-expand.spec.ts` | 修改 | 更新 ≈5 |
| 34 | `src/tests/preload-contract.spec.ts` | 修改 | 新 API 及两份 preload 契约 |
| 35 | `src/tests/folder-cover-ui.spec.ts` | 修改 | finalize/clear sourceOpId + 广播回归 |
| 36 | `src/tests/resource-folder-ui.spec.ts` | 修改 | sync-tags/assign-many 等 sourceOpId 期望 |

**批次 5：验证与报告**

- 全量测试×2、build、tsc、`node --check`、`git diff --check`、SHA-256 指纹核对
- 撰写 `results/15-result.md`

### 10.2 实施顺序

1→2→3（库层自洽）→ 4–11+24（契约层）→ 12–23（UI）→ 25–36（全量回归）。每批结束跑全量测试一次。

### 10.3 回滚策略

全程不 commit。每批开始前记录 `git diff --stat` 快照。回滚 = 新增文件删除 + 修改文件以批前暂存副本恢复。不使用 git checkout/restore/stash。

### 10.4 完成标准

1. `npm run test:run` 连续两次全绿（基线 1584 + 新增 ≈169，1 skipped 维持）
2. `npm run build` 通过
3. `npx tsc --noEmit --pretty false` 与 35 条历史基线逐条对比，新增诊断 = 0
4. 所有新增/修改的 Electron 侧 `.js` 文件逐个 `node --check` 通过
5. `git diff --check` 无空白错误
6. 自动化阶段真实 `SaveData/database.db` SHA-256 前后一致
7. 完成报告 `deepseek-tasks/results/15-result.md`

---

## 十一、手工回归方案

### 11.1 安全隔离方案

**禁止**：备份真实 SaveData → 启动项目修改真实数据库 → 完成后恢复。

**正确方案**：使用独立临时工作目录隔离。

1. 创建临时目录：
   ```powershell
   $tempDir = Join-Path $env:TEMP "grm-phase15-test\$(Get-Date -Format 'yyyyMMdd-HHmmss')"
   New-Item -ItemType Directory -Path (Join-Path $tempDir "SaveData") -Force
   ```
2. 放置测试用数据库文件到 `$tempDir\SaveData\database.db`。
3. 计算启动前真实数据库 SHA-256：
   ```powershell
   Get-FileHash "C:\Users\34036\Desktop\codex\GreenResourcesManager\green-resources-manager\SaveData\database.db" -Algorithm SHA256
   ```
4. 从临时目录启动 Electron：
   ```powershell
   $appPath = "C:\Users\34036\Desktop\codex\GreenResourcesManager\green-resources-manager"
   $electronExe = Join-Path $appPath "node_modules\electron\dist\electron.exe"

   Start-Process `
     -FilePath $electronExe `
     -ArgumentList "`"$appPath`"" `
     -WorkingDirectory $tempDir
   ```
   `-WorkingDirectory $tempDir` 使 `process.cwd()` 指向临时目录。`-ArgumentList` 传入项目绝对路径作为 Electron app 路径（而非 `"."`——因为 cwd 已变为临时目录）。

5. **启动前预检**（在隔离启动脚本中先运行只读检查）：
   ```js
   // 此脚本在临时 cwd 下运行，打印关键路径
   console.log('cwd:', process.cwd())
   // 应输出: $tempDir
   console.log('db path:', require('./electron/database/sqlite').getDatabasePath())
   // 应输出: $tempDir\SaveData\database.db
   ```
   若任一输出指向真实 SaveData 路径，禁止启动 Electron，标记手工回归**"未执行——缺少安全隔离入口"**。

6. 在隔离环境中执行完整手工回归。
7. 测试结束后再次计算真实数据库 SHA-256——**必须与启动前完全一致**。
8. 不新增生产环境可被任意指定数据库路径的后门。**不使用 `GRM_ACTIVITY_TEST_DB_PATH`**——它只隔离 resource_activity。

### 11.2 手工回归步骤概要

1. 隔离库中创建 games 页 A→B→C；验证展开/折叠、面包屑、计数。
2. 资源加入 C；解除归属回根。
3. A 开独立窗口；窗口内进入 B/C；主窗口移动资源，观察同步；两窗口并发移动复现 CONCURRENT_MODIFICATION。
4. 搜索名称与 Tag，命中展示祖先链，点击定位；清除恢复原展开。
5. 非叶子删除：缺 strategy → DELETE_STRATEGY_REQUIRED；正确路径 → 预览 → 确认 promote/purge → previewToken 流程验证。
6. audio 页重复 2–3（验证 audio/audioFolder 共表）。
7. 退出应用，比对真实数据库指纹——必须完全不变。

---

## 十二、v4 相对 v3 修订摘要

### 一、previewToken 所有权统一

1. **previewToken Map 明确属于 Repository**（`electron/database/resource-folder-repository.js`），不是 handler。
2. **`getFolderDeletePreview`** 负责：获取连接 → 收集权威子树状态 → 计算 fingerprint → 生成 token → 写入模块级 Map → 返回 DeletePreview。
3. **`deleteFolder`** 负责：从同一模块级 Map 读取并消费 token → 事务内重新计算 fingerprint → 比较后执行或返回错误。
4. **handler 不持有 Token Map**，不计算权威 fingerprint。handler 仅负责 senderFrame/输入形态/sourceOpId/调用 Repository/广播。
5. 删除报告中所有"handler 管理 previewToken Map"及"setInterval 在 registerFolderIpcHandlers 中注册"的描述。
6. Token 清理改为**机会式 + 有界**：每次创建和删除时清理过期项；插入达到上限淘汰最早到期项。**不使用 setInterval**，不引入定时器生命周期问题。
7. Repository 测试可通过注入 `__setNowFn` 测试 TTL，禁止真实等待。

### 二、fingerprint 确定性序列化修正

8. 废弃 `JSON.stringify(value, Object.keys(...).sort())`。
9. 改为明确的元组数组：`sortedFolderEdges` + `sortedResourceEdges`，使用 `compareTuple`（代码点字符串比较，不依赖 locale）排序。
10. `fingerprintInput = JSON.stringify([folderId, pageId, sortedFolderEdges, sortedResourceEdges])`。
11. `snapshotFingerprint = crypto.createHash('sha256').update(fingerprintInput, 'utf8').digest('hex')`。
12. 测试覆盖：不同 DB 返回顺序产生相同 fingerprint；修改任意 folderId/parentId/resourceType/resourceId/resource parent 改变 fingerprint。

### 三、token 消费顺序明确

13. token 不存在/过期/folderId 不符/已使用 → CONCURRENT_MODIFICATION。
14. **合法 token 在删除尝试开始时立即从 Map 删除**（事务开始前），而非"事务提交后清理"。
15. 随后 fingerprint 不一致、数据库忙、事务异常或删除成功，都不能再次使用该 token。
16. UI 收到任何删除失败后必须重新调用 preview。
17. 删除报告中"提交后才清理"与"失败也消费"的矛盾描述。

### 四、resource_activity 处理规则固定

18. **promote**：不删除 resource_activity（资源仍存在）。
19. **资源/文件夹移动**：不删除 resource_activity（资源仍存在）。
20. **purge-records**：对被删除资源按真实规范身份清理活动记录（候选读取 + canonicalResourceIdentity 归一 + 按主键 id 删除）。
21. 同 resourceId 不同类型的活动记录保留未删除类型。
22. 原因明确：`queryActivities()` 直接返回活动行不检查资源表，保留被删除资源活动产生幽灵记录。
23. 删除全部"备选方案""实施时再决定"措辞。

### 五、Electron 启动命令修正

24. 废弃 `"$appPath\node_modules\.bin\electron.cmd" -ArgumentList "."`
25. 改为：`$electronExe = "$appPath\node_modules\electron\dist\electron.exe"` + `-ArgumentList "`"$appPath`""` + `-WorkingDirectory $tempDir`。
26. 增加启动前只读预检步骤：打印 `process.cwd()` 和 `sqlite.getDatabasePath()`，确认指向临时目录。
27. 预检不满足 → 禁止启动，标记未执行。

### 六、文件清单补全

28. 补入 `src/utils/CoverManager.ts`——folderCoverFinalize 和 folderCoverClear 生成并传递 sourceOpId。
29. 补入 `src/tests/preload-contract.spec.ts`——新 API 及两份 preload 契约。
30. 补入 `src/tests/folder-cover-ui.spec.ts`——finalize/clear 的 sourceOpId 和广播回归。
31. 补入 `src/tests/resource-folder-ui.spec.ts`——sync-tags/assign-many 等 sourceOpId 期望。

### 七、数量与状态修正

32. 最终数据库写通道为 **11 个**（非 10 个）：create、update、delete、assign、unassign、assign-many、cover-finalize、cover-clear、sync-tags、move、move-resources。
33. 全部旧写通道状态从"不变"改为**"修改"**（因输入增加 sourceOpId + 成功后新增广播）。
34. 广播表、sourceOpId 表、测试覆盖全部 11 通道逐项一致。
35. 测试数量估算更新为 ≈169 新增 + ≈14 更新；新增测试文件 6 个 + 修改既有测试文件 ≥6 个。

---

（完）
