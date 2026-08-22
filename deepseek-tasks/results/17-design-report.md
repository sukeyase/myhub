# 第 17 阶段设计报告 v4：全局 Tag 渐进搜索与分类中心联动

- 任务文件：`deepseek-tasks/17-global-tag-search-and-facets.md`
- 报告路径：`deepseek-tasks/results/17-design-report.md`
- **版本：v4（修订稿——validateRelativePath 共享提取 / Tag 输入类型修正 / pageId 白名单表述修复）**
- 基线：HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin` pushurl = `DISABLED`，`push.default = nothing`
- 运行时基线（按给定采信）：100 test files，2122 passed，1 skipped，0 failed；Build 通过；`tsc` 历史诊断 35 条（第 22 阶段前禁止新增）；真实 `SaveData/database.db` = 200704 bytes、SHA256 `7E0D9180…DAAA`、mtime UTC 2026-07-27 09:25:41
- 状态：本轮**只做源码审计与设计**，未修改任何生产代码、测试、package.json、package-lock.json 或数据库。待 Codex 审批本报告后再实施。

---

## 〇、事实来源与现状审计

### 0.1 当前搜索是前端遍历 + 逐页查询

`src/pages/SearchView.vue` 当前行为：

- `performSearch()`（L196–322）用 `window.electronAPI.sqliteGetPageData(id)` 并行拉取 **7 个 pageId**（`games/images/videos/anime-series/novels/websites/audio`），随后在前端 `matchesQuery()`（L358）遍历 `name/description` 等字段。**不含** `software`、`single-image`、`other`、`singleImage` 独立身份、`resource_folders`。
- Phase 16 折叠：`foldMediaGroups()`（L324–357）再次调用 `mediaGroupList` 分页拉取四个 pageId 的全部媒体组，前端 `foldSearchResults` 折叠。结果点击 `handleResultClick`（L419）仅 `router.push({ name: viewId })`，**不深链到具体资源**。
- Phase 14 占位：`tagQueryTags/tagQueryInvalid`（L34–42）仅解析 `route.query.tags` 展示 chip，**不做任何过滤**（`search-view-tag-placeholder.spec.ts` 锁定）。

**结论**：现搜索完全在前端拼接；第 17 阶段的主进程统一搜索服务将整体替换该实现。

### 0.2 tagQueryRoute 契约（可复用事实来源）

`src/utils/tagQueryRoute.ts`：路由契约 `{ name:'search', query:{ tags:string|string[], tagMode?:'all'|'any' } }`。第 17 阶段在其上扩展为 `searchQueryRoute.ts`，保持 `tags`/`tagMode` 向后兼容。

### 0.3 当前 IPC / preload / 数据库入口

- `sqliteGetPageData(pageId)`（`main.js` L352）走 `getPageData`：通过 `legacyPageIdToPageTableName` 白名单派生 `<pageId>_page` 表名，读页面索引的 `(resourceType, resourceId)`，再 `mapResourceTypeToTableName` 映射到 10 张资源表做 `getResourcesByIds` 批量 IN 查询，返回水合后的对象数组。**页面索引的 resourceType 列存储的可能是表名、规范身份或历史别名——页面索引不保证规范身份。**
- `legacyPageIdToPageTableName`（`category-ids.js` L91-94）：`validateLegacySourcePageId(id)` 通过 `/^[a-z0-9][a-z0-9-]*$/` 且 ≤64 字符 → `id.replace(/-/g,'_') + '_page'`；非法返回 `null`，不进 SQL 标识符。
- 10 张资源表：`games/manga/audio/novel/video/software/website/singleImage/other/videoFolder`，列 `(id, jsonData, timestamp, version)`。
- **audio 和 audioFolder 共表**：audio 表一行 JSON 内 `resourceType` 可能是 `'audio'` 或 `'audioFolder'`（经 `canonicalResourceIdentity` → `'audio'` | `'audioFolder'`），**必须读取 jsonData 的真实规范身份**，不得按表名或别名盲信。
- **页面别名**：`animation` → 规范身份 `'videoFolder'` → 页面 `'anime-series'`；`movie` → `'video'` → 页面 `'videos'`。别名**不能作为 SQL 表名或资源身份**。

### 0.4 搜索实体宇宙与 pageId 映射

| 实体来源 | pageId 如何确定 | 身份确定 |
|---|---|---|
| 10 张资源表（通过页面索引） | 该资源出现在 `<pageId>_page` 中 → pageId。同一资源可出现在多个页面索引中；主 pageId 选择规则：优先级取 `SYSTEM_CATEGORY_SEED` 中 sortOrder 最小的匹配页 | 读 `jsonData.resourceType` → `canonicalResourceIdentity` → 规范身份。audio/audioFolder 共表必须区分 |
| 资源表（孤儿——不在任何页面索引） | 通过规范身份映射固定默认 pageId（见下表）。孤儿**仍可搜索** | 同上 |
| `resource_folders` | `pageId` 列直接提供。pageId 必须 ∈ `ALLOWED_PAGE_IDS`（§0.5.1）；不在白名单中的行跳过并计 skippedInvalidRows | `resourceType` 列 + jsonData |
| `media_groups` | `pageId` 列直接提供。同样必须 ∈ `ALLOWED_PAGE_IDS` | 成员经 `resolveAuthoritativeMemberTx` 确定身份 |

**规范身份 → 默认 pageId（当资源不在任何页面索引时使用）**：

| 规范身份 | 默认 pageId |
|---|---|
| `games` | `games` |
| `software` | `software` |
| `manga` | `images` |
| `singleImage` | `single-image` |
| `video` | `videos` |
| `videoFolder` | `anime-series` |
| `novel` | `novels` |
| `website` | `websites` |
| `audio` | `audio` |
| `audioFolder` | `audio` |
| `other` | `other` |

资源优先取页面索引确定的 pageIds[0]，无页面索引时回退到此默认映射。同一资源在多个页面索引时去重为单条结果实体。

**资源去重键**：`(canonicalIdentity, resourceId)`，其中 `canonicalIdentity = canonicalResourceIdentity(jsonData.resourceType)`。即使同 resourceId 在不同表命中，`canonicalResourceIdentity` + 表名校验（`identityToTableName(canonicalIdentity) === actualTable`）防止误合并。

### 0.5 既有约束与可复用资产

#### 0.5.1 页面白名单（ALLOWED_PAGE_IDS）

`resource-folder-repository.js` L35–39 的 `ALLOWED_PAGE_IDS` 恰为 10 个系统 pageId：

```js
const ALLOWED_PAGE_IDS = new Set([
  'games', 'software', 'images', 'single-image',
  'videos', 'anime-series', 'novels', 'websites',
  'audio', 'other',
])
```

与 `SYSTEM_CATEGORY_IDS`（`category-ids.js` L20-23）**完全一致**。`resource_folders.pageId` 和 `media_groups.pageId` 在第 17 阶段搜索服务中的白名单直接复用此集合。

**注意**：`validateLegacySourcePageId` 的正则 `/^[a-z0-9][a-z0-9-]*$/` **会接受**符合格式的 `custom-*` 和 `test-game` 等遗留 ID——它仅供只读遗留导入扫描使用，**不能作为 pageId 最终白名单**。搜索服务内必须使用 `ALLOWED_PAGE_IDS`（即 `SYSTEM_CATEGORY_IDS` 的 10 个系统 pageId）作为 `resource_folders.pageId` 和 `media_groups.pageId` 的唯一白名单。`custom-*` 绝不应出现在文件夹或媒体组的 `pageId` 列中。

#### 0.5.2 storage-binding-service 的 resolveResourcePath 真实语义

`electron/services/storage-binding-service.js` `resolveResourcePath`（L112–216）的精确行为——第 17 阶段 availability-resolver 必须逐条复用：

1. Website → `WEBSITE_SKIP`（状态，非错误）
2. 无 binding 或无 `stableId` → `fs.existsSync(originalPath)`：存在 → `AVAILABLE`；不存在 → `RESOURCE_NOT_FOUND`
3. 有 binding 但 `version !== 1` → `INVALID_BINDING`
4. 卷枚举（`listVolumes()`）
5. 按 `stableId` 精确匹配：无匹配 → `DRIVE_NOT_CONNECTED`；`identityReliable === false` → `BINDING_UNRELIABLE`；`identitySource === 'volume-serial'` 且 `matchedVolumes.length > 1` → `BINDING_UNRELIABLE`
6. 选第一个 `isReady && driveLetters.length > 0` 的匹配卷
7. 使用 `driveLetters[0]` 构卷根：`path.resolve(currentDrive + '\\', relativePath)` → `path.normalize`
8. `validateRelativePath(relativePath)` → 非法 → `PATH_TRAVERSAL_REJECTED`
9. `path.parse(normalized).root` 必须属于 `readyVol.driveLetters` 之一 → 否则 `PATH_TRAVERSAL_REJECTED`
10. `fs.existsSync(normalized)` → 存在 `AVAILABLE`；不存在 `RESOURCE_NOT_FOUND`

**validateRelativePath**（L26–39，当前为 `createStorageBindingService` 内部函数，**未导出**）：
- 空串合法（卷根目录）
- 非绝对路径、不以 `..` 开头、不含盘符、非 UNC
- 当前为闭包内私有函数——`availability-resolver.js` 无法直接复用。

**第 17 阶段共享方案**：新增共享纯函数模块 `electron/utils/storage-path-validation.js`，导出 `validateRelativePath(relativePath, pathApi)`。`storage-binding-service.js` 的既有 `create/resolve/rebind` 改为调用该共享 helper。`availability-resolver.js` 也调用同一 helper。**禁止保留两份复制实现**。回归测试锁定原 storage-binding-service 的空相对路径、`../`、`..\\`、绝对路径、盘符路径、UNC 和正常路径行为全部保持不变。

**VolumeInfo**（`storage-resolver.js`）：包含 `driveLetter`、`driveLetters[]`、`stableId`、`identitySource`、`identityReliable`、`isReady`、`busType`、`mediaType`、`volumeLabel` 等字段。**没有 `volumeRoot` 字段**——卷根必须通过 `driveLetters[0] + '\\'` 构造。

#### 0.5.3 其他可复用基础设施

| 能力 | 位置 | 说明 |
|---|---|---|
| 规范身份 | `electron/database/resource-identity.js` | `canonicalResourceIdentity`/`identityToTableName` |
| 表名白名单 | `electron/database/resource-table-map.js` | `RESOURCE_TABLES`/`RESOURCE_TYPE_TO_TABLE` |
| 页面表名 | `electron/database/category-ids.js` | `legacyPageIdToPageTableName` |
| 统一引用 | `src/types/resourceReference.ts` + `src/utils/resourceReference.ts` | `ResourceReference { resourceId, resourceType, pageId }` |
| 深链路由 | `src/utils/resourceRouteReference.ts` | `query: { resourceId, resourceType, pageId }` |
| 打开守卫 | `src/services/executeGuardedResourceAction.ts` | `executeGuardedResourceAction` → `resolveResourceAvailability` → `resolveResourcePath` IPC → `InsertDriveDialogCoordinator` |
| 文件夹树 | `resource-folder-repository.js` `getFolderAncestors` | 祖先链 |
| 分类查询 | `category-repository.js` `listCategoriesForResource` | 某资源所属自定义分类 |
| 迁移 | `migrations/index.js` + `migration-runner.js` | 版本化、幂等、备份、validate |
| preload×2 | `electron/preload.js` + `public/preload.js` | 逐字一致，新增 API 必须三处同步（两份 preload + global.d.ts） |

### 0.6 与第 17 阶段重叠的未提交修改

工作树包含第 1-16 阶段全部未提交修改。与第 17 阶段直接重叠的既有改动包括 `src/pages/SearchView.vue`（Phase 14/16 占位）、`src/utils/tagQueryRoute.ts`（Phase 14 新增）、`src/components/MediaCard.vue`（`tagsClickable`）等。**本阶段不得覆盖这些既有修改，只在其上做定点扩展。**

---

## 一、统一搜索数据模型

### 1.1 三种判别联合结果类型

```ts
// ===== ResourceSearchHit：普通资源（10 张表叶子/容器行） =====
export interface ResourceSearchHit {
  kind: 'resource'
  id: string
  name: string
  description?: string
  tags: string[]
  cover?: string
  isFavorite?: boolean
  createdAt?: string
  updatedAt?: string

