// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { createSaveDataBackup, MANIFEST, FORMAT } = require('../../../electron/services/save-data-backup.js')

let root: string
let source: string
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), 'grm-owned-backup-test-'))
  source = path.join(root, 'SaveData')
  await fs.mkdir(path.join(source, 'covers'), { recursive: true })
  await fs.writeFile(path.join(source, 'settings.json'), '{"theme":"dark"}')
  await fs.writeFile(path.join(source, 'covers', 'cover.png'), 'fixture-image')
})
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }) })

async function oldBackup(number: number, owned = true) {
  const dir = path.join(root, 'SaveData_' + number)
  await fs.mkdir(dir)
  await fs.writeFile(path.join(dir, 'precious.txt'), 'keep-me')
  if (owned) await fs.writeFile(path.join(dir, MANIFEST), JSON.stringify({ format: FORMAT, version: 1, source, number }))
  return dir
}
async function exists(file: string) { try { await fs.lstat(file); return true } catch { return false } }

describe('whole SaveData backup ownership and publication', () => {
  it('preserves unmarked numbered siblings and other-source markers while pruning only owned backups', async () => {
    const unmarked = await oldBackup(1, false)
    const owned = await oldBackup(2)
    const foreign = await oldBackup(3)
    await fs.writeFile(path.join(foreign, MANIFEST), JSON.stringify({ format: FORMAT, version: 1, source: '/another-source', number: 3 }))
    const result = await createSaveDataBackup()(source, 1)
    expect(result).toMatchObject({ success: true, backupNumber: 4, copiedFiles: 2, copiedFolders: 2 })
    expect(await exists(unmarked)).toBe(true)
    expect(await exists(foreign)).toBe(true)
    expect(await exists(owned)).toBe(false)
    expect(await fs.readFile(path.join(result.backupPath, 'covers', 'cover.png'), 'utf8')).toBe('fixture-image')
    expect(JSON.parse(await fs.readFile(path.join(result.backupPath, MANIFEST), 'utf8'))).toMatchObject({ source, number: 4 })
  })

  it('cleans its incomplete copy, reports failure, and leaves older backups untouched', async () => {
    const old = await oldBackup(1)
    const backup = createSaveDataBackup({ fsApi: { ...fs, copyFile: async () => { throw new Error('fixture copy failure') } } })
    expect(await backup(source, 1)).toEqual({ success: false, error: 'fixture copy failure' })
    expect(await fs.readFile(path.join(old, 'precious.txt'), 'utf8')).toBe('keep-me')
    expect(await exists(path.join(root, 'SaveData_2'))).toBe(false)
  })

  it('does not prune if writing the completion marker fails', async () => {
    const old = await oldBackup(1)
    const backup = createSaveDataBackup({ fsApi: { ...fs, writeFile: async () => { throw new Error('fixture marker failure') } } })
    expect(await backup(source, 1)).toEqual({ success: false, error: 'fixture marker failure' })
    expect(await exists(old)).toBe(true)
    expect(await exists(path.join(root, 'SaveData_2'))).toBe(false)
  })

  it.each([0, -1, 1.5, NaN, Infinity, '2'])('rejects invalid retention %s before creating output', async count => {
    expect(await createSaveDataBackup()(source, count)).toEqual({ success: false, error: '备份保留数量必须为正整数' })
    expect(await fs.readdir(root)).toEqual(['SaveData'])
  })

  it('rejects a symlink cycle without following it or pruning old backups', async () => {
    const old = await oldBackup(1)
    await fs.symlink(source, path.join(source, 'cycle'), 'junction')
    expect(await createSaveDataBackup()(source, 1)).toEqual({ success: false, error: '存档包含符号链接，备份已停止' })
    expect(await exists(old)).toBe(true)
    expect(await exists(path.join(root, 'SaveData_2'))).toBe(false)
    expect(await fs.readFile(path.join(source, 'settings.json'), 'utf8')).toContain('dark')
  })

  it('uses the snapshot seam for both databases and excludes their WAL/SHM/journal companions', async () => {
    for (const name of ['database.db', 'scraper-library.db']) {
      await fs.writeFile(path.join(source, name), 'fixture-source-database')
      for (const suffix of ['-wal', '-shm', '-journal']) await fs.writeFile(path.join(source, name + suffix), 'fixture-sidecar')
    }
    const snapshotDatabase = vi.fn(async (_source: string, target: string) => fs.writeFile(target, 'fixture-snapshot'))
    const result = await createSaveDataBackup({ snapshotDatabase })(source, 2)
    expect(result.success).toBe(true)
    expect(snapshotDatabase).toHaveBeenCalledTimes(2)
    for (const name of ['database.db', 'scraper-library.db']) {
      expect(snapshotDatabase).toHaveBeenCalledWith(path.join(source, name), path.join(result.backupPath, name))
      expect(await fs.readFile(path.join(result.backupPath, name), 'utf8')).toBe('fixture-snapshot')
      for (const suffix of ['-wal', '-shm', '-journal']) expect(await exists(path.join(result.backupPath, name + suffix))).toBe(false)
    }
  })

  it('does not publish or prune when a database snapshot fails', async () => {
    const old = await oldBackup(1)
    await fs.writeFile(path.join(source, 'database.db'), 'fixture-db')
    const result = await createSaveDataBackup({ snapshotDatabase: async () => { throw new Error('fixture snapshot failure') } })(source, 1)
    expect(result).toEqual({ success: false, error: 'fixture snapshot failure' })
    expect(await exists(old)).toBe(true)
    expect(await exists(path.join(root, 'SaveData_2'))).toBe(false)
  })

  it('serializes overlapping calls and lets filesystem work yield before completion', async () => {
    let release!: () => void
    let entered!: () => void
    const copying = new Promise<void>(resolve => { entered = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    let first = true
    const copyFile = vi.fn(async (a: string, b: string) => {
      if (first) { first = false; entered(); await gate }
      await fs.copyFile(a, b)
    })
    const backup = createSaveDataBackup({ fsApi: { ...fs, copyFile } })
    const a = backup(source, 2)
    const b = backup(source, 2)
    try {
      await copying
      expect(copyFile).toHaveBeenCalledTimes(1)
      expect(await exists(path.join(root, 'SaveData_2'))).toBe(false)
    } finally { release() }
    const results = await Promise.all([a, b])
    expect(results.every(result => result.success)).toBe(true)
    expect(results.map(result => result.backupNumber).sort()).toEqual([1, 2])
  })

  it('retains a completed backup and reports a pruning warning if old deletion fails', async () => {
    const old = await oldBackup(1)
    const backup = createSaveDataBackup({ fsApi: { ...fs, rm: async (target: string, options: object) => {
      if (target === old) throw new Error('fixture locked folder')
      return fs.rm(target, options)
    } } })
    const result = await backup(source, 1)
    expect(result).toMatchObject({ success: true, warnings: ['部分旧备份未能清理'] })
    expect(await exists(path.join(result.backupPath, MANIFEST))).toBe(true)
    expect(await exists(old)).toBe(true)
  })
})
