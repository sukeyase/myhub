# 第 16 阶段设计报告 v6：视频与配套图片等跨媒体资源组

- 任务文件：`deepseek-tasks/16-cross-media-resource-groups.md`
- 报告路径：`deepseek-tasks/results/16-design-report.md`
- **版本：v7（最终稿——v6 全部保留 + ID 独立生成、resolveAuthoritativeMemberTx 身份仲裁、文件清单重分类为 20 新增/20 修改）**
- 基线：HEAD `4643cb00e9717c13cdae53de51c5aa62c31c86a2`；`origin` pushurl = `DISABLED`，`push.default = nothing`
- 状态：本轮**只做源码审计与设计**，未修改任何生产代码、测试、package.json、package-lock.json 或数据库。待 Codex 审批本报告后再实施。

---

## 〇、事实来源

| 文件 | 引用内容 |
|---|---|
| `src/types/storageBinding.ts` | `StorageBinding` 全部 11 字段 |
| `electron/services/storage-binding-service.js` L93-104 | `createStorageBinding` 返回 binding 结构 |
| `electron/database/storage-binding-repository.js` L18-26 | `bindingFieldsEqual` 比对字段 |
| `src/configs/resources/video.ts` `getSaveData()` | `resourcePath` 纯字符串；video payload 字段全集 |
| `src/configs/resources/singleImage.ts` `getSaveData()` | singleImage payload 字段全集 |
| `src/configs/resources/audio.ts` `getSaveData()` | audio payload 字段全集 |
| `src/configs/resources/other.ts` `getSaveData()` | other payload 字段全集 |
| `electron/database/category-ids.js` L49-60 | `SYSTEM_CATEGORY_SEED.allowedResourceTypes` |
| `electron/database/sqlite.js` L58-123 | `normalizeResourcePayloadForSave` |
| `electron/database/resource-identity.js` | `canonicalResourceIdentity` / `identityToTableName` / `LEAF_IDENTITIES` |

---

## 一、数据模型

### 1.1 角色白名单与兼容矩阵

```js
const PERSISTED_ROLES = ['main','cover','alternateVideo','gallery','subtitle','audioTrack','attachment']

function normalizeRole(raw) {
  if (typeof raw !== 'string') return null
  if (raw === 'poster') return 'cover'
  if (PERSISTED_ROLES.includes(raw)) return raw
  return null
}
```

**角色与资源身份兼容矩阵**：

| 角色 | video | singleImage | manga | audio | other |
|---|---|---|---|---|---|
| **main** | ✅ | ❌ | ❌ | ❌ | ❌ |
| **alternateVideo** | ✅ | ❌ | ❌ | ❌ | ❌ |
| **cover** | ❌ | ✅ | ✅ | ❌ | ❌ |
| **gallery** | ❌ | ✅ | ✅ | ❌ | ❌ |
| **subtitle** | ❌ | ❌ | ❌ | ❌ | ✅ |
| **audioTrack** | ❌ | ❌ | ❌ | ✅ | ❌ |
| **attachment** | ❌ | ❌ | ❌ | ❌ | ✅ |

- audioTrack 仅 `audio` 叶子身份，拒绝 `audioFolder`。
- 容器类型 (`audioFolder`/`videoFolder`) 不得作为任何角色。
- 违例 → `ROLE_TYPE_INCOMPATIBLE`。

### 1.2 表结构

```sql
CREATE TABLE IF NOT EXISTS media_groups (
  id                TEXT PRIMARY KEY,
  pageId            TEXT NOT NULL,
  canonicalGroupKey TEXT NOT NULL,
  displayName       TEXT NOT NULL DEFAULT '',
  version           INTEGER NOT NULL DEFAULT 0,
  createdAt         TEXT NOT NULL,
  updatedAt         TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_media_groups_page_key
  ON media_groups(pageId, canonicalGroupKey);

CREATE TABLE IF NOT EXISTS media_group_members (
  id              TEXT PRIMARY KEY,
  groupId         TEXT NOT NULL REFERENCES media_groups(id) ON DELETE CASCADE,
  resourceType    TEXT NOT NULL,
  resourceId      TEXT NOT NULL,
  role            TEXT NOT NULL DEFAULT 'gallery'
                    CHECK(role IN ('main','cover','alternateVideo','gallery','subtitle','audioTrack','attachment')),
  sortOrder       INTEGER NOT NULL DEFAULT 0,
  addedAt         TEXT NOT NULL,
  updatedAt       TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_mgm_group_main
  ON media_group_members(groupId) WHERE role = 'main';

CREATE UNIQUE INDEX IF NOT EXISTS uq_mgm_resource_identity
  ON media_group_members(resourceType, resourceId);

CREATE INDEX IF NOT EXISTS idx_mgm_group ON media_group_members(groupId);
```

- `uq_mgm_group_main`：每组最多一个 main。正常组恰好一个由 Repository 保证；资源删除后自动允许零个 (main_missing)。
- `uq_mgm_resource_identity`：全局唯一，同一 `(resourceType, resourceId)` 只能属于一个组。
- `idx_mgm_group`：普通非唯一索引。

### 1.3 ID 规则

```js
const crypto = require('crypto')

function generateGroupId()   { return `mg_${crypto.randomUUID()}` }
function generateMemberId()  { return `mgm_${crypto.randomUUID()}` }
```

`candidateId`、`groupCandidateId`、`scanSessionId`、`rootToken` 同样使用 `crypto.randomUUID()`。
`resource-folder-repository.js` 的 `generateId()` 是模块内部函数，未导出——不可跨模块使用。
不使用 `Date.now()` 或 `Math.random()` 生成 ID。

### 1.4 乐观并发

`media_groups.version` 整数。所有写操作（除创建外）必须传入 `expectedVersion`。不匹配 → `VERSION_CONFLICT`。merge 的 `expectedVersions` 必须包含目标组和全部源组。

---

## 二、资源保存结构

### 2.1 resourcePath 是纯字符串

所有 `getSaveData()` 中 `resourcePath` 均为 `this.resourcePath.value || ''`——纯字符串。

### 2.2 各类型新资源默认 payload

**video**（对应 `video.ts` `getSaveData()`）：
```js
{ id, resourceType: 'video', name, description: '', series: '', tags: commonTags || [],
  actors: [], resourcePath: candidateRealPath, thumbnail: '', duration: 0,
  visitedSessions: [], addedDate: nowISO, rating: 0, comment: '',
  isFavorite: false, storageBinding: preparedBinding, parentFolderId: null }
```

**singleImage**（对应 `singleImage.ts` `getSaveData()`）：
```js
{ id, resourceType: 'singleImage', name, description: '', author: '',
  tags: commonTags || [], resourcePath: candidateRealPath,
  visitedSessions: [], addedDate: nowISO, rating: 0, comment: '',
  isFavorite: false, storageBinding: preparedBinding, parentFolderId: null }
```

**audio**（对应 `audio.ts` `getSaveData()`）：
```js
{ id, resourceType: 'audio', name, description: '', artist: '',
  tags: commonTags || [], actors: [], resourcePath: candidateRealPath, coverPath: '',
  duration: 0, visitedSessions: [], addedDate: nowISO, rating: 0, comment: '',
  isFavorite: false, storageBinding: preparedBinding, parentFolderId: null }
```

