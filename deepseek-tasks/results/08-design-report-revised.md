# 第八阶段实施前报告（修订版 v3）

## 执行日期

2026-07-24（初版）→ 2026-07-24（v2）→ 2026-07-24（v3）

---

## 一、当前安全状态

| 项目 | 值 |
|------|-----|
| **HEAD** | `4643cb00e9717c13cdae53de51c5aa62c31c86a2`（未变更） |
| **push URL** | `DISABLED` |
| **push.default** | `nothing` |
| **database.db** | 180,224 bytes, 2026-07-14 19:55:38.650（始终未变更） |
| **工作树** | 脏，包含第 2–7 阶段全部未提交修改 |
| **Node** | v24.15.0 |
| **npm** | 11.12.1 |

**安全确认**：origin.pushurl 保持 DISABLED；push.default 保持 nothing；不 commit/push/publish/PR；不 reset/checkout/clean；不修改真实 database.db；测试只用 :memory: 或临时目录。

---

## 二、最终存储方案：独立 resource_folders 表

### 2.1 选择独立表的理由

1. **类型混淆**：GenericResourceView 对所有记录调用 `ResourceClass.fromJSON()`。混入普通资源表要求文件夹通过 `Game.fromJSON()` 等解析，语义错误且危险。
2. **查询分流**：`getPageData` 只返回普通资源；`getFoldersByPage` 只返回文件夹。
3. **audioFolder 安全**：`AudioFolder`（`resourceType='audioFolder'`）通过 `resolveTableName()` → `audio` 表。独立表完全回避混入问题。
4. **推荐/收藏/后续阶段**：天然隔离。
5. **零 schema 变更**：`RESOURCE_TABLES` 白名单、现有查询全部不变。

### 2.2 表结构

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

---

## 三、关键修复：animation → videoFolder 安全映射

### 3.1 问题

- `VideoFolder.resourceType.defaultValue = 'animation'`
- `PRODUCTION_RESOURCE_CLASS_MAP.Anime.resourceTypeValue = 'animation'`
- 但 `resource-table-map.js` 的 `aliasMap` 不包含 `'animation'` → `resolveTableName('animation')` 返回 `null`
- 导致无法定位番剧文件夹的子资源、番剧页面文件夹创建被拒绝

### 3.2 修复

**文件**：`electron/database/resource-table-map.js`（新增到修改文件清单）

在 `aliasMap` 中添加：

```javascript
'animation':    'videoFolder',
```

完整 `aliasMap` 修订后：

```javascript
const aliasMap = {
  'game':           'games',
  'games':          'games',
  'software':       'software',
  'soft':           'software',
  'manga':          'manga',
  'image':          'manga',
  'images':         'manga',
  'novel':          'novel',
  'novels':         'novel',
  'video':          'video',
  'videos':         'video',
  'movie':          'video',
  'website':        'website',
  'websites':       'website',
  'single-image':   'singleImage',
  'singleImage':    'singleImage',
  'animation':      'videoFolder',  // ← 新增
  'videoFolder':    'videoFolder',
  'other':          'other',
  'audio':          'audio',
  'audioFolder':    'audio',
}
```

**安全锁**：
- `'anime-series'` 不在 aliasMap 中 → `resolveTableName('anime-series')` 仍返回 `null`（它是 pageId，不是 resourceType）
- `'animation'` → `'videoFolder'` → `RESOURCE_TABLES.has('videoFolder')` → `true`（双重校验）
- pageId 和 resourceType 的界限继续由设计保证，不依赖命名惯例

### 3.3 其他映射确认

| resourceType | resolveTableName | 状态 |
|-------------|------------------|------|
| `animation` | `videoFolder` | **新增** |
| `movie` | `video` | 已有 |
| `single-image` | `singleImage` | 已有 |
| `audioFolder` | `audio` | 已有 |
| `anime-series` | `null` | 已有（pageId，正确拒绝） |

---

## 四、统一 pageId/resourceType 契约

### 4.1 folderList 签名

去掉了 pageId 和 resourceType 之间的矛盾。统一为：

```
folderList({ pageId, resourceType })
```

两个参数都是必填的。

### 4.2 校验链

```
folderList 校验：
  1. pageId ∈ ALLOWED_PAGE_IDS → 否则 INVALID_PAGE_ID
  2. resourceType ∈ PAGE_COMPATIBLE_RESOURCE_TYPES[pageId] → 否则 RESOURCE_TYPE_MISMATCH
     // 禁止在 games 页面创建 manga 类型文件夹
  3. resolveTableName(resourceType) !== null → 否则 INVALID_RESOURCE_TYPE
  4. SQL: SELECT FROM resource_folders WHERE pageId = ? AND resourceType = ?
```

`createFolder` 校验：
```
  1. pageId ∈ ALLOWED_PAGE_IDS
  2. resourceType ∈ PAGE_COMPATIBLE_RESOURCE_TYPES[pageId]
     // 不仅各自合法，两者关系必须兼容
  3. resolveTableName(resourceType) !== null
```

### 4.3 GenericResourceView 调用

```typescript
// 从 PRODUCTION_RESOURCE_CLASS_MAP 中获取规范 resourceType 值
const descriptor = PRODUCTION_RESOURCE_CLASS_MAP[resourceType.value]
const canonicalResourceType = descriptor.resourceTypeValue
// 例如 Anime → 'animation', Audio → 'audio'

const result = await window.electronAPI.folderList({
  pageId: pageConfig.value.id,        // 例如 'anime-series'
  resourceType: canonicalResourceType, // 例如 'animation'
})
```

### 4.4 audio 页面双 resourceType

`PAGE_COMPATIBLE_RESOURCE_TYPES['audio'] = new Set(['audio', 'audioFolder'])`

audio 页面需要同时显示两种类型的文件夹。有两种实现方式：

**选择方式 A**：GenericResourceView 在 audio 页调用两次 `folderList` 然后合并结果。