  // ---- 定位与动作 ----
  resourceType: string       // 真实规范身份（jsonData.resourceType → canonicalResourceIdentity）
  reference: ResourceReference
  pageId: string
  resourcePayload: Record<string, unknown>   // 供 executeGuardedResourceAction

  // ---- 文件夹归属 ----
  parentFolderId?: string | null
  ancestors?: BreadcrumbNode[]

  // ---- 分类（仅自定义分类 ID） ----
  customCategoryIds?: string[]

  // ---- 可用性 ----
  availability: AvailStatus
}

// ===== FolderSearchHit：资源文件夹 =====
export interface FolderSearchHit {
  kind: 'folder'
  id: string              // folderId
  folderId: string
  pageId: string          // ∈ ALLOWED_PAGE_IDS
  resourceType: string
  name: string
  description?: string
  tags: string[]
  cover?: string
  parentFolderId?: string | null
  ancestors?: BreadcrumbNode[]
  createdAt?: string
  updatedAt?: string
  availability: AvailStatus

  // ---- 内部字段（仅 availability-resolver 使用） ----
  _physicalFolderPath?: string
  _storageBinding?: StorageBinding | null

  // 无 reference/resourcePayload
}

// ===== MediaGroupSearchHit：媒体组 =====
export interface MediaGroupSearchHit {
  kind: 'mediaGroup'
  id: string              // groupId
  groupId: string
  pageId: string          // ∈ ALLOWED_PAGE_IDS
  displayName: string
  memberCount: number
  matchedMemberCount: number
  matchedMembers?: Array<{
    resourceType: string; resourceId: string; name: string; role: string
  }>
  tags: string[]          // 组内全部成员 tag 并集
  cover?: string
  createdAt?: string
  updatedAt?: string

