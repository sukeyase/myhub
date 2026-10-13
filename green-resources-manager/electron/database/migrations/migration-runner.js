/**
 * 迁移运行器
 *
 * 负责：
 * 1. 读取 PRAGMA user_version 作为唯一权威 schema version
 * 2. 验证迁移配置（重复版本、断档、乱序）
 * 3. 检测到待执行迁移时创建 SQLite 一致性备份
 * 4. 在事务中严格按版本顺序执行迁移
 * 5. 迁移失败时回滚事务、保留备份
 * 6. 返回统一的结构化结果
 */

const path = require('path')
const fs = require('fs')
const { MIGRATIONS, getLatestVersion } = require('./index')

/**
 * @typedef {object} AppliedMigration
 * @property {number} version
 * @property {string} name
 */

/**
 * @typedef {object} MigrationSuccess
 * @property {true} ok
 * @property {number} fromVersion
 * @property {number} toVersion
 * @property {AppliedMigration[]} appliedMigrations
 * @property {string | null} backupPath
 */

/**
 * @typedef {object} MigrationFailure
 * @property {false} ok
 * @property {number} fromVersion
 * @property {number | null} failedVersion
 * @property {AppliedMigration[]} appliedMigrations
 * @property {string | null} backupPath
 * @property {string} code
 * @property {string} message
 */

/**
 * 验证迁移列表
 *
 * @param {Array<{ version: number }>} migrations - 迁移列表（按声明顺序，不应被排序）
 * @param {number} currentVersion - 数据库当前 schema version
 * @throws {Error} 迁移配置不合法时抛出
 */
function validateMigrations(migrations, currentVersion) {
  if (!Array.isArray(migrations) || migrations.length === 0) {
    return // 空迁移列表是合法的
  }

  const versions = migrations.map(m => m.version)

  // 检查重复版本号
  const seen = new Set()
  for (const v of versions) {
    if (seen.has(v)) {
      throw new Error(`重复的迁移版本号: ${v}`)
    }
    seen.add(v)
  }

  // 检查是否按版本号严格递增（乱序必须拒绝）
  for (let i = 1; i < versions.length; i++) {
    if (versions[i] <= versions[i - 1]) {
      throw new Error(
        `迁移版本顺序错误: v${versions[i - 1]} 后出现 v${versions[i]}，必须严格递增。` +
        '迁移注册表应按 version 升序声明，不要依赖自动排序。'
      )
    }
  }

  // 检查版本断档：从 1 到列表最大版本号必须连续
  const maxVersion = versions[versions.length - 1]
  const expected = Array.from({ length: maxVersion }, (_, i) => i + 1)
  const hasAll = expected.every(v => versions.includes(v))
  if (!hasAll) {
    const missing = expected.filter(v => !versions.includes(v))
    throw new Error(`迁移版本断档，缺少: ${missing.join(', ')}`)
  }

  // 检查数据库版本是否高于程序支持版本
  const latest = getLatestVersion(migrations)
  if (currentVersion > latest) {
    throw new Error(
      `数据库 schema version (${currentVersion}) 高于程序支持的最高版本 (${latest})。` +
      '请使用更新版本的程序打开此数据库，或从备份恢复。'
    )
  }
}

/**
 * 获取待执行的迁移列表
 * @param {Array<{ version: number }>} migrations - 已验证的迁移列表
 * @param {number} currentVersion - 数据库当前 schema version
 * @returns {Array<{ version: number }>}
 */
function getPendingMigrations(migrations, currentVersion) {
  return migrations.filter(m => m.version > currentVersion)
}

/**
 * 确保备份目录存在
 */
function ensureBackupDir(backupDir) {
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true })
  }
}

/**
 * 生成备份文件路径
 */
