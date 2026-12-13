import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import Database from 'better-sqlite3'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { defineComponent, nextTick, toRaw } from 'vue'
import { createSchemaDbFile, insertPageIndex, insertResourceRow, LEAF_MATRIX, makeResourceJson, pageTableName } from '../helpers/favorites-fixtures'
import { trustedEvent } from '../helpers/trusted-sender'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../../configs/batchImportResourceMap'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import BaseView from '../../components/BaseView.vue'
import MediaCard from '../../components/MediaCard.vue'
import ExpandableResourceFolderCard from '../../components/ExpandableResourceFolderCard.vue'
import FunContextMenu from '../../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import type { MediaGroupData } from '../../types/MediaGroup'
import { __resetFavoriteQueues } from '../../services/favoriteService'
import notify from '../../utils/NotificationService.ts'
import i18n from '../../locales'

const require = createRequire(import.meta.url)
const repository = require('../../../electron/database/favorites-repository')
const { registerFavoritesIpcHandlers } = require('../../../electron/ipc/favorites-handlers')
const { validateSenderFrame, configureSenderValidation } = require('../../../electron/utils/validate-sender-frame')

type MenuItem = { key: string; icon: string; label: string; children?: MenuItem[] }
type PageConfig = {
  id: string
  name: string
  icon: string
  description: string
  settingsKey: string
  defaultPageSize: number
  resourceTypes: string[]
  type: string
  displayLayoutConfig: { minWidth: number; maxWidth: number }
  sortOptions: Array<{ id: string; label: string; field: string; order: 'asc' }>
  emptyStateConfig: { icon: string; title: string; description: string; buttonText: string; buttonAction: string }
  filterConfig: unknown[]
  dialogConfig: { addTitle: string; editTitle: string; addButtonText: string; editButtonText: string }
  toolbarConfig: { items: unknown[] }
}

const GAME_PAGE: PageConfig = {
  id: 'games',
  name: '游戏',
  icon: '',
  description: '',
  settingsKey: 'games',
  defaultPageSize: 24,
  resourceTypes: ['Game'],
  type: 'Game',
  displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
  sortOptions: [{ id: 'name-asc', label: '名称', field: 'name', order: 'asc' }],
  emptyStateConfig: { icon: '', title: '暂无游戏', description: '', buttonText: '添加', buttonAction: '' },
  filterConfig: [],
  dialogConfig: { addTitle: '添加游戏', editTitle: '编辑游戏', addButtonText: '添加', editButtonText: '保存' },
  toolbarConfig: { items: [] },
}

const pageOrder = [{ fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false }]
const wrappers = new Set<VueWrapper>()
const favoriteListeners = new Set<(payload: any) => void>()
const liveMessages: Array<{ channel: string; payload: any }> = []
let fixture: ReturnType<typeof createSchemaDbFile>
let previousElectronApi: unknown
let previousProductionLocale: typeof i18n.global.locale.value
let currentPageRows: Array<Record<string, unknown>> = []
let childRowsByFolder = new Map<string, Array<Record<string, unknown>>>()
let folderRows: Array<Record<string, unknown>> = []
let fakeIpc: ReturnType<typeof createFakeIpcMain>
let electronApi: Record<string, any>

function createFakeIpcMain() {
  const handlers = new Map<string, (...args: any[]) => any>()
  return {
    handlers,
    handle: (channel: string, handler: (...args: any[]) => any) => handlers.set(channel, handler),
    invoke: (channel: string, event: unknown, ...args: unknown[]) => {
      const handler = handlers.get(channel)
      if (!handler) throw new Error(`Missing favorites IPC handler: ${channel}`)
      return handler(event, ...args)
    },
  }
}

function simpleStub(template = '<div />') {
  return { template }
}

const FunCardStub = defineComponent({
  name: 'FunCard',
  emits: ['click', 'contextmenu'],
  template: '<div class="fun-card-stub" @click="$emit(\'click\', $event)" @contextmenu="$emit(\'contextmenu\', $event)"><slot /></div>',
})

const ResourcesEditDialogStub = defineComponent({
  name: 'ResourcesEditDialog',
  props: { visible: Boolean, mode: String, resourceClass: Function, resourceData: Object },
  emits: ['close', 'confirm', 'randomize-thumbnail'],
  template: '<div v-if="visible" />',
})