**选择方式 B**（推荐）：`folderList` 的 `resourceType` 参数接受 `string | string[]`。audio 页面传 `['audio', 'audioFolder']`。SQL 使用 `WHERE pageId = ? AND resourceType IN (?, ?)`。仍对数组中每个值执行白名单校验。

采用**方式 B**。IPC、preload、global.d.ts、Repository 的 `resourceType` 参数统一为 `string | string[]`，Repository 内部首先标准化为数组，逐个校验，然后 IN 查询。

### 4.5 PAGE_COMPATIBLE_RESOURCE_TYPES 最终版

```javascript
const PAGE_COMPATIBLE_RESOURCE_TYPES = Object.freeze({
  'games':          new Set(['game']),
  'software':       new Set(['software']),
  'images':         new Set(['manga']),
  'single-image':   new Set(['single-image']),
  'videos':         new Set(['movie']),
  'anime-series':   new Set(['animation']),
  'novels':         new Set(['novel']),
  'websites':       new Set(['website']),
  'audio':          new Set(['audio', 'audioFolder']),
  'other':          new Set(['other']),
})
```

### 4.6 global.d.ts 更新

```typescript
folderList: (input: { pageId: string; resourceType: string | string[] }) =>
  Promise<{ ok: boolean; data?: ResourceFolderData[]; code?: string; message?: string }>
```

---

## 五、数据模型唯一事实来源

### 5.1 ResourceFolder 完整字段

```typescript
interface ResourceFolder {
  id: string                          // UUID，Repository 生成
  pageId: string                      // 所属页面 ID，必填，白名单校验
  resourceType: string                // 规范 resourceType，必填，白名单校验
  isFolder: true                      // 仅内存标记，不入库

  // --- 以下存入 jsonData ---
  name: string                        // 必填
  description: string                 // 默认 ''
  tags: string[]                      // 默认 []
  metadata: Record<string, unknown>   // 分类字段，白名单过滤（见 §5.3）
  physicalFolderPath?: string         // 物理文件夹绝对路径
  storageBinding?: StorageBinding | null  // 默认 null
  defaultOpenMode: 'expand' | 'window'    // 默认 'expand'
  parentFolderId: null                // 第八阶段固定 null
  createdAt: string                   // ISO 8601
  updatedAt: string                   // ISO 8601
}
```

### 5.2 每字段存储位置

| 字段 | 位置 | 校验 |
|------|------|------|
| id | `resource_folders.id` (PK) | 非空字符串 |
| pageId | `resource_folders.pageId` | `ALLOWED_PAGE_IDS.has(pageId)` |
| resourceType | `resource_folders.resourceType` | `resolveTableName(resourceType) !== null` |
| 其余全部 | `jsonData` (JSON 列) | 序列化时白名单过滤 |

### 5.3 metadata 字段白名单

```typescript
const FOLDER_METADATA_WHITELIST = new Set([
  'developers', 'publisher', 'engine', 'developer', 'nickname',
  'nameZh', 'nameEn', 'nameJa',
  'author',
  'genre', 'publishYear',
  'series', 'actors', 'voiceActors', 'productionTeam',
  'artist',
  'category',
])
```

### 5.4 defaultOpenMode

允许值：`'expand'` | `'window'`。非法值 → 默认 `'expand'`。第八阶段只保存，不实现实际展开或开新窗口。

### 5.5 不持久化字段

`resolvedPath`、`coverPath`、`coverMode`、`coverResourceId`、`isFolder`。

---

## 六、parentFolderId 进入真实资源模型

### 6.1 ResourcesDataBase.ts 修改

```typescript
// BaseResources 新增实例字段：
parentFolderId: ResourceField<string | null> = new ResourceField<string | null>({
  saveable: true,
  defaultValue: null,
  // 不设 editType → 不出现在普通资源编辑表单中
})
```

`fromJSON()` 通过遍历实例属性自动读取 jsonData 中的 `parentFolderId`，但需保证值的规范化：

```typescript
// fromJSON 中处理 parentFolderId：
// 缺失 | null | '' | 非字符串 → null
// 合法非空字符串 → 保留
```

### 6.2 所有 11 个资源类 getSaveData() 修改

在**每个**手写 `getSaveData()` 返回对象的 `storageBinding` 行之后添加：

```typescript
parentFolderId: this.parentFolderId.value ?? null,
```

待修改文件：`game.ts`、`soft.ts`、`manga.ts`、`novel.ts`、`audio.ts`、`video.ts`、`videoFolder.ts`、`audioFolder.ts`、`singleImage.ts`、`website.ts`、`other.ts`

### 6.3 parentFolderId 边界行为

| 输入 | 结果 |
|------|------|
| 旧资源 jsonData 无 parentFolderId | `null`（defaultValue） |
| jsonData.parentFolderId = `""` | `null` |
| jsonData.parentFolderId = `123` (非字符串) | `null` |
| jsonData.parentFolderId = `"valid-id"` | 保留 |
| getSaveData() 输出 | `"valid-id"` 或 `null` |
| 不要求 UUID 格式 | — |

### 6.4 归属持久化保证链

```
Repository.assignResourceToFolder()
  → json_set(jsonData, '$.parentFolderId', folderId)
  → 资源下次加载 → fromJSON → parentFolderId.value = "folder-id"
  → getSaveData() → { parentFolderId: "folder-id", ... }
  → GenericResourceView.savePageResources() → parentFolderId 保留

编辑普通资源（ResourcesEditDialog → handleConfirm → saveData）：
  parentFolderId 无 editType → 不进入 formData → 不被覆盖
  handleConfirm 只写实例中存在 editType 的字段
  最终通过 getSaveData() 重新序列化 → parentFolderId 保留
```

---

## 七、文件夹表单与 metadata 双向转换

### 7.1 数据流

ResourceMetadataForm 使用**扁平 formData**。ResourceFolder 使用**分层结构**（name/description/tags 在顶层，分类字段在 metadata）。