  // 无 reference/resourcePayload
}

export type UnifiedSearchHit = ResourceSearchHit | FolderSearchHit | MediaGroupSearchHit

export type AvailStatus = 'available' | 'missing' | 'drive-offline' | 'unknown'
```

### 1.2 搜索实体宇宙

1. **资源**：10 张资源表中 `json_valid(jsonData)=1` 的行，取 `canonicalResourceIdentity(jsonData.resourceType)`。去重键 `(canonicalIdentity, resourceId)`。
2. **文件夹**：`resource_folders` 表中 `json_valid(jsonData)=1` 且 `pageId ∈ ALLOWED_PAGE_IDS` 的行。
3. **媒体组**：`media_groups` 表中 `pageId ∈ ALLOWED_PAGE_IDS` 的行。

孤儿资源（不在任何页面索引）**仍可搜索**，pageId 通过 §〇.4 规范身份→默认 pageId 映射赋予。

### 1.3 内部键与去重

```
entityKey = (canonicalIdentity, resourceId) | ('folder', folderId) | ('group', groupId)
```

### 1.4 媒体组折叠

任一成员命中 → 单条 `MediaGroupSearchHit`。组 tag = 全成员 tag 并集。

---

## 二、Tag 规范化

### 2.1 双值保有

- **tagDisplay**：用户原串，trim + 剔空/超长（>100cp）/含 C0-C1 控制 → null。UI 展示与 URL query。
- **tagCanonical**：精确匹配与索引用。

### 2.2 管线 `canonicalizeTag`（`electron/utils/tag-normalization.js`）

```
canonicalizeTag(raw):
 1. if (typeof raw !== 'string') return null    // 拒绝 object/array/number/boolean/null/undefined
 2. s = raw.normalize('NFC')                     // 仅字符串继续；禁止 String(raw) 将非字符串转为伪 Tag
 3. s = s.trim()
 4. 含 C0/C1 → null
 5. Array.from(s).length > 100 → null
 6. 连续空白 → U+0020
 7. ASCII 段全角→半角：U+FF01–U+FF5E → U+0021–U+007E；U+3000 → U+0020
 8. ASCII 小写
 9. 空 → null
