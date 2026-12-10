// @vitest-environment node
import Database from 'better-sqlite3'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const { registerDossierIpcHandlers } = require('../../../electron/ipc/dossier-handlers')
const { registerTrustedWebContents, clearTrustedWebContents } = require('../../../electron/utils/trusted-webcontents')
const { configureSenderValidation } = require('../../../electron/utils/validate-sender-frame')
const { MIGRATIONS } = require('../../../electron/database/migrations')

afterEach(() => {
  clearTrustedWebContents()
  configureSenderValidation({ isDev: false, indexPath: null, pagesRoot: null })
})

function setup() {
  configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
  const channels = new Map<string, (event: object, ...args: unknown[]) => unknown>()
  const sender = { id: 1, isDestroyed: () => false }
  const event = { sender, senderFrame: { parent: null, url: 'http://localhost:5173/' } }
  registerTrustedWebContents(sender, 'main')
  let source = 'fixture-a'
  const db = new Database(':memory:')
  for (const migration of MIGRATIONS) {
    migration.up(db)
    db.pragma('user_version = ' + migration.version)
  }
  const current = { prepare: db.prepare.bind(db), close: vi.fn(), exec: db.exec.bind(db),
    transaction: db.transaction.bind(db), pragma: db.pragma.bind(db), function: db.function.bind(db) }
  const openDatabase = vi.fn((file: string) => {
    if (file !== 'fixture-a' && file !== 'fixture-b') throw new Error('No such fixture')
    return current
  })
  registerDossierIpcHandlers({
    handle: (channel: string, handler: (event: object, ...args: unknown[]) => unknown) => channels.set(channel, handler),
  }, { resolveDatabasePath: () => source, openDatabase })
  return {
    db, current, event, openDatabase, channels,
    setSource: (next: string) => { source = next },
    invoke: (channel: string, ...args: unknown[]) => channels.get('dossiers:' + channel)!(event, ...args),
  }
}

describe('dossier IPC', () => {
  it('opens only the current source and serves draft/suggestion through their explicit channels', () => {
    const fixture = setup()
    try {
      fixture.db.prepare('INSERT INTO manga (id,jsonData,timestamp) VALUES (?,?,?)')
        .run('drawing', JSON.stringify({ name: 'Drawing', actors: ['Hero'] }), '2025-01-01')
      const drawing = { entityKind: 'resource', resourceType: 'manga', resourceId: 'drawing' }
      expect(fixture.invoke('draftFromResources', [drawing])).toMatchObject({
        success: true, draft: { input: { kind: 'character', title: 'Hero' } },
      })
      fixture.setSource('fixture-b')
      expect(fixture.invoke('suggestFromLibrary')).toEqual({ success: true, items: [], total: 0 })
      expect(fixture.openDatabase.mock.calls).toEqual([['fixture-a'], ['fixture-b']])
      expect(fixture.current.close).toHaveBeenCalledTimes(2)
      expect(fixture.invoke('create', { kind: 'work', title: 'Fixture', avatarSource: { path: 'test.jpg' } }))
        .toEqual({ success: false, error: 'INVALID_INPUT' })
      expect(fixture.invoke('list', {}, 'arbitrary-path')).toEqual({ success: false, error: 'INVALID_INPUT' })
      expect(fixture.openDatabase).toHaveBeenCalledTimes(3)
    } finally { fixture.db.close() }
  })

  it('rejects child frames and guards private dossiers, artwork, names and writes in disguise mode', () => {
    const fixture = setup()
    try {
      const list = fixture.channels.get('dossiers:list')!
      expect(list({ ...fixture.event, senderFrame: { ...fixture.event.senderFrame, parent: {} } }))
        .toEqual({ success: false, error: 'UNAUTHORIZED' })
      expect(fixture.openDatabase).not.toHaveBeenCalled()
      const created = fixture.invoke('create', {
        kind: 'creator', title: 'Private', aliases: ['Secret'], bioText: 'Private notes',
        bannerSource: { resourceType: 'manga', resourceId: 'private-image' },
      })
      expect(created).toMatchObject({ success: true })
      const id = fixture.db.prepare('SELECT id FROM resource_dossiers').pluck().get()
      for (const settings of ['{"disguiseMode":true}', '{invalid']) {
        fixture.db.prepare('INSERT OR REPLACE INTO settings (id,jsonData) VALUES (?,?)').run('main', settings)
        for (const [operation, ...args] of [
          ['list'], ['get', id], ['resources', id], ['findByFacet', 'creator', 'secret'],
          ['suggestFromLibrary'], ['draftFromResources', []], ['update', id, {}], ['remove', id],
        ]) {
          expect(fixture.invoke(String(operation), ...args)).toEqual({ success: false, error: 'DISGUISE_ACTIVE' })
        }
      }
      expect(fixture.db.prepare('SELECT title FROM resource_dossiers WHERE id=?').pluck().get(id)).toBe('Private')
    } finally { fixture.db.close() }
  })
})
