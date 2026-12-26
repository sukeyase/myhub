// @vitest-environment node
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { afterEach, expect, test, vi } from 'vitest'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')
const policy = require('../../electron/database/library-policy-repository')
const { createLibraryReview } = require('../../electron/ipc/library-review-handlers')
const canary = 'PRIVATE_CANARY_7429'
const event = { sender: { id: 1 } }
const input = { acknowledged: true, type: 'novel', id: '0' }
const cleanup: (() => void)[] = []
afterEach(() => { cleanup.splice(0).forEach(close => close()) })

async function setup(paths: string[], resolvePath = (value: string) => value) {
  const db = new Database(':memory:')
  cleanup.push(() => db.close())
  db.pragma('user_version = 8')
  db.exec('CREATE TABLE novel (id TEXT PRIMARY KEY, jsonData TEXT, timestamp TEXT, version TEXT)')
  const write = (id: number, resourcePath: string) => db.prepare('INSERT OR REPLACE INTO novel VALUES (?, ?, 1, 1)')
    .run(String(id), JSON.stringify({ resourcePath, batchId: canary, resourceName: canary }))
  paths.forEach((path, index) => write(index, path))
  const review = createLibraryReview({
    openDatabase: () => ({ prepare: db.prepare.bind(db), pragma: db.pragma.bind(db), exec: db.exec.bind(db),
      transaction: db.transaction.bind(db), close() {} }),
    policy, resolvePath, onChanged() {}, stopOrdinary() {},
  })
  review.initialize()
  await review.action(event, 'active')
  const list = (group: string, label?: string, page = 1) => review.list(event, { group, label, page })
  return { db, write, review, list }
}

test('protected aliases, ancestors and unresolved locations cannot publish directory or batch labels', async () => {
  const { db, list, review } = await setup([`C:/${canary}/alias`, `C:/${canary}/parent`, `D:/${canary}/offline`], path => {
    if (path.endsWith('offline')) throw new Error('offline')
    return path.endsWith('alias') ? 'C:/restricted/book' : path
  })
  policy.setSourceRule(db, 'C:/restricted', 'protected')
  policy.setSourceRule(db, `C:/${canary}/parent/sub`, 'protected')
  const before = db.prepare('SELECT total_changes() AS n').get().n
  for (const group of ['directory', 'batch']) expect(list(group).groups).toEqual([{ label: '未记录', count: 3 }])
  const detail = list('type', 'novel')
  expect(JSON.stringify(detail)).not.toContain(canary)
  expect(detail.items.map((item: any) => item.classification)).toEqual(['protected', 'protected', 'unknown'])
  expect(review.confirm(event, input).ok).toBe(false)
  expect(db.prepare('SELECT total_changes() AS n').get().n).toBe(before)
})

test('external row updates replace cached labels and invalidate earlier confirmations even after restoration', async () => {
  const { list, review, write } = await setup(['C:/first/file'])
  list('type', 'novel')
  expect(review.confirm(event, input).ok).toBe(true)
  write(0, 'C:/other/file')
  expect(list('directory').groups).toEqual([{ label: 'c:\\other', count: 1 }])
  write(0, 'C:/first/file')
  expect((await review.action(event, 'completed')).ok).toBe(false)
})

test('external rules and resolution changes revoke confirmations and cached group visibility', async () => {
  let target = 'C:/first/file'
  const { db, list, review } = await setup([target], () => target)
  list('type', 'novel')
  expect(review.confirm(event, input).ok).toBe(true)
  policy.setSourceRule(db, 'C:/hidden', 'protected')
  expect(list('type', 'novel').items[0].confirmed).toBe(false)
  expect(review.confirm(event, input).ok).toBe(true)
  target = 'C:/hidden/file'
  expect(JSON.stringify(list('batch'))).not.toContain(canary)
  expect(list('type', 'novel').items[0].confirmed).toBe(false)
  target = 'C:/first/file'
  expect((await review.action(event, 'completed')).ok).toBe(false)
})

test('confirmation belongs to the sender who saw this page', async () => {
  const { list, review } = await setup(['C:/first/file'])
  list('type', 'novel')
  expect(review.confirm({ sender: { id: 2 } }, input).ok).toBe(false)
})

test('group pagination avoids full resolution without protected rules and reuses a protected index', async () => {
  const resolve = vi.fn((path: string) => path)
  const { db, list } = await setup(Array.from({ length: 101 }, (_, i) => `C:/folder${i}/file`), resolve)
  expect(list('directory').total).toBe(101)
  expect(resolve).not.toHaveBeenCalled()
  policy.setSourceRule(db, 'C:/hidden', 'protected')
  expect(list('type').total).toBe(1)
  expect(resolve).not.toHaveBeenCalled()
  list('directory')
  expect(resolve).toHaveBeenCalledTimes(101)
  resolve.mockClear()
  expect(list('directory', undefined, 2).groups).toHaveLength(25)
  expect(resolve.mock.calls.length).toBeLessThanOrEqual(25)
})

test.each(['wal', 'delete'])('fresh connections observe same-length external updates in %s mode', async mode => {
  const root = mkdtempSync(join(tmpdir(), 'review-PRIVATE_CANARY_7429-'))
  const file = join(root, 'fixture.db')
  const db = new Database(file)
  const connections = new Set<typeof db>()
  const review = createLibraryReview({
    openDatabase: () => {
      const connection = new Database(file, { fileMustExist: true })
      connections.add(connection)
      return connection
    },
    policy, resolvePath: (path: string) => path, onChanged() {}, stopOrdinary() {},
  })
  try {
    db.pragma('user_version = 8')
    db.pragma('journal_mode = ' + mode)
    db.exec('CREATE TABLE novel (id TEXT PRIMARY KEY, jsonData TEXT, timestamp TEXT, version TEXT)')
    const write = (label: string) => db.prepare('INSERT OR REPLACE INTO novel VALUES (?, ?, 1, 1)')
      .run('0', JSON.stringify({ resourcePath: 'C:/book', batchId: label }))
    write('first')
    review.initialize()
    await review.action(event, 'active')
    const batches = () => review.list(event, { group: 'batch', page: 1 }).groups
    expect(batches()).toEqual([{ label: 'first', count: 1 }])
    review.list(event, { group: 'type', label: 'novel', page: 1 })
    expect(review.confirm(event, input).ok).toBe(true)
    write('other')
    expect(batches()).toEqual([{ label: 'other', count: 1 }])
    write('first')
    expect((await review.action(event, 'completed')).ok).toBe(false)
    review.initialize()
    expect([...connections].some(connection => connection.open)).toBe(false)
    review.list(event, { group: 'type', label: 'novel', page: 1 })
    expect(review.confirm(event, input).ok).toBe(true)
    expect((await review.action(event, mode === 'wal' ? 'skipped' : 'completed')).ok).toBe(true)
    expect([...connections].some(connection => connection.open)).toBe(false)
  } finally {
    for (const connection of connections) if (connection.open) connection.close()
    db.close()
    unlinkSync(file)
    rmdirSync(root)
  }
})

test('a newly built protected index revokes a prior type-page confirmation on loss of access', async () => {
  let offline = false
  const { db, list, review } = await setup(['C:/first/file'], path => {
    if (offline) throw new Error('offline')
    return path
  })
  policy.setSourceRule(db, 'C:/hidden', 'protected')
  list('type', 'novel')
  expect(review.confirm(event, input).ok).toBe(true)
  offline = true
  expect(list('batch').groups).toEqual([{ label: '未记录', count: 1 }])
  offline = false
  expect((await review.action(event, 'completed')).ok).toBe(false)
})