**other**（对应 `other.ts` `getSaveData()`）：
```js
{ id, resourceType: 'other', name, description: '', category: '',
  tags: commonTags || [], resourcePath: candidateRealPath, coverPath: '', folderSize: 0,
  visitedSessions: [], addedDate: nowISO, rating: 0, comment: '',
  isFavorite: false, storageBinding: preparedBinding, parentFolderId: null }
```

### 2.3 createResourceRowTx

```js
// sqlite.js 新增
function createResourceRowTx(db, payload) {
  const { tableName, resourceType, ...fields } = payload
  const resource = buildResourcePayload(resourceType, fields)
  const requestedIdentity = canonicalResourceIdentity(resourceType)
  if (!requestedIdentity) throw bizError('INVALID_RESOURCE_TYPE')
  if (identityToTableName(requestedIdentity) !== tableName) throw bizError('INVALID_RESOURCE_TYPE')
  const norm = normalizeResourcePayloadForSave(db, tableName, resource, requestedIdentity)
  if (!norm.ok) throw bizError(norm.code)
  db.prepare(
    `INSERT INTO "${tableName}" (id, jsonData, timestamp, version) VALUES (?, ?, ?, ?)`
  ).run(resource.id, norm.jsonToStore, norm.timestamp, norm.version)
}
```

### 2.4 类型映射

| 文件扩展名 | canonicalResourceIdentity | 存入表 |
|---|---|---|
| 视频 (.mp4/.mkv/...) | `video` | video |
| 图片 (.jpg/.png/...) | `singleImage` | singleImage |
| 音频 (.mp3/.flac/...) | `audio` | audio |
| 字幕/文档 (.srt/.nfo/...) | `other` | other |

---

## 三、StorageBinding

阶段 A (prepareImport) 调用 `storageBindingService.createStorageBinding(candidateRealPath)`，返回 `{ success: true, data: { binding } }`：

```ts
{
  version: 1, stableId: string, identitySource: 'volume-guid' | 'volume-serial',
  identityReliable: boolean, relativePath: string, entryKind: 'file' | 'directory',
  originalDriveLetter: string | null, volumeLabelHint: string | null,
  createdAt: string, updatedAt: string,
}
```

阶段 C (apply) 只写预计算 binding，不执行异步卷枚举。`createStorageBinding` 失败计入 all-or-nothing failures。禁止手工构造旧字段。禁止把 `resolvedPath` 写入 `storageBinding`。

---

## 四、Windows 路径统一比较

```js
/**
 * 统一路径规范化比较。
 * Windows: path.normalize + toLocaleLowerCase('en-US') — 大小写不敏感。
 * 其他平台: path.normalize 即可。
 */
function normalizePathForComparison(inputPath) {
  const normalized = path.normalize(inputPath)
  return process.platform === 'win32'
    ? normalized.toLocaleLowerCase('en-US')
    : normalized
}
```

使用场景：
- 扫描阶段生成 `fingerprint.normalizedRealPath = normalizePathForComparison(originalRealPath)`
- 阶段 B 实时复核：`normalizePathForComparison(realSync) === fingerprint.normalizedRealPath`
- 已有资源路径匹配：`normalizePathForComparison(dbResourcePath) === normalizePathForComparison(candidateRealPath)`

`isPathInsideRoot` 继续使用 `path.relative`（其内部已正确处理 Windows 大小写）。大小写变化不误报 `FILE_CHANGED`——只有 `realpath` 结果经 `normalizePathForComparison` 后不同才视为变化。

---

## 五、已导入资源复用——禁止重复建行

### 5.1 ScanSession 内部候选记录

```js
// 每个候选成员在 ScanSession 中的内部记录：
{
  candidateId,              // crypto.randomUUID()
  absolutePath,             // 原始绝对路径
  originalRealPath,         // fs.realpathSync 结果
  normalizedRealPath,       // normalizePathForComparison(originalRealPath)
  relativeDisplayPath,
  fingerprint: { size, mtimeMs, normalizedRealPath },
  detectedResourceType,     // 由扩展名映射
  suggestedRole,
  roleConfidence,
  // ---- 已有资源检测（仅主进程内部，不返回 renderer） ----
  existingReference: null | {
    resourceType: string,   // 从 jsonData.resourceType → canonicalResourceIdentity 读取
    resourceId: string,     // 稳定 ID
  },
}
```

### 5.2 已有资源检测（扫描阶段）

扫描时，对每个候选文件的主进程只读查询：

```js
// 1. 规范化候选路径
const normalizedCandidate = normalizePathForComparison(candidateRealPath)

// 2. 跨表查询已有资源（10 个资源表）
for (const tableName of RESOURCE_TABLES) {
  const rows = db.prepare(
    `SELECT id, jsonData FROM "${tableName}" WHERE json_valid(jsonData)=1`
  ).all()
  for (const row of rows) {
    const data = JSON.parse(row.jsonData)
    const dbPath = typeof data.resourcePath === 'string' ? data.resourcePath : ''
    if (normalizePathForComparison(dbPath) === normalizedCandidate) {
      const identity = canonicalResourceIdentity(data.resourceType)
      const expectedTable = identityToTableName(identity)
      if (expectedTable !== tableName) continue  // 身份与表不一致，跳过
      existingReference = { resourceType: identity, resourceId: row.id }
      break
    }
  }
  if (existingReference) break
}

// 3. 检查是否已分组
if (existingReference) {
  const memberRow = db.prepare(
    'SELECT id FROM media_group_members WHERE resourceType = ? AND resourceId = ?'
  ).get(existingReference.resourceType, existingReference.resourceId)
  if (memberRow) {
    // 已分组 → alreadyGrouped=true（renderer 禁用选择）
    record.alreadyGrouped = true
  } else {
    // 已导入未分组 → alreadyImported=true
    record.alreadyImported = true
  }
}
```

### 5.3 确认阶段分流（阶段 C 事务内）

对每个选中的成员，根据 `existingReference` 分支：

**分支 A：全新文件** (`existingReference === null`)
```
1. resourceId = generateGroupId() 的 UUID 部分（或专用 generateResourceId = crypto.randomUUID）
2. storageBinding = preparedPayload.binding（阶段 A 已生成）
3. createResourceRowTx(db, { tableName, resourceType, resourceId, ... })
4. 写入兼容页面索引
5. INSERT media_group_members
```

**分支 B：已导入未分组** (`existingReference !== null && !alreadyGrouped`)
```
1. resourceId = existingReference.resourceId     // 复用
2. resourceType = existingReference.resourceType // 数据库权威身份
3. 不调用 createResourceRowTx                    // 不创建资源行
4. 不覆盖现有 resourcePath / tags / isFavorite / parentFolderId / storageBinding
5. 如现有行缺少 storageBinding → 在本阶段不覆盖（打开时走现有存储守卫）
6. 只 INSERT media_group_members
```

**分支 C：已分组** (`alreadyGrouped === true`)
```
1. renderer 中该 candidate 显示为禁用状态
2. 即使用户伪造 selected=true → 主进程阶段 A 检测 alreadyGrouped
3. 整批返回 CANDIDATE_VALIDATION_FAILED + RESOURCE_ALREADY_GROUPED
4. 不启动事务
```

