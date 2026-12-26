// @vitest-environment node
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmdirSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')
const policy = require('../../electron/database/library-policy-repository')
const { createLibraryReview } = require('../../electron/ipc/library-review-handlers')

function fixture() {
  const db = new Database(':memory:')
  db.pragma('user_version = 8')
  db.exec('CREATE TABLE website (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)')
  db.prepare('INSERT INTO website VALUES (?, ?, ?, ?)').run(
    'fixture', JSON.stringify({ resourceName: 'PRIVATE_CANARY_7429' }), 'old', '1')
  const openDatabase = () => ({
    prepare: db.prepare.bind(db), pragma: db.pragma.bind(db), exec: db.exec.bind(db),
    transaction: db.transaction.bind(db), close: () => {},
  })
  const reviewer = () => createLibraryReview({ openDatabase, policy, stopOrdinary() {}, onChanged() {} })
  return { db, reviewer }
}

test('a pending transfer blocks startup before creating or changing review state', () => {
  const { db, reviewer } = fixture()
  try {
    db.exec('CREATE TABLE ordinary_transfer_lock (singleton INTEGER PRIMARY KEY, operation TEXT, active INTEGER)')
    db.prepare('INSERT INTO ordinary_transfer_lock VALUES (1, ?, 0)').run('fixture-operation')
    const review = reviewer()
    expect(() => review.initialize()).toThrow('TRANSFER_PAUSED')
    expect(review.locked()).toBe(true)
    expect(db.prepare('SELECT operation, active FROM ordinary_transfer_lock').get())
      .toEqual({ operation: 'fixture-operation', active: 0 })
    expect(db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'library_policy'").get()).toBeUndefined()
  } finally {
    db.close()
  }
})

test.skipIf(process.platform !== 'win32')('the production Windows launcher rejects a synthetic locked v8 database before Main', () => {
  const root = mkdtempSync(join(tmpdir(), 'myhub-s03-guard-PRIVATE_CANARY_7429-'))
  const directory = join(root, 'SaveData')
  mkdirSync(directory)
  const filename = join(directory, 'database.db')
  const entryPath = require.resolve('../../electron/services/database-restore-windows-entry')
  const seed = new Database(filename)
  try {
    seed.pragma('user_version = 8')
    seed.exec('CREATE TABLE ordinary_transfer_lock (singleton INTEGER PRIMARY KEY, operation TEXT, active INTEGER)')
    seed.prepare('INSERT INTO ordinary_transfer_lock VALUES (1, ?, 0)').run('fixture-operation')
  } finally {
    seed.close()
  }
  try {
    const output = execFileSync(process.execPath, ['-e', `
      const { EventEmitter } = require('node:events')
      const entry = require(process.argv[1])
      const app = Object.assign(new EventEmitter(), {
        requestSingleInstanceLock: () => true,
        hasSingleInstanceLock: () => true,
      })
      const start = entry.startWindowsProfile(app, { ok: true, mode: 'normal' }, {
        loadMain() { throw new Error('Main loaded despite a pending transfer') },
      })
      start.then(() => {
        process.exitCode = 1
      }, error => {
        if (error.code === 'TRANSFER_PAUSED') {
          console.log(error.code)
          return
        }
        console.error(error.code || error.message)
        process.exitCode = 1
      })
    `, entryPath], {
      encoding: 'utf8',
      cwd: root,
      env: { ...process.env, VITEST: 'false', NODE_ENV: 'production', GRM_TEMP_DATA_ROOT: root },
    })
    expect(output.trim()).toBe('TRANSFER_PAUSED')
    const persisted = new Database(filename, { readonly: true, fileMustExist: true })
    try {
      expect(persisted.prepare('SELECT operation, active FROM ordinary_transfer_lock').get())
        .toEqual({ operation: 'fixture-operation', active: 0 })
      expect(persisted.pragma('user_version', { simple: true })).toBe(8)
      expect(persisted.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'library_policy'").get()).toBeUndefined()
    } finally {
      persisted.close()
    }
  } finally {
    unlinkSync(filename)
    rmdirSync(directory)
    rmdirSync(root)
  }
})

test.each(['completed', 'skipped'])('restore of a %s v8 snapshot locks display before writing, then survives restart', async historicalState => {
  const { db, reviewer } = fixture()
  try {
    const before = policy.setReviewState(db, historicalState)
    const review = reviewer()
    review.initialize({ restored: true })
    expect(review.snapshot()).toEqual({ ok: true, state: 'active', scheduled: false })
    expect(review.locked()).toBe(true)
    expect(policy.getLibraryPolicy(db)).toEqual(before)
    expect(await review.action({}, 'skipped')).toMatchObject({ ok: false, code: 'RESTORE_REVIEW_PENDING' })
    expect(await review.action({}, 'completed')).toMatchObject({ ok: false, code: 'RESTORE_REVIEW_PENDING' })

    review.persistRestoredReview()
    expect(policy.getLibraryPolicy(db)).toEqual({ ...before, reviewState: 'active' })
    const afterRestart = reviewer()
    afterRestart.initialize()
    expect(afterRestart.snapshot()).toEqual({ ok: true, state: 'active', scheduled: false })
    expect(db.pragma('user_version', { simple: true })).toBe(8)
    expect(await afterRestart.action({}, 'skipped')).toMatchObject({ ok: true, state: 'skipped' })
    const ordinaryBoot = reviewer()
    ordinaryBoot.initialize()
    expect(ordinaryBoot.snapshot()).toMatchObject({ state: 'skipped', libraryId: before.libraryId })
  } finally {
    db.close()
  }
})