function rawTypeDescriptor(rawType: string) {
  const entry = Object.entries(PRODUCTION_RESOURCE_CLASS_MAP)
    .find(([, descriptor]) => descriptor.resourceTypeValue === rawType)
  if (!entry) throw new Error(`No production model for ${rawType}`)
  return entry[1]
}

function makeUiResource(typeKey: string, id: string, overrides: Record<string, unknown> = {}): BaseResources {
  const descriptor = PRODUCTION_RESOURCE_CLASS_MAP[typeKey]
  if (!descriptor) throw new Error(`No production resource class for ${typeKey}`)
  return descriptor.resourceClass.fromJSON(makeResourceJson(descriptor.resourceTypeValue, id, overrides)) as BaseResources
}

function clonePlainRows(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return JSON.parse(JSON.stringify(rows)) as Array<Record<string, unknown>>
}

function setFavoriteValue(resource: BaseResources, value: unknown): void {
  const field = (resource as any).isFavorite
  if (field !== null && typeof field === 'object' && 'value' in field) field.value = value
  else (resource as any).isFavorite = value
}

function flattenItems(items: MenuItem[]): MenuItem[] {
  return items.flatMap((item) => [item, ...(item.children ? flattenItems(item.children) : [])])
}

function menuItemsOf(wrapper: VueWrapper): MenuItem[] {
  const menu = wrapper.findComponent(FunContextMenu)
  if (!menu.exists() || !menu.props('visible')) throw new Error('Real FunContextMenu is not open')
  return menu.props('menuItems') as MenuItem[]
}

function renderedMenuRow(label: string): HTMLElement {
  const row = Array.from(document.body.querySelectorAll<HTMLElement>('.fun-context-item'))
    .find((element) => element.querySelector('.fun-context-label')?.textContent === label)
  if (!row) throw new Error(`Rendered menu row missing: ${label}`)
  return row
}

async function openResourceMenu(wrapper: VueWrapper, resource: BaseResources, parentSelector = ''): Promise<MenuItem[]> {
  const parent = parentSelector ? wrapper.find(parentSelector) : null
  const cards = parent?.exists() ? parent.findAllComponents(MediaCard) : wrapper.findAllComponents(MediaCard)
  const card = cards.find((candidate) => toRaw(candidate.props('item')) === toRaw(resource))
  if (!card) throw new Error(`No rendered MediaCard for ${BaseResources.extractPrimitiveValue(resource.id)}`)
  await card.trigger('contextmenu', { button: 2, clientX: 120, clientY: 160 })
  await nextTick()
  await flushPromises()
  return menuItemsOf(wrapper)
}

function mediaCardWithin(wrapper: VueWrapper, containerSelector: string) {
  const container = wrapper.find(containerSelector)
  if (!container.exists()) throw new Error(`MediaCard container is missing: ${containerSelector}`)
  const card = wrapper.findAllComponents(MediaCard).find((candidate) =>
    container.element.contains(candidate.element),
  )
  if (!card) throw new Error(`No MediaCard VueWrapper is rendered within ${containerSelector}`)
  return card
}

async function clickMenuKey(wrapper: VueWrapper, key: string): Promise<void> {
  const entry = flattenItems(menuItemsOf(wrapper)).find((item) => item.key === key)
  if (!entry) throw new Error(`Rendered menu does not contain ${key}`)
  renderedMenuRow(entry.label).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await nextTick()
  await flushPromises()
}

async function favoritesOnlyFilterButton(wrapper: VueWrapper) {
  const sidebar = wrapper.find('.filter-sidebar')
  if (!sidebar.exists()) throw new Error('Real FilterSidebar is not mounted')
  const moreFilters = sidebar.find('details.more-filter-groups')
  if (!moreFilters.exists()) throw new Error('FilterSidebar has no expandable filter groups')
  if (!(moreFilters.element as HTMLDetailsElement).open) {
    await moreFilters.find('summary').trigger('click')
  }
  if (!(moreFilters.element as HTMLDetailsElement).open) throw new Error('FilterSidebar filter groups did not open')

  const onlyFavorites = String(i18n.global.t('common.favorites.onlyFavorites'))
  const favoritesRow = moreFilters.findAll('.filter-item-row').find((row) =>
    row.find('.filter-name').text().trim() === onlyFavorites,
  )
  if (!favoritesRow) throw new Error(`FilterSidebar has no ${onlyFavorites} control`)
  const includeButton = favoritesRow.find('button.filter-item--include')
  if (!includeButton.exists()) throw new Error(`${onlyFavorites} include control is missing`)
  return includeButton
}