### 5.4 阶段 B 和事务内重读

阶段 B（同步复核）和事务开始后对每个分支 B 成员重新读取数据库，防止扫描后被删除、改类型或加入其他组：

```js
// 事务内重读
const row = db.prepare(`SELECT jsonData FROM "${tableName}" WHERE id = ?`).get(existingReference.resourceId)
if (!row) throw bizError('RESOURCE_NOT_FOUND')

const data = JSON.parse(row.jsonData)
const actualIdentity = canonicalResourceIdentity(data.resourceType)
if (actualIdentity !== existingReference.resourceType) throw bizError('RESOURCE_TYPE_MISMATCH')

// 再次检查是否已被加入其他组
const alreadyMember = db.prepare(
  'SELECT id FROM media_group_members WHERE resourceType = ? AND resourceId = ?'
).get(existingReference.resourceType, existingReference.resourceId)
if (alreadyMember) throw bizError('RESOURCE_ALREADY_GROUPED')

// 数据库路径是否仍指向同一文件
const dbNormPath = normalizePathForComparison(
  typeof data.resourcePath === 'string' ? data.resourcePath : ''
)
if (dbNormPath !== fingerprint.normalizedRealPath) throw bizError('FILE_CHANGED')
```

任一失败触发事务整体回滚。

### 5.5 renderer 返回限制

- renderer 只获得 `alreadyImported: boolean` 和 `alreadyGrouped: boolean`。
- renderer **不**获得 `existingResourceId`、`resourceType`、路径、指纹或 StorageBinding 任何字段。
- renderer 伪造的 `existingResourceId` 在 confirm 中不被信任——主进程仅使用 ScanSession 内部 `existingReference`。

---

## 六、多视频确定性 main 选择

### 6.1 评分算法

同一候选组存在多个视频文件时：

```js
function computeMainScore(videoFile, companionBaseName) {
  let score = 0
  const name = normalizeForMatching(videoFile.name)

  // 完全匹配规范化基本名 → +100
  if (name === companionBaseName) score += 100

  // 包含加分/减分后缀
  const lower = name.toLowerCase()
  if (lower.includes('trailer') || lower.includes('sample')) score -= 200
  if (lower.includes('alternate') || lower.includes('alt')) score -= 50
  if (lower.includes('1080p') || lower.includes('4k') || lower.includes('2160p')
      || lower.includes('720p') || lower.includes('director') || lower.includes('extended')) score -= 5
  if (lower.includes('remastered') || lower.includes('remaster')) score -= 5
  if (lower.includes('uncut') || lower.includes('unrated')) score -= 5

  // 文件名更短 → 更像"主文件" → +1（每少 5 字符 +1）
  score += Math.max(0, 20 - Math.floor(name.length / 5))

  return score
}
```

### 6.2 确定性排序平局打破

最高分视频 `suggestedRole='main'`。其余视频 `suggestedRole='alternateVideo'`。同分时按以下顺序打破平局：

```
1. mainScore 降序
2. 文件名 NFC localeCompare (zh-CN)
3. relativeDisplayPath localeCompare
4. candidateId localeCompare（最终稳定打破）
```

### 6.3 规则

- trailer/sample 不得自动选为 main，除非组内只有该视频且用户通过 UI 确认。
- S01E01 / S01E02 必须**先**按 episode key 拆成不同候选组，再各自内部选择 main。
- shared companion：同一图片可能匹配多个剧集 → 标记 `ambiguous=true`、默认不选中，由用户为每个目标组显式勾选。一个 candidateId 不能同时进入两个确认组——用户必须复制/重命名文件，或只在一个组中保留。
- 用户可以在 renderer 中更换 main，但提交后的 role='main' 恰好为一个。

---

## 七、三阶段确认设计

### 7.1 阶段 A：prepareImport（事务外，异步）

```
1. 查找 ScanSession；校验 owner / TTL
2. 遍历 confirmed[].members（仅 selected=true）：
   a. candidateId 不存在/重复 → failure
   b. 若 record.alreadyGrouped → failure (RESOURCE_ALREADY_GROUPED)
   c. await realpath → 失败 → FILE_CHANGED
   d. isPathInsideRoot → 失败 → PATH_OUTSIDE_ROOT
   e. await stat → !isFile() / size / mtimeMs → FILE_CHANGED
   f. 若 overriddenRole 存在 → 校验与 detectedResourceType 兼容 → 不兼容则 ROLE_TYPE_INCOMPATIBLE
   g. 若 existingReference === null（全新文件）→ await createStorageBinding → 失败则 STORAGE_ENUMERATION_FAILED
   h. 若 existingReference !== null（已导入）→ 不生成新 resourceId、不创建 binding
   i. 构造 prepared member payload
3. 校验每个 group：
   - ≥2 members → 不足则 GROUP_TOO_SMALL
   - 恰好 1 个 role='main' → 0 或多于 1 则 MAIN_COUNT_INVALID
4. failures 非空 → { code: 'CANDIDATE_VALIDATION_FAILED', failures: [{candidateId, code}] }
   → session 保留
5. 全部通过 → 进入阶段 B
```

### 7.2 阶段 B：同步复核（事务前）

```
for each prepared member:
  realSync = fs.realpathSync(payload.resourcePath)  → 失败: FILE_CHANGED
  normalizePathForComparison(realSync) !== fingerprint.normalizedRealPath → FILE_CHANGED
  isPathInsideRoot → PATH_OUTSIDE_ROOT
  statSync → !isFile() / size / mtimeMs → FILE_CHANGED

for each 分支 B member (existingReference !== null):
  SELECT jsonData → 不存在 → RESOURCE_NOT_FOUND
  canonicalResourceIdentity(data.resourceType) !== existingReference.resourceType → RESOURCE_TYPE_MISMATCH
  SELECT media_group_members → 已存在 → RESOURCE_ALREADY_GROUPED
  normalizePathForComparison(data.resourcePath) !== fingerprint.normalizedRealPath → FILE_CHANGED

failures 非空 → CANDIDATE_VALIDATION_FAILED + failures → session 保留
```

### 7.3 isPathInsideRoot

```js
function isPathInsideRoot(rootRealPath, candidateRealPath) {
  const rel = path.relative(rootRealPath, candidateRealPath)
  if (path.isAbsolute(rel)) return false
  if (rel === '') return false
  if (rel === '..') return false
  const sep = path.sep
  if (rel.startsWith('..' + sep)) return false
  return true
}
```

### 7.4 阶段 C：applyPreparedImportTx（事务内，完全同步）

```js
let db
try {
  db = new Database(getDatabasePath())
} catch (err) {
  return { ok: false, code: 'DATABASE_ERROR', message: '数据库打开失败，请稍后重试' }
}

try {
  const apply = db.transaction(() => {
    // 零 Promise / async / fs / dialog / 卷枚举

    for each group:
      // 1. 处理每个成员
      for each member:
        if member.existingReference === null:
          // 分支 A：全新文件
          createResourceRowTx(db, member)
          writePageIndex(db, member)
        else:
          // 分支 B：已导入——重读验证（见 §5.4）
          verifyExistingResourceTx(db, member)
        // INSERT media_group_members（A 和 B 都执行）

      // 2. INSERT media_groups

    // 3. 写入页面索引（companion 各自兼容分类）
  })
  apply.immediate()

  // 成功 → best-effort 删除 scanSession → 广播
  return { ok: true, data: { groupIds } }
} catch (err) {
  // 事务自动回滚；session 保留
  return fail(err.bizCode || 'DATABASE_ERROR')
} finally {
  if (db?.open) db.close()
}
```

