// @vitest-environment node
/**
 * Round 5B-Fix 3 — 真实删除边界收紧定向测试。
 *
 * 覆盖：
 *  - 整个 SaveData 不得作为可信根；SaveData/unlisted 等非业务子目录 → PATH_FORBIDDEN
 *  - 只允许明确业务子目录：covers/thumbnails/CustomPages/Screenshots/Backups/Themes
 *    （Settings 不在白名单）
 *  - 整个 os.tmpdir() 不得作为可信根；只允许 %TEMP%\GreenResourcesManager
 *  - %TEMP%\other-app → PATH_FORBIDDEN
 *  - database.db / -wal / -shm / settings.json / user.json / game.json 必须拒绝
 *  - 尾部点/空格（Windows 剥离）→ PATH_FORBIDDEN
 *  - symlink / junction / reparse point / UNC / 盘符根 继续拒绝
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const guard = require('../../electron/utils/destructive-path-guard')

let base = ''
let saveData = ''
let appRoot = ''

function buildCfg(tempRoot?: string) {
  return guard.buildGuardConfig({
    dataDirectory: saveData,
    appRoot,
    tempDir: tempRoot ?? join(base, 'tmp'),
  })
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'r5bfix3-guard-'))
  saveData = join(base, 'SaveData')
  appRoot = join(base, 'app')
  mkdirSync(join(saveData, 'CustomPages'), { recursive: true })
  mkdirSync(join(saveData, 'covers'), { recursive: true })
  mkdirSync(join(saveData, 'thumbnails'), { recursive: true })
  mkdirSync(appRoot, { recursive: true })
})

afterEach(() => {
  try { rmSync(base, { recursive: true, force: true }) } catch { /* 忽略 */ }
})

describe('Round 5B-Fix 3 — SaveData 业务子目录白名单', () => {
  it('合法业务子目录内删除放行（covers/thumbnails/CustomPages）', () => {
    const cfg = buildCfg()
    expect(guard.assertSafeDeletePath(join(saveData, 'covers', 'g1.jpg'), cfg, { kind: 'file' }).ok).toBe(true)
    expect(guard.assertSafeDeletePath(join(saveData, 'thumbnails', 't.png'), cfg, { kind: 'file' }).ok).toBe(true)
    expect(guard.assertSafeDeletePath(join(saveData, 'CustomPages', 'p1'), cfg, { kind: 'directory' }).ok).toBe(true)
  })

  it('SaveData 根 / 非业务子目录（unlisted）→ PATH_FORBIDDEN', () => {
    const cfg = buildCfg()
    expect(guard.assertSafeDeletePath(saveData, cfg, { kind: 'directory' }).code).toBe('PATH_FORBIDDEN')
    expect(guard.assertSafeDeletePath(join(saveData, 'unlisted'), cfg, { kind: 'directory' }).code).toBe('PATH_FORBIDDEN')
    expect(guard.assertSafeDeletePath(join(saveData, 'unlisted', 'x.txt'), cfg, { kind: 'file' }).code).toBe('PATH_FORBIDDEN')
  })

  it('Settings 目录不在可信白名单（连带受保护设置文件）', () => {
    const cfg = buildCfg()
    expect(guard.assertSafeDeletePath(join(saveData, 'Settings'), cfg, { kind: 'directory' }).code).toBe('PATH_FORBIDDEN')
  })
})

describe('Round 5B-Fix 3 — 受保护文件', () => {
  const protectedFiles = ['database.db', 'database.db-wal', 'database.db-shm', 'database.db-journal', 'settings.json', 'user.json', 'game.json']
  it('数据库/WAL/SHM/设置/用户文件必须拒绝', () => {
    const cfg = buildCfg()
    for (const name of protectedFiles) {
      expect(guard.assertSafeDeletePath(join(saveData, name), cfg, { kind: 'file' }).code).toBe('PATH_FORBIDDEN')
    }
  })
  it('尾部点/空格（Windows 剥离）必须拒绝，防止绕过受保护文件', () => {
    const cfg = buildCfg()
    expect(guard.assertSafeDeletePath(join(saveData, 'database.db.'), cfg, { kind: 'file' }).code).toBe('PATH_FORBIDDEN')
    expect(guard.assertSafeDeletePath(join(saveData, 'covers', 'x. '), cfg, { kind: 'file' }).code).toBe('PATH_FORBIDDEN')
    expect(guard.assertSafeDeletePath(join(saveData, 'covers', 'x '), cfg, { kind: 'file' }).code).toBe('PATH_FORBIDDEN')
  })
})