function generateBackupPath(backupDir, fromVersion, toVersion) {
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const timestamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`
  const filename = `backup-v${fromVersion}-to-v${toVersion}-${timestamp}.db`
  return path.join(backupDir, filename)
}

/**
 * 使用 SQLite backup API 创建一致性备份
 *
 * @param {import('better-sqlite3').Database} db - 源数据库（已打开）
 * @param {string} backupPath - 备份目标路径
 * @returns {Promise<string>} 备份文件路径
 * @throws {Error} 备份或校验失败时抛出
 */
function createBackup(db, backupPath) {
  return new Promise((resolve, reject) => {
    try {
      db.backup(backupPath)
        .then(() => {
          try {
            const Database = require('better-sqlite3')
            const backupDb = new Database(backupPath, { readonly: true })
            const result = backupDb.pragma('integrity_check', { simple: true })
            backupDb.close()

            if (result !== 'ok') {
              try { fs.unlinkSync(backupPath) } catch (_) { /* ignore */ }
              reject(new Error(`备份完整性校验失败: ${result}`))
              return
            }

            resolve(backupPath)
          } catch (verifyErr) {
            try { fs.unlinkSync(backupPath) } catch (_) { /* ignore */ }
            reject(new Error(`备份验证失败: ${verifyErr.message}`))
          }
        })
        .catch((backupErr) => {
          try { fs.unlinkSync(backupPath) } catch (_) { /* ignore */ }
          reject(new Error(`备份创建失败: ${backupErr.message}`))
        })
    } catch (err) {
      try { fs.unlinkSync(backupPath) } catch (_) { /* ignore */ }
      reject(new Error(`备份初始化失败: ${err.message}`))
    }
  })
}

/**
 * 运行迁移
 *
 * @param {import('better-sqlite3').Database} db - 已打开的数据库连接
 * @param {object} [options={}]
 * @param {Array<{version: number, name: string, up: Function, validate?: Function}>} [options.migrations]
 *   自定义迁移列表。默认使用正式 MIGRATIONS 注册表。所有校验（顺序、断档、重复、latestVersion）均基于此列表。
 * @param {string} [options.backupDir] - 备份目录路径。默认使用 SaveData/Backups
 * @returns {Promise<MigrationSuccess | MigrationFailure>}
 */
async function runMigrations(db, options = {}) {
  const migrations = options.migrations || MIGRATIONS
  const { backupDir } = options

  // 1. 读取当前 schema version
  const currentVersion = db.pragma('user_version', { simple: true })

  try {
    // 2. 验证迁移配置（基于传入的 migrations 列表）
    validateMigrations(migrations, currentVersion)

    // 3. 获取待执行迁移
    const pending = getPendingMigrations(migrations, currentVersion)

    // 4. 无待执行迁移：直接返回，不创建备份、不修改数据库
    if (pending.length === 0) {
      return {
        ok: true,
        fromVersion: currentVersion,
        toVersion: currentVersion,
        appliedMigrations: [],
        backupPath: null,
      }
    }

    const targetVersion = pending[pending.length - 1].version

    // 5. 创建备份目录并生成备份文件路径
    let effectiveBackupDir = backupDir
    if (!effectiveBackupDir) {
      const saveDataDir = path.dirname(db.name)
      effectiveBackupDir = path.join(saveDataDir, 'Backups')
    }
    ensureBackupDir(effectiveBackupDir)
    const backupPath = generateBackupPath(effectiveBackupDir, currentVersion, targetVersion)

    // 6. 创建一致性备份（在第一条迁移执行前）
    try {
      await createBackup(db, backupPath)
    } catch (backupErr) {
      return {
        ok: false,
        fromVersion: currentVersion,
        failedVersion: null,
        appliedMigrations: [],
        backupPath: null,
        code: 'BACKUP_FAILED',
        message: backupErr.message,
      }
    }

    // 7. 按顺序执行迁移
    const applied = []
    for (const migration of pending) {
      try {
        const runInTransaction = db.transaction(() => {
          migration.up(db)

          if (typeof migration.validate === 'function') {
            migration.validate(db)
          }

          db.pragma(`user_version = ${migration.version}`)
        })

        runInTransaction()
        applied.push({ version: migration.version, name: migration.name })
      } catch (migrationErr) {
        // 事务自动回滚；user_version 保持失败前版本；备份保留
        return {
          ok: false,
          fromVersion: currentVersion,
          failedVersion: migration.version,
          appliedMigrations: applied,
          backupPath,
          code: 'MIGRATION_FAILED',
          message: `迁移 v${migration.version} (${migration.name}) 失败: ${migrationErr.message}`,
        }
      }
    }

    // 8. 成功返回
    return {
      ok: true,
      fromVersion: currentVersion,
      toVersion: targetVersion,
      appliedMigrations: applied,
      backupPath,
    }
  } catch (err) {
    // 配置验证等前期错误（此时未备份）
    return {
      ok: false,
      fromVersion: currentVersion,
      failedVersion: null,
      appliedMigrations: [],
      backupPath: null,
      code: 'CONFIG_ERROR',
      message: err.message,
    }
  }
}

module.exports = { runMigrations, validateMigrations, getPendingMigrations, getLatestVersion, createBackup }