### 7.5 all-or-nothing

阶段 A/B 任一 candidate 失败 → `CANDIDATE_VALIDATION_FAILED` + 完整 `failures` 列表。不静默跳过、不 continue。failures 仅含 `{candidateId, code}`，不包含绝对路径或底层异常。用户必须修复后重新确认。

---

## 八、原子资源删除

### 8.1 deleteResourceFromTable

```js
async function deleteResourceFromTable(inputType, resourceId) {
  const tableName = resolveTableName(inputType)
  if (!tableName) return { ok: false, code: 'INVALID_RESOURCE_TYPE', message: '无效的资源类型' }

  const Database = require('better-sqlite3')
  let db
  try { db = new Database(getDatabasePath()) }
  catch (err) { return { ok: false, code: 'DATABASE_ERROR', message: '删除失败，请稍后重试' } }

  try {
    const apply = db.transaction(() => {
      const row = db.prepare(`SELECT jsonData FROM "${tableName}" WHERE id = ?`).get(resourceId)
      if (!row) throw bizError('RESOURCE_NOT_FOUND')

      let jsonData
      try { jsonData = JSON.parse(row.jsonData) }
      catch (_) { throw bizError('DATABASE_ERROR') }

      const canonicalIdentity = canonicalResourceIdentity(jsonData.resourceType)
      if (!canonicalIdentity) throw bizError('INVALID_RESOURCE_TYPE')
      if (identityToTableName(canonicalIdentity) !== tableName) throw bizError('RESOURCE_TYPE_MISMATCH')

      db.prepare(`DELETE FROM "${tableName}" WHERE id = ?`).run(resourceId)

      const ptNames = enumerateTrustedPageTableNames(db)
      for (const pt of ptNames) {
        db.prepare(`DELETE FROM "${pt}" WHERE resourceType = ? AND resourceId = ?`)
          .run(canonicalIdentity, resourceId)
      }

      const mgRepo = require('./media-group-repository')
      mgRepo.repairGroupAfterResourceDeletionTx(db, canonicalIdentity, resourceId)
    })
    apply.immediate()
    return { ok: true }
  } catch (err) {
    if (err && err.bizCode) {
      const code = PUBLIC_DELETE_ERROR_CODES.has(err.bizCode) ? err.bizCode : 'DATABASE_ERROR'
      return { ok: false, code, message: '删除失败，请稍后重试' }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '删除失败，请稍后重试' }
  } finally {
    if (db?.open) db.close()
  }
}
```

### 8.2 enumerateTrustedPageTableNames

```js
function enumerateTrustedPageTableNames(db) {
  const tables = new Set()
  for (const sysId of SYSTEM_CATEGORY_IDS) {
    const pt = legacyPageIdToPageTableName(sysId); if (pt) tables.add(pt)
  }
  try {
    const rows = db.prepare('SELECT id FROM categories').all()
    for (const r of rows) {
      if (!validateCategoryId(r.id)) continue
      const pt = legacyPageIdToPageTableName(r.id); if (pt) tables.add(pt)
    }
  } catch (_) {}
  const existing = new Set(
    db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name)
  )
  return [...tables].filter(t => existing.has(t))
}
```

### 8.3 repairGroupAfterResourceDeletionTx

```js
function repairGroupAfterResourceDeletionTx(db, canonicalIdentity, resourceId) {
  const rows = db.prepare(
    'SELECT id, groupId, role FROM media_group_members WHERE resourceType = ? AND resourceId = ?'
  ).all(canonicalIdentity, resourceId)

  for (const m of rows) {
    db.prepare('DELETE FROM media_group_members WHERE id = ?').run(m.id)
    const cnt = db.prepare('SELECT COUNT(*) AS c FROM media_group_members WHERE groupId = ?').get(m.groupId)
    if (cnt.c === 0) {
      db.prepare('DELETE FROM media_groups WHERE id = ?').run(m.groupId)
    } else {
      db.prepare('UPDATE media_groups SET version = version + 1, updatedAt = ? WHERE id = ?')
        .run(new Date().toISOString(), m.groupId)
    }
  }
}
```

---

## 九、pageId 分类事实

### 9.1 系统分类种子 (`category-ids.js` L49-60)

| pageId | allowedResourceTypes |
|---|---|
| `videos` | `['video']` |
| `anime-series` | `['videoFolder']` |
| `single-image` | `['singleImage']` |
| `images` | `['manga']` |
| `audio` | `['audio', 'audioFolder']` |
| `other` | `['other']` |
| `novels` | `['novel']` |
| `websites` | `['website']` |
| `games` | `['games']` |
| `software` | `['software']` |

### 9.2 扫描导入

- 主资源固定 `video`。系统分类中默认进入 `videos`。
- `custom-*` 必须查询 `categories` 表获取真实 `allowedResourceTypes`，确认包含 `video`。
- 不兼容 → `RESOURCE_TYPE_MISMATCH`。非法 pageId → `INVALID_INPUT`。

### 9.3 手工建组

- 读取 main 真实 `resourceType` 并验证与 pageId 兼容。

### 9.4 页面索引写入

- main → pageId 对应页面索引。
- companion → 自身兼容分类页面索引 (`singleImage` → `single-image_page`、`audio` → `audio_page`、`other` → `other_page`)。
- 禁止跨类型写入。
- 表名使用 `legacyPageIdToPageTableName` 派生。

---

## 十、Repository 事务方法

| 方法 | 事务 | CAS |
|---|---|---|
| `createGroupTx(db, { pageId, members, displayName? })` | 调用方事务 | 不需要 |
| `getGroupById(db, groupId)` | 调用方连接 | — |
| `listGroups(db, pageId, { limit, offset })` | 调用方连接 | — |
| `listUngroupedResources(db, pageId, { limit, offset })` | 调用方连接 | — |
| `addMemberTx(db, { groupId, resourceType, resourceId, role, sortOrder?, expectedVersion })` | 调用方事务 | expectedVersion |
| `removeMemberTx(db, { groupId, memberId, expectedVersion })` | 调用方事务 | expectedVersion |
| `changeMemberRoleTx(db, { groupId, memberId, newRole, expectedVersion })` | 调用方事务 | expectedVersion |
| `changeMainResourceTx(db, { groupId, newMainMemberId, expectedVersion })` | 调用方事务 | expectedVersion |
| `mergeGroupsTx(db, { sourceGroupIds[], targetGroupId, expectedVersions })` | 调用方事务 | expectedVersions 含 target+全部 source |
| `splitGroupTx(db, { groupId, memberIds[], newGroupMainMemberId, originalReplacementMainMemberId?, allowOriginalMainMissing?, expectedVersion })` | 调用方事务 | expectedVersion |
| `dissolveGroupTx(db, { groupId, expectedVersion })` | 调用方事务 | expectedVersion |
| `repairGroupAfterResourceDeletionTx(db, canonicalIdentity, resourceId)` | 调用方事务 | —（与 deleteResourceFromTable 同连接） |
| `applyPreparedImportTx(db, preparedPayloads, preparedGroups, pageId)` | 调用方事务 | — |
| `resolveAuthoritativeMemberTx(db, requestedResourceType, resourceId)` | 调用方事务 | —（纯读取+仲裁，不写） |

