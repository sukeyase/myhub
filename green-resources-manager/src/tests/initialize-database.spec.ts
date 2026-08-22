/**
 * T0: sqlite.initializeDatabase 前置修复测试（Phase 12）
 *
 * 全部使用 os.tmpdir 临时文件数据库。
 * Round 5B-Fix 8：禁止读取、stat、hash 或修改真实 SaveData（真实 database.db
 * 指纹在测试进程外由独立验收命令计算）。
 */
import { describe, it, expect, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import Database from 'better-sqlite3'

const require = createRequire(import.meta.url)
const sqlite = require('../../electron/database/sqlite')

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) {
    try { cleanups.pop()!() } catch { /* ignore */ }
  }
})

function makeTempEnv(): { dbPath: string; backupDir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-init-'))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  return { dbPath: path.join(dir, 'test.db'), backupDir: path.join(dir, 'Backups') }
}

describe('T0: initializeDatabase', () => {
  it('成功迁移：空库 v0 → 全部正式迁移应用，返回结构完整', async () => {
    const { dbPath, backupDir } = makeTempEnv()
    let captured: any = null
    const result = await sqlite.initializeDatabase({
      dbFactory: () => { captured = new Database(dbPath); return captured },
      backupDir,
    })
    expect(result.ok).toBe(true)
    expect(result.fromVersion).toBe(0)
    expect(result.toVersion).toBeGreaterThanOrEqual(3)
    expect(result.appliedMigrations.length).toBeGreaterThanOrEqual(3)
    expect(result.backupPath).toBeTruthy()
    expect(captured.open).toBe(false) // finally 关闭
    const check = new Database(dbPath)
    expect(check.pragma('user_version', { simple: true })).toBe(result.toVersion)
    expect(check.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='resource_folders'").get()).toBeTruthy()
    check.close()
  })

  it('无待迁移：已是最新版本 → appliedMigrations 空、backupPath null、不产生备份文件', async () => {
    const { dbPath, backupDir } = makeTempEnv()
    await sqlite.initializeDatabase({ dbFactory: () => new Database(dbPath), backupDir })
    const result = await sqlite.initializeDatabase({ dbFactory: () => new Database(dbPath), backupDir })
    expect(result.ok).toBe(true)
    expect(result.appliedMigrations).toEqual([])
    expect(result.backupPath).toBeNull()
    expect(result.fromVersion).toBe(result.toVersion)
    // 第二次调用不应新增备份文件（首次恰有 1 份）
    const backups = fs.existsSync(backupDir) ? fs.readdirSync(backupDir) : []
    expect(backups.length).toBe(1)
  })

  it('迁移失败：MIGRATION_FAILED 原样透传，user_version 不变、备份保留', async () => {
    const { dbPath, backupDir } = makeTempEnv()
    const failing = [
      { version: 1, name: 'ok-1', up: (db: any) => db.exec('CREATE TABLE t1 (id TEXT)') },
      { version: 2, name: 'boom-2', up: () => { throw new Error('deliberate failure') } },
    ]
    const result = await sqlite.initializeDatabase({
      dbFactory: () => new Database(dbPath),
      backupDir,
      migrations: failing,
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('MIGRATION_FAILED')
    expect(result.failedVersion).toBe(2)
    expect(result.backupPath).toBeTruthy()
    expect(fs.existsSync(result.backupPath)).toBe(true)
    const check = new Database(dbPath)
    expect(check.pragma('user_version', { simple: true })).toBe(1) // v1 已提交，v2 回滚
    check.close()
  })

  it('配置校验失败（乱序）：CONFIG_ERROR 原样透传，resolve 而非 reject', async () => {
    const { dbPath, backupDir } = makeTempEnv()
    const outOfOrder = [
      { version: 2, name: 'b', up: () => {} },
      { version: 1, name: 'a', up: () => {} },
    ]
    let captured: any = null
    const result = await sqlite.initializeDatabase({
      dbFactory: () => { captured = new Database(dbPath); return captured },
      backupDir,
      migrations: outOfOrder,
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('CONFIG_ERROR')
    expect(result.appliedMigrations).toEqual([])
    expect(result.backupPath).toBeNull()
    expect(captured.open).toBe(false) // 失败路径同样关闭
  })

  it('runMigrations 之外的意外异常（pragma 抛错）→ DATABASE_INITIALIZATION_FAILED，message 无路径/堆栈', async () => {
    let closed = false
    const fakeDb = {
      open: true,
      pragma: () => { throw new Error('SQLITE_CORRUPT: at C:\\secret\\path\\db (stack trace here)') },
      close() { closed = true; this.open = false },
    }
    const result = await sqlite.initializeDatabase({ dbFactory: () => fakeDb })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('DATABASE_INITIALIZATION_FAILED')
    expect(result.message).not.toMatch(/C:\\|secret|stack|SQLITE_CORRUPT/)
    expect(result.appliedMigrations).toEqual([])
    expect(result.backupPath).toBeNull()
    expect(closed).toBe(true)
  })

  it('打开数据库失败 → DB_OPEN_FAILED，resolve 而非 reject，字段安全默认', async () => {
    const result = await sqlite.initializeDatabase({
      dbFactory: () => { throw new Error('EACCES: permission denied, open /some/where') },
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('DB_OPEN_FAILED')
    expect(result.message).not.toMatch(/EACCES|\/some\/where/)
    expect(result.fromVersion).toBeNull()
    expect(result.failedVersion).toBeNull()
    expect(result.appliedMigrations).toEqual([])
    expect(result.backupPath).toBeNull()
  })

  it('连接关闭：成功与 MIGRATION_FAILED 路径句柄均已关闭', async () => {
    const { dbPath, backupDir } = makeTempEnv()
    let h1: any = null
    await sqlite.initializeDatabase({ dbFactory: () => { h1 = new Database(dbPath); return h1 }, backupDir })
    expect(h1.open).toBe(false)
    let h2: any = null
    await sqlite.initializeDatabase({
      dbFactory: () => { h2 = new Database(dbPath); return h2 },
      backupDir,
      migrations: [{ version: 99, name: 'x', up: () => { throw new Error('no') } }],
    })
    expect(h2.open).toBe(false)
  })

  it('导出契约：module.exports 含 initializeDatabase 与 normalizeResourcePayloadForSave', () => {
    expect(typeof sqlite.initializeDatabase).toBe('function')
    expect(typeof sqlite.normalizeResourcePayloadForSave).toBe('function')
  })

  it('永不 reject：所有失败路径均以结构化对象 resolve', async () => {
    await expect(
      sqlite.initializeDatabase({ dbFactory: () => { throw new Error('x') } })
    ).resolves.toMatchObject({ ok: false })
    await expect(
      sqlite.initializeDatabase({
        dbFactory: () => ({ open: true, pragma: () => { throw new Error('y') }, close() { this.open = false } }),
      })
    ).resolves.toMatchObject({ ok: false })
  })
})