async function toggleFavoritesOnlyFilter(wrapper: VueWrapper): Promise<void> {
  const includeButton = await favoritesOnlyFilterButton(wrapper)
  await includeButton.trigger('click')
  await flushPromises()
  await nextTick()
}

async function mountGrv(options: {
  pageRows?: Array<Record<string, unknown>>
  folderWindowScope?: { folderId: string; pageId: string } | null
  useActualFilterSidebar?: boolean
} = {}) {
  currentPageRows = options.pageRows ?? []
  setActivePinia(createPinia())
  const { pageConfigLoader } = await import('../../configs/pages/PageConfigLoader.ts')
  await pageConfigLoader.ready()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/search', name: 'search', component: { template: '<div />' } },
    ],
  })
  await router.push('/games')
  await router.isReady()
  const wrapper = mount(GenericResourceView, {
    props: options.folderWindowScope
      ? { resourceType: 'Game', pageConfig: GAME_PAGE, folderWindowScope: options.folderWindowScope, workspaceTabState: null }
      : { resourceType: 'Game' },
    global: {
      plugins: [router, i18n],
      components: { 'fun-context-menu': FunContextMenu },
      stubs: {
        AdaptiveWorkspaceShell: { template: '<div><slot name="header" /><slot name="left" /><slot name="main" /><slot name="right" /></div>' },
        AppPageHeader: simpleStub(),
        LibraryPageFrame: { template: '<div><slot name="categories" /><slot /></div>' },
        ResourceContextPanel: simpleStub(),
        ResourceLibraryContextContent: simpleStub(),
        ResourceLibraryFolderTree: simpleStub(),
        TypeCapsuleBar: simpleStub(),
        ...(options.useActualFilterSidebar ? { FilterSidebar: false } : { FilterSidebar: simpleStub() }),
        AppIcon: simpleStub('<span />'),
        'fun-card': FunCardStub,
        'fun-tag': simpleStub('<span />'),
        AlbumPagesGrid: simpleStub(),
        ComicViewer: simpleStub(),
        PdfReader: simpleStub(),
        TextReader: simpleStub(),
        EbookReader: simpleStub(),
        ContentView: simpleStub(),
        PathUpdateDialog: simpleStub(),
        ScraperUpdateDialog: simpleStub(),
        ResourceFolderEditDialog: simpleStub(),
        ExpandableResourceFolderCard: false,
        FolderChildrenGrid: simpleStub(),
        FolderTreeChildren: false,
        FolderBreadcrumb: simpleStub(),
        FolderDeleteConfirmDialog: simpleStub(),
        FolderPickerDialog: simpleStub(),
        ResourceFolderCard: simpleStub(),
        FolderVideosGrid: simpleStub(),
        ResourcesEditDialog: ResourcesEditDialogStub,
        BatchAddTagDialog: simpleStub(),
        BatchDeleteTagDialog: simpleStub(),
        BatchDeleteConfirmDialog: simpleStub(),
        CategoryPickerDialog: simpleStub(),
        BookmarkImportDialog: simpleStub(),
        GroupCreateDialog: simpleStub(),
        GroupMergeConfirmDialog: simpleStub(),
        GroupSplitDialog: simpleStub(),
        MediaGroupDetailPanel: simpleStub(),
        RecommendationSection: simpleStub(),
      },
    },
    attachTo: document.body,
  })
  wrappers.add(wrapper)
  await flushPromises()
  await nextTick()
  return { wrapper, router }
}

function storedRow(table: string, resourceId: string) {
  const db = new Database(fixture.dbPath, { readonly: true })
  try {
    const row = db.prepare(`SELECT id, jsonData, timestamp, version FROM "${table}" WHERE id = ?`).get(resourceId) as any
    return row ? { ...row, data: JSON.parse(row.jsonData) } : null
  } finally {
    db.close()
  }
}