**resolveAuthoritativeMemberTx**——所有手工成员操作（createGroupTx、addMemberTx、changeMemberRoleTx、changeMainResourceTx、mergeGroupsTx、splitGroupTx）在对任何成员执行写操作前必须先调用此 helper 获取数据库权威身份：

```js
function resolveAuthoritativeMemberTx(db, requestedResourceType, resourceId) {
  // 1. renderer 提交的 resourceType 仅用于定位候选表——先过白名单
  const requestedIdentity = canonicalResourceIdentity(requestedResourceType)
  if (!requestedIdentity) throw bizError('INVALID_RESOURCE_TYPE')

  const tableName = identityToTableName(requestedIdentity)
  if (!tableName || !RESOURCE_TABLES.has(tableName)) throw bizError('INVALID_RESOURCE_TYPE')

  // 2. 读取资源行
  const row = db.prepare(`SELECT jsonData FROM "${tableName}" WHERE id = ?`).get(resourceId)
  if (!row) throw bizError('RESOURCE_NOT_FOUND')

  // 3. JSON 解析
  let jsonData
  try { jsonData = JSON.parse(row.jsonData) }
  catch (_) { throw bizError('DATABASE_ERROR') }

  // 4. 从 jsonData.resourceType 读取数据库权威身份
  const actualIdentity = canonicalResourceIdentity(jsonData.resourceType)
  if (!actualIdentity) throw bizError('RESOURCE_TYPE_MISMATCH')

  // 5. 验证权威身份与目标表一致
  if (identityToTableName(actualIdentity) !== tableName) throw bizError('RESOURCE_TYPE_MISMATCH')

  // 6. 验证权威身份与请求身份一致（防 audio/audioFolder 共表伪造）
  if (actualIdentity !== requestedIdentity) throw bizError('RESOURCE_TYPE_MISMATCH')

  // 7. 返回权威值（所有后续逻辑只用 actualIdentity）
  return { resourceType: actualIdentity, resourceId, tableName, jsonData }
}
```

**使用规则**：
- 角色兼容矩阵只使用 `actualIdentity`（不信任 renderer 提交的 resourceType）。
- `createGroupTx` 必须对**所有**成员（不仅是 main）调用 `resolveAuthoritativeMemberTx`。
- `mergeGroupsTx` / `splitGroupTx` 重新验证受影响成员的现有身份。
- 不存在 → `RESOURCE_NOT_FOUND`；伪造类型 → `RESOURCE_TYPE_MISMATCH`；JSON 损坏 → `DATABASE_ERROR`。

**核心语义**：
- `createGroupTx`：恰好一个 main，main 为 video，无重复(rt,rid)，pageId 通过验证。
- `addMemberTx`：兼容矩阵；role='main' 须已存在 main 时走 changeMain。
- `removeMemberTx`：拒绝 main。
- `changeMemberRoleTx`：拒绝 newRole='main'；拒绝 main→非 main。
- `changeMainResourceTx`：旧 main→alternateVideo；新 main 为 video；main_missing 可无旧 main。事务中间态 0 main 外部不可见。
- `mergeGroupsTx`：expectedVersions 含 target+全部 source 逐一 CAS；源 main→alternateVideo；target version+1；任一冲突全体回滚。
- `splitGroupTx`：newGroupMainMemberId 必填；原 main 被移走须 replacementMain 或 allowOriginalMainMissing；禁止自动选择。
- `dissolveGroupTx`：仅删组关系，不删资源。

### acquireDb fail-closed

```js
function acquireDb() {
  if (__testDbFactory) return __testDbFactory()
  if ((typeof process !== 'undefined' && (process.env.VITEST === 'true' || process.env.NODE_ENV === 'test'))) {
    throw new Error('TEST_DB_NOT_CONFIGURED')
  }
  const Database = require('better-sqlite3')
  return new Database(getDatabasePath())
}
```

---

## 十一、rootToken 与 ScanSession

### 11.1 rootToken（单次消费）

```
A. media-group-select-scan-root → 原生目录选择器 → createRootToken(event.sender.id, rootRealPath)
   → { success: true, rootToken, displayName }

B. media-group-start-scan → consumeRootToken(rootToken, event.sender.id) → rootRealPath
   → 扫描 + 创建 ScanSession → { scanSessionId, groups[] }

C. media-group-confirm-candidates → 只接收 scanSessionId + candidateId[]
   → 不接收 rootToken
```

rootToken TTL 300s，单次使用。消费后立即删除。

### 11.2 ScanSession 完整结构

```js
ScanSession {
  id, owner: { webContentsId }, pageId, rootRealPath, createdAt,
  groups: [{
    groupCandidateId, canonicalGroupKey, displayName, confidence, confidenceLevel,
    members: [{
      candidateId, absolutePath, originalRealPath, normalizedRealPath,
      relativeDisplayPath,
      fingerprint: { size, mtimeMs, normalizedRealPath },
      detectedResourceType, suggestedRole, roleConfidence,
      existingReference: null | { resourceType, resourceId },
      alreadyImported: boolean, alreadyGrouped: boolean,
    }],
  }],
}
```

### 11.3 返回 renderer

**允许返回**：`candidateId`、`groupCandidateId`、`displayName`、`relativeDisplayPath`、`suggestedRole`、`roleConfidence`、`confidence`、`confidenceLevel`、`extension`、`fileSize`、`alreadyImported`、`alreadyGrouped`。

**禁止返回**：`absolutePath`、`rootRealPath`、`existingResourceId`、`resourceType`、`normalizedRealPath`、`fingerprint`、`StorageBinding`、表名。

### 11.4 confirm 输入

```ts
{
  scanSessionId, sourceOpId,
  confirmed: Array<{
    groupCandidateId, displayName?,
    members: Array<{ candidateId, selected: boolean, overriddenRole?: string }>,
  }>,
  commonTags?: string[],
}
```

**禁止 renderer 指定**：`absolutePath` / `resourceType` / `resourceId` / `tableName` / `StorageBinding` / `fingerprint` / `groupId` / `existingResourceId`。

---

## 十二、IPC 契约（15 个通道）

| # | 通道 | sourceOpId | senderFrame | 关键校验 |
|---|---|---|---|---|
| 1 | `media-group-create` | 必填 | 必校验 | pageId 分类白名单 + main 兼容 |
| 2 | `media-group-get` | 否 | 必校验 | — |
| 3 | `media-group-list` | 否 | 必校验 | 批量水合 |
| 4 | `media-group-list-ungrouped` | 否 | 必校验 | — |
| 5 | `media-group-add-member` | 必填 | 必校验 | 兼容矩阵、CAS |
| 6 | `media-group-remove-member` | 必填 | 必校验 | main 不可移除、CAS |
| 7 | `media-group-change-role` | 必填 | 必校验 | 拒绝→main、拒绝 main→非 main、CAS |
| 8 | `media-group-change-main` | 必填 | 必校验 | video only、CAS |
| 9 | `media-group-merge` | 必填 | 必校验 | expectedVersions 全部 |
| 10 | `media-group-split` | 必填 | 必校验 | newGroupMainMemberId 必填、CAS |
| 11 | `media-group-dissolve` | 必填 | 必校验 | CAS |
| 12 | `media-group-select-scan-root` | 否 | 必校验 | 原生目录选择器、返回 rootToken+displayName |
| 13 | `media-group-start-scan` | 否 | 必校验 | 消费 rootToken、返回 scanSessionId+候选 |
| 14 | `media-group-confirm-candidates` | 必填 | 必校验 | 三阶段确认 |
| 15 | `media-group-get-by-resource` | 否 | 必校验 | — |