```

### 2.3 Unicode 选择

使用 **NFC**，非 NFKC。NFC 只做等价组合不合并不同码位 → 不误合并语义。全角→半角仅 ASCII 段显式处理。大小写仅对 ASCII 折叠。emoji 原样保留。

### 2.4 边界与旧数据

- **类型拒绝**：`typeof raw !== 'string'` → 直接返回 null。object、array、number、boolean、null、undefined 一律拒绝，不产生 `"[object Object]"`、逗号拼接数组或数字伪 Tag。
- 空/超长/控制字符 → null。
- 同实体同 tagCanonical → 主键去重，保留首个 tagDisplay。
- 迁移 007 全量回填：`jsonData.tags` 中混入非字符串值时，**仅跳过非法项**，合法字符串项仍正常规范化并索引。回填日志记录 `skippedInvalidTags` 计数（含非字符串类型及超长/控制字符）。
- 写路径同步同规则（§七.4）；查询输入同规则（tag 集合白名单校验时每项先过 `canonicalizeTag`）。
- 不改变量 `jsonData.tags` 原值。

---

## 三、查询语义

### 3.1 请求结构

```ts
export interface GlobalSearchQuery {
  includeTags?: string[]       // AND
  anyTags?: string[]           // OR
  excludeTags?: string[]        // 排除
  keyword?: string
  categoryIds?: string[]        // 多选 OR；系统→页面索引，自定义→category_members
  resourceTypes?: string[]
  favorite?: boolean
  availability?: 'any' | 'available' | 'missing' | 'drive-offline' | 'unknown'
  createdAtFrom?: string
  createdAtTo?: string
  updatedAtFrom?: string
  updatedAtTo?: string
  sort?: 'relevance' | 'recentlyAdded' | 'updatedAt' | 'name' | 'favorite'
  pageSize?: number             // 1–100，默认 50
  cursor?: string
}
```

### 3.2 分类过滤的正确契约

**系统分类**（10 个 pageId）：走页面索引表 `<pageId>_page`，不走 `category_members`（`addMembers` 对系统分类返回 `CUSTOM_ONLY_OPERATION`）。

**自定义分类**（`custom-*`）：走 `category_members` `(categoryId, resourceType, resourceId)` 列。

| 实体 | 系统分类 | 自定义分类 |
|---|---|---|
| 资源 | 页面索引：`(resourceType, resourceId)` 读出 → `canonicalResourceIdentity` 归一 → 比对 `allowedResourceTypes` | `category_members(categoryId, canonicalIdentity, resourceId)` 存在 |
| 文件夹 | `pageId` = categoryId（仅当 ∈ ALLOWED_PAGE_IDS） | **不参与** |
| 媒体组 | `pageId` = categoryId | **任一成员**存在 `category_members` 行即组命中一次（§五.3） |

多选 OR。每条 categoryId 先过 `validateCategoryId`。**不伪造系统分类的 category_members 行**。

### 3.3 组合优先级

```
excludeTags 剔除 → includeTags AND → anyTags OR → keyword / categoryIds / resourceTypes / favorite / availability / 日期 → 排序 + 分页
```

### 3.4 非法输入与白名单

| 维度 | 规则 |
|---|---|
| 单 tag | 先过 `canonicalizeTag`（含 `typeof !== 'string'` 拒绝）；≤100 cp，控制字符无效（记 warning） |
| tag 集合 | 每类 ≤10 |
| keyword | trim 后 1–128 字符 |
| categoryIds | `validateCategoryId` |
| resourceTypes | `canonicalResourceIdentity` |
| sort/availability | 白名单枚举 |
| pageSize | 1–100 |
| cursor | base64url → 解码校验（version/queryHash/sort） |
| 日期 | ISO `!isNaN(Date.parse())` |

全参数化 SQL；表名/身份/categoryId 仅白名单派生。

### 3.5 排序与 keyset 分页（无 RELEVANCE_SORT_CAP）

**SQL 可排序**：`ORDER BY sortValue, entityKey` + keyset `WHERE (sortValue, entityKey) > (...)`。

**JS 排序**（`name`/`relevance`）：完整候选集 `S_all` 读入 JS → `Array.sort` → keyset 定位。**不做截断**，全部匹配实体参与排序。

**分页稳定性**：同条件集且无并发写入时 keyset 稳定。收到写广播 → 清除游标从第一页重查（`requestSeq++`）。游标不含数据 revision。

### 3.6 游标绑定 queryHash

```ts
interface CursorPayload {
  v: 1; sort: string; queryHash: string   // SHA-256 hex(16)
  lastSortValue: string; lastEntityKey: string
}
```

服务端校验 `v !== 1` / `queryHash !== currentHash` / `sort !== currentSort` → `INVALID_CURSOR`。

### 3.7-3.8 并发与空条件

- 主进程同步原子一致。渲染端 `requestSeq` 丢弃晚到。reconcile 互斥见 §八.2。
- 空条件 → `U` 全集，受 sort/pageSize 约束。

---

## 四、Facet 语义

完整候选集 `S`/`B` 两次 GROUP BY，零 N+1：

```
includeCount(T) = inS(T)
excludeCount(T) = |S| - inS(T)
anyCount(T)     = includeCount(T)                  // A 为空
anyCount(T)     = |S| + inB(T) - inS(T)           // A 非空
```

精确计数，不因结果量级降级。返回条目上限 `MAX_FACET_ENTRIES = 200`（截断条目数，不改变各条目计数精度）。媒体组 tag 并集参与 Facet 聚合。

---

## 五、媒体组、文件夹和分类

| 过滤维度 | 普通资源 | 文件夹 | 媒体组 |
|---|---|---|---|
| 系统分类 | 页面索引 | `pageId` = categoryId | `pageId` = categoryId |
| 自定义分类 | `category_members` | **不参与** | 任一成员存在 `category_members` 行 → 组命中一次 |

文件夹 `showInFolder` 走守卫（`_storageBinding` + `_physicalFolderPath` → `resolveResourcePath`）。树展开不解析磁盘路径。

---

## 六、打开、动作安全与可用性

### 6.1 动作分发

| 动作 | 实体 | 路径 |
|---|---|---|
| 播放/阅读/浏览/启动 | ResourceSearchHit | `executeGuardedResourceAction` → `InsertDriveDialogCoordinator` |
| showInFolder | FolderSearchHit | 走守卫（惰性 `resolveResourcePath`） |
| 树展开 | FolderSearchHit | `useInlineFolderExpansion`（不解析磁盘） |

### 6.2 availability-resolver.js（无副作用批量静默解析）

```js
const resolver = createAvailabilityResolver({ listVolumes, pathApi })
const statusMap = await resolver.resolveAvailabilityBatch(entities)
// 整个批次共享一次 listVolumes() 结果
```

逐条判定规则（严格复用 storage-binding-service 语义）：

| # | 条件 | 状态 |
|---|---|---|
| 1 | http/https URL | `available`（Website） |
| 2 | 空/非字符串 resourcePath | `unknown` |
| 3 | 无 binding / 无 stableId | 固定磁盘 existsSync → available\|missing；移动磁盘 → `unknown` |
| 4 | binding.version !== 1 | `unknown` |
| 5 | relativePath 缺失 | `unknown` |
| 6 | stableId 无匹配卷 | `drive-offline` |
| 7 | identityReliable === false | `unknown` |
| 8 | volume-serial 多匹配 | `unknown` |
| 9 | 选 isReady && driveLetters.length>0 的卷 | 无→`drive-offline` |
| 10 | `driveLetters[0] + '\\'` + path.resolve + normalize | — |
| 11 | `validateRelativePath(relativePath)` — **共享 helper**（`storage-path-validation.js`） | 非法→`unknown` |
| 12 | root ∈ driveLetters | 不匹配→`unknown` |
| 13 | fs.existsSync | 存在→`available`；不存在→`missing` |

步骤 11 使用 `electron/utils/storage-path-validation.js` 导出的共享 `validateRelativePath(relativePath, pathApi)`。`storage-binding-service.js` 的既有 create/resolve/rebind 也已改为调用同一 helper（严禁两份复制实现）。

### 6.3 可用性过滤与 URL

| 值 | 返回集合 | `avail=` URL |
|---|---|---|
| `'any'`（默认） | 全部四态 | 不写入 |
| `'available'` | 仅 available | `avail=available` |
| `'missing'` | 仅 missing | `avail=missing` |
| `'drive-offline'` | 仅 drive-offline | `avail=drive-offline` |
| `'unknown'` | 仅 unknown | `avail=unknown` |

`unknown` 不混入显式筛选。

---

## 七、数据库与迁移设计

### 7.1 方案：规范化 Tag 索引表 + JSON1 结构过滤 + JS Unicode 关键字

### 7.2 迁移 007（version: 7, name: 'tag-search-index'）

```sql
CREATE TABLE IF NOT EXISTS resource_tags (
  entityKind   TEXT NOT NULL CHECK (entityKind IN ('resource','folder')),
  resourceType TEXT NOT NULL,
  resourceId   TEXT NOT NULL,
  tagDisplay   TEXT NOT NULL,
  tagCanonical TEXT NOT NULL,
  PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical)
);
CREATE INDEX IF NOT EXISTS idx_resource_tags_canonical ON resource_tags(tagCanonical);
CREATE INDEX IF NOT EXISTS idx_resource_tags_entity ON resource_tags(entityKind, resourceType, resourceId);