function pageIndexCount(pageId: string, table: string, resourceId: string): number {
  const db = new Database(fixture.dbPath, { readonly: true })
  try {
    const result = db.prepare(`SELECT COUNT(*) AS count FROM "${pageTableName(pageId)}" WHERE resourceType = ? AND resourceId = ?`)
      .get(table, resourceId) as { count: number }
    return result.count
  } finally {
    db.close()
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

let GenericResourceView: typeof import('../../components/MyhubResourceView.vue')['default']
beforeAll(async () => {
  const priorBridge = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    value: { readJsonFile: async (filePath: string) => {
      if (filePath === 'configs/pages/pageOrder.json') return { success: true, data: pageOrder }
      if (filePath === 'configs/pages/GamePage.json') return { success: true, data: GAME_PAGE }
      return { success: false, error: 'not found' }
    } },
  })
  try {
    GenericResourceView = (await import('../../components/MyhubResourceView.vue')).default
    const { pageConfigLoader } = await import('../../configs/pages/PageConfigLoader.ts')
    await pageConfigLoader.ready()
  } finally {
    if (priorBridge) Object.defineProperty(window, 'electronAPI', priorBridge)
    else Reflect.deleteProperty(window, 'electronAPI')
  }
}, 15000)

beforeEach(() => {
  previousElectronApi = (window as any).electronAPI
  previousProductionLocale = i18n.global.locale.value
  i18n.global.locale.value = 'zh-CN'
  fixture = createSchemaDbFile()
  repository.__setDbFactory(() => new Database(fixture.dbPath))
  configureSenderValidation({ isDev: true, indexPath: null })
  fakeIpc = createFakeIpcMain()
  favoriteListeners.clear()
  liveMessages.length = 0
  folderRows = [{
    id: 'favorite-cache-folder',
    name: 'QA favorite cache folder',
    pageId: 'games',
    resourceType: 'game',
    parentFolderId: null,
    tags: [],
  }]
  childRowsByFolder = new Map()
  electronApi = {
    readJsonFile: vi.fn(async (filePath: string) => {
      if (filePath === 'configs/pages/pageOrder.json') return { success: true, data: pageOrder }
      if (filePath === 'configs/pages/GamePage.json') return { success: true, data: GAME_PAGE }
      return { success: false, error: 'not found' }
    }),
    writeJsonFile: vi.fn(async () => ({ success: true })),
    folderList: vi.fn(async () => ({ ok: true, data: clonePlainRows(folderRows) })),
    folderChildren: vi.fn(async ({ folderId }: { folderId: string }) => ({
      ok: true,
      data: clonePlainRows(childRowsByFolder.get(folderId) ?? []),
    })),
    folderTreeChildren: vi.fn(async () => ({ ok: true, data: clonePlainRows([]) })),
    folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
    folderCreate: vi.fn(async () => ({ ok: true })),
    folderUpdate: vi.fn(async () => ({ ok: true })),
    folderDelete: vi.fn(async () => ({ ok: true })),
    folderAssign: vi.fn(async () => ({ ok: true })),
    folderUnassign: vi.fn(async () => ({ ok: true })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    folderSyncTags: vi.fn(async () => ({ ok: true })),
    folderAssignMany: vi.fn(async () => ({ ok: true })),
    folderMove: vi.fn(async () => ({ ok: true })),
    folderMoveResources: vi.fn(async () => ({ ok: true })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: currentPageRows })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    sqliteDeleteResource: vi.fn(async () => ({ ok: true })),
    sqliteAddResourceToPage: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ success: true, exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, isFile: true, size: 1 })),
    openFolder: vi.fn(async () => ({ success: true })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    openExternal: vi.fn(async () => ({ success: true })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'favorite-activity' } })),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
    onFoldersChanged: vi.fn(() => () => {}),
    onResourceFavoriteChanged: vi.fn((callback: (payload: any) => void) => {
      favoriteListeners.add(callback)
      return () => favoriteListeners.delete(callback)
    }),
  }
  registerFavoritesIpcHandlers(fakeIpc as any, {
    validateSender: validateSenderFrame,
    getAllWindows: () => [{
      isDestroyed: () => false,
      webContents: {
        send: (channel: string, payload: any) => {
          liveMessages.push({ channel, payload })
          if (channel === 'resource-favorite-changed') {
            for (const listener of [...favoriteListeners]) listener(payload)
          }
        },
      },
    }],
  })
  electronApi.favoriteSet = vi.fn((input: unknown) => fakeIpc.invoke(
    'favorite-set',
    trustedEvent({ url: 'http://localhost:5173/' }),
    input,
  ))
  Object.assign(window, { electronAPI: electronApi })
})