广播 `media-groups-changed`：一次提交一次广播；seq 单调；sourceOpId 回声抑制。

sender 身份：`event.sender.id`。跨 sender → `SESSION_NOT_FOUND`。

### 公开错误码

```js
INVALID_INPUT, UNAUTHORIZED, INVALID_RESOURCE_TYPE, INVALID_ROLE,
GROUP_NOT_FOUND, MEMBER_NOT_FOUND,
MAIN_ALREADY_EXISTS, MAIN_REQUIRED, MAIN_CANNOT_BE_REMOVED, ROLE_TYPE_INCOMPATIBLE,
RESOURCE_ALREADY_GROUPED, RESOURCE_NOT_FOUND, RESOURCE_TYPE_MISMATCH, VERSION_CONFLICT,
CANNOT_SPLIT_SINGLE_MEMBER,
SESSION_NOT_FOUND, CANDIDATE_VALIDATION_FAILED,
FILE_CHANGED, PATH_OUTSIDE_ROOT, ROOT_TOKEN_EXPIRED,
STORAGE_ENUMERATION_FAILED, GROUP_TOO_SMALL, MAIN_COUNT_INVALID,
DATABASE_BUSY, DATABASE_ERROR
```

---

## 十三、preload ×2 与 global.d.ts

### 13.1 preload（15 个 invoke + 1 个事件订阅）

```js
mediaGroupCreate, mediaGroupGet, mediaGroupList, mediaGroupListUngrouped,
mediaGroupAddMember, mediaGroupRemoveMember, mediaGroupChangeRole, mediaGroupChangeMain,
mediaGroupMerge, mediaGroupSplit, mediaGroupDissolve,
mediaGroupSelectScanRoot, mediaGroupStartScan, mediaGroupConfirmCandidates,
mediaGroupGetByResource,
onMediaGroupsChanged   // (callback) => disposer
```

### 13.2 global.d.ts 类型

```ts
interface MediaGroupMemberData {
  id: string; groupId: string; resourceType: string; resourceId: string;
  role: 'main' | 'cover' | 'alternateVideo' | 'gallery' | 'subtitle' | 'audioTrack' | 'attachment';
  sortOrder: number; addedAt: string; updatedAt: string;
}

interface MediaGroupData {
  id: string; pageId: string; canonicalGroupKey: string; displayName: string;
  version: number; hasMain: boolean; members: MediaGroupMemberData[];
  createdAt: string; updatedAt: string;
}

interface GroupCandidateData {
  groupCandidateId: string;
  displayName: string;
  members: CandidateMemberData[];
  confidence: number;
  confidenceLevel: 'high' | 'medium' | 'low';
}

interface CandidateMemberData {
  candidateId: string;
  relativeDisplayPath: string;
  extension: string;
  fileSize?: number;
  suggestedRole: string;
  roleConfidence: number;
  alreadyImported: boolean;
  alreadyGrouped: boolean;
}
```

`GroupCandidateData` 不含组级 `candidateId`（只有 `groupCandidateId`）。
`CandidateMemberData` 不含 `existingResourceId`、`resourceType`、绝对路径、指纹或 StorageBinding。

---

## 十四、UI 方案

### 14.1 集成点

| 集成点 | 修改 |
|---|---|
| `GenericResourceView.vue` | 新增 `grid` / `groups` 切换 |
| `MediaCard.vue` | `groupBadge` prop |
| `DetailPanel.vue` | "所属媒体组"区块 |
| `BatchImportDialog.vue` | "识别并分组"开关 + `CandidateGroupPanel` |

### 14.2 新增组件

`MediaGroupCard.vue`、`MediaGroupDetailPanel.vue`、`GroupCreateDialog.vue`（主资源/封面独立单选）、`GroupSplitDialog.vue`、`GroupMergeConfirmDialog.vue`、`GroupPickerDialog.vue`、`CandidateGroupPanel.vue`——共 7 个。

### 14.3 关键规则

- `listGroups` 批量水合成员，防 N+1。
- main_missing 禁播放但可进详情换 main。
- 所有角色修改前兼容矩阵校验 → 不兼容 toast。
- 组播放 → `executeGuardedResourceAction`；`resolvedPath` 不持久化。

### 14.4 i18n

`mediaGroups.*` key 覆盖：create、dissolve、split、merge、changeMain、addMember、removeMember、changeRole、mainResource、cover、alternateVideo、gallery、subtitle、audioTrack、attachment、confidence.high/medium/low、mainMissing、volumeOffline、noMembers、memberCount。

---

## 十五、搜索与推荐契约（第 17/18 阶段）

- 搜索命中组内成员 → `type='group'` displayEntity（不重复）
- 推荐按 groupId 去重；组内全部成员 tags 取并集
- `groupId` + `memberRole` 稳定标识符

---

## 十六、自动候选组识别

### 16.1 扫描算法

1. 同目录分组。
2. 文件名 NFC 归一 → 全角→半角 → 小写 → 移除 season/episode 后缀生成 `companionMatchKey`。
3. 保留 episode 信息生成 `canonicalGroupKey`（每集独立）。
4. 扩展名白名单：视频/图片/字幕/音频/文档。
5. 角色分配：视频→多视频确定性 main 选择（见 §六）；同名/poster 后缀图片→cover；其他图片→gallery；同名字幕→subtitle；同名音频→audioTrack；文档→attachment。

### 16.2 置信度

角色置信度 0.0–1.0；全组 confidence = 加权平均。high (≥0.85) 自动选中，medium (0.50–0.84) 黄色标注，low (<0.50) 红色+不选中+须人工确认。低置信度不得自动合并。

### 16.3 已导入/已分组检测见 §五

---

## 十七、迁移 006-media-groups.js

```sql
CREATE TABLE IF NOT EXISTS media_groups (...);
CREATE INDEX IF NOT EXISTS idx_media_groups_page_key ...;
CREATE TABLE IF NOT EXISTS media_group_members (
  ... CHECK(role IN ('main','cover','alternateVideo','gallery','subtitle','audioTrack','attachment'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_mgm_group_main ON media_group_members(groupId) WHERE role = 'main';
CREATE UNIQUE INDEX IF NOT EXISTS uq_mgm_resource_identity ON media_group_members(resourceType, resourceId);
CREATE INDEX IF NOT EXISTS idx_mgm_group ON media_group_members(groupId);
```

`validate(db)`：PRAGMA table_info 列验证 + PRAGMA index_list unique=1 + PRAGMA index_info 列顺序 + sqlite_master.sql 规范化文本验证 CHECK / WHERE 子句 + 10 资源表未破坏。

