// @vitest-environment node
import { createRequire } from 'node:module'
import { afterEach, expect, test } from 'vitest'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3')
const policy = require('../../electron/database/library-policy-repository.js')
const { createLibraryReview } = require('../../electron/ipc/library-review-handlers.js')
const { secureHandle, setLibraryReviewGate } = require('../../electron/utils/ipc-gate.js')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame.js')
const { registerTrustedWebContents, unregisterTrustedWebContents } = require('../../electron/utils/trusted-webcontents.js')

afterEach(() => setLibraryReviewGate(null))

test('an explicitly adult legacy row is never eligible for ordinary confirmation', () => {
  const { reviewRecord } = require('../../electron/ipc/library-review-handlers.js')
  const row = { id: 'private', jsonData: JSON.stringify({ resourceName: { value: 'PRIVATE_CANARY_7429' }, classification: 'adult' }) }
  expect(reviewRecord('games', row, []).classification).toBe('protected')
  expect(reviewRecord('games', row, []).title).toBeUndefined()
})

test('protected descendants take precedence over an explicitly trusted directory', () => {
  const { reviewRecord } = require('../../electron/ipc/library-review-handlers.js')
  const row = { id: 'private', jsonData: JSON.stringify({ resourcePath: { value: 'C:\\General\\Private\\file.txt' } }) }
  expect(reviewRecord('novel', row, [
    { path: 'C:/General', mode: 'general' }, { path: 'C:/General/Private', mode: 'protected' },
  ]).classification).toBe('protected')
})

function setup(oldRows: Record<string, unknown>[] = []) {
  const db = new Database(':memory:')
  db.pragma('user_version = 8')
  db.exec('CREATE TABLE website (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL, timestamp TEXT, version TEXT)')
  const insert = db.prepare('INSERT INTO website VALUES (?, ?, ?, ?)')
  oldRows.forEach((row, index) => insert.run(String(index), JSON.stringify(row), 'old', '1'))
  const event = { sender: { id: 50 } }
  let stopCount = 0
  const controller = () => {
    const review = createLibraryReview({
      openDatabase: () => ({ prepare: db.prepare.bind(db), pragma: db.pragma.bind(db), exec: db.exec.bind(db),
        transaction: db.transaction.bind(db), close: () => {} }),
      policy,
      onChanged: () => {},
      stopOrdinary: async () => { stopCount++ },
    })
    review.initialize()
    return review
  }
  return { db, event, controller, stopCount: () => stopCount }
}

test('old rows require an explicit review, while new empty libraries open normally', async () => {
  const empty = setup()
  const legacy = setup([{ resourceName: 'Example', resourcePath: 'https://example.test' }])
  try {
    expect(empty.controller().snapshot()).toMatchObject({ state: 'completed' })
    const review = legacy.controller()
    expect(review.locked()).toBe(true)
    expect(review.snapshot()).toMatchObject({ state: 'pending' })
    expect(await review.action(legacy.event, 'skipped')).toMatchObject({ state: 'skipped' })
    expect(review.locked()).toBe(false)
    expect(await review.action(legacy.event, 'schedule')).toMatchObject({ state: 'skipped', scheduled: true })
    expect(review.locked()).toBe(false)
    expect(legacy.controller().snapshot()).toMatchObject({ state: 'active', scheduled: false })
    expect(legacy.stopCount()).toBe(0)
  } finally {
    empty.db.close()
    legacy.db.close()
  }
})

test('only reviewed current versions can be confirmed, and a protected row prevents completion', async () => {
  const fixture = setup([
    { resourceName: 'Example', resourcePath: 'https://example.test', importBatchId: 'Earlier import' },
    { resourceName: 'PRIVATE_CANARY_7429', scope: 'private', resourcePath: 'https://example.test/secret' },
  ])
  try {
    const review = fixture.controller()
    await review.action(fixture.event, 'active')
    expect(fixture.stopCount()).toBe(1)
    const input = { type: 'website', id: '0', acknowledged: true }
    expect(review.confirm(fixture.event, input)).toMatchObject({ ok: false })
    expect(review.list(fixture.event, { group: 'batch', page: 1 })).toMatchObject({
      groups: expect.arrayContaining([{ label: 'Earlier import', count: 1 }]),
    })
    const display = { group: 'type', label: 'website', page: 1 }
    const page = review.list(fixture.event, display)
    expect(page.items).toMatchObject([{ id: '0', classification: 'general' }, { id: '1', classification: 'protected' }])
    expect(JSON.stringify(page)).not.toContain('PRIVATE_CANARY_7429')
    fixture.db.prepare('UPDATE website SET jsonData = ? WHERE id = ?')
      .run(JSON.stringify({ resourcePath: 'https://example.test/updated' }), '0')
    expect(review.confirm(fixture.event, input)).toMatchObject({ ok: false })
    review.list(fixture.event, display)
    expect(review.confirm(fixture.event, input)).toMatchObject({ ok: true })
    expect(review.confirm(fixture.event, { ...input, id: '1' })).toMatchObject({ ok: false })
    expect(await review.action(fixture.event, 'completed')).toEqual({ ok: false, code: 'UNCONFIRMED_RECORDS' })
    expect(review.snapshot()).toMatchObject({ state: 'active' })
  } finally {
    fixture.db.close()
  }
})

test('review listings paginate records', async () => {
  const fixture = setup(Array.from({ length: 27 }, () => ({ resourcePath: 'https://example.test' })))
  try {
    const review = fixture.controller()
    await review.action(fixture.event, 'active')
    const page = review.list(fixture.event, { group: 'type', label: 'website', page: 2 })
    expect(page.total).toBe(27)
    expect(page.items).toHaveLength(2)
  } finally {
    fixture.db.close()
  }
})

test('ordinary replies admitted before a context change are dropped', async () => {
  const sender = { id: 900, isDestroyed: () => false }
  configureSenderValidation({ isDev: true })
  registerTrustedWebContents(sender, 'main')
  try {
    let deliver!: (result: string) => void
    let handler!: (event: unknown) => Promise<{ ok: false }>
    const ipcMain = { handle: (_: string, callback: typeof handler) => { handler = callback } }
    const event = { sender, senderFrame: { parent: null, url: 'http://localhost:5173/' } }
    let locked = false
    setLibraryReviewGate(() => locked)
    secureHandle(ipcMain, 'ordinary-library', () => new Promise<string>(resolve => { deliver = resolve }))
    const response = handler(event)
    locked = true
    setLibraryReviewGate(() => locked)
    deliver('PRIVATE_CANARY_7429')
    expect(await response).toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
    expect(await handler(event)).toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
  } finally {
    unregisterTrustedWebContents(sender)
  }
})
