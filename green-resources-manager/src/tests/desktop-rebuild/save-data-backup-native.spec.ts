// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')
const { createSaveDataBackup, MANIFEST, FORMAT } = require('../../../electron/services/save-data-backup.js')
let root: string
let source: string
const connections: any[] = []
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), 'grm-native-backup-test-'))
  source = path.join(root, 'SaveData')
  await fs.mkdir(source)
})
afterEach(async () => {
  for (const db of connections.splice(0)) if (db.open) db.close()
  await fs.rm(root, { recursive: true, force: true })
})
function open(file: string, options = {}) {
  const db = new Database(file, options)
  connections.push(db)
  return db
}

describe('SaveData online backup with real SQLite', () => {
  it('backs up committed WAL data from both live databases and preserves portable resource identity', async () => {
    const resource = { resourcePath: 'E:\\games\\example.exe', storageBinding: { stableId: 'volume-fixture', relativePath: 'games\\example.exe' } }
    const writers = []
    for (const name of ['database.db', 'scraper-library.db']) {
      const db = open(path.join(source, name))
      db.pragma('journal_mode = WAL')
      db.pragma('wal_autocheckpoint = 0')
      db.exec('CREATE TABLE fixtures (id INTEGER PRIMARY KEY, payload TEXT NOT NULL)')
      db.prepare('INSERT INTO fixtures(payload) VALUES (?)').run(JSON.stringify(resource))
      db.prepare('INSERT INTO fixtures(payload) VALUES (?)').run('committed-in-wal')
      expect((await fs.stat(path.join(source, name + '-wal'))).size).toBeGreaterThan(0)
      writers.push(db)
    }
    await fs.mkdir(path.join(source, 'covers'))
    await fs.writeFile(path.join(source, 'covers', 'fixture.txt'), 'preserved asset')
    const result = await createSaveDataBackup()(source, 2)
    expect(result).toMatchObject({ success: true, copiedFiles: 3 })
    for (const name of ['database.db', 'scraper-library.db']) {
      const snapshot = open(path.join(result.backupPath, name), { readonly: true, fileMustExist: true })
      expect(snapshot.pragma('integrity_check', { simple: true })).toBe('ok')
      expect(snapshot.prepare('SELECT count(*) AS count FROM fixtures').get().count).toBe(2)
      expect(JSON.parse(snapshot.prepare('SELECT payload FROM fixtures WHERE id=1').get().payload)).toEqual(resource)
      expect(snapshot.prepare('SELECT payload FROM fixtures WHERE id=2').get().payload).toBe('committed-in-wal')
      expect((await fs.readdir(result.backupPath)).filter((entry: string) => entry.startsWith(name + '-'))).toEqual([])
    }
    expect(await fs.readFile(path.join(result.backupPath, 'covers', 'fixture.txt'), 'utf8')).toBe('preserved asset')
    // Backup connections close without closing or disrupting the live writers.
    for (const db of writers) {
      db.prepare('INSERT INTO fixtures(payload) VALUES (?)').run('after-backup')
      expect(db.prepare('SELECT count(*) AS count FROM fixtures').get().count).toBe(3)
    }
  })

  it('rejects a malformed source database without pruning an existing complete backup', async () => {
    await fs.writeFile(path.join(source, 'database.db'), 'not a SQLite database')
    const previous = path.join(root, 'SaveData_1')
    await fs.mkdir(previous)
    await fs.writeFile(path.join(previous, 'keep.txt'), 'previous backup')
    await fs.writeFile(path.join(previous, MANIFEST), JSON.stringify({ format: FORMAT, version: 1, source, number: 1 }))
    const result = await createSaveDataBackup()(source, 1)
    expect(result.success).toBe(false)
    expect(await fs.readFile(path.join(previous, 'keep.txt'), 'utf8')).toBe('previous backup')
    expect(await fs.readdir(root)).toEqual(['SaveData', 'SaveData_1'])
  })
})
