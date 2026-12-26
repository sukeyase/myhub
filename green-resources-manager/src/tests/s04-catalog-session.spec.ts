/** @vitest-environment node */
import { createRequire } from 'node:module'
import { expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const Database = require('better-sqlite3-multiple-ciphers')
const { MIGRATIONS } = require('../../electron/database/migrations')
const { ensureLibraryPolicySchema, setReviewState } = require('../../electron/database/library-policy-repository')
const { PRIVATE_RESOURCES_SCHEMA } = require('../../electron/private/private-import')
const { createCatalogSessionController } = require('../../electron/services/catalog-session')
const PRIVATE_NAME = 'PRIVATE_CANARY_7429'

function fixture(scope: 'private' | 'public') {
  const db = new Database(':memory:')
  const isPrivate = scope === 'private'
  let libraryId
  if (isPrivate) {
    libraryId = 'private-fixture'
    db.pragma('user_version = 1')
    db.exec('CREATE TABLE private_library (singleton INTEGER PRIMARY KEY, library_id TEXT NOT NULL)')
    db.prepare('INSERT INTO private_library VALUES (1, ?)').run(libraryId)
    db.exec(PRIVATE_RESOURCES_SCHEMA)
    db.prepare('INSERT INTO private_resources VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run('same', libraryId, '', 'test-no-path', PRIVATE_NAME, 'novel', 'adult', 'managed', 'object-fixture', 1, '{}')
  } else {
    for (const migration of MIGRATIONS) {
      db.transaction(() => {
        migration.up(db)
        db.pragma('user_version = ' + migration.version)
      })()
    }
    libraryId = ensureLibraryPolicySchema(db).libraryId
    setReviewState(db, 'completed')
    db.prepare("INSERT INTO novel (id,jsonData,timestamp,version) VALUES ('same', ?, '2026-01-01', 'test')")
      .run(JSON.stringify({ name: 'Ordinary example' }))
  }
  const frame = {}
  let current = true
  let finishCheck: (() => void) | undefined
  const checkManagedSource = vi.fn(async (_source: object, checkpoint: () => void) => {
    await new Promise<void>(resolve => { finishCheck = resolve })
    checkpoint()
    return 'available'
  })
  const chooseDirectory = vi.fn(async () => null)
  const onTagsCommitted = vi.fn()
  const withDatabase = (callback: Function) => callback(db)
  const assertCurrent = () => { if (!current) throw Error(PRIVATE_NAME) }
  const catalog = createCatalogSessionController({
    resolve: (owner: object) => owner === frame ? {
      withDatabase, assertCurrent,
      monitor: { chooseDirectory, checkManagedSource },
      scope,
      libraryId,
    } : null,
    onTagsCommitted,
  })
  return {
    catalog, frame, libraryId, checkManagedSource, chooseDirectory, onTagsCommitted,
    ref: { libraryId, resourceType: 'novel', resourceId: 'same' },
    finishCheck: () => finishCheck?.(),
    pauseTransfer: () => db.exec("CREATE TABLE private_transfer_journal (phase); INSERT INTO private_transfer_journal VALUES ('prepared')"),
    invalidate: () => { current = false },
    close() {
      catalog.dispose()
      db.close()
    },
  }
}

it('queries real separate databases, binds the sender and rejects stale or cross-library requests', async () => {
  const ordinary = fixture('public')
  const privateLibrary = fixture('private')
  try {
    const start = (item: ReturnType<typeof fixture>) => item.catalog.request(item.frame, { action: 'session' })
    const a = await start(ordinary)
    const b = await start(privateLibrary)
    expect(a).toMatchObject({ ok: true, scope: 'public', libraryId: ordinary.libraryId })
    expect(b).toMatchObject({ ok: true, scope: 'private', libraryId: privateLibrary.libraryId })
    const input = (session: typeof a, action: string) => ({ action, sessionId: session.sessionId, libraryId: session.libraryId })
    const request = (item: typeof ordinary, payload: object) => item.catalog.request(item.frame, payload)
    const result = await request(ordinary, input(a, 'query'))
    expect(result).toMatchObject({ ok: true, items: [{ ref: ordinary.ref, name: 'Ordinary example' }], total: 1 })
    expect(JSON.stringify(result)).not.toContain(PRIVATE_NAME)
    expect(await request(privateLibrary, input(b, 'query')))
      .toMatchObject({ ok: true, items: [{ ref: privateLibrary.ref, name: PRIVATE_NAME }], total: 1 })
    expect(await request(ordinary, input(b, 'query'))).toMatchObject({ code: 'CATALOG_SESSION_ENDED' })
    expect(await ordinary.catalog.request({}, input(a, 'query'))).toMatchObject({ code: 'CATALOG_SESSION_ENDED' })

    const tags = { action: 'batchTags', addTags: ['read'] }
    expect(await request(ordinary, { ...input(a, 'batchTags'), ...tags, refs: [ordinary.ref] }))
      .toMatchObject({ ok: true, changed: 1 })
    expect(ordinary.onTagsCommitted).toHaveBeenCalledOnce()
    expect(await request(privateLibrary, { ...input(b, 'batchTags'), ...tags, refs: [privateLibrary.ref] }))
      .toMatchObject({ ok: true, changed: 1 })
    expect(privateLibrary.onTagsCommitted).not.toHaveBeenCalled()

    const replacement = await start(ordinary)
    expect(replacement.sessionId).not.toBe(a.sessionId)
    expect(await request(ordinary, input(a, 'status'))).toMatchObject({ code: 'CATALOG_SESSION_ENDED' })
    ordinary.invalidate()
    expect(await request(ordinary, input(replacement, 'query'))).toMatchObject({ code: 'CATALOG_SESSION_ENDED' })
  } finally {
    privateLibrary.close()
    ordinary.close()
  }
})

it('cancels managed health across concurrent requests and rejects results delivered after revocation', async () => {
  const item = fixture('private')
  try {
    const session = await item.catalog.request(item.frame, { action: 'session' })
    const request = (action: string, extra = {}) => item.catalog.request(item.frame, {
      action, sessionId: session.sessionId, libraryId: session.libraryId, ...extra,
    })
    expect(await request('monitorStart', { path: PRIVATE_NAME })).toMatchObject({ ok: false })
    expect(item.chooseDirectory).not.toHaveBeenCalled()
    expect(await request('health')).toMatchObject({ ok: false })
    const first = request('health', { refs: [item.ref] })
    expect(item.checkManagedSource).toHaveBeenCalledOnce()
    expect(await request('cancelScan')).toMatchObject({ ok: true, status: 'cancelled' })
    item.finishCheck()
    expect(await first).toMatchObject({ ok: true, status: 'cancelled' })

    const late = request('health', { refs: [item.ref] })
    expect(item.checkManagedSource).toHaveBeenCalledTimes(2)
    item.catalog.dispose()
    item.finishCheck()
    expect(await late).toEqual({ ok: false, code: 'CATALOG_SESSION_ENDED' })
  } finally {
    item.close()
  }
})

it('records explicit private progress, keeps incognito from changing it, and rejects ordinary writes', async () => {
  const ordinary = fixture('public')
  const item = fixture('private')
  try {
    const makeRequest = async (target: ReturnType<typeof fixture>) => {
      const session = await target.catalog.request(target.frame, { action: 'session' })
      return (action: string, payload = {}) => target.catalog.request(target.frame, {
        sessionId: session.sessionId, libraryId: session.libraryId, action, ...payload,
      })
    }
    const ordinaryRequest = await makeRequest(ordinary)
    const privateRequest = await makeRequest(item)
    const progress = { ref: item.ref, position: 25, duration: 100 }
    expect(await ordinaryRequest('recordProgress', { ...progress, ref: ordinary.ref })).toMatchObject({ ok: false })
    expect(await privateRequest('recordProgress', { ref: item.ref, position: 25 })).toMatchObject({ ok: false })
    expect(await privateRequest('recordProgress', { ...progress, position: '25' })).toMatchObject({ ok: false })
    expect(await privateRequest('recordProgress', { ...progress, position: 101 })).toMatchObject({ ok: false })
    expect(await privateRequest('recordProgress', { ...progress, ref: ordinary.ref })).toMatchObject({ ok: false })
    expect(await privateRequest('recordProgress', progress)).toMatchObject({ ok: true, recorded: true })
    expect(await privateRequest('incognito', { enabled: true })).toMatchObject({ ok: true, enabled: true })
    expect(await privateRequest('recordProgress', { ...progress, position: 50 })).toMatchObject({ ok: true, recorded: false })
    expect(await privateRequest('continue')).toMatchObject({
      ok: true, items: [{ ref: item.ref, position: 25, duration: 100 }],
    })
    const refreshed = await makeRequest(item)
    expect(await privateRequest('incognito')).toMatchObject({ code: 'CATALOG_SESSION_ENDED' })
    expect(await refreshed('incognito')).toMatchObject({ ok: true, enabled: true })
    expect(await refreshed('recordProgress', { ...progress, position: 75 })).toMatchObject({ recorded: false })
    item.catalog.dispose()
    const reopened = await makeRequest(item)
    expect(await reopened('incognito')).toMatchObject({ ok: true, enabled: false })
    item.pauseTransfer()
    expect(await reopened('continue')).toEqual({ ok: false, code: 'TRANSFER_PAUSED' })
    expect(await reopened('recordProgress', progress)).toEqual({ ok: false, code: 'TRANSFER_PAUSED' })
  } finally {
    item.close()
    ordinary.close()
  }
})