CREATE TABLE IF NOT EXISTS search_index_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
```

**up() 回填**：遍历 10 张资源表 + `resource_folders`，每行 `json_valid=1` → `jsonData.tags` 逐项 `canonicalizeTag`（含 `typeof !== 'string'` 拒绝非字符串） → `INSERT OR IGNORE`。malformed/非法跳过、`skippedInvalidTags` 累加。写入 `tag_index_revision='1'`。

### 7.3 索引维护（TagIndexRepository）

同步/删除/重建/revision 管理（同 v3）。

### 7.4 写路径同步

identity 来自 `normalizeResourcePayloadForSave` 确认的真实规范身份。同步时每项 tag 先过 `canonicalizeTag`（同规则含类型拒绝）。

### 7.5 重建与 revision

`search_index_state.tag_index_revision` 权威记录。合法无 Tag 数据库不重复重建。

---

## 八、跨进程接口

### 8.1 新增 IPC

| # | 通道 | sourceOpId | senderFrame |
|---|---|---|---|
| 1 | `search-query` | 不需要 | 必校验 |
| 2 | `search-tag-reconcile` | 必填 UUID v4 | 必校验 |

### 8.2 reconcile 并发互斥

主进程模块级 `reconcileRunning` 布尔标志。reconcile 进行中 → search-query 立即返回 `DATABASE_BUSY`（快速失败）；二次 reconcile 返回 `RECONCILE_BUSY`。

### 8.3-8.4 校验与 preload

入参校验同 v3。preload×2 各追加 2 API。`src/types/search.ts` 新增全部搜索共享类型。

---

## 九、数据库连接与测试安全

### 9.1 acquireDb + try/finally close

```js
function acquireDb() {
  if (__testDbFactory) return __testDbFactory()
  if (process.env.VITEST === 'true' || process.env.NODE_ENV === 'test')
    throw new Error('TEST_DB_NOT_CONFIGURED')
  return new Database(getDatabasePath())
}
```

### 9.2 连接归属

| 场景 | 模式 |
|---|---|
| 公开方法 | `acquireDb()` → try { ... } finally { db.close() } |
| 事务 helper | 接收调用方 db，调用方负责关闭 |
| 多次调用集成测试 | 临时文件：`__setSearchTestDbFactory(() => new Database(tempDbPath))`。工厂每次返回新连接实例。禁止缓存在已关闭的 :memory: 连接 |
| 单连接事务单元测试 | 测试自己 `new Database(':memory:')` → 跑迁移 → 传 *Tx → 测试结束自行 close |

### 9.3 fail-closed

测试环境未注入工厂 → `TEST_DB_NOT_CONFIGURED`。绝不回退到 `getDatabasePath()`。

### 9.4 禁止测试访问真实 SaveData

**所有 spec 不得**读取/哈希/stat 真实数据库。`global-search-db-safety.spec.ts` 仅通过 spy/mock/抛异常证明未触达真实路径。SHA-256 仅列在人工验收命令中。

---

## 十、UI 与路由

同 v3（渐进条件条、三态交互、URL 契约 `searchQueryRoute.ts`、入口与联动、i18n）。

---

## 十一、测试矩阵（v4 修订）

### 11.1 新增测试文件

| 文件 | 核心覆盖 | ≈用例 |
|---|---|---|
| `migration-007-tag-index.spec.ts` | v6→v7；表/索引/CHECK；search_index_state；回填 rejectedTypes 计数；malformed jsonData.tags 含非字符串仅跳过非法项（合法字符串仍正常索引）；幂等；失败回滚 v6；:memory: | 18 |
| `tag-index-repository.spec.ts` | sync identity 来自 jsonData 非别名；删/重建/revision；空合法库不重建；主键去重 | 14 |
| `tag-normalization.spec.ts` | object/array/number/boolean/null/undefined → null；不产生 `[object Object]`/逗号拼接/数字伪 Tag；空白/大小写/全半角/NFC/emoji 原样/控制字符/超长；skippedInvalidTags 计数 | 22 |
| `storage-path-validation.spec.ts` | validateRelativePath 空串/.. / ..\\ / 绝对路径/盘符路径/UNC/正常路径；原 storage-binding-service 行为全部保持；两份调用方（binding-service + availability-resolver）用同一 helper 的 spy 断言 | 10 |
| `global-search-service.spec.ts` | 同 v3 覆盖 + non-string tag 过滤行为 | 78 |
| `global-search-facet.spec.ts` | 同 v3 | 24 |
| `global-search-category-media-group.spec.ts` | 同 v3 | 14 |
| `global-search-availability.spec.ts` | 四态精确筛选；validateRelativePath 调共享 helper(spy)；其余同 v3 | 22 |
| `global-search-ipc.spec.ts` | 同 v3 | 20 |
| `search-route-contract.spec.ts` | 同 v3 | 16 |
| `global-search-ui.spec.ts` | 同 v3 | 26 |
| `global-search-db-safety.spec.ts` | 同 v3（仅 spy/mock/异常） | 6 |

### 11.2 修改既有测试

- `preload-contract.spec.ts`：+2 search API + 双 preload 一致。
- `search-view-tag-placeholder.spec.ts`：改为真搜索。
- `tag-query-route.spec.ts`：扩展为 searchQueryRoute。
- `category-center-view.spec.ts`：+搜索入口。
- `media-group-search-contract.spec.ts`：保留。
- **新增**：`storage-binding-service.spec.ts` 或等价的既有 storage-binding 测试扩展 —— 验证 `validateRelativePath` 共享后行为与提取前完全一致（空相对路径、`../`、`..\\`、绝对路径、盘符路径、UNC、正常路径全部不变）。

### 11.3 汇总

新增 ≈270 例；新增 12 个 spec；修改 ≥6 个既有 spec。

---

## 十二、实施清单

### 12.1 新增文件（22）

1. `electron/database/migrations/migrations/007-tag-search-index.js`
2. `electron/database/tag-index-repository.js`
3. `electron/services/global-search-service.js`
4. `electron/services/availability-resolver.js`
5. `electron/utils/tag-normalization.js`
6. `electron/utils/storage-path-validation.js`        **← v4 新增**
7. `electron/ipc/search-handlers.js`
8. `src/types/search.ts`
9. `src/composables/useGlobalSearch.ts`
10. `src/utils/searchQueryRoute.ts`
11. `src/components/SearchConditionBar.vue`
12. `src/components/SearchFacetPanel.vue`
13-22. 10 个新 spec（§十一.1，含 `storage-path-validation.spec.ts`）

### 12.2 修改文件（13）

1. `electron/database/migrations/index.js` — 注册 007
2. `electron/database/sqlite.js` — 写/删/新建 path tag 同步（真实 identity + canonicalizeTag 类型拒绝）
3. `electron/database/resource-folder-repository.js` — 文件夹写/删 tag 同步
4. `electron/services/storage-binding-service.js` — **改为调用共享 `validateRelativePath`**（`storage-path-validation.js`）
5. `electron/main.js` — 注册 search-handlers
6. `electron/preload.js` — +2 API
7. `public/preload.js` — 同上
8. `src/global.d.ts` — +类型 +2 API
9. `src/pages/SearchView.vue` — 替换为统一搜索 UI
10. `src/pages/CategoryCenterView.vue` — 搜索入口
11. `src/utils/tagQueryRoute.ts` — 委托 searchQueryRoute
12. `src/locales/{zh-CN,zh-TW,en,ja}` — search 新 key
13. `src/tests/storage-binding-*.spec.ts` — validateRelativePath 共享回归

### 12.3 不修改

`package.json`/`package-lock.json`/`node_modules`、真实 `SaveData/database.db`、`media-group-repository.js`/`category-repository.js`（只读）、`validate-sender-frame.js`、`executeGuardedResourceAction.ts`/`ResourceActionHandlers.ts`/`InsertDriveDialogCoordinator.ts`、`resource-activity.js`、`storage-resolver.js`。

### 12.4 实施顺序

```
1. tag-normalization.js + storage-path-validation.js（纯函数、无依赖）
2. storage-binding-service.js → 改为调用共享 validateRelativePath
3. 007 迁移注册
4. tag-index-repository.js
5. sqlite.js + resource-folder-repository 同步（含 canonicalizeTag 类型拒绝）
6. availability-resolver.js（调用共享 validateRelativePath；引用 storage-binding-service 语义）
7. global-search-service.js
8. search-handlers.js → main.js → preload×2 → global.d.ts + search.ts
9. searchQueryRoute.ts + useGlobalSearch.ts
10. SearchView + SearchConditionBar/SearchFacetPanel + CategoryCenterView
11. locales
12. 全量测试（含 storage-path-validation.spec + storage-binding 回归）
13. 全量验证
```

### 12.5 自动化验证

```powershell
npm run test:run; npm run test:run
npx tsc --noEmit --pretty false
npm run build
node --check electron/utils/tag-normalization.js
node --check electron/utils/storage-path-validation.js
node --check electron/services/storage-binding-service.js
node --check electron/services/availability-resolver.js
node --check electron/services/global-search-service.js
node --check electron/database/tag-index-repository.js
node --check electron/ipc/search-handlers.js
node --check electron/database/migrations/migrations/007-tag-search-index.js
git diff --check
# 真实数据库 SHA-256 由 Codex 在测试进程外执行：
#   Get-FileHash "...\SaveData\database.db" -Algorithm SHA256
#   期望保持 7E0D9180…DAAA
```

---

## 十三、不做事项

- 不做云端推荐（第 18 阶段）。
- 不纳入跨会话搜索历史。
- 不做 FTS5；不做 NFKC。
- 不在搜索服务内弹窗或重绑定 storage binding。
- 不对 name/relevance 排序做截断丢弃实体。
- 测试不访问/读取/哈希/stat 真实 `SaveData/database.db`。
- 不伪造系统分类的 `category_members` 行。
- 不修改真实 SaveData；不安装/升级/删除依赖；不 commit/push/PR/publish；不 reset/checkout/restore/stash/clean。
- 不进入第 18 阶段。

---

## 十四、声明

**本轮未修改项目代码、未安装依赖、未运行测试、未触碰真实 SaveData（仅列目录元数据，size 200704 未变）。** 本报告为实施前设计 v4，待 Codex 验收后实施。

（完）