afterEach(async () => {
  for (const wrapper of [...wrappers].reverse()) {
    if (wrapper.exists()) wrapper.unmount()
  }
  wrappers.clear()
  await nextTick()
  expect(favoriteListeners.size).toBe(0)
  repository.__resetDbFactory()
  __resetFavoriteQueues()
  fixture.cleanup()
  i18n.global.locale.value = previousProductionLocale
  if (previousElectronApi === undefined) Reflect.deleteProperty(window, 'electronAPI')
  else Object.assign(window, { electronAPI: previousElectronApi })
  vi.restoreAllMocks()
})

describe('all-resource context-menu favorite owner', () => {
  it('clicks leaf and anime directory menus through favoriteService, the real owned DB repository, and live broadcast receivers', async () => {
    const cacheFolderId = 'favorite-cache-folder'
    const favoriteTypes = [...LEAF_MATRIX, { identity: 'videoFolder', table: 'videoFolder', pageId: 'anime-series', rawType: 'animation' }]
    const leaves = favoriteTypes.map((leaf) => ({
      ...leaf,
      id: `favorite-${leaf.identity}`,
      json: makeResourceJson(leaf.rawType, `favorite-${leaf.identity}`, {
        folderSize: 1,
        retainedField: { seed: leaf.identity },
        categoryIds: [`category-${leaf.identity}`],
      }),
    }))
    leaves[0].json.parentFolderId = cacheFolderId
    const sameIdRows = [
      { table: 'games', pageId: 'games', rawType: 'game', id: 'same-cross-type', json: makeResourceJson('game', 'same-cross-type', { folderSize: 1, retainedField: 'game-row' }) },
      { table: 'software', pageId: 'software', rawType: 'software', id: 'same-cross-type', json: makeResourceJson('software', 'same-cross-type', { folderSize: 1, retainedField: 'software-row' }) },
    ]
    const allRows = [...leaves, ...sameIdRows]
    const db = new Database(fixture.dbPath)
    for (const row of allRows) {
      insertResourceRow(db, row.table, row.id, row.json, { timestamp: '2026-10-28T00:00:00.000Z', version: `v-${row.table}-${row.id}` })
      insertPageIndex(db, row.pageId, row.table, row.id)
    }
    db.close()
    currentPageRows = leaves.map((leaf) => leaf.json)

    const sender = await mountGrv({ pageRows: currentPageRows, useActualFilterSidebar: true })
    const cacheTarget = leaves[0]
    const cacheRow = { ...cacheTarget.json }
    const cacheRowFavoriteBeforeBroadcast = cacheRow.isFavorite
    childRowsByFolder.set(cacheFolderId, [cacheRow])
    currentPageRows = []
    const cacheReceiver = await mountGrv({ useActualFilterSidebar: true })
    await (cacheReceiver.wrapper.vm.folderTree as any).expand(cacheFolderId, 'games')
    await flushPromises()
    await nextTick()
    const cacheCard = mediaCardWithin(cacheReceiver.wrapper, '.folder-tree-children')
    const cachedInstance = cacheCard.props('item') as BaseResources
    expect(cachedInstance).toBeInstanceOf(PRODUCTION_RESOURCE_CLASS_MAP.Game.resourceClass)

    const scopedFolderId = 'favorite-scoped-folder'
    const scopedRow = { ...cacheTarget.json }
    childRowsByFolder.set(scopedFolderId, [scopedRow])
    const scopedReceiver = await mountGrv({
      folderWindowScope: { folderId: scopedFolderId, pageId: 'games' },
      useActualFilterSidebar: true,
    })
    const scopedInstance = scopedReceiver.wrapper.vm.items[0] as BaseResources
    expect(scopedInstance).toBeTruthy()
    scopedInstance.name.value = 'QA unsaved scoped name'

    const clickedRequests: Array<{ resourceType: string; resourceId: string; isFavorite: boolean }> = []
    for (const leaf of leaves) {
      const descriptor = rawTypeDescriptor(leaf.rawType)
      const resource = descriptor.resourceClass.fromJSON(leaf.json) as BaseResources
      sender.wrapper.vm.items.splice(0, sender.wrapper.vm.items.length, resource)
      await nextTick()
      await openResourceMenu(sender.wrapper, resource)
      const entries = flattenItems(menuItemsOf(sender.wrapper))
      const favorite = entries.find((entry) => entry.key === 'toggleFavorite')
      expect(favorite?.label).toBe('收藏')
      await clickMenuKey(sender.wrapper, 'toggleFavorite')
      await flushPromises()

      const expected = { resourceType: leaf.rawType, resourceId: leaf.id, isFavorite: true }
      expect(electronApi.favoriteSet).toHaveBeenLastCalledWith(expected)
      clickedRequests.push(expected)
      expect(BaseResources.extractPrimitiveValue(resource.isFavorite)).toBe(true)
      expect(liveMessages[liveMessages.length - 1]).toEqual({
        channel: 'resource-favorite-changed',
        payload: { resourceType: leaf.identity, resourceId: leaf.id, isFavorite: true },
      })
      const after = storedRow(leaf.table, leaf.id)
      expect(after?.data).toEqual({ ...leaf.json, isFavorite: true })
      const original = allRows.find((row) => row.table === leaf.table && row.id === leaf.id)
      const beforeDbShape = { ...(original?.json ?? {}) }
      delete beforeDbShape.isFavorite
      const afterDbShape = { ...after!.data }
      delete afterDbShape.isFavorite
      expect(afterDbShape).toEqual(beforeDbShape)
      expect(after?.version).toBe(`v-${leaf.table}-${leaf.id}`)
      const updatedTimestamp = String(after?.timestamp ?? '')
      expect(updatedTimestamp).not.toBe('2026-10-28T00:00:00.000Z')
      expect(Number.isFinite(Date.parse(updatedTimestamp))).toBe(true)
      expect(pageIndexCount(leaf.pageId, leaf.table, leaf.id)).toBe(1)

      if (leaf === cacheTarget) {
        expect(cachedInstance.isFavorite.value).toBe(true)
        const cachedRows = (cacheReceiver.wrapper.vm.folderTree as any).childrenCache.value.get(cacheFolderId)?.resources as Array<Record<string, unknown>>
        expect(cachedRows).toHaveLength(1)
        expect(cachedRows[0]).not.toBe(cacheRow)
        expect(cachedRows[0].isFavorite).toBe(true)
        expect(cacheRow.isFavorite).toBe(cacheRowFavoriteBeforeBroadcast)
        expect(scopedInstance.isFavorite.value).toBe(true)
        expect(scopedInstance.name.value).toBe('QA unsaved scoped name')
        expect(electronApi.sqliteSaveResource).not.toHaveBeenCalled()
      }
    }
    expect(clickedRequests).toHaveLength(favoriteTypes.length)

    for (const row of sameIdRows) {
      const descriptor = rawTypeDescriptor(row.rawType)
      const resource = descriptor.resourceClass.fromJSON(row.json) as BaseResources
      sender.wrapper.vm.items.splice(0, sender.wrapper.vm.items.length, resource)
      await nextTick()
      await openResourceMenu(sender.wrapper, resource)
      await clickMenuKey(sender.wrapper, 'toggleFavorite')
      await flushPromises()
      expect(storedRow(row.table, row.id)?.data.isFavorite).toBe(true)
      expect(liveMessages[liveMessages.length - 1]?.payload).toEqual({
        resourceType: row.table === 'games' ? 'games' : 'software',
        resourceId: row.id,
        isFavorite: true,
      })
    }

    const gameLeaf = leaves[0]
    const favoriteGame = rawTypeDescriptor('game').resourceClass.fromJSON({
      ...gameLeaf.json,
      isFavorite: true,
    }) as BaseResources
    sender.wrapper.vm.items.splice(0, sender.wrapper.vm.items.length, favoriteGame)
    await nextTick()
    await toggleFavoritesOnlyFilter(sender.wrapper)
    expect(sender.wrapper.vm.favoritesFilterActive).toBe(true)
    const activeFavoritesControl = await favoritesOnlyFilterButton(sender.wrapper)
    expect(activeFavoritesControl?.attributes('aria-pressed')).toBe('true')
    expect(sender.wrapper.findComponent(MediaCard).exists()).toBe(true)
    const cancelEntries = flattenItems(await openResourceMenu(sender.wrapper, favoriteGame))
    expect(cancelEntries.find((entry) => entry.key === 'toggleFavorite')?.label).toBe('取消收藏')
    await clickMenuKey(sender.wrapper, 'toggleFavorite')
    await flushPromises()
    await nextTick()
    expect(storedRow(gameLeaf.table, gameLeaf.id)?.data.isFavorite).toBe(false)
    expect(sender.wrapper.vm.favoritesFilterActive).toBe(true)
    expect(sender.wrapper.findComponent(MediaCard).exists()).toBe(false)
    expect(cachedInstance.isFavorite.value).toBe(false)
    const cachedRowsAfterCancel = (cacheReceiver.wrapper.vm.folderTree as any).childrenCache.value.get(cacheFolderId)?.resources as Array<Record<string, unknown>>
    expect(cachedRowsAfterCancel[0].isFavorite).toBe(false)
    expect(cacheRow.isFavorite).toBe(cacheRowFavoriteBeforeBroadcast)
    expect(scopedInstance.isFavorite.value).toBe(false)
    expect(scopedInstance.name.value).toBe('QA unsaved scoped name')

    await toggleFavoritesOnlyFilter(sender.wrapper)
    expect(sender.wrapper.vm.favoritesFilterActive).toBe(false)
    expect(sender.wrapper.findComponent(MediaCard).exists()).toBe(true)

    const toast = vi.spyOn(notify, 'toast')
    const missing = rawTypeDescriptor('game').resourceClass.fromJSON(makeResourceJson('game', 'missing-db-row')) as BaseResources
    sender.wrapper.vm.items.splice(0, sender.wrapper.vm.items.length, missing)
    await nextTick()
    const favoriteCallsBeforeMissing = electronApi.favoriteSet.mock.calls.length
    const broadcastsBeforeMissing = liveMessages.length
    await openResourceMenu(sender.wrapper, missing)
    await clickMenuKey(sender.wrapper, 'toggleFavorite')
    await flushPromises()
    expect(electronApi.favoriteSet).toHaveBeenCalledTimes(favoriteCallsBeforeMissing + 1)
    expect(liveMessages).toHaveLength(broadcastsBeforeMissing)
    expect(missing.isFavorite.value).toBe(false)
    expect(storedRow('games', 'missing-db-row')).toBeNull()
    expect(toast.mock.calls.filter(([kind]) => kind === 'error')).toHaveLength(1)

    const staleA = rawTypeDescriptor('game').resourceClass.fromJSON(makeResourceJson('game', 'stale-favorite')) as BaseResources
    const staleDb = new Database(fixture.dbPath)
    insertResourceRow(staleDb, 'games', 'stale-favorite', makeResourceJson('game', 'stale-favorite'))
    insertPageIndex(staleDb, 'games', 'games', 'stale-favorite')
    staleDb.close()
    sender.wrapper.vm.items.splice(0, sender.wrapper.vm.items.length, staleA)
    await nextTick()
    await openResourceMenu(sender.wrapper, staleA)
    const staleCallsBefore = electronApi.favoriteSet.mock.calls.length
    const staleB = rawTypeDescriptor('game').resourceClass.fromJSON(makeResourceJson('game', 'stale-favorite', { name: 'QA replacement B' })) as BaseResources
    sender.wrapper.vm.items.splice(0, sender.wrapper.vm.items.length, staleB)
    await nextTick()
    await clickMenuKey(sender.wrapper, 'toggleFavorite')
    expect(electronApi.favoriteSet).toHaveBeenCalledTimes(staleCallsBefore)
    expect(staleB.isFavorite.value).toBe(false)
    expect(storedRow('games', 'stale-favorite')?.data.isFavorite).toBe(false)
  })

  it('uses committed boolean/number favorite state and exposes no favorite action for audio folders, user folders, or groups', async () => {
    const mounted = await mountGrv({ pageRows: [] })
    const states: Array<[unknown, string]> = [
      [true, '取消收藏'],
      [1, '取消收藏'],
      [false, '收藏'],
      [0, '收藏'],
      ['true', '收藏'],
    ]
    for (let index = 0; index < states.length; index++) {
      const [state, expectedLabel] = states[index]
      const resource = makeUiResource('Game', `favorite-label-${index}`)
      setFavoriteValue(resource, state)
      mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, resource)
      await nextTick()
      const entries = flattenItems(await openResourceMenu(mounted.wrapper, resource))
      expect(entries.find((entry) => entry.key === 'toggleFavorite')?.label).toBe(expectedLabel)
      ;(mounted.wrapper.findComponent(BaseView).vm as any).closeContextMenu()
      await nextTick()
    }

    for (const typeKey of ['AudioFolder']) {
      const container = makeUiResource(typeKey, `container-${typeKey}`)
      mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, container)
      await nextTick()
      const entries = flattenItems(await openResourceMenu(mounted.wrapper, container))
      expect(entries.map((entry) => entry.key)).not.toContain('toggleFavorite')
      ;(mounted.wrapper.findComponent(BaseView).vm as any).closeContextMenu()
      await nextTick()
    }

    const folderCard = mounted.wrapper.findComponent(ExpandableResourceFolderCard)
    expect(folderCard.exists()).toBe(true)
    await folderCard.trigger('contextmenu', { button: 2, clientX: 40, clientY: 50 })
    await nextTick()
    expect(flattenItems(menuItemsOf(mounted.wrapper)).map((entry) => entry.key)).not.toContain('toggleFavorite')
    ;(mounted.wrapper.findComponent(BaseView).vm as any).closeContextMenu()

    mounted.wrapper.vm.handleGroupContextMenu(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }),
      {
        id: 'qa-media-group',
        pageId: 'games',
        canonicalGroupKey: 'qa-media-group',
        displayName: 'QA group',
        version: 1,
        hasMain: false,
        members: [],
        createdAt: '2026-11-27T00:00:00.000Z',
        updatedAt: '2026-11-27T00:00:00.000Z',
      } satisfies MediaGroupData,
    )
    await nextTick()
    expect(mounted.wrapper.find('.group-context-menu').exists()).toBe(true)
    expect(mounted.wrapper.find('.group-context-menu').text().toLowerCase()).not.toContain('favorite')
    expect(electronApi.favoriteSet).not.toHaveBeenCalled()
  })

  it('keeps reopened favorite clicks in the desired-state queue until the real IPC ack settles', async () => {
    const id = 'queued-favorite'
    const row = makeResourceJson('game', id)
    const db = new Database(fixture.dbPath)
    insertResourceRow(db, 'games', id, row)
    insertPageIndex(db, 'games', 'games', id)
    db.close()
    currentPageRows = [row]
    const mounted = await mountGrv({ pageRows: [row] })
    const resource = mounted.wrapper.vm.items[0] as BaseResources
    const originalFavoriteSet = electronApi.favoriteSet
    const firstAck = deferred<boolean>()
    const favoriteSet = vi.fn((input: unknown) => {
      if (favoriteSet.mock.calls.length === 1) return firstAck.promise.then(() => originalFavoriteSet(input))
      return originalFavoriteSet(input)
    })
    electronApi.favoriteSet = favoriteSet

    try {
      for (let click = 0; click < 3; click++) {
        await openResourceMenu(mounted.wrapper, resource)
        await clickMenuKey(mounted.wrapper, 'toggleFavorite')
        expect(resource.isFavorite.value).toBe(false)
      }
      expect(favoriteSet).toHaveBeenCalledTimes(1)
      firstAck.resolve(true)
      await flushPromises()
      await nextTick()
      expect(favoriteSet.mock.calls.map((call) => (call[0] as any).isFavorite)).toEqual([true, false, true])
      expect(resource.isFavorite.value).toBe(true)
      expect(storedRow('games', id)?.data.isFavorite).toBe(true)
      expect(liveMessages.map((message) => message.payload.isFavorite)).toEqual([true, false, true])
    } finally {
      firstAck.resolve(true)
      await flushPromises()
    }
  })
})