### 7.2 编辑加载：Folder → 扁平 formData

```typescript
function folderToFormData(
  folder: ResourceFolderData,
  resourceInstance: any
): Record<string, any> {
  const formData: Record<string, any> = {
    name: folder.name,
    description: folder.description,
    tags: [...folder.tags],
  }
  for (const key in resourceInstance) {
    const field = resourceInstance[key]
    let formField: FormFieldType | null = null
    if (field instanceof ResourceField) formField = field.editType
    else if (field instanceof FormFieldType) formField = field
    if (!formField) continue
    if (key === 'name' || key === 'description' || key === 'tags') continue
    if (key === 'resourcePath') continue
    if (key === 'coverPath' || key === 'thumbnail') continue
    if (folder.metadata && key in folder.metadata) {
      formData[key] = folder.metadata[key]
    }
  }
  return formData
}
```

name/description/tags 始终从顶层读取——如果 metadata 中出现同名键，忽略。

### 7.3 确认保存：扁平 formData → Folder

```typescript
function formDataToFolder(formData: Record<string, any>): {
  name: string; description: string; tags: string[];
  metadata: Record<string, unknown>
} {
  const name = formData.name || ''
  const description = formData.description || ''
  const tags = Array.isArray(formData.tags) ? [...formData.tags] : []

  const metadata: Record<string, unknown> = {}
  for (const key of Object.keys(formData)) {
    if (key === 'name' || key === 'description' || key === 'tags') continue
    if (key === 'physicalFolderPath' || key === 'defaultOpenMode') continue
    if (key === 'id' || key === 'resourceType' || key === 'resourcePath') continue
    if (key === 'coverPath' || key === 'thumbnail') continue
    if (!FOLDER_METADATA_WHITELIST.has(key)) continue
    const value = formData[key]
    if (value !== undefined && value !== null && value !== '') {
      metadata[key] = value
    }
  }
  return { name, description, tags, metadata }
}
```

### 7.4 不进入 metadata 的字段

name、description、tags（已在顶层）；id、resourceType（系统字段）；resourcePath（文件夹用 physicalFolderPath 替代）；coverPath、thumbnail（第九阶段）；所有运行时字段（无 editType，formData 中本就不存在）。

---

## 八、数据库事务与 Repository 设计

### 8.1 连接所有权模式

**生产环境**：每个对外方法独立获取连接，在 finally 中关闭。事务 helper 接收同一个 `db` 参数。

**测试**：多调用集成测试使用临时文件数据库；单连接事务单元测试使用 :memory: 直接调用内部 helper。

```javascript
// resource-folder-repository.js

const path = require('path')
const fs = require('fs')
const Database = require('better-sqlite3')
const { resolveTableName } = require('./resource-table-map')

// === 测试注入（仅测试使用） ===
let __testDbFactory = null  // () → Database

function __setTestDbFactory(factory) {
  __testDbFactory = factory
}
function __resetTestDbFactory() {
  __testDbFactory = null
}

// === 内部：获取数据库连接 ===
function acquireDb() {
  if (__testDbFactory) return __testDbFactory()
  // 生产：使用与 sqlite.js 相同的路径逻辑
  const { getDatabasePath } = require('./sqlite')
  const dbPath = getDatabasePath()
  return new Database(dbPath)
}

// === 内部：确保 resource_folders 表存在 ===
function ensureTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS resource_folders (
      id TEXT PRIMARY KEY,
      pageId TEXT NOT NULL,
      resourceType TEXT NOT NULL,
      jsonData TEXT NOT NULL,
      timestamp TEXT,
      version TEXT
    )
  `)
  // 确保索引存在
  const idxExists = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_resource_folders_page'"
  ).get()
  if (!idxExists) {
    db.exec(
      'CREATE INDEX idx_resource_folders_page ON resource_folders(pageId, resourceType)'
    )
  }
}
```

### 8.2 对外方法模式

```javascript
async function createFolder(folderData) {
  const db = acquireDb()
  try {
    ensureTable(db)
    validateFolderInput(folderData)  // 抛 RepositoryError
    const result = insertFolderInternal(db, folderData)
    return { ok: true, data: result }
  } catch (err) {
    console.error('[resource-folder-repository] createFolder:', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '创建文件夹失败，请稍后重试' }
  } finally {
    db.close()
  }
}
```

### 8.3 事务 helper（接收 db，不管理连接生命周期）

```javascript
// 这些函数由对外方法调用，在单个 db 连接内运行
function deleteFolderTx(db, folderId) { /* ... */ }
function assignResourceToFolderTx(db, resourceId, inputResourceType, folderId) { /* ... */ }
function unassignResourceFromFolderTx(db, resourceId, inputResourceType) { /* ... */ }
```

### 8.4 测试注入方式

**多调用集成测试（Repository 级别）**：

使用 `createTempFileDatabase()` 从 `src/tests/helpers/temp-db.ts`：

```typescript
import { createTempFileDatabase } from './helpers/temp-db'
import { __setTestDbFactory, __resetTestDbFactory } from
  '../../electron/database/resource-folder-repository'

describe('ResourceFolderRepository integration', () => {
  let tempDb: TempDatabase

  beforeEach(() => {
    tempDb = createTempFileDatabase()
    // 每个测试使用同一个临时文件数据库
    __setTestDbFactory(() => tempDb.db)
  })

  afterEach(async () => {
    __resetTestDbFactory()
    await tempDb.close()  // 关闭并清理临时文件
  })

  it('createFolder then getFolderById', async () => {
    const created = await createFolder({ ... })
    expect(created.ok).toBe(true)
    const got = await getFolderById(created.data.id)
    expect(got.data.name).toBe(created.data.name)
  })
})
```

说明：
- `createTempFileDatabase()` 创建唯一的临时目录 + `test.db` 文件。
- `__setTestDbFactory(() => tempDb.db)` 返回同一个打开连接。
- 每个对外方法在 finally 中调用 `db.close()`。
- 但 `tempDb.db` 是同一个对象——`better-sqlite3` 的 `close()` 会关闭连接。所以**多调用集成测试不能直接返回同一个 db 对象**。

**修正**：每次调用返回新连接到同一个文件：

```typescript
beforeEach(() => {
  tempDb = createTempFileDatabase()
  // 返回工厂，每次创建新连接到同一个文件。关闭后文件数据仍在。
  __setTestDbFactory(() => new Database(tempDb.path))
})

