# 第九阶段实施前设计报告（第八修订版）

## 文件夹封面选择与 Tag 同步

**审计日期**: 2026-07-25
**基线 HEAD**: `4643cb00e9717c13cdae53de51c5aa62c31c86a2`
**状态**: 等待 Codex 复审（收口 stage/token 生命周期）

---

## 目录

1. [一、数据模型](#一数据模型)
2. [二、图像验证与路径安全](#二图像验证与路径安全)
3. [三、封面缓存：两阶段暂存设计](#三封面缓存两阶段暂存设计)
4. [四、CoverManager 渲染端入口](#四covermanager-渲染端入口)
5. [五、folderSyncTags 严格事务](#五foldersynctags-严格事务)
6. [六、folderAssignMany](#六folderassignmany)
7. [七、创建文件夹 + 本次新导入资源](#七创建文件夹--本次新导入资源)
8. [八、Repository 公共方法](#八repository-公共方法)
9. [九、IPC 注册与 preload 契约](#九ipc-注册与-preload-契约)
10. [十、UI 集成](#十ui-集成)
11. [十一、测试计划](#十一测试计划)
12. [十二、文件清单、风险与回滚](#十二文件清单风险与回滚)

---

## 一、数据模型

### 1.1 持久化模型

```typescript
export interface ResourceFolderData {
  // ... 现有字段 ...
  coverMode?: 'child-resource' | 'custom'
  coverResourceId?: string
  cachedCoverPath?: string
}
```

### 1.2 字段写入控制——三个字段都不进入 UPDATABLE_FIELDS

**`coverMode`、`coverResourceId`、`cachedCoverPath` 都不加入普通 `folderUpdate` 的 `UPDATABLE_FIELDS`。**

仅通过 `writeFolderCoverFieldsTx`（在 `finalizeFolderCover` 的事务内）写入。普通 `folderUpdate` 不能修改任何一个。

**普通文件夹保存流程**：
1. 非封面字段通过现有 `folderUpdate` 保存。前端在构造 `updates` 时显式剔除三个封面字段。
2. 如果用户设置了新封面（有 staging token），再调用 `finalizeFolderCover`。
3. `finalizeFolderCover` 失败时非封面字段已保存。UI 提示："文件夹信息已保存，封面设置失败：{脱敏错误}。请重试。"

### 1.3 清除封面

`clearFolderCover(folderId)` 公共方法自行管理连接，在同一事务中原子清除三个字段。数据库提交成功后尽力清理正式缓存文件。同步撤销该 folderId 的当前 `StageRecord`。

详见 §8.2。

### 1.4 组合约束

在 `writeFolderCoverFieldsTx` 中：
- `coverMode === 'child-resource'` → `coverResourceId` 必须为长度 1–128 的非空字符串，不含 `< > " ' \\ ;`。
- `coverMode === 'custom'` → `coverResourceId` 必须为 `undefined`。
- `coverMode` 必须在 `{'child-resource', 'custom'}` 中。

### 1.5 序列化/反序列化

`sanitizeCachedCoverPath(value, folderId)`:

```typescript
function sanitizeCachedCoverPath(value: unknown, folderId: string | undefined): string | undefined {
  // folderId 缺失或非法 → 立即返回 undefined
  if (!folderId || typeof folderId !== 'string' || folderId.trim().length === 0) {
    return undefined
  }
  if (typeof value !== 'string') return undefined
  if (value.trim().length === 0) return undefined
  if (value.includes('..')) return undefined
  if (value.includes('\\')) return undefined
  if (value.length > 512) return undefined

  const expectedPrefix = `cover/folders/${folderId}/`
  if (!value.startsWith(expectedPrefix)) return undefined
  const remainder = value.slice(expectedPrefix.length)
  if (!/^[a-zA-Z0-9_\-\.]+$/.test(remainder)) return undefined
  if (remainder.length === 0 || remainder.length > 255) return undefined

  return value
}
```

### 1.6 旧数据兼容

旧文件夹无封面字段 → 全部 `undefined` → fallback 默认图标。**不需要数据库迁移**。

---

## 二、图像验证与路径安全

### 2.1 两层图像验证

第一层：格式签名 + 扩展名/MIME 一致性（含 WebP `secondMagic` 检查）。必须拒绝：PNG 头+随机数据、截断 JPEG、伪造 WebP。

第二层：`nativeImage.createFromBuffer(buffer)` → `isEmpty()` + 宽高验证（上限 8192px）。

### 2.2 Data URL 验证

严格 Base64 正则 `/^[A-Za-z0-9+\/]*={0,2}$/`；MIME 与签名一致性；解码后大小上限 5MB。

### 2.3 路径安全

#### 2.3.1 `isPathWithin`

```javascript
function isPathWithin(candidate, root) {
  const resolvedCandidate = path.resolve(candidate)
  const resolvedRoot = path.resolve(root)
  return resolvedCandidate === resolvedRoot ||
         resolvedCandidate.startsWith(resolvedRoot + path.sep)
}
```

#### 2.3.2 Junction/Reparse Point 防护——应用到所有目标路径

每次创建/写入/rename/清理前执行：

```javascript
function verifyDirectoryNotLinked(dirPath, expectedBoundary) {
  if (!fs.existsSync(dirPath)) return { ok: true }
  let lst
  try { lst = fs.lstatSync(dirPath) } catch {
    return { ok: false, code: 'ACCESS_DENIED', message: '无法访问目标目录' }
  }
  if (lst.isSymbolicLink()) {
    return { ok: false, code: 'SYMLINK_REJECTED', message: '不支持符号链接' }
  }
  try {
    const real = fs.realpathSync(dirPath)
    if (!isPathWithin(real, expectedBoundary)) {
      return { ok: false, code: 'PATH_TRAVERSAL', message: '路径解析后逃逸边界' }
    }
    return { ok: true, realPath: real }
  } catch {
    return { ok: false, code: 'REALPATH_FAILED', message: '无法解析路径' }
  }
}
```

应用到：foldersRoot → folderDir（创建后立即 lstat+realpath）→ 文件写入前验证父目录仍是 realFolderDir → tempPath 显式 `isPathWithin` → 清理时重新验证（不复用过期检查结果）。相对源路径经过 realpath 后必须仍位于 SaveData 内。

#### 2.3.3 协议分类

支持 `absolute`、`relative`、`dataurl`。拒绝 `http`、`archive`、`fileuri`、`unknown`。

---

## 三、封面缓存：两阶段暂存设计

### 3.0 唯一的 Repository 公共入口

四个公共方法均由 Repository 自行管理数据库连接：

```
stageFolderCover(input)       → IPC 'folder-cover-stage'
finalizeFolderCover(input)    → IPC 'folder-cover-finalize'
discardFolderCoverStage(input)→ IPC 'folder-cover-discard'
clearFolderCover(folderId)    → IPC 'folder-cover-clear'
```

**IPC handler 只调用公共方法**，不得直接调用不完整的内部 helper，不得自行持有数据库连接。

### 3.1 主进程 StageRecord

```javascript
// electron/utils/folder-cover-cache.js
const { randomUUID } = require('crypto')

/**
 * @typedef {{
 *   folderId: string
 *   operationId: string
 *   stagingToken: string       // opaque, crypto.randomUUID()
 *   stagingFileName: string    // e.g. ".staging_<uuid-safe>.jpg"
 *   absoluteStagingPath: string // 仅主进程内存，绝不返回 renderer
 *   coverMode: 'child-resource' | 'custom'
 *   coverResourceId?: string
 *   createdAt: number          // Date.now()
 * }} StageRecord
 */

/** @type {Map<string, StageRecord>} */
const activeStages = new Map() // key = folderId

// ---- StageRecord CRUD ----

/**
 * 安装新 StageRecord。
 * 返回被替换的 previousRecord（如果存在）。
 * 调用者负责使用重新验证的真实目录精确删除 previousRecord.stagingFileName。
 */
function setActiveStage(folderId, record) {
  const previousRecord = activeStages.get(folderId) || null
  activeStages.set(folderId, record)
  return previousRecord
}

function getActiveStage(folderId) {
  return activeStages.get(folderId) || null
}

/**
 * Compare-and-delete：仅当当前记录与 capturedRecord 完全相同时才删除。
 * @param {string} folderId
 * @param {StageRecord} capturedRecord
 * @returns {boolean} 是否成功删除
 */
function casDeleteActiveStage(folderId, capturedRecord) {
  const current = activeStages.get(folderId)
  if (!current) return false
  if (current.stagingToken !== capturedRecord.stagingToken) return false
  if (current.operationId !== capturedRecord.operationId) return false
  activeStages.delete(folderId)
  return true
}
```

### 3.2 stagingToken 和 stagingFileName 生成

```javascript
/**
 * stagingToken 为完全不透明的随机字符串——使用 crypto.randomUUID()。
 * renderer 只能拿到 opaque token，无法从中解析 folderId、operationId 或文件名。
 */
function generateStagingToken() {
  return randomUUID() // e.g. '550e8400-e29b-41d4-a716-446655440000'
}

/**
 * staging 文件名由主进程生成并记录在 StageRecord 中。
 * 不含用户输入、不含可解析结构。
 */
function generateStagingFileName(ext) {
  const safe = randomUUID().replace(/-/g, '') // 32 hex chars, safe for filenames
  return `.staging_${safe}${ext}`
}
```

### 3.3 `stageFolderCover` 公共方法（完整实现）

```javascript
// electron/database/resource-folder-repository.js
// 或独立的 electron/services/folder-cover-service.js
// 由 Repository 模块自行管理连接

const coverCache = require('../utils/folder-cover-cache')

/**
 * @param {{ folderId: string, coverMode: 'child-resource'|'custom',
 *           coverResourceId?: string, sourcePath?: string,
 *           operationId: string }} input
 * @returns {Promise<{ ok: boolean, stagingToken?: string, stagingExt?: string,
 *           stagingSize?: { width: number, height: number },
 *           code?: string, message?: string }>}
 */
async function stageFolderCover(input) {
  const { folderId, coverMode, coverResourceId, sourcePath, operationId } = input

  // ---- 输入校验 ----
  if (typeof operationId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(operationId)) {
    return { ok: false, code: 'INVALID_INPUT', message: 'operationId 无效' }
  }
  if (!['child-resource', 'custom'].includes(coverMode)) {
    return { ok: false, code: 'INVALID_INPUT', message: '无效的 coverMode' }
  }

  // ---- 获取连接并验证 folder ----
  const db = acquireDb()
  try {
    ensureTable(db)

    const folder = getFolderByIdTx(db, folderId)
    if (!folder) {
      return { ok: false, code: 'FOLDER_NOT_FOUND', message: '文件夹不存在' }
    }

    const saveDataDir = getSaveDataDirectoryInternal()
    let sourceBuffer, sourceExt, sourceSize

    // ---- child-resource 模式：从数据库读取 ----
    if (coverMode === 'child-resource') {
      if (!coverResourceId || typeof coverResourceId !== 'string') {
        return { ok: false, code: 'INVALID_INPUT', message: '缺少 coverResourceId' }
      }

      // 使用 getChildResourcesTx 验证 coverResourceId 真实属于 folderId
      const children = getChildResourcesTx(db, folderId)
      const child = children.find(c => c.id === coverResourceId)
      if (!child) {
        return { ok: false, code: 'RESOURCE_NOT_IN_FOLDER', message: '子资源不属于此文件夹' }
      }

      // 从数据库 jsonData 提取真实封面路径——不接受 renderer 传入
      const coverPath = extractCoverFieldFromJsonData(child)
      if (!coverPath) {
        return { ok: false, code: 'NO_COVER', message: '子资源没有封面' }
      }

      // 协议检查
      const protocol = classifyCoverProtocol(coverPath)
      if (!['absolute', 'relative', 'dataurl'].includes(protocol)) {
        return { ok: false, code: 'UNSUPPORTED_COVER_PROTOCOL', message: '不支持的封面来源' }
      }

      // 安全读取
      if (protocol === 'dataurl') {
        const result = decodeAndValidateDataUrl(coverPath)
        if (!result.ok) return result
        sourceBuffer = result.buffer; sourceExt = result.ext; sourceSize = result.size
      } else if (protocol === 'relative') {
        const fullPath = path.resolve(saveDataDir, coverPath)
        if (!isPathWithin(fullPath, saveDataDir)) {
          return { ok: false, code: 'PATH_TRAVERSAL', message: '封面路径无效' }
        }
        let realPath
        try { realPath = fs.realpathSync(fullPath) } catch {
          return { ok: false, code: 'SOURCE_NOT_FOUND', message: '封面文件不可访问' }
        }
        if (!isPathWithin(realPath, saveDataDir)) {
          return { ok: false, code: 'PATH_TRAVERSAL', message: '封面路径解析后逃逸' }
        }
        const result = readAndValidateImageFile(realPath)
        if (!result.ok) return result
        sourceBuffer = result.buffer; sourceExt = result.ext; sourceSize = result.size
      } else { // absolute
        const result = readAndValidateImageFile(coverPath)
        if (!result.ok) return result
        sourceBuffer = result.buffer; sourceExt = result.ext; sourceSize = result.size
      }
    }

    // ---- custom 模式 ----
    else {
      if (!sourcePath || typeof sourcePath !== 'string') {
        return { ok: false, code: 'INVALID_INPUT', message: '缺少 sourcePath' }
      }
      // 必须是绝对路径
      if (!path.isAbsolute(sourcePath)) {
        return { ok: false, code: 'INVALID_SOURCE_PATH', message: '源路径无效' }
      }
      // 验证是存在的普通文件、非符号链接（先检查符号链接，再检查 isFile）
      let srcStat
      try { srcStat = fs.lstatSync(sourcePath) } catch {
        return { ok: false, code: 'SOURCE_NOT_FOUND', message: '源文件不存在' }
      }
      if (srcStat.isSymbolicLink()) {
        return { ok: false, code: 'SYMLINK_REJECTED', message: '不支持符号链接' }
      }
      if (!srcStat.isFile()) {
        return { ok: false, code: 'NOT_A_FILE', message: '路径不是文件' }
      }
      const result = readAndValidateImageFile(sourcePath)
      if (!result.ok) return result
      sourceBuffer = result.buffer; sourceExt = result.ext; sourceSize = result.size
      // sourcePath 不持久化
    }

    // ---- 生成 stagingToken + stagingFileName ----
    const stagingToken = generateStagingToken()
    const stagingFileName = generateStagingFileName(sourceExt)

    // ---- 确保目录 + Junction 验证（在验证 folder 存在后才创建） ----
    const { folderDir } = buildAndVerifyFolderCoverPaths(saveDataDir, folderId)

    // ---- 在 try 外声明变量供 catch/finally 访问 ----
    let stagingPath = null
    let tempPath = null
    let newRecordInstalled = false
    let fd

    try {
      // 写入 staging 文件
      stagingPath = path.join(folderDir, stagingFileName)
      if (!isPathWithin(stagingPath, folderDir)) {
        return { ok: false, code: 'PATH_TRAVERSAL', message: '路径无效' }
      }

      tempPath = stagingPath + '.tmp'
      if (!isPathWithin(tempPath, folderDir)) {
        return { ok: false, code: 'PATH_TRAVERSAL', message: '路径无效' }
      }

      fd = fs.openSync(tempPath, 'w')
      fs.writeSync(fd, sourceBuffer, 0, sourceBuffer.length)
      fs.fsyncSync(fd)
    } catch {
      // 写入失败：关闭 fd、清理本次 temp/staging、不修改 previousRecord
      if (fd !== undefined) try { fs.closeSync(fd) } catch { /* ignore */ }
      if (tempPath) try { fs.unlinkSync(tempPath) } catch { /* ignore */ }
      if (stagingPath && !newRecordInstalled) try { fs.unlinkSync(stagingPath) } catch { /* ignore */ }
      return { ok: false, code: 'WRITE_FAILED', message: '写入失败' }
    } finally {
      if (fd !== undefined) try { fs.closeSync(fd) } catch { /* ignore */ }
    }

    if (!fs.existsSync(tempPath) || fs.statSync(tempPath).size === 0) {
      try { fs.unlinkSync(tempPath) } catch { /* ignore */ }
      if (stagingPath && !newRecordInstalled) try { fs.unlinkSync(stagingPath) } catch { /* ignore */ }
      return { ok: false, code: 'WRITE_FAILED', message: '写入失败' }
    }

    try {
      fs.renameSync(tempPath, stagingPath)
    } catch {
      try { fs.unlinkSync(tempPath) } catch { /* ignore */ }
      if (stagingPath && !newRecordInstalled) try { fs.unlinkSync(stagingPath) } catch { /* ignore */ }
      return { ok: false, code: 'RENAME_FAILED', message: '写入失败' }
    }

    // ---- 登记 StageRecord（捕获 previousRecord） ----
    /** @type {StageRecord} */
    const record = {
      folderId,
      operationId,
      stagingToken,
      stagingFileName,
      absoluteStagingPath: stagingPath,
      coverMode,
      coverResourceId: coverResourceId ?? undefined,
      createdAt: Date.now(),
    }
    const previousRecord = setActiveStage(folderId, record)
    newRecordInstalled = true

    // 安装成功后精确清理 previousRecord.stagingFileName
    if (previousRecord) {
      try {
        const { folderDir: prevDir } = buildAndVerifyFolderCoverPaths(saveDataDir, folderId)
        const prevPath = path.join(prevDir, previousRecord.stagingFileName)
        if (isPathWithin(prevPath, prevDir) && fs.existsSync(prevPath)) {
          const lc = verifyFileNotLinked(prevPath)
          if (lc.ok) fs.unlinkSync(prevPath)
        }
      } catch { /* 清理失败只记录 warning，不回滚新 record */ }
    }

    // 返回 opaque token，不暴露路径或文件名
    return {
      ok: true,
      stagingToken,
      stagingExt: sourceExt,
      stagingSize: sourceSize ? { width: sourceSize.width, height: sourceSize.height } : undefined,
    }
  } catch (err) {
    // stage 失败 → 丢弃本次写入的 staging/temp 文件，保留 previousRecord
    // 变量 stagingPath/tempPath 已在 try 外声明，此处安全可访问
    if (tempPath) {
      try { fs.unlinkSync(tempPath) } catch { /* ignore */ }
    }
    if (stagingPath && !newRecordInstalled) {
      try { fs.unlinkSync(stagingPath) } catch { /* ignore */ }
    }
    // 不修改 activeStages 中的 previousRecord
    // 不删除 previousRecord 文件
    console.error('[stageFolderCover]', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '操作失败，请稍后重试' }
  } finally {
    db.close()
  }
}
```

**关键设计**：
- `stageFolderCover` 自行 `acquireDb → ensureTable → finally close`。
- child-resource 模式使用 `getChildResourcesTx` 验证子资源真实属于 folder，从数据库 jsonData 提取真实封面路径。
- 不接受 renderer 传入 `coverPath`。
- `sourcePath` 仅作为临时输入用于读取——绝不持久化。
- custom 模式要求 `path.isAbsolute(sourcePath)` + `lstat` 验证普通文件、非符号链接。
- `setActiveStage` 返回 `previousRecord`。成功安装新 record 后使用重新验证的真实目录精确删除 `previousRecord.stagingFileName`——**不扫描、不通配**。
- stage 失败时丢弃已写入的 staging 文件，保留 previousRecord（旧 stage 仍可 finalize）。
- stagingToken 为 `crypto.randomUUID()` 完全不透明。

### 3.4 `finalizeFolderCover` 公共方法（唯一实现）

```javascript
/**
 * @param {{ folderId: string, stagingToken: string,
 *           expectedOperationId: string }} input
 * @returns {Promise<{ ok: boolean, cachedCoverPath?: string,
 *           code?: string, message?: string }>}
 *
 * coverMode 和 coverResourceId 从 StageRecord 读取——不信任 renderer 传入。
 */
async function finalizeFolderCover(input) {
  const { folderId, stagingToken, expectedOperationId } = input

  // ---- 1. 查找 StageRecord ----
  const record = getActiveStage(folderId)
  if (!record) {
    return { ok: false, code: 'STAGING_NOT_FOUND', message: '没有暂存的封面' }
  }

  // ---- 2. Exact equality 校验 stagingToken ----
  if (record.stagingToken !== stagingToken) {
    return { ok: false, code: 'INVALID_STAGING_TOKEN', message: 'staging token 无效' }
  }

  // ---- 3. Exact equality 校验 expectedOperationId ----
  if (record.operationId !== expectedOperationId) {
    return { ok: false, code: 'OPERATION_ID_MISMATCH', message: '操作 ID 不匹配' }
  }

  // ---- 4. 重新验证目录 + 重建 staging 路径（不使用 record.absoluteStagingPath 直接） ----
  const saveDataDir = getSaveDataDirectoryInternal()
  let folderDir
  try {
    const paths = buildAndVerifyFolderCoverPaths(saveDataDir, folderId)
    folderDir = paths.folderDir
  } catch (err) {
    return { ok: false, code: err.code || 'PATH_TRAVERSAL', message: '目录验证失败' }
  }

  // 用 record.stagingFileName 重建路径
  const stagingPath = path.join(folderDir, record.stagingFileName)
  if (!isPathWithin(stagingPath, folderDir)) {
    return { ok: false, code: 'PATH_TRAVERSAL', message: 'staging 路径无效' }
  }

  // 与 absoluteStagingPath 不一致 → 目录已变更
  if (stagingPath !== record.absoluteStagingPath) {
    return { ok: false, code: 'PATH_CHANGED', message: '暂存目录已变更，请重新选择封面' }
  }

  // lstat 拒绝链接
  const lc = verifyFileNotLinked(stagingPath)
  if (!lc.ok) {
    casDeleteActiveStage(folderId, record)
    return lc
  }

  if (!fs.existsSync(stagingPath)) {
    casDeleteActiveStage(folderId, record)
    return { ok: false, code: 'STAGING_FILE_LOST', message: '暂存文件丢失，请重新选择封面' }
  }

  // ---- 5. 再次验证父目录（操作前） ----
  const parentRecheck = verifyDirectoryNotLinked(folderDir,
    path.resolve(saveDataDir, 'cover', 'folders'))
  if (!parentRecheck.ok) {
    return { ok: false, code: parentRecheck.code, message: parentRecheck.message }
  }

  // ---- 6. 获取连接 + 验证 folder ----
  const db = acquireDb()
  try {
    ensureTable(db)

    const folder = getFolderByIdTx(db, folderId)
    if (!folder) {
      return { ok: false, code: 'FOLDER_NOT_FOUND', message: '文件夹不存在' }
    }

    // ---- 7. 安全 rename staging → 正式缓存 ----
    const ts = formatTimestamp()
    const rand = randomUUID().replace(/-/g, '').slice(0, 8)
    const ext = path.extname(record.stagingFileName)
    const finalName = `${ts}_${rand}${ext}`
    const finalPath = path.join(folderDir, finalName)
    if (!isPathWithin(finalPath, folderDir)) {
      return { ok: false, code: 'PATH_TRAVERSAL', message: '路径无效' }
    }

    try {
      fs.renameSync(stagingPath, finalPath)
    } catch (err) {
      return { ok: false, code: 'RENAME_FAILED', message: '写入失败' }
    }

    if (!fs.existsSync(finalPath)) {
      return { ok: false, code: 'WRITE_FAILED', message: '写入失败' }
    }

    const cachedCoverPath = `cover/folders/${folderId}/${finalName}`

    // ---- 8. 数据库事务写封面字段 ----
    const transaction = db.transaction(() => {
      writeFolderCoverFieldsTx(db, folderId, {
        coverMode: record.coverMode,
        coverResourceId: record.coverResourceId ?? null,
        cachedCoverPath,
      })
    })

    try {
      transaction()
    } catch (err) {
      // ---- DB 失败：再次验证路径后精确 rename 回 stagingFileName ----
      // 操作前重新验证目录和路径——不能使用事务开始前的 stale 路径
      let recoveryOk = false
      try {
        const recheckDir = buildAndVerifyFolderCoverPaths(saveDataDir, folderId).folderDir
        const reFinalPath = path.join(recheckDir, finalName)
        const reStagingPath = path.join(recheckDir, record.stagingFileName)
        if (isPathWithin(reFinalPath, recheckDir) && isPathWithin(reStagingPath, recheckDir) &&
            reFinalPath === finalPath && reStagingPath === stagingPath) {
          const lc = verifyFileNotLinked(reFinalPath)
          if (lc.ok && fs.existsSync(reFinalPath)) {
            fs.renameSync(reFinalPath, reStagingPath)
            recoveryOk = true
          }
        }
      } catch {
        // 复验失败或 rename 失败 → 不操作文件
      }

      if (!recoveryOk) {
        // 恢复失败：尝试安全删除孤立 final（再次复验路径）
        try {
          const recheckDir = buildAndVerifyFolderCoverPaths(saveDataDir, folderId).folderDir
          const reFinalPath = path.join(recheckDir, finalName)
          if (isPathWithin(reFinalPath, recheckDir) && reFinalPath === finalPath) {
            const lc = verifyFileNotLinked(reFinalPath)
            if (lc.ok && fs.existsSync(reFinalPath)) {
              fs.unlinkSync(reFinalPath)
            }
          }
        } catch { /* ignore */ }
        casDeleteActiveStage(folderId, record)
        console.error('[finalizeFolderCover] DB failed + recovery failed')
        return { ok: false, code: 'STAGING_RECOVERY_FAILED', message: '保存失败，请重新选择封面' }
      }

      console.error('[finalizeFolderCover] DB transaction failed:', err)
      if (err instanceof RepositoryError) {
        return { ok: false, code: err.code, message: err.message }
      }
      return { ok: false, code: 'DATABASE_ERROR', message: '保存失败，请稍后重试' }
    }

    // ---- 9. CAS 删除 StageRecord ----
    casDeleteActiveStage(folderId, record)

    // ---- 10. 清理旧正式缓存 ----
    try {
      cleanOldFolderCovers(saveDataDir, folderId, finalName)
    } catch { /* ignore */ }

    return { ok: true, cachedCoverPath }
  } catch (err) {
    console.error('[finalizeFolderCover]', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '操作失败，请稍后重试' }
  } finally {
    db.close()
  }
}
```

**关键设计**：
- `finalizeFolderCover` 输入**只包含** `folderId`、`stagingToken`、`expectedOperationId`。
- `coverMode`/`coverResourceId` 从 `StageRecord` 读取。
- **每次文件操作前重新验证目录**：`buildAndVerifyFolderCoverPaths` → 取得最新 `real folderDir` → 用 `record.stagingFileName` 重建路径 → `isPathWithin` → `lstat` 拒绝链接 → 与 `absoluteStagingPath` 不一致返回 `PATH_CHANGED` → 操作前再次验证父目录。
- **不使用 `record.absoluteStagingPath` 直接执行文件操作**。
- DB 失败时精确 rename 回 `stagingFileName`；恢复失败删除孤立 final 并返回 `STAGING_RECOVERY_FAILED`。

### 3.5 `discardFolderCoverStage` 公共方法

```javascript
/**
 * @param {{ folderId: string, stagingToken: string,
 *           expectedOperationId: string }} input
 */
async function discardFolderCoverStage(input) {
  const { folderId, stagingToken, expectedOperationId } = input

  const record = getActiveStage(folderId)
  if (!record) {
    return { ok: true } // 幂等：没有 stage 就什么都不做
  }

  // Exact equality 校验
  if (record.stagingToken !== stagingToken) {
    return { ok: true } // 旧 discard 不影响新 stage
  }
  if (record.operationId !== expectedOperationId) {
    return { ok: true } // expectedOperationId 不匹配 → 旧请求
  }

  // ---- 重新验证目录 + 重建 staging 路径 ----
  const saveDataDir = getSaveDataDirectoryInternal()
  let folderDir
  try {
    folderDir = buildAndVerifyFolderCoverPaths(saveDataDir, folderId).folderDir
  } catch {
    // 目录不可用：清除 StageRecord
    casDeleteActiveStage(folderId, record)
    return { ok: true }
  }

  const stagingPath = path.join(folderDir, record.stagingFileName)
  if (!isPathWithin(stagingPath, folderDir) || stagingPath !== record.absoluteStagingPath) {
    // 路径已变更：清除 StageRecord
    casDeleteActiveStage(folderId, record)
    return { ok: true }
  }

  // lstat 拒绝链接
  const lc = verifyFileNotLinked(stagingPath)
  if (!lc.ok) {
    casDeleteActiveStage(folderId, record)
    return { ok: true }
  }

  // 精确删除 StageRecord.stagingFileName
  if (fs.existsSync(stagingPath)) {
    try { fs.unlinkSync(stagingPath) } catch { /* ignore */ }
  }

  // CAS 删除 Map 记录——仅在记录仍未改变时
  casDeleteActiveStage(folderId, record)

  return { ok: true }
}
```

**关键设计**：
- 每次文件操作前**重新验证目录**：`buildAndVerifyFolderCoverPaths` → 用 `record.stagingFileName` 重建路径 → `isPathWithin` → `lstat` → 与 `absoluteStagingPath` 比较（不一致→ `PATH_CHANGED` → 清除 StageRecord）。
- **不使用 `record.absoluteStagingPath` 直接执行文件操作**。
- 只删除 `StageRecord.stagingFileName` 精确对应的文件——**不使用 `includes(rand)`、通配扫描、删除全部 staging**。
- expectedOperationId 真实校验——不只是在参数中解构。
- 旧 discard 不影响新 stage 的文件或 token。
- **不获取数据库连接**——discard 是纯文件操作 + 内存 Map 操作。

### 3.6 `clearFolderCover` 公共方法

```javascript
async function clearFolderCover(folderId) {
  if (!folderId || typeof folderId !== 'string') {
    return { ok: false, code: 'INVALID_INPUT', message: 'folderId 无效' }
  }

  const db = acquireDb()
  try {
    ensureTable(db)

    const folder = getFolderByIdTx(db, folderId)
    if (!folder) {
      return { ok: false, code: 'FOLDER_NOT_FOUND', message: '文件夹不存在' }
    }

    // 1. 原子清除数据库三个字段
    const transaction = db.transaction(() => {
      db.prepare(`
        UPDATE resource_folders
        SET jsonData = json_remove(
          json_remove(
            json_remove(jsonData, '$.coverMode'),
            '$.coverResourceId'
          ),
          '$.cachedCoverPath'
        ),
        timestamp = ?
        WHERE id = ?
      `).run(new Date().toISOString(), folderId)
    })

    transaction()

    // 2. 数据库提交成功 → 撤销当前 StageRecord
    const record = getActiveStage(folderId)
    if (record) {
      // 重新验证目录 + 重建 staging 路径
      const saveDataDir = getSaveDataDirectoryInternal()
      try {
        const { folderDir } = buildAndVerifyFolderCoverPaths(saveDataDir, folderId)
        const stagingPath = path.join(folderDir, record.stagingFileName)
        if (isPathWithin(stagingPath, folderDir) &&
            stagingPath === record.absoluteStagingPath) {
          const lc = verifyFileNotLinked(stagingPath)
          if (lc.ok && fs.existsSync(stagingPath)) {
            try { fs.unlinkSync(stagingPath) } catch { /* ignore */ }
          }
        }
      } catch { /* 目录不可用，跳过文件清理 */ }
      casDeleteActiveStage(folderId, record)
    }

    // 3. 旧 token 此后 finalize → STAGING_NOT_FOUND

    // 4. 尽力清理正式缓存
    const saveDataDir = getSaveDataDirectoryInternal()
    try {
      cleanFolderCoverDirectory(saveDataDir, folderId, null)
    } catch { /* ignore */ }

    return { ok: true }
  } catch (err) {
    console.error('[clearFolderCover]', err)
    if (err instanceof RepositoryError) {
      return { ok: false, code: err.code, message: err.message }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: '操作失败，请稍后重试' }
  } finally {
    db.close()
  }
}
```

**关键设计**：
- 数据库清除成功后撤销 StageRecord + 删除 staging 文件 + 清理正式缓存。
- 旧 token 此后再 finalize → `STAGING_NOT_FOUND`。
- 不清除清除之后产生的新 stage——通过 `casDeleteActiveStage` 确保只删除捕获的那条记录。

### 3.7 CAS 保障：旧请求不影响新状态

**主进程侧**（所有 `activeStages` 操作通过 `getActiveStage`/`casDeleteActiveStage`）：
- `discardFolderCoverStage`：只有 stagingToken + operationId 精确匹配才删除文件 + CAS 删除记录。
- `finalizeFolderCover`：CAS 删除仅在事务成功提交后执行。
- `clearFolderCover`：CAS 删除仅删除捕获的 record；清除后新 stage 创建新 record → CAS 失败 → 新 stage 不受影响。

**渲染进程侧**（CoverManager）：

```typescript
/**
 * 分开保存 pending 请求状态与 committed stage 状态。
 * 发起 stage 只更新 generation，不删除 committed。
 */
interface FolderOpState {
  generation: number
  committed?: {
    operationId: string
    stagingToken: string
  }
}

const folderOps = new Map<string, FolderOpState>()
let globalGeneration = 0

function nextGeneration(folderId: string): number {
  const gen = ++globalGeneration
  const current = folderOps.get(folderId)
  folderOps.set(folderId, { generation: gen, committed: current?.committed })
  return gen
}

export async function cacheFolderCover(params: ...): Promise<...> {
  const opId = `${Date.now().toString(36)}_${globalGeneration}_${Math.random().toString(16).slice(2, 8)}`

  // 发起请求前：保存 previous committed，仅更新 generation
  const previous = folderOps.get(params.folderId)
  const requestGeneration = nextGeneration(params.folderId)
  // 不删除 previous.committed

  const result = await window.electronAPI.folderCoverStage({
    mode: 'stage',
    folderId: params.folderId,
    coverMode: params.coverMode,
    coverResourceId: params.coverResourceId,
    sourcePath: params.sourcePath,
    operationId: opId,
  })

  const current = folderOps.get(params.folderId)
  if (!current || current.generation !== requestGeneration) {
    // generation 已过期 → 如果 stage 成功，使用该请求自己的凭据调用 discard
    if (result.ok && result.stagingToken) {
      try {
        await window.electronAPI.folderCoverDiscard({
          folderId: params.folderId,
          stagingToken: result.stagingToken,
          expectedOperationId: opId,
        })
      } catch { /* ignore */ }
    }
    // 不修改当前 committed
    return { ok: false, code: 'OPERATION_EXPIRED', message: '操作已过期' }
  }

  if (!result.ok) {
    // stage 失败 → 保留 previous committed，用户仍可 finalize stage1
    return result
  }

  // stage 成功且仍有效 → 原子替换 committed
  folderOps.set(params.folderId, {
    generation: requestGeneration,
    committed: { operationId: opId, stagingToken: result.stagingToken },
  })

  return result
}

export async function finalizeFolderCover(params: {
  folderId: string; coverMode: 'child-resource' | 'custom'; coverResourceId?: string
}): Promise<...> {
  const current = folderOps.get(params.folderId)
  if (!current?.committed?.stagingToken) {
    return { ok: false, code: 'NO_STAGING', message: '没有暂存的封面' }
  }
  return await window.electronAPI.folderCoverFinalize({
    mode: 'finalize',
    folderId: params.folderId,
    stagingToken: current.committed.stagingToken,
    expectedOperationId: current.committed.operationId,
  })
}

export async function discardStaging(folderId: string): Promise<void> {
  const captured = folderOps.get(folderId)
  if (!captured?.committed?.stagingToken) return

  // discard 必须使用 committed 中的凭据
  try {
    await window.electronAPI.folderCoverDiscard({
      folderId,
      stagingToken: captured.committed.stagingToken,
      expectedOperationId: captured.committed.operationId,
    })
  } catch { /* ignore */ }

  // CAS：只有当前 committed 仍是 captured 的才删除
  const current = folderOps.get(folderId)
  if (current?.committed?.stagingToken === captured.committed.stagingToken) {
    folderOps.delete(folderId)
  }
}

/**
 * 只能递增 generation。不修改 committed 中的 operationId/stagingToken。
 * 旧 committed 的 stagingToken 保留供 discardStaging 使用。
 */
export function invalidateCoverOperations(folderId: string): void {
  const current = folderOps.get(folderId)
  if (current) {
    folderOps.set(folderId, {
      generation: current.generation + 1,
      committed: current.committed,
    })
    // generation 递增 + committed 保持不变——discard 仍使用原凭据
  }
}
```

### 3.8 整体调用链总览

```
渲染进程                        主进程
────────                        ──────
用户选择子资源/自定义文件
  ↓
CoverManager.cacheFolderCover → IPC(folder-cover-stage)
                                  ↓
                                repo.stageFolderCover
                                  ├ acquireDb → ensureTable
                                  ├ 验证 folder 存在
                                  ├ child: getChildResourcesTx 验证归属 + 提取真实封面
                                  ├ custom: 读取源文件
                                  ├ 安全图片读取 + 两层验证
                                  ├ Junction 防护 + 路径安全
                                  ├ 写入 staging 文件 (temp→fsync→rename)
                                  ├ 生成 opaque stagingToken (randomUUID)
                                  ├ 登记 StageRecord
                                  └ finally db.close()
                                  ↓
                                返回 { stagingToken, ext, size }
  ↓
CoverManager 保存 stagingToken
  ↓
用户点击"保存修改"
  ↓
CoverManager.finalizeFolderCover→ IPC(folder-cover-finalize)
                                    ↓
                                  repo.finalizeFolderCover
                                    ├ getActiveStage(folderId)
                                    ├ exact equality: stagingToken + operationId
                                    ├ acquireDb → ensureTable → verify folder
                                    ├ rename staging → 正式缓存
                                    ├ db.transaction(writeFolderCoverFieldsTx)
                                    │   coverMode/coverResourceId 从 StageRecord 读取
                                    ├ DB 失败→精确 rename 回 staging→允许重试
                                    ├ DB 成功→CAS 删除 StageRecord
                                    ├ 清理旧缓存
                                    └ finally db.close()

用户点击"取消"/关闭对话框
  ↓
CoverManager.discardStaging     → IPC(folder-cover-discard)
                                    ↓
                                  repo.discardFolderCoverStage
                                    ├ getActiveStage(folderId)
                                    ├ exact equality: stagingToken + operationId
                                    ├ 精确删除 stagingFileName
                                    ├ CAS 删除 StageRecord
                                    └ (旧 discard 不影响新 stage)

用户点击"清除封面"
  ↓
CoverManager.clearFolderCover   → IPC(folder-cover-clear)
                                    ↓
                                  repo.clearFolderCover
                                    ├ acquireDb → transaction → 清除三个字段
                                    ├ CAS 删除 StageRecord → 删除 staging 文件
                                    ├ 清理正式缓存
                                    └ finally db.close()
```

---

## 四、CoverManager 渲染端入口

组件不直接调用底层 IPC。所有操作通过 `CoverManager`：

| 方法 | 调用的 IPC |
|------|-----------|
| `cacheFolderCover(params)` | `folder-cover-stage` |
| `finalizeFolderCover(params)` | `folder-cover-finalize` |
| `discardStaging(folderId)` | `folder-cover-discard` |
| `clearFolderCover(folderId)` | `folder-cover-clear` |
| `getFolderCoverUrl(folder)` | 纯前端 |
| `invalidateCoverOperations(folderId)` | 纯前端状态 |

按 `folderId` 独立管理 operation 状态（不使用全局计数器）。

CoverManager 中 `discardStaging` 的 CAS 逻辑见 §3.7。

---

## 五、folderSyncTags 严格事务

（已通过，核心不变）

### 5.1 `mergeTagsPreserveOrder`

```javascript
function mergeTagsPreserveOrder(existingTags, folderTags) {
  const result = []
  const seen = new Set()

  function appendTag(t) {
    if (typeof t !== 'string') return
    const trimmed = t.trim()
    if (trimmed.length === 0) return
    const key = trimmed.normalize('NFC')
    if (!seen.has(key)) {
      seen.add(key)
      result.push(trimmed)
    }
  }

  if (Array.isArray(existingTags)) for (const t of existingTags) appendTag(t)
  if (Array.isArray(folderTags)) for (const t of folderTags) appendTag(t)

  return result
}
```

### 5.2 `syncFolderTags` 公共方法

自行 `acquireDb → ensureTable → db.transaction(syncFolderTagsTx) → finally close`。全部验证和写入在同一事务内。`findCompatibleResourceByIdTx` 仅在 `PAGE_COMPATIBLE_RESOURCE_TYPES[folder.pageId]` 映射的安全表中搜索；同 ID 多表命中 → `AMBIGUOUS_RESOURCE_ID`。

### 5.3 Handler

```javascript
ipcMain.handle('folder-sync-tags', async (_event, input) => {
  // 输入校验...
  return await repo.syncFolderTags(folderId, uniqueIds)
})
```

---

## 六、folderAssignMany

（已通过，核心不变）

### 6.1 `assignManyResources` 公共方法

```javascript
async function assignManyResources(resourceIds, folderId) {
  // ---- 输入校验 ----
  if (!folderId || typeof folderId !== 'string' || folderId.trim().length === 0) {
    return { ok: false, code: 'INVALID_INPUT', message: 'folderId 无效' }
  }
  if (!Array.isArray(resourceIds)) {
    return { ok: false, code: 'INVALID_INPUT', message: 'resourceIds 必须是数组' }
  }
  const uniqueIds = [...new Set(resourceIds)]
  if (uniqueIds.length === 0 || uniqueIds.length > 500) {
    return { ok: false, code: 'INVALID_INPUT', message: 'resourceIds 无效' }
  }
  for (const rid of uniqueIds) {
    if (typeof rid !== 'string' || rid.trim().length === 0 || rid.length > 128) {
      return { ok: false, code: 'INVALID_INPUT', message: 'resourceIds 包含无效 ID' }
    }
  }

  // ---- 连接 + 事务 ----
  const db = acquireDb()
  try {
    ensureTable(db)

    const folder = getFolderByIdTx(db, folderId)
    if (!folder) return { ok: false, code: 'FOLDER_NOT_FOUND', message: '文件夹不存在' }
    if (folder.parentFolderId != null) return { ok: false, code: 'NESTING_NOT_SUPPORTED', message: '不支持嵌套文件夹' }

    const compatibleTypes = PAGE_COMPATIBLE_RESOURCE_TYPES[folder.pageId]
    if (!compatibleTypes) return { ok: false, code: 'INVALID_PAGE_ID', message: '页面 ID 无效' }

    const allowedTables = new Set()
    for (const typeStr of compatibleTypes) { const t = resolveTableName(typeStr); if (t) allowedTables.add(t) }

    const transaction = db.transaction(() => {
      for (const rid of uniqueIds) {
        const resolved = resolveAssignableResourceTx(db, rid, allowedTables, folder.pageId, folderId)
        if (!resolved.ok) throw new RepositoryError(resolved.code, resolved.message)
        setParentFolderIdTx(db, resolved.tableName, rid, folderId)
      }
    })
    transaction()
    return { ok: true, assignedCount: uniqueIds.length }
  } catch (err) {
    console.error('[assignManyResources]', err)
    if (err instanceof RepositoryError) return { ok: false, code: err.code, message: err.message }
    return { ok: false, code: 'DATABASE_ERROR', message: '归属失败，请稍后重试' }
  } finally {
    db.close()
  }
}
```

**关键设计**：
- 显式 `Array.isArray(resourceIds)` + 每个 ID 的 `typeof/trim/length` 校验。
- `resolveAssignableResourceTx` 仅搜索 `PAGE_COMPATIBLE_RESOURCE_TYPES[folder.pageId]` 映射的安全表；同 ID 多表命中 → `AMBIGUOUS_RESOURCE_ID`；已归属其他 folder → `ALREADY_IN_FOLDER`（不允许跨 folder 移动）。任一失败全部回滚。
- 自行 `acquireDb → ensureTable → db.transaction → finally close`。

### 6.2 单资源 assign 不在本阶段重构

现有 `assignResourceToFolder` 保留不变。

---

## 七、创建文件夹 + 本次新导入资源

（核心不变）`syncTagsToNewImports` 为 UI 瞬时开关。创建文件夹 → `pendingFolderContext` → 打开 BatchImportDialog → 导入后 `folderAssignMany`。

导入结果 `resourceId` 在 `createResourceFromCandidate` 后直接记录，保存失败时清除，不通过 path 二次搜索。

---

## 八、Repository 公共方法

### 8.1 新增导出

```javascript
// electron/database/resource-folder-repository.js module.exports 新增
module.exports = {
  // ... 现有 8 个 Phase 8 公共方法 ...

  // Phase 9 新增：封面生命周期
  stageFolderCover,
  finalizeFolderCover,
  discardFolderCoverStage,
  clearFolderCover,

  // Phase 9 新增：Tag 同步
  syncFolderTags,

  // Phase 9 新增：批量归属
  assignManyResources,

  // Phase 9 新增：测试注入
  syncFolderTagsTx,
  assignManyResourcesTx,
  writeFolderCoverFieldsTx,
  findCompatibleResourceByIdTx,
  resolveAssignableResourceTx,
  setParentFolderIdTx,
  mergeTagsPreserveOrder,
}
```

### 8.2 每个公共方法的连接所有权

所有新增公共方法模式相同：

```javascript
async function xxxMethod(input) {
  // 1. 输入校验
  // 2. const db = acquireDb()
  // 3. try { ensureTable(db); ...; return result }
  // 4. catch (err) { 脱敏 }
  // 5. finally { db.close() }
}
```

IPC handler 不直接持有连接，只调用公共方法。

---

## 九、IPC 注册与 preload 契约

### 9.1 IPC 通道

| 通道 | Repository 公共方法 |
|------|--------------------|
| `folder-cover-stage` | `stageFolderCover` |
| `folder-cover-finalize` | `finalizeFolderCover` |
| `folder-cover-discard` | `discardFolderCoverStage` |
| `folder-cover-clear` | `clearFolderCover` |
| `folder-sync-tags` | `syncFolderTags` |
| `folder-assign-many` | `assignManyResources` |

### 9.2 双 preload + global.d.ts

六个新 API 在 `electron/preload.js`、`public/preload.js`、`src/global.d.ts` 中同步新增。

---

## 十、UI 集成

（不变）封面两阶段：选择 → CoinManager.cacheFolderCover（stage） → 预览 → 保存 → CoverManager.finalizeFolderCover → 成功/重试。取消 → CoverManager.discardStaging。清除 → CoverManager.clearFolderCover。SyncTagsDialog、BatchImportDialog 联动不变。

---

## 十一、测试计划

### 11.1 原则

- 调用真实生产代码，不复制逻辑。
- 数据库用 `:memory:` 或临时文件。
- 封面测试用注入的临时 `SaveData` 根目录。
- 严禁访问真实 `SaveData`。

### 11.2 测试文件

| 文件 | 覆盖 |
|------|------|
| `folder-cover-cache.spec.ts` (新) | 图像两层验证、路径安全、Junction 防护、stage/finalize/discard/clear 完整生命周期、并发 |
| `folder-cover-model.spec.ts` (新) | 数据模型、sanitizeCachedCoverPath（含缺失 folderId）、三个字段不在 UPDATABLE_FIELDS |
| `folder-cover-ui.spec.ts` (新) | FolderCoverPicker、ResourceFolderCard、清除封面 |
| `folder-tag-sync.spec.ts` (新) | mergeTagsPreserveOrder、syncFolderTags 事务 |
| `folder-create-import.spec.ts` (新) | 创建+导入流程 |
| `folder-repository-phase9.spec.ts` (新) | 六个新增 Repository 公共方法 + helper 单元测试 |
| `preload-contract.spec.ts` (扩展) | 6 个新 IPC 通道 |
| `resource-folder-repository.spec.ts` (扩展) | writeFolderCoverFieldsTx |

### 11.3 核心新增测试矩阵

#### Stage token 生命周期

| ID | 用例 | 验证 |
|----|------|------|
| SL-01 | stage 不存在的 folder → `FOLDER_NOT_FOUND` 且不创建目录 | `fs.existsSync` 验证无目录产生 |
| SL-02 | child 资源不属于 folder → `RESOURCE_NOT_IN_FOLDER` | getChildResourcesTx 中未找到 |
| SL-03 | renderer 伪造 coverPath 无效 | child 模式不从 renderer 接收 coverPath |
| SL-04 | stage → finalize 成功 | DB 三个字段正确 |
| SL-05 | stage 的 coverMode/coverResourceId 来自 StageRecord | finalize 不接收这些字段，只从 Record 读取 |
| SL-06 | stage child A → finalize 声称 child B → 拒绝 | finalize 不接收 coverResourceId，Record 中是 A → 写 A |
| SL-07 | stage custom → finalize 声称 child → 拒绝 | Record 中是 custom → 写 custom |
| SL-08 | 伪造 stagingToken → `INVALID_STAGING_TOKEN` | activeStages.get 返回 null |
| SL-09 | token 属于其他 folder → `INVALID_STAGING_TOKEN` | record.stagingToken !== input.stagingToken |
| SL-10 | expectedOperationId 不匹配 → `OPERATION_ID_MISMATCH` | record.operationId !== input.expectedOperationId |
| SL-11 | invalidate 后 discard 仍发送原 operationId | generation 递增但 opId 不变 → discard IPC 收到正确的原 opId |
| SL-12 | 关闭对话框真实删除 staging | invalidateCoverOperations + discardStaging → staging 文件不存在 |
| SL-13 | custom 相对路径拒绝 | `sourcePath = 'images/cover.jpg'` → `INVALID_SOURCE_PATH` |
| SL-14 | stage2 成功清理 stage1 | setActiveStage 返回 previousRecord → 精确删除 previousRecord.stagingFileName |
| SL-15 | stage2 验证/写入失败时 stage1 仍可 finalize | stage2 失败→丢弃 stage2 staging + 保留 stage1 Record → stage1 finalize 成功 |
| SL-16 | 快速切换不积累 staging | stage1→stage2→stage3→只有 stage3 staging 文件存在 |
| SL-17 | stage1 成功 → stage2 失败 → renderer 仍持有 stage1 token → stage1 finalize 成功 | previous.committed 未被覆盖 |
| SL-18 | stage1 成功 → stage2 成功 → renderer 切换到 stage2 | committed 原子替换为新凭据 |
| SL-19 | stage 请求期间关闭对话框 → stage 晚到成功 → 自动 discard 晚到 token | generation 过期 → 使用自己的凭据调用 discard |
| SL-20 | 晚到 stage 的 auto-discard 不影响更新的 stage | auto-discard 使用晚到 token → 当前 committed 不变 |

#### CAS 并发

| ID | 用例 | 验证 |
|----|------|------|
| CC-01 | discard 只删除 exact stagingFileName | 不遍历目录、不使用 includes |
| CC-02 | 旧 discard 不删除新 stage 文件 | stage1 → stage2 → discard(token1) → stage2 文件仍存在 |
| CC-03 | 旧 discard 不删除新 StageRecord | discard(token1) → `casDeleteActiveStage` 返回 false |
| CC-04 | 渲染端 CAS：旧异步 finally 不删除新状态 | folderOps.set(new) → 旧 discardStaging finally → folderOps 仍为 new |
| CC-05 | clear → old finalize 拒绝 | clear 删除 Record → old finalize 查不到 → `STAGING_NOT_FOUND` |
| CC-06 | stage → clear → new stage → 旧 clear 不影响新 stage | 旧 clear 的 capturedRecord 与新 stage 不同 → casDeleteActiveStage 失败 |
| CC-07 | 两个文件夹同时 stage 互不影响 | folderId A 和 B 各自的 activeStages 独立 |
| CC-08 | finalize 前目录被替换为 Junction → 拒绝 | `verifyDirectoryNotLinked` 检测 → `SYMLINK_REJECTED` |
| CC-09 | discard 前目录被替换为 Junction → 拒绝并清除 StageRecord | `buildAndVerifyFolderCoverPaths` 失败 → CAS 删除 Record |
| CC-10 | clear 前目录被替换为 Junction → 跳过文件清理 | `buildAndVerifyFolderCoverPaths` 失败 → catch 分支 |

#### Path 重新验证

| ID | 用例 | 验证 |
|----|------|------|
| PV-01 | staging 文件被替换为符号链接 → 拒绝 | `verifyFileNotLinked` → `SYMLINK_REJECTED` → CAS 删除 Record |
| PV-02 | `absoluteStagingPath` 与重建路径不一致 → `PATH_CHANGED` | 目录重命名后 `stagingPath !== record.absoluteStagingPath` |
| PV-03 | finalize/discard/clear 都调用 `buildAndVerifyFolderCoverPaths` 重建路径 | 代码审查 |
| PV-04 | 相对子资源源路径 realpath 后逃逸 → 拒绝 | `realpath` 结果不在 saveDataRoot 内 → `PATH_TRAVERSAL` |

#### TTL 清理

| ID | 用例 | 验证 |
|----|------|------|
| TL-01 | TTL 只清理严格匹配 `.staging_<32hex>.<ext>` 正则 + 超时的 staging | 文件名不匹配正则→跳过；匹配但未超时→跳过 |
| TL-02 | TTL 仅限已验证 `folderDir` 内的文件 | `buildAndVerifyFolderCoverPaths` 验证目录后才扫描 |
| TL-03 | TTL 不清理正式缓存文件（非 `.staging_` 前缀） | `finalName = yyyymmdd..._<rand>.jpg` 不被 TTL 匹配 |

#### DB 失败补偿

| ID | 用例 | 验证 |
|----|------|------|
| DB-01 | finalize DB 失败 → staging 精确 rename 回 stagingFileName | 文件恢复 → StageRecord 保留 → 用户可重试 finalize |
| DB-02 | 恢复成功后可重试 | 再次 finalize → 成功 |
| DB-03 | 恢复失败 → 孤立 final 被删除 | `STAGING_RECOVERY_FAILED` → final 文件不存在 |
| DB-04 | 恢复失败 → StageRecord 被清除 | `casDeleteActiveStage` 已调用 → `getActiveStage` 返回 null |
| DB-05 | clear 数据库失败 → staging 不撤销 | transaction 抛异常 → Record 仍存在 |
| DB-06 | DB 失败后、恢复前目录被替换为 Junction → 不操作外部文件 | `buildAndVerifyFolderCoverPaths` 抛异常 → 跳过文件操作 → `STAGING_RECOVERY_FAILED` |
| DB-07 | DB 失败恢复时 `buildAndVerifyFolderCoverPaths` 成功但路径已变更 → 跳过 rename | `reFinalPath !== finalPath` → recoveryOk 保持 false |
| DB-08 | catch 中 stagingPath 尚未赋值 → 不抛二次异常 | `if (stagingPath && !newRecordInstalled)` guard |
| DB-09 | temp 写入失败 → temp 文件清理 + staging 文件清理 + previousRecord 不变 | `newRecordInstalled` 为 false → 清理本次文件 → activeStages 中仍是 previous |

#### 变量作用域

| ID | 用例 | 验证 |
|----|------|------|
| VS-01 | stageFolderCover 中 stagingPath/tempPath 为 `let null` 在 try 外声明 | catch 块安全引用 |
| VS-02 | previousRecord 在 stage2 各种失败路径中保持不变 | stage2 write/rename/verify 失败 → activeStages 值不变 |
| VS-03 | setActiveStage 成功后 `newRecordInstalled = true` | 后续清理失败只 log warning，不删除 newRecord |

#### 输入校验

| ID | 用例 | 验证 |
|----|------|------|
| IV-01 | operationId 非法字符拒绝 | 含 `<` → `INVALID_INPUT` |
| IV-02 | sanitizeCachedCoverPath 缺失 folderId → undefined | `sanitizeCachedCoverPath('cover/folders/f1/x.jpg', undefined)` → undefined |
| IV-03 | sanitizeCachedCoverPath 空 folderId → undefined | `sanitizeCachedCoverPath('...', '')` → undefined |
| IV-04 | sanitizeCachedCoverPath 合法路径通过 | `sanitizeCachedCoverPath('cover/folders/abc/img.jpg', 'abc')` → 保留 |
| IV-05 | backend cachedCoverPath 验证文件名+扩展名 | `cover/folders/f1/../../../etc` → 拒绝 |
| IV-06 | assignManyResources 输入校验 | `resourceIds = 'not-array'` → 拒绝 |
| IV-07 | assignManyResources 空 ID 拒绝 | `resourceIds = ['']` → 拒绝 |
| IV-08 | assignManyResources 超长 ID 拒绝 | >128 chars → 拒绝 |
| IV-09 | custom sourcePath 非绝对路径拒绝 | `path.isAbsolute` 返回 false → `INVALID_SOURCE_PATH` |
| IV-10 | custom sourcePath 是目录拒绝 | `lstat.isFile()` 返回 false → `NOT_A_FILE` |
| IV-11 | custom sourcePath 是符号链接拒绝 | `lstat.isSymbolicLink()` 返回 true → `SYMLINK_REJECTED` |

#### 封面字段权限

| ID | 用例 | 验证 |
|----|------|------|
| FP-01 | coverMode 不在 UPDATABLE_FIELDS | folderUpdate 传入 → 拒绝 |
| FP-02 | cachedCoverPath 不在 UPDATABLE_FIELDS | folderUpdate 传入 → 拒绝 |
| FP-03 | clear 通过专用 IPC | folder-cover-clear → 三个字段清 null |

#### Repository 连接所有权

| ID | 用例 | 验证 |
|----|------|------|
| CO-01 | stageFolderCover 自行 acquireDb + close | 成对调用验证 |
| CO-02 | finalizeFolderCover 自行 acquireDb + close | 成对调用验证 |
| CO-03 | discardFolderCoverStage 不碰数据库 | 无 acquireDb 调用 |
| CO-04 | clearFolderCover 自行 acquireDb + close | 成对调用验证 |
| CO-05 | Handler 不直接持有连接 | 代码审查 |

#### 所有测试使用临时 SaveData

`vi.mock` 注入临时根目录。

---

## 十二、文件清单、风险与回滚

### 12.1 文件清单

#### 新增

| 文件 | 用途 |
|------|------|
| `src/components/FolderCoverPicker.vue` | 封面选择器 |
| `src/components/ChildResourceCoverGrid.vue` | 子资源封面网格 |
| `src/components/SyncTagsDialog.vue` | Tag 手动同步对话框 |
| `electron/utils/folder-cover-cache.js` | 图像验证、路径安全、StageRecord、staging 原子操作 |
| `src/tests/folder-cover-cache.spec.ts` | 图像验证 + staging 生命周期 + Junction |
| `src/tests/folder-cover-model.spec.ts` | 数据模型 + 字段权限 |
| `src/tests/folder-cover-ui.spec.ts` | 封面 UI |
| `src/tests/folder-tag-sync.spec.ts` | mergeTagsPreserveOrder + 事务 |
| `src/tests/folder-create-import.spec.ts` | 创建+导入 |
| `src/tests/folder-repository-phase9.spec.ts` | Repository 公共方法 + helper |

#### 修改

| 文件 | 修改 |
|------|------|
| `src/types/ResourceFolder.ts` | 3 封面字段；序列化/反序列化；sanitize；UPDATABLE_FOLDER_FIELDS 不含封面字段 |
| `src/types/batch-import.ts` | BatchImportItemResult 新增 resourceId |
| `src/utils/CoverManager.ts` | cacheFolderCover/finalizeFolderCover/discardStaging/clearFolderCover/getFolderCoverUrl/invalidateCoverOperations；按 folderId 管理状态 |
| `src/services/BatchImportService.ts` | 创建时直接记录 resourceId；保存失败时清除 |
| `src/composables/useResourceFolders.ts` | syncTagsToChildren/assignMany/clearCover |
| `src/components/ResourceFolderEditDialog.vue` | syncTags 开关；封面区域；folderUpdate 剔除封面字段 |
| `src/components/ResourceFolderCard.vue` | 📁→动态封面/默认图标 |
| `src/components/BatchImportDialog.vue` | targetFolderContext |
| `src/components/GenericResourceView.vue` | 集成；pendingFolderContext；folderUpdate 前剔除封面字段 |
| `electron/database/resource-folder-repository.js` | 新增公共方法×6 + TX helper×8；UPDATABLE_FIELDS 不新增封面字段 |
| `electron/ipc/resource-folder-handlers.js` | 6 个新 handler；不持有连接 |
| `electron/main.js` | 无需修改 |
| `electron/preload.js` | 6 个新 API |
| `public/preload.js` | 6 个新 API |
| `src/global.d.ts` | 6 个新 API 类型 |
| `src/locales/zh-CN/common.json` | 新增文案 |
| `src/locales/en/common.json` | 同上 |
| `src/locales/ja/common.json` | 同上 |
| `src/locales/zh-TW/common.json` | 同上 |
| `src/tests/preload-contract.spec.ts` | 新增契约测试 |
| `src/tests/resource-folder-repository.spec.ts` | 扩展测试 |

**不修改**: `package.json`、`package-lock.json`。

### 12.2 风险

| 风险 | 等级 | 缓解 |
|------|------|------|
| `crypto.randomUUID` 可用性 | 低 | Node.js 19.0+ / Electron 内置 |
| `activeStages` Map 在应用重启后丢失 | 低 | UUID 文件名不会自然覆盖。正常切换通过精确清理 `previousRecord.stagingFileName` 处理。崩溃残留只能通过安全目录验证、严格文件名规则（`.staging_<32hex>`）和基于 `createdAt` 的 TTL 清理（如启动时删除超过 24 小时的 `.staging_*` 文件，仅限严格匹配正则且位于已验证 `folderDir` 内的文件） |
| 文件 rename 不在 DB 事务内 | 低 | 恢复 staging → 允许重试；恢复失败 → 返回 STAGING_RECOVERY_FAILED → 用户重新选择 |
| 单资源 assign 未重构 | 低 | assignMany 用新 helper；现有单资源方法不变 |

### 12.3 回滚

按文件清单逐文件反向修改。不用 git stash/reset/checkout/clean。新 JSON 字段旧代码安全忽略。孤立缓存可保留。

---

**声明：本轮仅修改设计报告文件 `09-design-report.md`，未对项目生产代码或测试代码做任何修改。不修改 package.json/package-lock.json。禁止 commit/push/publish/PR。保留第 2 至第 8 阶段全部未提交修改。**
