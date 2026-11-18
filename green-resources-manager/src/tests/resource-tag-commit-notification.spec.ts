import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Database from 'better-sqlite3'
import * as path from 'node:path'
import { createTempDir, type TempDir } from './helpers/temp-dir'

const sqlite = require('../../electron/database/sqlite')
const { createCategoriesChangedBroadcaster } = require('../../electron/ipc/category-change-events')

let temp: TempDir | undefined
let dbPath: string | undefined

function openTestDb(): Database.Database {
  if (!dbPath) throw new Error('test database path is not initialized')
  return new Database(dbPath)
}

function readWithIndependentConnection<T>(read: (db: Database.Database) => T): T {
  const db = openTestDb()
  try {
    return read(db)
  } finally {
    db.close()
  }
}

function createCommitObserver<T>(read: (db: Database.Database) => T) {
  const send = vi.fn()
  const broadcast = createCategoriesChangedBroadcaster(() => [
    { isDestroyed: () => false, webContents: { send } },
  ])
  const snapshots: T[] = []
  const onCommit = vi.fn(() => {
    snapshots.push(readWithIndependentConnection(read))
    broadcast('tags')
  })
  return { onCommit, snapshots, send }
}

function expectOneGlobalTagsNotification(send: ReturnType<typeof vi.fn>) {
  expect(send).toHaveBeenCalledTimes(1)
  const [channel, payload] = send.mock.calls[0]
  expect(channel).toBe('categories-changed')
  expect(payload).toStrictEqual({ changeType: 'tags' })
}

beforeEach(async () => {
  const owned = createTempDir()
  temp = owned
  const ownedDbPath = path.join(owned.path, 'resource-tags.db')
  dbPath = ownedDbPath

  try {
    sqlite.__setTestDbPath(ownedDbPath)
    const initialized = await sqlite.initializeDatabase({
      dbFactory: () => new Database(ownedDbPath),
      backupDir: owned.mkdir('backups'),
    })
    expect(initialized.ok).toBe(true)
    expect(initialized.toVersion).toBe(8)

    const db = openTestDb()
    try {
      expect(db.prepare("SELECT value FROM search_index_state WHERE key = 'tag_index_revision'").get())
        .toStrictEqual({ value: '1' })
    } finally {
      db.close()
    }
  } catch (error) {
    sqlite.__resetTestDbPath()
    dbPath = undefined
    temp = undefined
    owned.cleanup()
    throw error
  }
})

afterEach(() => {
  const owned = temp
  temp = undefined
  dbPath = undefined
  try {
    sqlite.__resetTestDbPath()
  } finally {
    owned?.cleanup()
  }
})