describe('Round 5B-Fix 3 — 临时目录收窄', () => {
  it('tempDir 传 os.tmpdir() 时只信任 %TEMP%\\GreenResourcesManager 子目录', () => {
    const cfg = buildCfg(tmpdir())
    // 系统临时目录本身不可删
    expect(guard.assertSafeDeletePath(tmpdir(), cfg, { kind: 'directory' }).code).toBe('PATH_FORBIDDEN')
    // 其它应用临时目录不可删
    expect(guard.assertSafeDeletePath(join(tmpdir(), 'other-app'), cfg, { kind: 'directory' }).code).toBe('PATH_FORBIDDEN')
    expect(guard.assertSafeDeletePath(join(tmpdir(), 'other-app', 'x.bin'), cfg, { kind: 'file' }).code).toBe('PATH_FORBIDDEN')
    // 应用专属子目录内可删
    expect(guard.assertSafeDeletePath(join(tmpdir(), 'GreenResourcesManager', 'cache.bin'), cfg, { kind: 'file' }).ok).toBe(true)
  })

  it('dedicated 临时目录（测试注入）仍整体可信', () => {
    const tempRoot = join(base, 'tmp')
    mkdirSync(tempRoot, { recursive: true })
    const cfg = buildCfg(tempRoot)
    expect(guard.assertSafeDeletePath(join(tempRoot, 'cache.bin'), cfg, { kind: 'file' }).ok).toBe(true)
  })
})

describe('Round 5B-Fix 3 — 符号链接 / UNC / 盘符根', () => {
  it('盘符根 / UNC / 设备路径拒绝', () => {
    const cfg = buildCfg()
    const driveRoot = parse(process.cwd()).root
    expect(guard.assertSafeDeletePath(driveRoot, cfg, { kind: 'directory' }).code).toBe('PATH_FORBIDDEN')
    expect(guard.assertSafeDeletePath('\\\\server\\share', cfg, { kind: 'directory' }).code).toBe('PATH_FORBIDDEN')
  })

  it('symlink/junction 越界到受信根之外拒绝', () => {
    const cfg = buildCfg()
    const outside = mkdtempSync(join(tmpdir(), 'r5bfix3-outside-'))
    try {
      const link = join(saveData, 'CustomPages', 'escape')
      const type = process.platform === 'win32' ? 'junction' as const : 'dir' as const
      try { symlinkSync(outside, link, type) } catch { return }
      expect(guard.assertSafeDeletePath(link, cfg, { kind: 'directory' }).code).toBe('PATH_FORBIDDEN')
    } finally {
      try { rmSync(outside, { recursive: true, force: true }) } catch { /* 忽略 */ }
    }
  })

  it('symlink 指向受保护数据库 → 拒绝（realpath 后复检）', () => {
    const cfg = buildCfg()
    const target = join(saveData, 'database.db')
    mkdirSync(join(saveData, 'CustomPages'), { recursive: true })
    const { writeFileSync } = require('node:fs')
    writeFileSync(target, 'sqlite-bytes')
    const link = join(saveData, 'CustomPages', 'evil-db-link')
    // Windows 下文件符号链接通常需要开发者模式；失败则跳过（不伪造通过）
    try { symlinkSync(target, link, 'file') } catch { return }
    expect(guard.assertSafeDeletePath(link, cfg, { kind: 'file' }).code).toBe('PATH_FORBIDDEN')
  })
})
