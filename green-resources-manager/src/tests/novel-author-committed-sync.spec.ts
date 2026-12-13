import Database from 'better-sqlite3'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { flushPromises } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { useFavorites } from '../composables/useFavorites'
import pageConfigManager from '../utils/PageConfigManager'
import { Novel } from '../configs/resources/novel'
import { useResourceLibraryAggregate } from '../composables/useResourceLibraryAggregate'
import { createScopedResourceSaver } from '../utils/scopedResourceSaver'
import { createTempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const sqlite = require('../../electron/database/sqlite')
const novel = {
  id: 'shared-id', resourceType: 'novel', name: 'Original title', author: 'Original author',
  resourcePath: 'synthetic.txt', tags: ['synthetic'],
}
const novelIdentity = { resourceType: novel.resourceType, resourceId: novel.id }

it('publishes only committed changes to the title and novel author', async () => {
  const fixture = createTempDir()
  const databasePath = join(fixture.path, 'resource.db')
  const db = new Database(databasePath)
  const publish = vi.fn((event: { author?: string }) => {
    const row = db.prepare('SELECT jsonData FROM novel WHERE id = ?').get(novel.id) as { jsonData: string }
    if (event.author !== undefined) expect(JSON.parse(row.jsonData).author).toBe(event.author)
    return row.jsonData
  })
  const save = (patch: Partial<typeof novel>, before?: Record<string, unknown>) =>
    sqlite.saveResourceToTable('novel', { ...novel, ...patch }, undefined, publish,
      before ? { kind: 'resource-fields', before } : undefined)
  sqlite.__setTestDbPath(databasePath)
  try {
    expect(await save({})).toEqual({ ok: true })
    expect(await save({ author: 'Second author' }, { author: novel.author })).toMatchObject({ ok: true })
    expect(publish.mock.calls).toEqual([[{ ...novelIdentity, author: 'Second author' }]])

    expect(await save({ author: 'Outdated draft' }, { author: novel.author }))
      .toMatchObject({ ok: false, code: 'RESOURCE_FIELDS_CONFLICT' })
    expect(await save({ author: 'Second author', tags: ['revised'] }, { tags: novel.tags })).toMatchObject({ ok: true })
    expect(publish).toHaveBeenCalledTimes(1)

    expect(await save({ name: 'Second title', author: '' }, { name: novel.name, author: 'Second author' }))
      .toMatchObject({ ok: true })
    expect(publish.mock.calls[1]).toEqual([{ ...novelIdentity, name: 'Second title', author: '' }])

    expect(await save({ name: 'Third title' }, { name: 'Second title' })).toMatchObject({ ok: true })
    expect(publish.mock.calls[2]).toEqual([{ ...novelIdentity, name: 'Third title' }])
    expect(publish.mock.results.every(result => result.type === 'return')).toBe(true)
  } finally {
    db.close()
    sqlite.__resetTestDbPath()
    fixture.cleanup()
  }
})

it('updates an in-flight collection and its open novel in place using type and id', async () => {
  let finish: (result: { ok: true; data: unknown[] }) => void = () => {}
  const source = new Promise<{ ok: true; data: unknown[] }>(resolve => { finish = resolve })
  const read = vi.fn(() => source)
  const aggregate = useResourceLibraryAggregate({
    api: { sqliteGetPageData: read },
    isElectronEnvironment: true,
    trustedPages: [{ pageId: 'novels', resourceType: 'novel', resourceTypes: ['novel'] }],
  })
  try {
    const loading = aggregate.load()
    aggregate.applyCommittedPatch({ ...novelIdentity, name: 'New title', author: 'New author' })
    aggregate.applyCommittedPatch({ ...novelIdentity, author: '' })
    finish({ ok: true, data: [novel] })
    await loading
    const selected = aggregate.allItems.value[0].resource
    if (!(selected instanceof Novel)) throw new Error('Expected a hydrated novel')
    expect(selected.name.value).toBe('New title')
    expect(selected.author.value).toBe('')

    aggregate.applyCommittedPatch({ ...novelIdentity, author: 'Live author' })
    aggregate.applyCommittedPatch({ ...novelIdentity, resourceType: 'manga', author: 'Wrong type' })
    aggregate.applyCommittedPatch({ ...novelIdentity, resourceId: 'wrong-id', author: 'Wrong id' })
    expect(selected.author.value).toBe('Live author')
    expect(aggregate.allItems.value[0].resource).toBe(selected)
    expect(read).toHaveBeenCalledTimes(1)
  } finally {
    aggregate.dispose()
  }
})

it('applies the author acknowledgment to the saver snapshot without absorbing a local draft', async () => {
  const write = vi.fn(async () => ({ ok: true }))
  const item = { ...novel, description: 'Stored description' }
  const saver = createScopedResourceSaver({
    getSaveData: resource => resource,
    saveResource: write,
    extractId: resource => resource.id,
    extractResourceType: resource => resource.resourceType,
  })
  saver.initSnapshots([item])
  item.author = ''
  saver.applyPersistedPatch(item.id, { author: '' }, 'novel-author')
  await saver.saveDirtyResources([item])
  expect(write).not.toHaveBeenCalled()

  item.description = 'Unsaved description'
  saver.applyPersistedPatch(item.id, { author: '', description: item.description }, 'novel-author')
  expect(JSON.parse(saver.getSnapshot(item.id)).description).toBe('Stored description')
  await saver.saveDirtyResources([item])
  expect(write).toHaveBeenCalledWith('novel', { ...item, author: '' })
})

it('preserves the live author and title in Favorites across a stale list response', async () => {
  const row = { resourceType: 'novel', id: novel.id, pageId: 'novels', jsonData: novel }
  const game = {
    resourceType: 'games', id: novel.id, pageId: 'games',
    jsonData: { id: novel.id, resourceType: 'game', name: 'Matching game id' },
  }
  const response = { ok: true, data: { items: [row, game], total: 2 } }
  let finish: (result: typeof response) => void = () => {}
  const stale = new Promise<typeof response>(resolve => { finish = resolve })
  const favoritesList = vi.fn().mockResolvedValueOnce(response).mockReturnValueOnce(stale)
  const disposeListener = vi.fn()
  type Listener = Parameters<NonNullable<Window['electronAPI']['onResourceNameChanged']>>[0]
  let publish: Listener = () => {}
  const pageInit = vi.spyOn(pageConfigManager, 'init').mockResolvedValue(undefined)
  const pages = vi.spyOn(pageConfigManager, 'getPages').mockResolvedValue([])
  vi.stubGlobal('electronAPI', {
    favoritesList,
    onResourceNameChanged: (listener: Listener) => { publish = listener; return disposeListener },
  })
  const favorites = useFavorites()
  try {
    favorites.subscribe()
    await favorites.load()
    const selected = favorites.rawItems.value[0].resource
    const pending = favorites.load()
    await flushPromises()
    publish({ ...novelIdentity, name: 'Committed title', author: 'Committed author' })
    publish({ ...novelIdentity, author: '' })
    expect(selected.author.value).toBe('')
    finish(response)
    await pending
    expect(favorites.rawItems.value.map(item => item.resource.name.value))
      .toEqual(['Committed title', 'Matching game id'])
    expect(favorites.rawItems.value[0].resource.author.value).toBe('')
    expect(favoritesList).toHaveBeenCalledTimes(2)
  } finally {
    favorites.dispose()
    vi.unstubAllGlobals()
    pages.mockRestore()
    pageInit.mockRestore()
  }
  expect(disposeListener).toHaveBeenCalledOnce()
})