afterEach(async () => {
  __resetTestDbFactory()
  await tempDb.close()
})
```

这样 `createFolder` 打开 → 写入 → 关闭。`getFolderById` 打开 → 读取 → 关闭。两者访问同一个 .db 文件，数据持久化在文件中。

**单连接事务单元测试**：直接调用事务 helper，传入共享 :memory: db：

```typescript
it('deleteFolder rolls back on failure', () => {
  const db = new Database(':memory:')
  ensureTable(db)
  insertFolderInternal(db, { ... })
  // 注入一个会在事务中失败的 mock
  // ...
  expect(() => deleteFolderTx(db, folderId)).toThrow()
  // 验证文件夹仍存在
  const folder = getFolderById(db, folderId)  // 内部 helper，不关闭连接
  expect(folder).not.toBeNull()
  db.close()
})
```

**绝不会**让已关闭的 :memory: 连接被后续调用复用。

### 8.5 deleteFolder 事务（去重）

```javascript
function deleteFolderTx(db, folderId) {
  const folder = db.prepare(
    'SELECT id, pageId, resourceType, jsonData FROM resource_folders WHERE id = ?'
  ).get(folderId)
  if (!folder) throw new RepositoryError('FOLDER_NOT_FOUND', '文件夹不存在')

  const pageId = folder.pageId
  const compatibleTypes = PAGE_COMPATIBLE_RESOURCE_TYPES[pageId]
  if (!compatibleTypes) throw new RepositoryError('INVALID_PAGE_ID', '页面 ID 无效')

  // 将兼容 resourceType 转为表名并去重
  // audio/audioFolder 都会映射到 'audio' → Set 去重后只更新一次
  const tableNames = new Set()
  for (const typeStr of compatibleTypes) {
    const t = resolveTableName(typeStr)
    if (t) tableNames.add(t)
  }

  const runTransaction = db.transaction(() => {
    for (const tableName of tableNames) {
      db.prepare(`
        UPDATE "${tableName}"
        SET jsonData = json_set(jsonData, '$.parentFolderId', null)
        WHERE json_extract(jsonData, '$.parentFolderId') = ?
      `).run(folderId)
    }

    db.prepare('DELETE FROM resource_folders WHERE id = ?').run(folderId)
  })

  runTransaction()
}
```

`Set` 去重保证了 `audio` 和 `audioFolder` 不会对 `audio` 表重复 UPDATE。

### 8.6 assignResourceToFolder 事务

```javascript
function assignResourceToFolderTx(db, resourceId, inputResourceType, folderId) {
  // 1. 验证文件夹存在
  const folder = db.prepare(
    'SELECT id, pageId, resourceType, jsonData FROM resource_folders WHERE id = ?'
  ).get(folderId)
  if (!folder) throw new RepositoryError('FOLDER_NOT_FOUND', '文件夹不存在')

  // 2. 拒绝嵌套
  const folderData = JSON.parse(folder.jsonData)
  if (folderData.parentFolderId !== null && folderData.parentFolderId !== undefined) {
    throw new RepositoryError('NESTING_NOT_SUPPORTED', '不支持嵌套文件夹')
  }

  // 3. inputResourceType 经白名单
  const tableName = resolveTableName(inputResourceType)
  if (!tableName) throw new RepositoryError('INVALID_RESOURCE_TYPE', '资源类型无效')

  // 4. 读取资源真实 jsonData.resourceType
  const row = db.prepare(
    `SELECT id, jsonData FROM "${tableName}" WHERE id = ?`
  ).get(resourceId)
  if (!row) throw new RepositoryError('RESOURCE_NOT_FOUND', '资源不存在')

  const resourceJson = JSON.parse(row.jsonData)
  const actualResourceType = resourceJson.resourceType

  // 5. 校验同分类兼容性
  const compatibleTypes = PAGE_COMPATIBLE_RESOURCE_TYPES[folder.pageId]
  if (!compatibleTypes || !compatibleTypes.has(actualResourceType)) {
    throw new RepositoryError('RESOURCE_TYPE_MISMATCH', '该资源类型不能加入此文件夹')
  }

  // 6. 原子写入
  db.transaction(() => {
    db.prepare(`
      UPDATE "${tableName}"
      SET jsonData = json_set(jsonData, '$.parentFolderId', ?)
      WHERE id = ?
    `).run(folderId, resourceId)
  })()
}
```

### 8.7 unassignResourceFromFolder

```javascript
function unassignResourceFromFolderTx(db, resourceId, inputResourceType) {
  const tableName = resolveTableName(inputResourceType)
  if (!tableName) throw new RepositoryError('INVALID_RESOURCE_TYPE', '资源类型无效')

  const row = db.prepare(
    `SELECT id, jsonData FROM "${tableName}" WHERE id = ?`
  ).get(resourceId)
  if (!row) throw new RepositoryError('RESOURCE_NOT_FOUND', '资源不存在')

  db.prepare(`
    UPDATE "${tableName}"
    SET jsonData = json_set(jsonData, '$.parentFolderId', null)
    WHERE id = ?
  `).run(resourceId)
}
```

### 8.8 FolderUpdateInput

```typescript
interface FolderUpdateInput {
  name?: string
  description?: string
  tags?: string[]
  metadata?: Record<string, unknown>
  physicalFolderPath?: string
  storageBinding?: StorageBinding | null
  defaultOpenMode?: 'expand' | 'window'
}
// 不可变字段：id, createdAt, parentFolderId, pageId, resourceType, isFolder
```

---

## 九、公开错误码与脱敏

```javascript
const ERROR_CODES = {
  INVALID_INPUT:            '输入参数无效',
  INVALID_PAGE_ID:          '页面标识无效',
  INVALID_RESOURCE_TYPE:    '资源类型无效',
  FOLDER_NOT_FOUND:         '文件夹不存在',
  RESOURCE_NOT_FOUND:       '资源不存在',
  RESOURCE_TYPE_MISMATCH:   '该资源类型不能加入此文件夹',
  NESTING_NOT_SUPPORTED:    '不支持嵌套文件夹',
  DATABASE_ERROR:           '数据库操作失败，请稍后重试',
}

