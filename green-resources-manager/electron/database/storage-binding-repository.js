/**
 * StorageBinding Repository
 *
 * 使用数据库连接租约模式，在单个 better-sqlite3 transaction 中
 * 原子更新 storageBinding。不支持重新打开数据库连接。
 *
 * 生产: acquireDb() 创建新连接，release() 关闭
 * 测试: acquireDb() 返回共享内存DB，release() no-op
 */

const path = require('path')
const { resolveTableName } = require('./resource-table-map')
const { canonicalResourceIdentity, identityToTableName } = require('./resource-identity')

/**
 * 字段级比较两个 StorageBinding 对象。
 * 不使用 JSON.stringify（避免字段顺序/空格差异导致误判）。
 */
function bindingFieldsEqual(a, b) {
  if (a === null && b === null) return true
  if (a === null || b === null) return false
  if (typeof a !== 'object' || typeof b !== 'object') return false
  return a.stableId === b.stableId
    && a.relativePath === b.relativePath
    && a.identitySource === b.identitySource
    && a.entryKind === b.entryKind
}

/**
 * @param {object} options
 * @param {() => { db: import('better-sqlite3').Database, release: () => void }} options.acquireDb
 */
function createStorageBindingRepository({ acquireDb }) {

  /**
   * 在事务内原子更新 storageBinding。
   *
   * @param {object} reference - { resourceId, resourceType }
   * @param {object|null|undefined} expectedOldBinding
   *   - undefined: 不进行并发校验
   *   - null: 期望当前没有绑定（仅首次绑定）
   *   - object: 必须与当前绑定逐字段一致
   * @param {object|null} newBinding - 新 binding 对象（null 表示清除）
   * @returns {{ ok: true, binding: object|null } | { ok: false, code: string, message: string }}
   */
  function updateResourceStorageBinding(reference, expectedOldBinding, newBinding) {
    let lease
    try {
      lease = acquireDb()
      const db = lease.db

      const tableName = resolveTableName(reference.resourceType)
      if (!tableName) {
        return { ok: false, code: 'INVALID_RESOURCE_TYPE', message: `无效的资源类型: ${reference.resourceType}` }
      }

      const tx = db.transaction(() => {
        // 1. 读取
        const row = db.prepare(`SELECT jsonData FROM "${tableName}" WHERE id = ?`).get(reference.resourceId)
        if (!row) {
          throw { code: 'RESOURCE_NOT_FOUND', message: `资源不存在: ${reference.resourceId}` }
        }

        let json
        try {
          json = JSON.parse(row.jsonData)
        } catch (e) {
          throw { code: 'STORAGE_BINDING_INVALID', message: 'jsonData 解析失败' }
        }

        // 2. 并发校验
        if (expectedOldBinding !== undefined) {
          const currentBinding = json.storageBinding || null
          if (!bindingFieldsEqual(currentBinding, expectedOldBinding)) {
            throw { code: 'STORAGE_BINDING_CONFLICT', message: 'storageBinding 已被其他操作修改' }
          }
        }

        // 3. 更新 binding 和时间戳
        const now = new Date().toISOString()
        if (newBinding) {
          // 首次创建或 rebind
          if (!newBinding.createdAt) {
            newBinding.createdAt = now
          }
          newBinding.updatedAt = now
        }
        json.storageBinding = newBinding

        // 4. 写入
        db.prepare(`UPDATE "${tableName}" SET jsonData = ?, timestamp = ? WHERE id = ?`)
          .run(JSON.stringify(json), now, reference.resourceId)

        // 5. 事务内重新读取验证
        const verifyRow = db.prepare(`SELECT jsonData FROM "${tableName}" WHERE id = ?`).get(reference.resourceId)
        const verifyJson = JSON.parse(verifyRow.jsonData)
        if (JSON.stringify(verifyJson.storageBinding) !== JSON.stringify(newBinding)) {
          throw { code: 'VERIFY_FAILED', message: '写入验证失败' }
        }

        return { ok: true, binding: newBinding }
      })

      return tx()
    } catch (e) {
      if (e.code) {
        return { ok: false, code: e.code, message: e.message || '' }
      }
      return { ok: false, code: 'STORAGE_DATABASE_FAILED', message: '数据库操作失败' }
    } finally {
      if (lease) {
        try { lease.release() } catch (_) { /* 关闭失败不隐藏原始错误 */ }
      }
    }
  }

  return { updateResourceStorageBinding, bindingFieldsEqual }
}

/**
 * Phase 16: Pure synchronous Tx helper — writes a pre-computed StorageBinding
 * into a resource row within the caller's existing transaction.
 *
 * No async, no volume enumeration, no open/close of connection.
 * Does NOT mutate the caller's binding or reference objects — deep copies.
 *
 * @param {import('better-sqlite3').Database} db - caller's transaction connection
 * @param {object} reference - { resourceId, resourceType } — not mutated
 * @param {object} binding - pre-computed StorageBinding (from createStorageBinding) — not mutated
 */