自动测试验证：INSERT illegal role → CHECK 拒绝；INSERT 同资源两组 → UNIQUE 拒绝；INSERT 同组双 main → UNIQUE WHERE 拒绝。

---

## 十八、测试矩阵

### 18.1 `media-group-repository.spec.ts`（≈98 例）

**创建组**（8）：成功含 main+cover+gallery；缺 main→MAIN_REQUIRED；双 main→uq 拒绝；非法 resourceType→INVALID_RESOURCE_TYPE；成员不存在→RESOURCE_NOT_FOUND；audio/audioFolder 共表区别；pageId 伪造→INVALID_INPUT；上限 200。

**成员增删改**（12）：成功添加；再添 main→uq 拒绝；已属他组→uq 拒绝；CAS 冲突；移除 main→拒绝；非 main 移除成功；空组自解散；CAS 回滚。

**角色变更**（6）：改 main→INVALID_ROLE；改 main→非 main→MAIN_CANNOT_BE_REMOVED；gallery→cover 成功；不兼容→ROLE_TYPE_INCOMPATIBLE；CAS 冲突。

**更换 main**（6）：旧→alternateVideo+新→main；新非 video→ROLE_TYPE_INCOMPATIBLE；main_missing 允许无旧 main；中间态 0 main；提交后恰好 1 main；CAS 冲突。

**合并**（8）：成功；源 main→alternateVideo；expectedVersions 缺 target→INVALID_INPUT；任一冲突全体回滚；target version+1；成员去重；三组合并；源不存在。

**拆分**（8）：成功；newGroupMainMemberId 缺失→INVALID_INPUT；原 main 被移走缺 replacement→INVALID_INPUT；新 main 非 video→拒绝；1 成员→拒绝；CAS 冲突；两组 main 各 1。

**解散**（3）：成功；不删资源行；CAS 冲突。

**资源保存结构**（8）：4 类 resourcePath 纯字符串；normalizeResourcePayloadForSave 身份仲裁；createResourceRowTx 拒绝伪造类型；保存后可读；storageBinding 全 11 字段。

**已导入资源复用**（8）：全新文件→createResourceRowTx+INSERT member；已导入未分组→不复用 createResourceRowTx+保留 isFavorite/tags/parentFolderId/storageBinding+只 INSERT member；已分组→RESOURCE_ALREADY_GROUPED 拒绝；事务内重读检测删除→RESOURCE_NOT_FOUND；重读检测改类型→RESOURCE_TYPE_MISMATCH；重读检测入组→RESOURCE_ALREADY_GROUPED；renderer 伪造 existingResourceId 无效；路径不变不产生重复行。

**resolveAuthoritativeMemberTx 身份仲裁**（8）：addMember 伪造 cover 类型→RESOURCE_TYPE_MISMATCH；audio/audioFolder 共表伪造→RESOURCE_TYPE_MISMATCH；未知类型→INVALID_RESOURCE_TYPE；同 ID 跨表检测；损坏 jsonData→DATABASE_ERROR；createGroup 所有成员均通过 resolveAuthoritativeMemberTx（非仅 main）；merge 前成员身份损坏→回滚；split 前成员身份损坏→回滚。

**ID 生成**（2）：groupId/memberId 使用 crypto.randomUUID() 前缀格式 mg_/mgm_；非法 ID 格式输入→INVALID_INPUT。

**同事务删除**（6）：原子删除；EXISTING_ROW_CORRUPTED→DATABASE_ERROR；不同 resourceType 同 resourceId 不误删；恶意 _page 表不被枚举；main→main_missing；全员回滚。

**StorageBinding**（5）：全字段写入；bindingFieldsEqual 并发；离线卷标记；错误卷身份；禁止 resolvedPath 持久化。

**故障注入/查询**（10）：无 factory+VITEST→异常；临时文件 DB 跨调用保留；Database 构造失败→DATABASE_ERROR；查询 7 个 getMembersByResource/listGroups/listUngrouped/N+1。

### 18.2 `migration-006-media-groups.spec.ts`（≈20 例）

v5→v6；CHECK 文本验证；uq_mgm_resource_identity unique=1；uq_mgm_group_main WHERE 子句；列顺序；三组实际 INSERT 拒绝测试；幂等；idx_media_groups_page_key 普通索引；user_version runner 设置；10 表未破坏；失败回滚 v5；0→v6；v4→v5→v6。

### 18.3 `media-group-ipc.spec.ts`（≈36 例）

senderFrame 全 15 通道；rootToken 跨 sender/重放→ROOT_TOKEN_EXPIRED；scanSession 跨 sender→SESSION_NOT_FOUND；anime-series+video→RESOURCE_TYPE_MISMATCH；非法 pageId→INVALID_INPUT；startScan 拒绝 rootPath 字段；expectedVersions 缺源→INVALID_INPUT；role 非法→INVALID_ROLE；change-role→main→拒绝；sourceOpId 非法；SQL 注入脱敏；SQLITE_BUSY→DATABASE_BUSY；未知→DATABASE_ERROR；广播恰一次/seq/changeType。

### 18.4 `media-group-candidate-scanner.spec.ts`（≈52 例）

**文件名**（6）：同名+配套；poster 后缀→cover；_01/_02→gallery；srt→subtitle；Unicode/NFC；全角→半角。

**多视频 main 选择**（8）：完全匹配选 main；trailer 不选 main；sample 不选；多清晰度确定性排序；同分 localeCompare 平局打破；alternateVideo 标记；S01E01/S01E02 独立组内各自选 main；shared companion ambiguous 不选中。

**置信度**（5）：各等级计算；low 不自动合并。

**路径安全**（8）：.. 逃逸；不同盘符；symlink→逃逸；..foo.mp4 合法；sibling-prefix；Windows 大小写通过；normalizePathForComparison 检测 realpath 替换；大小写变化不误报 FILE_CHANGED。

**session 安全**（5）：伪造 candidateId→CANDIDATE_VALIDATION_FAILED；跨 sender→SESSION_NOT_FOUND；TTL；阶段 B 失败保留 session；响应无 absolutePath。

**all-or-nothing**（5）：1 失败全体拒绝+failures；不静默 continue；GROUP_TOO_SMALL；MAIN_COUNT_INVALID；ROLE_TYPE_INCOMPATIBLE。

**已导入复用**（6）：已导入未分组不复用 createResourceRowTx+保留字段；已分组拒绝；renderer 伪造 existingResourceId 无效；阶段 B 检测删除；扫描后入组→事务拒绝；路径不变不重复。

**三阶段**（3）：成功全流程；阶段 B symlink 替换→FILE_CHANGED；DB 构造失败→DATABASE_ERROR。

**StorageBinding/rootToken**（6）：prepare 调 createStorageBinding；失败→failures；apply 无异步；rootToken startScan 消费；confirm 不接收。

### 18.5 `media-group-ui.spec.ts`（≈42 例）

**MediaGroupCard**（5）：渲染摘要+main_missing 警告+右键菜单+alternateVideo 摘要+离线卷标记。

**MediaGroupDetailPanel**（6）：角色分组；main_missing 禁播可换 main；换 main 仅 video 可选；兼容矩阵 toast；解散确认；已导入成员 alreadyImported 标记。

**GroupCreateDialog**（6）：主资源/封面独立单选；main 仅 video；至少 1 main；取消；role 下拉仅兼容值；确认→IPC。