describe('resource Tag invalidation follows committed SQLite writes', () => {
  it('notifies once after a single resource and its Tag index are visible to another connection', async () => {
    const observer = createCommitObserver((db) => {
      const row = db.prepare('SELECT jsonData FROM games WHERE id = ?').get('single-save') as { jsonData: string } | undefined
      const tags = db.prepare(
        'SELECT tagCanonical FROM resource_tags WHERE entityKind = ? AND resourceType = ? AND resourceId = ? ORDER BY tagCanonical',
      ).all('resource', 'games', 'single-save') as Array<{ tagCanonical: string }>
      return { resource: row ? JSON.parse(row.jsonData) : null, tags }
    })

    const result = await sqlite.saveResourceToTable(
      'game',
      { id: 'single-save', resourceType: 'game', name: 'One', tags: ['RPG'] },
      observer.onCommit,
    )

    expect(result).toStrictEqual({ ok: true })
    expect(observer.onCommit).toHaveBeenCalledTimes(1)
    expect(observer.snapshots).toStrictEqual([{
      resource: { id: 'single-save', resourceType: 'game', name: 'One', tags: ['RPG'], isFavorite: false },
      tags: [{ tagCanonical: 'rpg' }],
    }])
    expectOneGlobalTagsNotification(observer.send)
  })

  it('notifies once after the full page batch commits', async () => {
    const observer = createCommitObserver((db) => ({
      resources: db.prepare('SELECT id FROM games ORDER BY id').all(),
      page: db.prepare('SELECT resourceId FROM games_page ORDER BY resourceId').all(),
      tags: db.prepare(
        'SELECT resourceId, tagCanonical FROM resource_tags WHERE entityKind = ? ORDER BY resourceId, tagCanonical',
      ).all('resource'),
    }))

    const result = await sqlite.savePageResources('games', [
      { id: 'batch-a', resourceType: 'game', name: 'A', tags: ['RPG'] },
      { id: 'batch-b', resourceType: 'game', name: 'B', tags: ['Puzzle', 'Indie'] },
    ], observer.onCommit)

    expect(result).toStrictEqual({ ok: true })
    expect(observer.onCommit).toHaveBeenCalledTimes(1)
    expect(observer.snapshots).toStrictEqual([{
      resources: [{ id: 'batch-a' }, { id: 'batch-b' }],
      page: [{ resourceId: 'batch-a' }, { resourceId: 'batch-b' }],
      tags: [
        { resourceId: 'batch-a', tagCanonical: 'rpg' },
        { resourceId: 'batch-b', tagCanonical: 'indie' },
        { resourceId: 'batch-b', tagCanonical: 'puzzle' },
      ],
    }])
    expectOneGlobalTagsNotification(observer.send)
  })

  it('notifies after an empty page clear has committed', async () => {
    await sqlite.savePageResources('games', [
      { id: 'clear-page-resource', resourceType: 'game', name: 'Keep record', tags: ['Keep'] },
    ])
    const observer = createCommitObserver((db) => ({
      pageRows: db.prepare('SELECT resourceId FROM games_page ORDER BY resourceId').all(),
      resourceCount: (db.prepare('SELECT COUNT(*) AS count FROM games').get() as { count: number }).count,
    }))

    const result = await sqlite.savePageResources('games', [], observer.onCommit)

    expect(result).toStrictEqual({ ok: true })
    expect(observer.onCommit).toHaveBeenCalledTimes(1)
    expect(observer.snapshots).toStrictEqual([{ pageRows: [], resourceCount: 1 }])
    expectOneGlobalTagsNotification(observer.send)
  })

  it('notifies once after an all-invalid page batch commits its clear and preserves the legacy non-ok result', async () => {
    await sqlite.savePageResources('games', [
      { id: 'invalid-page-existing', resourceType: 'game', name: 'Existing', tags: ['Existing'] },
    ])
    const observer = createCommitObserver((db) => ({
      pageRows: db.prepare('SELECT resourceId FROM games_page ORDER BY resourceId').all(),
      resourceStillExists: Boolean(db.prepare('SELECT id FROM games WHERE id = ?').get('invalid-page-existing')),
    }))

    const result = await sqlite.savePageResources('games', [
      { id: 'skip-this-resource', resourceType: 'not-a-resource-table', name: 'Skipped' },
    ], observer.onCommit)

    expect(result).toStrictEqual({
      ok: false,
      message: '所有资源均被跳过，未写入任何数据（请检查资源 id、resourceType 及表结构）',
    })
    expect(observer.onCommit).toHaveBeenCalledTimes(1)
    expect(observer.snapshots).toStrictEqual([{ pageRows: [], resourceStillExists: true }])
    expectOneGlobalTagsNotification(observer.send)
  })

  it('does not notify when a real Tag-index trigger rolls a resource transaction back', async () => {
    const setupDb = openTestDb()
    try {
      setupDb.exec(
        "CREATE TRIGGER reject_resource_tag BEFORE INSERT ON resource_tags BEGIN SELECT RAISE(ABORT, 'controlled Tag failure'); END",
      )
    } finally {
      setupDb.close()
    }
    const onCommit = vi.fn()

    const result = await sqlite.saveResourceToTable(
      'game',
      { id: 'rolled-back-resource', resourceType: 'game', name: 'Rollback', tags: ['Rejected'] },
      onCommit,
    )

    expect(result.ok).toBe(false)
    expect(onCommit).not.toHaveBeenCalled()
    expect(readWithIndependentConnection((db) => db.prepare('SELECT id FROM games WHERE id = ?').get('rolled-back-resource')))
      .toBeUndefined()
    expect(readWithIndependentConnection((db) => db.prepare(
      'SELECT resourceId FROM resource_tags WHERE resourceId = ?',
    ).all('rolled-back-resource'))).toEqual([])
  })

  it('does not notify or delete data when the stored canonical identity conflicts with its table', async () => {
    await sqlite.saveResourceToTable('game', {
      id: 'identity-mismatch',
      resourceType: 'game',
      name: 'Keep',
      tags: ['Keep'],
    })
    const setupDb = openTestDb()
    try {
      setupDb.prepare('UPDATE games SET jsonData = ? WHERE id = ?').run(
        JSON.stringify({ id: 'identity-mismatch', resourceType: 'audio', name: 'Keep', tags: ['Keep'] }),
        'identity-mismatch',
      )
    } finally {
      setupDb.close()
    }
    const onCommit = vi.fn()

    const result = await sqlite.deleteResourceFromTable('game', 'identity-mismatch', onCommit)

    expect(result).toStrictEqual({
      ok: false,
      code: 'RESOURCE_TYPE_MISMATCH',
      message: '删除失败，请稍后重试',
    })
    expect(onCommit).not.toHaveBeenCalled()
    expect(readWithIndependentConnection((db) => db.prepare('SELECT id FROM games WHERE id = ?').get('identity-mismatch')))
      .toStrictEqual({ id: 'identity-mismatch' })
    expect(readWithIndependentConnection((db) => db.prepare(
      'SELECT tagCanonical FROM resource_tags WHERE entityKind = ? AND resourceId = ? ORDER BY tagCanonical',
    ).all('resource', 'identity-mismatch'))).toStrictEqual([{ tagCanonical: 'keep' }])
  })

  it('notifies once after a valid deletion commits the resource, page index, and Tag index removal', async () => {
    await sqlite.savePageResources('games', [
      { id: 'delete-committed', resourceType: 'game', name: 'Delete', tags: ['Remove'] },
    ])
    const observer = createCommitObserver((db) => ({
      resource: db.prepare('SELECT id FROM games WHERE id = ?').get('delete-committed') ?? null,
      pageRows: db.prepare('SELECT resourceId FROM games_page WHERE resourceId = ?').all('delete-committed'),
      tags: db.prepare('SELECT tagCanonical FROM resource_tags WHERE entityKind = ? AND resourceId = ?')
        .all('resource', 'delete-committed'),
    }))

    const result = await sqlite.deleteResourceFromTable('game', 'delete-committed', observer.onCommit)

    expect(result).toStrictEqual({ ok: true })
    expect(observer.onCommit).toHaveBeenCalledTimes(1)
    expect(observer.snapshots).toStrictEqual([{ resource: null, pageRows: [], tags: [] }])
    expectOneGlobalTagsNotification(observer.send)
  })

  it('does not notify on rejected resource, page, or delete inputs', async () => {
    const onCommit = vi.fn()

    const badResource = await sqlite.saveResourceToTable('game', { id: '', resourceType: 'game' }, onCommit)
    const badPage = await sqlite.savePageResources('invalid page id', [], onCommit)
    const missingResources = await sqlite.savePageResources('games', null, onCommit)
    const badDeleteType = await sqlite.deleteResourceFromTable('unknown-type', 'missing', onCommit)
    const missingDelete = await sqlite.deleteResourceFromTable('game', 'missing-resource', onCommit)

    expect(badResource).toStrictEqual({ ok: false, code: 'INVALID_INPUT', message: '资源缺少 id 字段' })
    expect(badPage).toStrictEqual({ ok: false, code: 'INVALID_INPUT', message: '页面 ID 不合法' })
    expect(missingResources).toStrictEqual({ ok: false, message: '未收到任何资源数据' })
    expect(badDeleteType).toStrictEqual({ ok: false, code: 'INVALID_RESOURCE_TYPE', message: '无效的资源类型' })
    expect(missingDelete).toStrictEqual({ ok: false, code: 'RESOURCE_NOT_FOUND', message: '删除失败，请稍后重试' })
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('keeps settings and user saves outside global Tag invalidation', async () => {
    const onCommit = vi.fn()

    const settings = await sqlite.saveResourceToTable('settings', { id: 'main', jsonData: '{}' }, onCommit)
    const user = await sqlite.saveResourceToTable('user', { id: 'main', jsonData: '{}' }, onCommit)

    expect(settings).toStrictEqual({ ok: true })
    expect(user).toStrictEqual({ ok: true })
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('isolates callback exceptions and preserves success and committed all-invalid responses', async () => {
    const onCommit = vi.fn(() => { throw new Error('observer failure') })

    const saved = await sqlite.saveResourceToTable('game', {
      id: 'throwing-observer-save',
      resourceType: 'game',
      name: 'Saved',
      tags: ['Saved'],
    }, onCommit)
    const skipped = await sqlite.savePageResources('games', [
      { id: 'throwing-observer-skip', resourceType: 'not-a-resource-table', name: 'Skipped' },
    ], onCommit)
    const deleted = await sqlite.deleteResourceFromTable('game', 'throwing-observer-save', onCommit)

    expect(saved).toStrictEqual({ ok: true })
    expect(skipped).toStrictEqual({
      ok: false,
      message: '所有资源均被跳过，未写入任何数据（请检查资源 id、resourceType 及表结构）',
    })
    expect(deleted).toStrictEqual({ ok: true })
    expect(onCommit).toHaveBeenCalledTimes(3)
  })

  it('keeps committed results successful when the shared broadcaster encounters send or enumeration errors', async () => {
    const throwingSend = vi.fn(() => { throw new Error('window send failed') })
    const laterSend = vi.fn()
    const sendFailureBroadcaster = createCategoriesChangedBroadcaster(() => [
      { isDestroyed: () => false, webContents: { send: throwingSend } },
      { isDestroyed: () => false, webContents: { send: laterSend } },
    ])
    const saveResult = await sqlite.saveResourceToTable('game', {
      id: 'send-error-write',
      resourceType: 'game',
      name: 'Send failure',
      tags: ['Send'],
    }, () => sendFailureBroadcaster('tags'))

    const enumerationFailureBroadcaster = createCategoriesChangedBroadcaster(() => {
      throw new Error('window enumeration failed')
    })
    const pageResult = await sqlite.savePageResources('games', [
      { id: 'enumeration-error-write', resourceType: 'game', name: 'Enumeration failure', tags: ['Enumerate'] },
    ], () => enumerationFailureBroadcaster('tags'))

    expect(saveResult).toStrictEqual({ ok: true })
    expect(throwingSend).toHaveBeenCalledTimes(1)
    expect(laterSend).toHaveBeenCalledTimes(1)
    const [channel, payload] = laterSend.mock.calls[0]
    expect(channel).toBe('categories-changed')
    expect(payload).toStrictEqual({ changeType: 'tags' })
    expect(pageResult).toStrictEqual({ ok: true })
  })

  it('preserves existing responses when the callback is omitted or is not a function', async () => {
    const saved = await sqlite.saveResourceToTable('game', {
      id: 'no-callback-save',
      resourceType: 'game',
      name: 'No callback',
    })
    const savedWithNonFunction = await sqlite.saveResourceToTable('game', {
      id: 'non-function-callback-save',
      resourceType: 'game',
      name: 'Non-function callback',
    }, 'not a callback')
    const emptyPage = await sqlite.savePageResources('games', [])

    expect(saved).toStrictEqual({ ok: true })
    expect(savedWithNonFunction).toStrictEqual({ ok: true })
    expect(emptyPage).toStrictEqual({ ok: true })
  })
})
