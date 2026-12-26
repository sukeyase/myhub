'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { isPrivatePathAsync } = require('../private/ordinary-boundary')

const overlapsPrivate = file => isPrivatePathAsync(file, { includeAncestors: true })

const MANIFEST = '.grm-backup.json'
const FORMAT = 'grm-save-data-backup'
const DATABASE_FILES = new Set(['database.db', 'scraper-library.db'])

// Use SQLite's online backup API, not a byte copy of a live database/WAL pair.
async function backupDatabase(source, destination) {
  const Database = require('better-sqlite3')
  const database = new Database(source, { readonly: true, fileMustExist: true })
  try {
    await database.backup(destination)
  } finally {
    database.close()
  }
  const output = new Database(destination, { fileMustExist: true })
  try {
    output.pragma('journal_mode = DELETE')
    if (output.pragma('integrity_check', { simple: true }) !== 'ok') {
      throw new Error('数据库备份校验失败')
    }
  } finally {
    output.close()
  }
}

function createSaveDataBackup({ fsApi = fs.promises, pathApi = path, snapshotDatabase = backupDatabase } = {}) {
  const pending = new Map()

  async function perform(source, maxBackups) {
    if (await overlapsPrivate(source)) throw new Error('该位置无法访问')
    const parent = pathApi.dirname(source)
    const name = pathApi.basename(source)
    const prefix = name + '_'
    const entries = await fsApi.readdir(parent)
    const numbered = entries.map(entry => ({ entry, suffix: entry.startsWith(prefix) ? entry.slice(prefix.length) : '' }))
      .filter(({ suffix }) => /^[1-9]\d*$/.test(suffix) && Number.isSafeInteger(Number(suffix)))
    let number = Math.max(0, ...numbered.map(({ suffix }) => Number(suffix))) + 1
    let destination
    // Exclusive creation also handles a new sibling appearing after enumeration.
    while (true) {
      destination = pathApi.join(parent, prefix + number)
      if (await overlapsPrivate(destination)) throw new Error('该位置无法访问')
      try { await fsApi.mkdir(destination); break } catch (error) {
        if (error.code !== 'EEXIST') throw error
        number++
      }
    }

    let copiedFiles = 0
    let copiedFolders = 1
    try {
      async function copyDirectory(from, to, root = false) {
        const children = await fsApi.readdir(from)
        if (root && children.includes(MANIFEST)) throw new Error('存档目录包含备份标记，请选择原始存档目录')
        for (const child of children) {
          // Online snapshots include committed WAL contents; stale sidecars must not accompany them.
          if (root && [...DATABASE_FILES].some(db => children.includes(db) && ['-wal', '-shm', '-journal'].some(s => child === db + s))) continue
          const src = pathApi.join(from, child)
          const dst = pathApi.join(to, child)
          if (await overlapsPrivate(src) || await overlapsPrivate(dst)) throw new Error('该位置无法访问')
          const stat = await fsApi.lstat(src)
          if (stat.isSymbolicLink()) throw new Error('存档包含符号链接，备份已停止')
          if (stat.isDirectory()) {
            await fsApi.mkdir(dst)
            copiedFolders++
            await copyDirectory(src, dst)
          } else if (stat.isFile()) {
            if (root && DATABASE_FILES.has(child)) {
              for (const suffix of ['-wal', '-shm', '-journal']) {
                if (children.includes(child + suffix) && await overlapsPrivate(src + suffix)) {
                  throw new Error('该位置无法访问')
                }
              }
              await snapshotDatabase(src, dst)
            } else await fsApi.copyFile(src, dst)
            copiedFiles++
          } else {
            throw new Error('存档包含不支持的文件类型')
          }
        }
      }
      await copyDirectory(source, destination, true)
      // A backup becomes eligible for retention only after all its contents succeeded.
      await fsApi.writeFile(pathApi.join(destination, MANIFEST), JSON.stringify({
        format: FORMAT, version: 1, source, number,
      }), { flag: 'wx' })
    } catch (error) {
      await fsApi.rm(destination, { recursive: true, force: true })
      throw error
    }

    const owned = [{ entry: pathApi.basename(destination), number }]
    for (const { entry } of numbered) {
      const directory = pathApi.join(parent, entry)
      try {
        if (await overlapsPrivate(directory)) continue
        const stat = await fsApi.lstat(directory)
        if (!stat.isDirectory() || stat.isSymbolicLink()) continue
        const marker = pathApi.join(directory, MANIFEST)
        if (await overlapsPrivate(marker)) continue
        const markerStat = await fsApi.lstat(marker)
        if (!markerStat.isFile() || markerStat.isSymbolicLink()) continue
        const manifest = JSON.parse(await fsApi.readFile(marker, 'utf8'))
        if (manifest.format === FORMAT && manifest.version === 1 && manifest.source === source
          && entry === prefix + manifest.number && Number.isSafeInteger(manifest.number) && manifest.number > 0) {
          owned.push({ entry, number: manifest.number })
        }
      } catch (_) { /* Unmarked, incomplete and legacy folders are never ours to prune. */ }
    }
    const warnings = []
    for (const old of owned.sort((a, b) => b.number - a.number).slice(maxBackups)) {
      const oldDirectory = pathApi.join(parent, old.entry)
      if (await overlapsPrivate(oldDirectory)) continue
      try { await fsApi.rm(oldDirectory, { recursive: true, force: true }) }
      catch (_) { warnings.push('部分旧备份未能清理') }
    }
    return { success: true, backupPath: destination, backupNumber: number, copiedFiles, copiedFolders,
      ...(warnings.length ? { warnings } : {}) }
  }

  async function backupSaveDataDirectory(saveDataDir, maxBackups) {
    try {
      if (!Number.isSafeInteger(maxBackups) || maxBackups < 1) throw new Error('备份保留数量必须为正整数')
      if (await overlapsPrivate(saveDataDir)) throw new Error('该位置无法访问')
      const source = await fsApi.realpath(saveDataDir)
      if (await overlapsPrivate(source)) throw new Error('该位置无法访问')
      if (!(await fsApi.lstat(source)).isDirectory()) throw new Error('存档目录不存在')
      // Multiple windows/timers share one queue per source; no overlapping snapshot/pruning.
      const previous = pending.get(source) || Promise.resolve()
      const operation = previous.catch(() => {}).then(() => perform(source, maxBackups))
      pending.set(source, operation)
      try { return await operation } finally { if (pending.get(source) === operation) pending.delete(source) }
    } catch (error) {
      return { success: false, error: error.message }
    }
  }
  return backupSaveDataDirectory
}

module.exports = { createSaveDataBackup, backupSaveDataDirectory: createSaveDataBackup(), backupDatabase, MANIFEST, FORMAT }