function writeStorageBindingToResourceTx(db, reference, binding) {
  // 1. Deep copy binding to avoid mutating caller's object
  if (!binding || typeof binding !== 'object') {
    throw { code: 'INVALID_INPUT', message: '无效的 StorageBinding' }
  }

  // 2. Strict field validation
  if (binding.version !== 1) throw { code: 'INVALID_INPUT', message: 'StorageBinding version 必须为 1' }
  if (typeof binding.stableId !== 'string' || !binding.stableId) throw { code: 'INVALID_INPUT', message: 'storageBinding.stableId 必须为非空字符串' }
  if (!['volume-guid', 'volume-serial'].includes(binding.identitySource)) throw { code: 'INVALID_INPUT', message: 'storageBinding.identitySource 非法' }
  if (typeof binding.identityReliable !== 'boolean') throw { code: 'INVALID_INPUT', message: 'storageBinding.identityReliable 必须为 boolean' }
  if (typeof binding.relativePath !== 'string') throw { code: 'INVALID_INPUT', message: 'storageBinding.relativePath 必须为字符串' }
  // relativePath validation — matches storage-binding-service.validateRelativePath semantics
  if (typeof binding.relativePath !== 'string') throw { code: 'INVALID_INPUT', message: 'storageBinding.relativePath 必须为字符串' }
  // Allow empty string (volume root itself)
  if (binding.relativePath !== '') {
    if (path.isAbsolute(binding.relativePath)) throw { code: 'INVALID_INPUT', message: 'storageBinding.relativePath 不得为绝对路径' }
    // Windows drive-letter absolute
    if (/^[a-zA-Z]:[/\\]/.test(binding.relativePath)) throw { code: 'INVALID_INPUT', message: 'storageBinding.relativePath 不得为盘符绝对路径' }
    // UNC
    if (binding.relativePath.startsWith('\\\\') || binding.relativePath.startsWith('//')) throw { code: 'INVALID_INPUT', message: 'storageBinding.relativePath 不得为 UNC 路径' }
    // Exactly '..'
    if (binding.relativePath === '..') throw { code: 'INVALID_INPUT', message: 'storageBinding.relativePath 包含非法路径穿越' }
    // Starts with ..\ or ../
    if (binding.relativePath.startsWith('..\\') || binding.relativePath.startsWith('../')) throw { code: 'INVALID_INPUT', message: 'storageBinding.relativePath 包含非法路径穿越' }
    // Contains a path segment that is exactly '..' (not file names containing double dots)
    // Split on both separator types and check each segment
    const segments = binding.relativePath.split(/[/\\]/)
    if (segments.some(s => s === '..')) throw { code: 'INVALID_INPUT', message: 'storageBinding.relativePath 包含非法路径穿越' }
    // ..foo, foo..bar are allowed — they're valid file/directory names
  }
  if (!['file', 'directory'].includes(binding.entryKind)) throw { code: 'INVALID_INPUT', message: 'storageBinding.entryKind 非法' }
  if (binding.originalDriveLetter !== null && typeof binding.originalDriveLetter !== 'string') throw { code: 'INVALID_INPUT', message: 'storageBinding.originalDriveLetter 非法' }
  if (binding.volumeLabelHint !== null && typeof binding.volumeLabelHint !== 'string') throw { code: 'INVALID_INPUT', message: 'storageBinding.volumeLabelHint 非法' }
  if (typeof binding.createdAt !== 'string' || !binding.createdAt) throw { code: 'INVALID_INPUT', message: 'storageBinding.createdAt 非法' }
  if (typeof binding.updatedAt !== 'string' || !binding.updatedAt) throw { code: 'INVALID_INPUT', message: 'storageBinding.updatedAt 非法' }

  // 3. Reject resolvedPath
  if ('resolvedPath' in binding) throw { code: 'INVALID_INPUT', message: 'storageBinding 不得包含 resolvedPath' }

  // 4. Resolve table
  const tableName = resolveTableName(reference.resourceType)
  if (!tableName) throw { code: 'INVALID_RESOURCE_TYPE', message: `无效的资源类型: ${reference.resourceType}` }

  // 5. Read resource row and verify authoritative identity
  const row = db.prepare(`SELECT jsonData FROM "${tableName}" WHERE id = ?`).get(reference.resourceId)
  if (!row) throw { code: 'RESOURCE_NOT_FOUND', message: `资源不存在: ${reference.resourceId}` }

  let json
  try { json = JSON.parse(row.jsonData) }
  catch (_) { throw { code: 'DATABASE_ERROR', message: 'jsonData 解析失败' } }

  // Verify authoritative identity matches reference
  const actualIdentity = canonicalResourceIdentity(json.resourceType)
  const requestedIdentity = canonicalResourceIdentity(reference.resourceType)
  if (!actualIdentity || actualIdentity !== requestedIdentity) {
    throw { code: 'RESOURCE_TYPE_MISMATCH', message: '资源真实身份与请求不符' }
  }
  if (identityToTableName(actualIdentity) !== tableName) {
    throw { code: 'RESOURCE_TYPE_MISMATCH', message: '资源身份与表不匹配' }
  }

  // 6. Deep copy for persistence
  const now = new Date().toISOString()
  const storedBinding = {
    version: 1,
    stableId: binding.stableId,
    identitySource: binding.identitySource,
    identityReliable: binding.identityReliable,
    relativePath: binding.relativePath,
    entryKind: binding.entryKind,
    originalDriveLetter: binding.originalDriveLetter ?? null,
    volumeLabelHint: binding.volumeLabelHint ?? null,
    createdAt: binding.createdAt || now,
    updatedAt: now,
  }

  json.storageBinding = storedBinding

  db.prepare(`UPDATE "${tableName}" SET jsonData = ?, timestamp = ? WHERE id = ?`)
    .run(JSON.stringify(json), now, reference.resourceId)
}

module.exports = { createStorageBindingRepository, bindingFieldsEqual, writeStorageBindingToResourceTx }