**CandidateGroupPanel**（6）：候选卡片渲染；置信度三级样式；low 未勾选；角色修改；shared companion ambiguous；确认→IPC。

**groups 模式**（7）：组+未分组共存；分页；搜索；批量水合无 N+1；多选跨组；main_missing 警告。

**BatchImportDialog 集成**（5）：开关默认关；rootToken 链；扫描显示候选；low 手动勾选；离线卷禁用。

**页面索引**（5）：companion singleImage→single-image_page；audio→audio_page；other→other_page；不写入 videos_page；伪造 pageId→INVALID_INPUT。

**打开播放**（2）：组播放→executeGuardedResourceAction；resolvedPath 不持久化。

### 18.6 `media-group-search-contract.spec.ts`（≈12 例）

搜索命中 main→type='group' displayEntity；同组合并；matchedMembers；未分组→type='resource'；混合命中；组成员 tags 参与匹配；展开成员；groupId 非空；移除组后→type='resource'。

### 18.7 既有测试更新（≈14 例）

`preload-contract.spec.ts`（16 API + 两份 preload）、`sqlite-production.spec.ts`（deleteResourceFromTable 原子化 + createResourceRowTx + enumerateTrustedPageTableNames）、`storage-binding-repository.spec.ts`（createBindingForResourceTx 全字段）、`resource-folder-repository.spec.ts`（回归）、`generic-resource-folder-guard.spec.ts`（回归）。

### 18.8 汇总

**新增 ≈260 例 + 更新 ≈14 例；新增测试文件 6 个；修改既有测试文件 5 个。**

---

## 十九、实施清单

### 19.1 新增文件（20 个）

| # | 文件 |
|---|---|
| 1 | `electron/database/migrations/migrations/006-media-groups.js` |
| 2 | `electron/database/media-group-repository.js` |
| 3 | `electron/services/group-candidate-scanner.js` |
| 4 | `electron/services/root-token.js` |
| 5 | `electron/ipc/media-group-handlers.js` |
| 6 | `src/types/MediaGroup.ts` |
| 7 | `src/composables/useMediaGroups.ts` |
| 8 | `src/components/MediaGroupCard.vue` |
| 9 | `src/components/MediaGroupDetailPanel.vue` |
| 10 | `src/components/GroupCreateDialog.vue` |
| 11 | `src/components/GroupSplitDialog.vue` |
| 12 | `src/components/GroupMergeConfirmDialog.vue` |
| 13 | `src/components/GroupPickerDialog.vue` |
| 14 | `src/components/CandidateGroupPanel.vue` |
| 15 | `src/tests/media-group-repository.spec.ts` |
| 16 | `src/tests/migration-006-media-groups.spec.ts` |
| 17 | `src/tests/media-group-ipc.spec.ts` |
| 18 | `src/tests/media-group-candidate-scanner.spec.ts` |
| 19 | `src/tests/media-group-ui.spec.ts` |
| 20 | `src/tests/media-group-search-contract.spec.ts` |

### 19.2 修改文件（20 个）

| # | 文件 | 修改内容 |
|---|---|---|
| 1 | `electron/database/migrations/index.js` | 注册 006 |
| 2 | `electron/database/sqlite.js` | deleteResourceFromTable 原子化、deleteResourceFromTableTx、createResourceRowTx、enumerateTrustedPageTableNames |
| 3 | `electron/database/storage-binding-repository.js` | createBindingForResourceTx |
| 4 | `electron/main.js` | 注册 media-group-handlers、webContents destroyed 清理 |
| 5 | `electron/preload.js` | 16 API |
| 6 | `public/preload.js` | 同上镜像 |
| 7 | `src/global.d.ts` | 新类型 + API 签名 |
| 8 | `src/components/GenericResourceView.vue` | groups 模式切换 |
| 9 | `src/components/MediaCard.vue` | groupBadge prop |
| 10 | `src/components/DetailPanel.vue` | 所属媒体组区块 |
| 11 | `src/components/BatchImportDialog.vue` | 识别并分组开关 + CandidateGroupPanel |
| 12 | `src/locales/zh-CN/common.json` | mediaGroups 新 key |
| 13 | `src/locales/zh-TW/common.json` | 同上 |
| 14 | `src/locales/en/common.json` | 同上 |
| 15 | `src/locales/ja/common.json` | 同上 |
| 16 | `src/tests/preload-contract.spec.ts` | 新 API 契约 |
| 17 | `src/tests/sqlite-production.spec.ts` | deleteResourceFromTable/createResourceRowTx/enumerateTrustedPageTableNames 回归 |
| 18 | `src/tests/storage-binding-repository.spec.ts` | createBindingForResourceTx 回归 |
| 19 | `src/tests/resource-folder-repository.spec.ts` | 回归 |
| 20 | `src/tests/generic-resource-folder-guard.spec.ts` | 回归 |

**统计**：新增文件 20 个、修改文件 20 个；新增测试文件 6 个、修改既有测试文件 5 个；IPC 请求通道 15 个；preload 为 15 个 invoke API + 1 个事件订阅。

### 19.3 不修改

`package.json`/`package-lock.json`、`SaveData/database.db`、所有现有 Repository（除 sqlite.js + storage-binding-repository.js）、`validate-sender-frame.js`、`executeGuardedResourceAction.ts`、`ResourceActionHandlers.ts`、`dialog-handlers.js`（现有 `select-folder` 保留不变）、所有真实媒体文件。

### 19.4 实施顺序

```
1. 006-media-groups.js → migrations/index.js
2. sqlite.js（createResourceRowTx + enumerateTrustedPageTableNames）
3. sqlite.js（deleteResourceFromTable 原子化）
4. storage-binding-repository.js（createBindingForResourceTx）
5. media-group-repository.js（Repository + repairGroup + applyPreparedImport）
6. root-token.js + group-candidate-scanner.js（含多视频 main 选择 + normalizePathForComparison）
7. media-group-handlers.js（15 IPC + 三阶段 + select-scan-root + startScan）
8. main.js → preload ×2 → global.d.ts → MediaGroup.ts
9. useMediaGroups.ts → UI 7 组件 → 4 集成点
10. locales ×4
11. 测试 15–20 + 既有测试 12–16
12. full test:run ×2 + build + tsc + node --check + SHA-256
13. results/16-result.md
```

### 19.5 自动化验证

```powershell
npm run test:run; npm run test:run
npx tsc --noEmit --pretty false
npm run build
node --check electron/database/migrations/migrations/006-media-groups.js
node --check electron/database/media-group-repository.js
node --check electron/services/group-candidate-scanner.js
node --check electron/services/root-token.js
node --check electron/ipc/media-group-handlers.js
git diff --check
Get-FileHash "...\SaveData\database.db" -Algorithm SHA256
```

---

## 二十、结尾

### 未决事项（均附推荐默认值）

1. scan session TTL：**300 秒**。
2. 字幕文件编码：归入第 20 阶段。
3. 封面缩略图生成：确认事务后异步生成。
4. 候选面板合并低置信度组：第 16 阶段不做。

### 声明

**本轮未修改项目代码、未安装依赖、未运行测试。** 本报告为实施前设计，待 Codex 验收后实施。

---

（完）