class RepositoryError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}
```

每个 IPC handler 统一 catch：

```javascript
try { /* ... */ } catch (err) {
  if (err instanceof RepositoryError) {
    return { ok: false, code: err.code, message: err.message }
  }
  console.error('[folder IPC]', err)
  return { ok: false, code: 'DATABASE_ERROR', message: '操作失败，请稍后重试' }
}
```

返回中绝不包含 SQL 语句、表名或本机路径。

---

## 十、迁移设计 (003-resource-folders)

**文件**：`electron/database/migrations/migrations/003-resource-folders.js`

```javascript
module.exports = {
  version: 3,
  name: 'create-resource-folders-table',

  up(db) {
    // DDL only — PRAGMA user_version 由 migration-runner 在事务成功后统一设置
    db.exec(`
      CREATE TABLE IF NOT EXISTS resource_folders (
        id TEXT PRIMARY KEY,
        pageId TEXT NOT NULL,
        resourceType TEXT NOT NULL,
        jsonData TEXT NOT NULL,
        timestamp TEXT,
        version TEXT
      )
    `)
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_resource_folders_page
        ON resource_folders(pageId, resourceType)
    `)
  },

  validate(db) {
    const cols = db.prepare("PRAGMA table_info('resource_folders')").all()
    const names = cols.map(c => c.name)
    for (const required of ['id', 'pageId', 'resourceType', 'jsonData']) {
      if (!names.includes(required)) {
        throw new Error(`resource_folders 缺少列: ${required}`)
      }
    }
    // 验证索引
    const idx = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_resource_folders_page'"
    ).get()
    if (!idx) throw new Error('resource_folders 索引缺失')

    // 验证现有资源表未被破坏
    for (const table of [
      'games', 'manga', 'audio', 'novel', 'video',
      'software', 'website', 'singleImage', 'other', 'videoFolder',
    ]) {
      const exists = db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
      ).get(table)
      if (!exists) throw new Error(`资源表 ${table} 缺失`)
    }

    // 验证 user_version 未在 up 中被错误修改
    //（migration-runner 设置，validate 只做校验不写入）
  },
}
```

注册：`electron/database/migrations/index.js` +1 行。

---

## 十一、IPC / Preload / Type 契约

### 11.1 IPC Channel 完整定义

| Channel | 输入校验 | Repository 方法 |
|---------|----------|----------------|
| `folder-create` | pageId ∈ ALLOWED_PAGE_IDS, resourceType ∈ PAGE_COMPATIBLE_RESOURCE_TYPES[pageId], folder.name 非空, folder.parentFolderId === null | createFolder |
| `folder-update` | folderId 非空, updates 键在白名单内 | updateFolder |
| `folder-get` | folderId 非空字符串 | getFolderById |
| `folder-list` | pageId ∈ ALLOWED_PAGE_IDS, resourceType (string 或 string[]) 全部经 resolveTableName | getFoldersByPage |
| `folder-delete` | folderId 非空字符串 | deleteFolder（事务） |
| `folder-assign` | resourceId 非空, resourceType 经 resolveTableName, folderId 非空 | assignResourceToFolder（事务） |
| `folder-unassign` | resourceId 非空, resourceType 经 resolveTableName | unassignResourceFromFolder |
| `folder-children` | folderId 非空字符串 | getChildResources |

### 11.2 Preload（两份同步）

`electron/preload.js` 和 `public/preload.js`：

```javascript
folderCreate: (input) => ipcRenderer.invoke('folder-create', input),
folderUpdate: (input) => ipcRenderer.invoke('folder-update', input),
folderGet: (input) => ipcRenderer.invoke('folder-get', input),
folderList: (input) => ipcRenderer.invoke('folder-list', input),
folderDelete: (input) => ipcRenderer.invoke('folder-delete', input),
folderAssign: (input) => ipcRenderer.invoke('folder-assign', input),
folderUnassign: (input) => ipcRenderer.invoke('folder-unassign', input),
folderChildren: (input) => ipcRenderer.invoke('folder-children', input),
```

### 11.3 global.d.ts

```typescript
interface ResourceFolderData { /* ... 完整字段见 §5.1 ... */ }

interface FolderCreateInput {
  pageId: string
  resourceType: string
  folder: {
    name: string
    description?: string
    tags?: string[]
    metadata?: Record<string, unknown>
    physicalFolderPath?: string
    storageBinding?: StorageBinding | null
    defaultOpenMode?: 'expand' | 'window'
  }
}

interface FolderUpdateInput {
  name?: string
  description?: string
  tags?: string[]
  metadata?: Record<string, unknown>
  physicalFolderPath?: string
  storageBinding?: StorageBinding | null
  defaultOpenMode?: 'expand' | 'window'
}

// Window.electronAPI 新增：
folderCreate: (input: FolderCreateInput) =>
  Promise<{ ok: boolean; data?: ResourceFolderData; code?: string; message?: string }>
folderUpdate: (input: { folderId: string; updates: FolderUpdateInput }) =>
  Promise<{ ok: boolean; data?: ResourceFolderData; code?: string; message?: string }>
folderGet: (input: { folderId: string }) =>
  Promise<{ ok: boolean; data?: ResourceFolderData; code?: string; message?: string }>
folderList: (input: { pageId: string; resourceType: string | string[] }) =>
  Promise<{ ok: boolean; data?: ResourceFolderData[]; code?: string; message?: string }>
folderDelete: (input: { folderId: string }) =>
  Promise<{ ok: boolean; code?: string; message?: string }>
folderAssign: (input: { resourceId: string; resourceType: string; folderId: string }) =>
  Promise<{ ok: boolean; code?: string; message?: string }>
folderUnassign: (input: { resourceId: string; resourceType: string }) =>
  Promise<{ ok: boolean; code?: string; message?: string }>
folderChildren: (input: { folderId: string }) =>
  Promise<{ ok: boolean; data?: any[]; code?: string; message?: string }>
```

---

## 十二、第八阶段顶层显示语义

- 资源加入文件夹后**仍保留在分类页普通资源网格中**。
- 不因为 `parentFolderId` 非 null 而隐藏或过滤资源。
- 文件夹卡片显示子资源数量（如 `"3 个子资源"`），但**不展开子网格**（第十阶段功能）。
- 第八阶段不预埋展开/隐藏行为。
- 文件夹卡片：虚线边框 + 文件夹图标，与普通资源实线边框区分。
- 右键菜单：普通资源→加入/移动到文件夹/解除归属（条件显示）；文件夹→编辑/删除。
- 点击行为：第八阶段可打开编辑对话框作为默认行为。

---

## 十三、页面最小集成入口

### 13.1 GenericResourceView.vue 新增

**状态**：
```typescript
const folders = ref<ResourceFolderData[]>([])
const showFolderDialog = ref(false)
const folderDialogMode = ref<'add' | 'edit'>('add')
const editingFolder = ref<ResourceFolderData | null>(null)
const showFolderPicker = ref(false)
const assignTargetResource = ref<any>(null)
```

**数据加载**（追加到现有加载逻辑之后）：
```typescript
const descriptor = PRODUCTION_RESOURCE_CLASS_MAP[resourceType.value]
const canonicalResourceType = descriptor.resourceTypeValue
// audio 页面查询两种类型
const queryTypes = resourceType.value === 'Audio'
  ? ['audio', 'audioFolder']
  : [canonicalResourceType]

const folderResult = await window.electronAPI.folderList({
  pageId: pageConfig.value.id,
  resourceType: queryTypes,
})
folders.value = folderResult.ok ? (folderResult.data || []) : []
```

**渲染**：在 `<FunGrid>` 中文件夹卡片与普通资源卡片交替展示。

**按钮**：在现有添加按钮旁新增"添加文件夹"按钮。

**右键菜单扩展**：普通资源→加入/移动到文件夹、解除归属（条件）；文件夹卡片→编辑、删除。

### 13.2 FolderPickerDialog.vue

新建轻量对话框：当前页文件夹列表（名称 + 描述）→ 点击选择 → emit → 调用 `folderAssign`。底部"新建文件夹"快捷入口。

### 13.3 不做

- 文件夹卡片点击不展开子资源
- 不显示子资源封面网格
- 不打开独立窗口
- 不实现封面选择器

---

## 十四、共享表单抽取边界

### 14.1 ResourceMetadataForm.vue 职责

- 接收 `resourceClass`，自省生成表单字段
- 渲染全部 12 种 FormField 类型
- 管理字段交互：文件浏览、文件夹选择、封面操作、标签输入、引擎检测
- `update:formData` emit 同步回父组件
- `folderMode: boolean` prop：true 时排除 `coverPath`/`thumbnail`/`resourcePath`

### 14.2 文件夹模式字段过滤

**自动排除**（无 editType，formFields computed 自动处理）：id、fileExists、addedDate、rating、comment、isFavorite、isArchive、storageBinding、playTime、playCount、visitedSessions、folderSize、duration、pagesCount、readProgress、watchCount、viewCount 及所有 getter 派生字段。

**显式排除**（folderMode=true 时）：`coverPath`、`thumbnail`、`resourcePath`。

### 14.3 组件关系

```
ResourcesEditDialog           ResourceFolderEditDialog
├── ResourceMetadataForm      ├── ResourceMetadataForm  (同一组件)
│   (folderMode=false)        │   (folderMode=true)
├── TagSelectionPanel         ├── physicalFolderPath 选择器
└── 页脚按钮                  ├── defaultOpenMode 下拉
                              ├── TagSelectionPanel
                              └── 页脚按钮
```

---

## 十五、精确新增/修改文件清单

### 新增文件（15 个）

| # | 文件 | 用途 |
|---|------|------|
| 1 | `src/components/ResourceMetadataForm.vue` | 共享表单组件 |
| 2 | `src/components/ResourceFolderEditDialog.vue` | 文件夹外壳对话框 |
| 3 | `src/components/FolderPickerDialog.vue` | 文件夹选择器 |
| 4 | `src/types/ResourceFolder.ts` | ResourceFolder 接口 + 序列化/反序列化 |
| 5 | `electron/database/resource-folder-repository.js` | 文件夹 CRUD + 事务 + 连接管理 |
| 6 | `electron/ipc/resource-folder-handlers.js` | 8 个 IPC handler |
| 7 | `electron/database/migrations/migrations/003-resource-folders.js` | 迁移 v3 |
| 8 | `src/composables/useResourceFolders.ts` | 前端文件夹操作 composable |
| 9 | `src/tests/resource-metadata-form.spec.ts` | 共享表单回归测试 |
| 10 | `src/tests/resource-folder-model.spec.ts` | 模型 + 兼容性 + 约束测试 |
| 11 | `src/tests/resource-folder-repository.spec.ts` | Repository 事务 + CRUD + 边界测试 |
| 12 | `src/tests/migration-003-resource-folders.spec.ts` | 迁移 v3 测试 |
| 13 | `src/tests/resource-folder-ipc.spec.ts` | IPC handler 校验 + 错误映射测试 |
| 14 | `src/tests/resource-folder-ui.spec.ts` | UI 集成测试（组件挂载 + 交互） |

### 修改文件（21 个）

| # | 文件 | 变更 |
|---|------|------|
| 15 | `src/components/ResourcesEditDialog.vue` | 内联表单 → `<ResourceMetadataForm>` |
| 16 | `src/configs/resources/base/ResourcesDataBase.ts` | 新增 `parentFolderId` ResourceField |
| 17 | `src/configs/resources/game.ts` | `getSaveData()` + `parentFolderId` |
| 18 | `src/configs/resources/soft.ts` | 同上 |
| 19 | `src/configs/resources/manga.ts` | 同上 |
| 20 | `src/configs/resources/novel.ts` | 同上 |
| 21 | `src/configs/resources/audio.ts` | 同上 |
| 22 | `src/configs/resources/video.ts` | 同上 |
| 23 | `src/configs/resources/videoFolder.ts` | 同上 |
| 24 | `src/configs/resources/audioFolder.ts` | 同上 |
| 25 | `src/configs/resources/singleImage.ts` | 同上 |
| 26 | `src/configs/resources/website.ts` | 同上 |
| 27 | `src/configs/resources/other.ts` | 同上 |
| 28 | `src/components/GenericResourceView.vue` | 文件夹加载/渲染/右键菜单/对话框挂载 |
| 29 | `electron/database/resource-table-map.js` | aliasMap 新增 `animation → videoFolder` |
| 30 | `electron/database/migrations/index.js` | 注册迁移 003 |
| 31 | `electron/main.js` | 注册 folder IPC handler |
| 32 | `electron/preload.js` | 暴露 8 个 folder IPC |
| 33 | `public/preload.js` | 同步暴露 8 个 folder IPC |
| 34 | `src/global.d.ts` | folder API 类型声明 |
| 35 | `src/tests/preload-contract.spec.ts` | 新增 folder API 契约测试 |

### 不修改

- `package.json`（无新依赖）
- `electron/database/sqlite.js`（独立表，独立 Repository）
- `src/configs/resources/base/FormField.ts`
- `src/configs/resources/base/ResourceField.ts`

---

## 十六、测试矩阵

### 16.1 resource-metadata-form.spec.ts（共享表单回归）

| ID | 测试 |
|----|------|
| MF-01 | ResourcesEditDialog 挂载 ResourceMetadataForm → 所有 12 种 FormField 类型正常渲染 |
| MF-02 | ResourceFolderEditDialog 内部存在 ResourceMetadataForm（同一组件构造函数） |
| MF-03 | Game→developers; Manga→author; Video→actors/series; Audio→artist/actors; VideoFolder→voiceActors/productionTeam; Novel→author/genre; Soft→developer |
| MF-04 | folderMode=true 不渲染 playTime/playCount/visitedSessions/duration/folderSize/pagesCount |
| MF-05 | folderMode=true 不渲染 coverPath/thumbnail |
| MF-06 | folderMode=true 不渲染 resourcePath |
| MF-07 | folderMode=false 正常渲染 coverPath/resourcePath |

### 16.2 resource-folder-model.spec.ts（模型 + 兼容性）

| ID | 测试 |
|----|------|
| MD-01 | serializeFolder → deserializeFolder 往返一致 |
| MD-02 | 旧格式 JSON（无 parentFolderId/createdAt/updatedAt）→ 补齐默认值 |
| MD-03 | parentFolderId 边界：空字符串/null/非字符串→null；合法字符串→保留 |
| MD-04 | 创建文件夹 parentFolderId≠null → NESTING_NOT_SUPPORTED |
| MD-05 | 资源 parentFolderId A→B（移动归属）→ 最终 parentFolderId=B |
| MD-06 | metadata 白名单过滤：非白名单键丢弃 |
| MD-07 | defaultOpenMode 非法值→回退 'expand' |
| MD-08 | 简体中文/繁体中文/日文/emoji 名称/路径/标签往返无损 |
| MD-09 | FolderUpdateInput 不可修改 id/createdAt/parentFolderId/pageId/resourceType |
| MD-10 | formData↔metadata 双向转换无损（编辑→保存→重新加载→再编辑） |

### 16.3 resource-folder-repository.spec.ts（Repository + 事务）

使用**临时文件数据库**进行多调用集成测试。使用 :memory: 直接调用事务 helper 进行单连接回滚测试。

| ID | 测试 |
|----|------|
| RP-01 | createFolder → getFolderById 数据一致 |
| RP-02 | updateFolder → name/tags 更新 + updatedAt 刷新 |
| RP-03 | getFoldersByPage 正确过滤 + 空结果 |
| RP-04 | assignResourceToFolder → parentFolderId 写入 + 重新加载 fromJSON 可读 |
| RP-05 | 分配后 getSaveData() 包含 parentFolderId；savePageResources 后不丢失 |
| RP-06 | unassignResourceFromFolder → parentFolderId = null |
| RP-07 | 游戏资源加入漫画文件夹 → RESOURCE_TYPE_MISMATCH |
| RP-08 | 构造 IPC 假 resourceType（声称 game，实际 jsonData.resourceType=manga）→ 使用真实类型校验 → RESOURCE_TYPE_MISMATCH |
| RP-09 | audioFolder 资源加入 audio 页面文件夹 → 允许 |
| RP-10 | 非法 pageId → 拒绝 |
| RP-11 | resolveTableName('animation') === 'videoFolder' |
| RP-12 | resolveTableName('anime-series') === null |
| RP-13 | animation 文件夹创建、归属、解除、删除完整链路 |
| RP-14 | deleteFolder → 子资源保留 + parentFolderId 全部为 null |
| RP-15 | deleteFolder 不调用 fs 删除（spy 验证） |
| RP-16 | deleteFolder 中途失败 → 事务回滚：子资源 parentFolderId 不变 + 文件夹仍存在 |
| RP-17 | deleteFolder 所有 DML 在同一连接内（验证未重新打开） |
| RP-18 | deleteFolder 对 audio/audioFolder 共表场景使用 Set 去重（只 UPDATE audio 表一次） |
| RP-19 | 所有测试不访问真实 SaveData |

### 16.4 migration-003-resource-folders.spec.ts（新增）

| ID | 测试 |
|----|------|
| MG-01 | v2 → v3 创建 resource_folders 表和索引 |
| MG-02 | user_version 由 migration-runner 设置（PRAGMA user_version = 3） |
| MG-03 | 重复运行幂等（表已存在不报错） |
| MG-04 | up 失败时 user_version 不变 + 事务回滚 |
| MG-05 | validate 检测到表结构异常时抛错 |
| MG-06 | 现有资源表（games/manga/audio/...）数据完整 |
| MG-07 | 临时数据库，不访问真实 SaveData |

### 16.5 resource-folder-ipc.spec.ts（新增）

| ID | 测试 |
|----|------|
| IP-01 | folder-create 拒绝非法 pageId |
| IP-02 | folder-create 拒绝 pageId 与 resourceType 不匹配（games + manga） |
| IP-03 | folder-create 拒绝 parentFolderId ≠ null |
| IP-04 | folder-create 拒绝空 name |
| IP-05 | folder-update 拒绝修改 id/pageId/resourceType/parentFolderId |
| IP-06 | folder-assign 拒绝伪造 IPC resourceType |
| IP-07 | folder-list 拒绝非法 pageId |
| IP-08 | RepositoryError → IPC 返回 code + message |
| IP-09 | 未知异常 → DATABASE_ERROR，不泄漏 SQL/路径/堆栈 |
| IP-10 | 所有 8 个 channel 均已在 main.js 注册 |

### 16.6 preload-contract.spec.ts（修改）

| ID | 测试 |
|----|------|
| PC-01 | electron/preload.js 暴露全部 8 个 folder API |
| PC-02 | public/preload.js 暴露全部 8 个 folder API |
| PC-03 | folderList 签名在 electron/preload、public/preload、global.d.ts 三方一致 |
| PC-04 | folderCreate/FolderUpdateInput 签名三方一致 |

### 16.7 resource-folder-ui.spec.ts（新增）

使用 `@vue/test-utils` 挂载真实组件链（或最小但足够的组件组合）：

| ID | 测试 |
|----|------|
| UI-01 | GenericResourceView 加载后 folders 不为空 |
| UI-02 | 文件夹卡片渲染（与普通资源卡片不同的视觉标识） |
| UI-03 | "添加文件夹"按钮可见且可点击 |
| UI-04 | 点击"添加文件夹"→ ResourceFolderEditDialog 打开（mode='add'） |
| UI-05 | 创建文件夹后 folderList 结果更新 |
| UI-06 | 右键普通资源→"加入文件夹"→ FolderPickerDialog 打开 |
| UI-07 | 选择目标文件夹→ folderAssign IPC 被调用 |
| UI-08 | 右键已归属资源→"解除归属"→ folderUnassign IPC 被调用 |
| UI-09 | 右键文件夹→"删除文件夹"→ 确认后 folderDelete IPC 被调用 |
| UI-10 | 已归属资源仍可见于普通资源网格 |
| UI-11 | 文件夹卡片显示子资源数量 |
| UI-12 | 文件夹卡片不展开子资源 |
| UI-13 | 隐藏的对话框（visible=false）不执行确认 |
| UI-14 | IPC 失败时不提前修改 UI 状态 |

---

## 十七、Electron 手工回归步骤

| # | 验证内容 |
|---|----------|
| 1 | 游戏页 → "添加文件夹" → 元数据区域与"添加游戏"窗口字段一致 |
| 2 | 漫画页 → "添加文件夹" → 显示作者字段（不显示开发者） |
| 3 | 番剧页 → "添加文件夹" → resourceType='animation' 正常创建 |
| 4 | 创建文件夹 → 文件夹卡片出现，显示子资源数量 |
| 5 | 右键普通资源 → "加入文件夹" → FolderPickerDialog → 选择 → 成功 |
| 6 | 已归属资源仍可见于分类页网格 |
| 7 | 右键已归属资源 → "解除文件夹归属" → 成功 |
| 8 | 右键文件夹 → "删除文件夹" → 确认后文件夹消失，子资源保留 |
| 9 | 重启应用 → 文件夹和归属关系持久化 |
| 10 | 旧数据库（v2）→ 启动 → 迁移 v3 → 不报错 |
| 11 | 普通资源编辑 → 修改名称/tag → 保存 → parentFolderId 不丢失 |
| 12 | 尝试游戏资源加入漫画分类文件夹 → 被拒绝提示 |

---

## 十八、风险与回滚

| 风险 | 缓解 |
|------|------|
| ResourcesEditDialog 抽取导致表单回归 | 全 12 类 FormField 回归测试 |
| parentFolderId 被 saveData 抹掉 | 所有资源类 getSaveData() + 测试 RP-05 |
| animation 映射缺失 | resource-table-map.js 新增 + 测试 RP-11/12/13 |
| 跨分类分配 | PAGE_COMPATIBLE_RESOURCE_TYPES + 真实 jsonData.resourceType 校验 |
| preload 两份不同步 | preload-contract.spec.ts 三方契约测试 |
| 错误信息泄漏路径 | 公开错误码 + IPC handler 脱敏 + 测试 IP-09 |
| deleteFolder 重复 UPDATE audio 表 | Set 去重 + 测试 RP-18 |
| 多调用测试 :memory: 连接失效 | 临时文件数据库方案（§8.4） |

### 回滚

数据库：`SaveData/Backups/backup-v2-to-v3-*.db` 自动备份。`resource_folders` 独立表：DROP TABLE + `PRAGMA user_version = 2` 即完全回滚。resource-table-map.js 新增一行：删除即恢复。

---

待 Codex 最终批准后实施。
