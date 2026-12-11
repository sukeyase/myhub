import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { nextTick, toRaw } from 'vue'
import { Website } from '../../configs/resources/website.ts'
import DetailPanel from '../../components/DetailPanel.vue'
import MediaCard from '../../components/MediaCard.vue'
import FunCard from '../../fun-ui/data-display/Card/FunCard.vue'
import FunContextMenu from '../../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import i18n from '../../locales'
import notify from '../../utils/NotificationService.ts'
import { WebsiteManager } from '../../utils/WebsiteManager'

type MenuItem = { key: string; icon: string; label: string; children?: MenuItem[] }

const PAGE_CONFIG: any = {
  id: 'websites',
  name: '网站',
  icon: '',
  description: '',
  settingsKey: 'website',
  defaultPageSize: 20,
  resourceTypes: ['Website'],
  type: 'Website',
  displayLayoutConfig: { minWidth: 150, maxWidth: 400 },
  sortOptions: [{ id: 'name-asc', label: '名称', field: 'name', order: 'asc' }],
  emptyStateConfig: { icon: '', title: '暂无网站', description: '', buttonText: '添加', buttonAction: '' },
  filterConfig: [],
  dialogConfig: { addTitle: '添加网站', editTitle: '编辑网站', addButtonText: '添加', editButtonText: '保存' },
  toolbarConfig: { items: [] },
}
const VIDEO_PAGE_CONFIG: any = {
  ...PAGE_CONFIG,
  id: 'videos',
  name: '视频',
  settingsKey: 'videos',
  resourceTypes: ['Video'],
  type: 'Video',
}
const PAGE_ORDER = [
  { fileName: 'WebsitePage.json', order: 1, isDefault: true, isHidden: false },
  { fileName: 'VideoPage.json', order: 2, isDefault: true, isHidden: false },
]
const wrappers = new Set<VueWrapper>()
let activeFixtureOwner: symbol | undefined
let previousElectronApi: unknown
let previousLocale: typeof i18n.global.locale.value

class ControlledImage {
  static instances: ControlledImage[] = []
  onload: ((event: Event) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  naturalWidth = 32
  naturalHeight = 32
  referrerPolicy = ''
  decode = vi.fn(async () => undefined)
  private currentSrc = ''

  constructor() {
    ControlledImage.instances.push(this)
  }

  set src(value: string) { this.currentSrc = value }
  get src(): string { return this.currentSrc }

  load(): void { this.onload?.(new Event('load')) }
  fail(): void { this.onerror?.(new Event('error')) }
}

function simpleStub(template = '<div><slot /></div>') {
  return { template }
}

function makeWebsite(id: string, overrides: Record<string, unknown> = {}): Website {
  return Website.fromJSON({
    id,
    name: `QA website ${id}`,
    description: '',
    tags: [],
    resourceType: 'website',
    resourcePath: 'https://user:secret@site.test:8443/private/path?token=secret#fragment',
    favicon: 'https://site.test:8443/old-favicon.png',
    coverPath: '',
    visitedSessions: [],
    openWith: { mode: 'program', programId: 'owned-browser', retained: { profile: 'before' } },
    isFavorite: false,
    ...overrides,
  })
}

function cloneRows(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return JSON.parse(JSON.stringify(rows)) as Array<Record<string, unknown>>
}

function flatten(items: MenuItem[]): MenuItem[] {
  return items.flatMap(item => [item, ...(item.children ? flatten(item.children) : [])])
}

function menuItemsOf(wrapper: VueWrapper): MenuItem[] {
  const menu = wrapper.findComponent(FunContextMenu)
  if (!menu.exists() || !menu.props('visible')) throw new Error('Real FunContextMenu is not open')
  return menu.props('menuItems') as MenuItem[]
}

function menuRow(label: string): HTMLElement {
  const row = Array.from(document.body.querySelectorAll<HTMLElement>('.fun-context-item'))
    .find(element => element.querySelector('.fun-context-label')?.textContent === label)
  if (!row) throw new Error(`Context menu row is missing: ${label}`)
  return row
}

function mediaCardFor(wrapper: VueWrapper, resource: Website) {
  const card = wrapper.findAllComponents(MediaCard)
    .find(candidate => toRaw(candidate.props('item')) === toRaw(resource))
  if (!card) throw new Error(`MediaCard is missing for ${String(resource.id.value)}`)
  return card
}

function mountWebsiteDetail(item: Website): VueWrapper {
  const wrapper = mount(DetailPanel, {
    props: { item, type: 'website', visible: true, embedded: true },
    global: { stubs: { 'fun-rate': simpleStub(), 'fun-tag': simpleStub() } },
  })
  wrappers.add(wrapper)
  return wrapper
}

async function openMenu(wrapper: VueWrapper, resource: Website): Promise<MenuItem[]> {
  await nextTick()
  const card = mediaCardFor(wrapper, resource)
  expect(card.element.matches('[data-myhub-media-card]')).toBe(true)
  card.element.dispatchEvent(new MouseEvent('contextmenu', {
    bubbles: true, cancelable: true, button: 2, clientX: 110, clientY: 130,
  }))
  await nextTick()
  await flushPromises()
  return menuItemsOf(wrapper)
}

async function clickMenuKey(wrapper: VueWrapper, key: string): Promise<void> {
  const item = flatten(menuItemsOf(wrapper)).find(candidate => candidate.key === key)
  if (!item) throw new Error(`Menu key is missing: ${key}`)
  menuRow(item.label).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await nextTick()
  await flushPromises()
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

async function mountWebsiteLibrary(options: {
  folderWindowScope?: { folderId: string; pageId: string } | null
  folderRows?: Array<Record<string, unknown>>
  childRowsByFolder?: Map<string, Array<Record<string, unknown>>>
} = {}) {
  let childRowsByFolder = new Map<string, Array<Record<string, unknown>>>(
    [...(options.childRowsByFolder ?? new Map())].map(([id, rows]) => [id, cloneRows(rows)]),
  )
  const pageRows = new Map<string, Array<Record<string, unknown>>>()
  const folderRows = options.folderRows ?? []
  const api: Record<string, any> = {
    readJsonFile: vi.fn(async (path: string) => {
      if (path === 'configs/pages/pageOrder.json') return { success: true, data: PAGE_ORDER }
      if (path === 'configs/pages/WebsitePage.json') return { success: true, data: PAGE_CONFIG }
      if (path === 'configs/pages/VideoPage.json') return { success: true, data: VIDEO_PAGE_CONFIG }
      return { success: false, error: 'not found' }
    }),
    writeJsonFile: vi.fn(async () => ({ success: true })),
    sqliteGetPageData: vi.fn(async (pageId: string) => ({ ok: true, data: cloneRows(pageRows.get(pageId) ?? []) })),
    sqliteSavePageResources: vi.fn(async (pageId: string, rows: Array<Record<string, unknown>>) => {
      pageRows.set(pageId, cloneRows(rows))
      return { ok: true }
    }),
    sqliteSaveResource: vi.fn(async (resourceType: string, row: Record<string, unknown>) => {
      for (const [folderId, rows] of childRowsByFolder.entries()) {
        const index = rows.findIndex(candidate =>
          String(candidate.id) === String(row.id) && String(candidate.resourceType) === resourceType,
        )
        if (index >= 0) {
          const updated = [...rows]
          updated[index] = JSON.parse(JSON.stringify(row))
          childRowsByFolder.set(folderId, updated)
          break
        }
      }
      return { ok: true }
    }),
    sqliteDeleteResource: vi.fn(async () => ({ ok: true })),
    sqliteAddResourceToPage: vi.fn(async () => ({ ok: true })),
    folderList: vi.fn(async () => ({ ok: true, data: cloneRows(folderRows) })),
    folderChildren: vi.fn(async ({ folderId }: { folderId: string }) => ({
      ok: true,
      data: cloneRows(childRowsByFolder.get(folderId) ?? []),
    })),
    folderTreeChildren: vi.fn(async () => ({ ok: true, data: [] })),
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
    resolveResourcePath: vi.fn(async (_binding: unknown, path?: string) => ({
      success: true, status: 'AVAILABLE', resolvedPath: path ?? null, binding: null,
    })),
    listImageFiles: vi.fn(async () => ({ success: true, files: [] })),
    listImageFilesInArchive: vi.fn(async () => ({ success: true, files: [] })),
    getResourceOpenWithOptions: vi.fn(async () => ({
      success: true,
      defaultChoice: { mode: 'system' },
      effectiveChoice: { mode: 'system' },
      programs: [],
      legacy: false,
    })),
    openResourceWith: vi.fn(async () => ({ success: true, disposition: 'external', mode: 'system' })),
    openExternal: vi.fn(async () => ({ success: true })),
    showNotification: vi.fn(async () => ({ success: true })),
    openFolder: vi.fn(async () => ({ success: true })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ success: true, exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, isFile: true, size: 1 })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'favicon-owned-activity' } })),
    onFoldersChanged: vi.fn(() => () => {}),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
    onResourceFavoriteChanged: vi.fn(() => () => {}),
    favoriteSet: vi.fn(async () => ({ ok: true })),
  }
  const owner = activeFixtureOwner
  const requireCurrentFixture = () => {
    if (!owner || activeFixtureOwner !== owner || window.electronAPI !== api) {
      throw new Error('Website library fixture has already been disposed')
    }
  }
  Object.assign(window, { electronAPI: api })

  const { default: GenericResourceView } = await import('../../components/MyhubResourceView.vue')
  const { pageConfigLoader } = await import('../../configs/pages/PageConfigLoader.ts')
  requireCurrentFixture()
  await pageConfigLoader.ready()
  requireCurrentFixture()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/websites', name: 'websites', component: { template: '<div />' } },
      { path: '/videos', name: 'videos', component: { template: '<div />' } },
      { path: '/search', name: 'search', component: { template: '<div />' } },
    ],
  })
  await router.push('/websites')
  await router.isReady()
  requireCurrentFixture()
  const wrapper = mount(GenericResourceView, {
    props: options.folderWindowScope
      ? { resourceType: 'Website', pageConfig: PAGE_CONFIG, folderWindowScope: options.folderWindowScope, workspaceTabState: null }
      : { resourceType: 'Website' },
    global: {
      plugins: [router, i18n, createPinia()],
      components: { 'fun-card': FunCard, 'fun-context-menu': FunContextMenu },
      stubs: {
        AdaptiveWorkspaceShell: { template: '<div><slot name="header" /><slot name="left" /><slot name="main" /><slot name="right" /></div>' },
        AppPageHeader: simpleStub(),
        LibraryPageFrame: simpleStub(),
        ResourceContextPanel: simpleStub(),
        ResourceLibraryContextContent: simpleStub(),
        ResourceLibraryFolderTree: simpleStub(),
        TypeCapsuleBar: simpleStub(),
        FilterSidebar: simpleStub(),
        AppIcon: simpleStub('<span />'),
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
        FolderChildrenGrid: false,
        FolderTreeChildren: false,
        FolderBreadcrumb: simpleStub(),
        FolderDeleteConfirmDialog: simpleStub(),
        FolderPickerDialog: simpleStub(),
        ResourceFolderCard: simpleStub(),
        FolderVideosGrid: simpleStub(),
        ResourceOpenWithDialog: simpleStub(),
        ResourcesEditDialog: simpleStub(),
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
  if (!options.folderWindowScope) {
    // The page starts its folder load after its initial resource collection has settled.
    await vi.waitFor(() => expect(api.folderList).toHaveBeenCalled())
  }
  await flushPromises()
  await nextTick()
  requireCurrentFixture()
  return {
    wrapper,
    router,
    api,
    setChildren(folderId: string, rows: Array<Record<string, unknown>>) {
      childRowsByFolder.set(folderId, cloneRows(rows))
    },
  }
}

beforeAll(async () => {
  // Load the page module once. Each fixture still loads config with its own preload API.
  await import('../../components/MyhubResourceView.vue')
})

beforeEach(() => {
  activeFixtureOwner = Symbol()
  previousElectronApi = (window as any).electronAPI
  previousLocale = i18n.global.locale.value
  i18n.global.locale.value = 'zh-CN'
  setActivePinia(createPinia())
  ControlledImage.instances = []
  vi.stubGlobal('Image', ControlledImage)
})

afterEach(async () => {
  activeFixtureOwner = undefined
  for (const wrapper of [...wrappers].reverse()) {
    if (wrapper.exists()) wrapper.unmount()
  }
  wrappers.clear()
  await nextTick()
  i18n.global.locale.value = previousLocale
  if (previousElectronApi === undefined) Reflect.deleteProperty(window, 'electronAPI')
  else Object.assign(window, { electronAPI: previousElectronApi })
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('website refresh favicon menu owner', () => {
  it('uses only the website origin, preserves its port, and accepts a candidate only after load and decode', async () => {
    const manager = new WebsiteManager()
    const input = 'https://user:secret@site.test:8443/private/path?token=secret#fragment'
    const candidates = manager.getFaviconUrl(input, 'owned-generation')
    expect(candidates).toEqual([
      'https://site.test:8443/favicon.ico?__grm_favicon_refresh=owned-generation',
      'https://site.test:8443/favicon-32x32.png?__grm_favicon_refresh=owned-generation',
      'https://site.test:8443/favicon-16x16.png?__grm_favicon_refresh=owned-generation',
      'https://site.test:8443/apple-touch-icon.png?__grm_favicon_refresh=owned-generation',
    ])
    expect(candidates.join('\n')).not.toMatch(/secret|google|github|duckduckgo/i)
    expect(manager.getFaviconUrl('file:///owned/path')).toEqual([])

    const resultPromise = manager.loadBestFaviconUrl(input, { refreshGeneration: 'owned-generation' })
    expect(ControlledImage.instances).toHaveLength(1)
    expect(ControlledImage.instances[0].src).toBe(candidates[0])
    expect(ControlledImage.instances[0].referrerPolicy).toBe('no-referrer')
    ControlledImage.instances[0].fail()
    await flushPromises()
    expect(ControlledImage.instances).toHaveLength(2)
    expect(ControlledImage.instances[1].src).toBe(candidates[1])
    ControlledImage.instances[1].decode.mockRejectedValueOnce(new Error('owned decode failure'))
    ControlledImage.instances[1].load()
    await flushPromises()
    expect(ControlledImage.instances).toHaveLength(3)
    expect(ControlledImage.instances[2].src).toBe(candidates[2])
    ControlledImage.instances[2].load()
    await flushPromises()
    await expect(resultPromise).resolves.toEqual({ ok: true, url: candidates[2] })
    expect(ControlledImage.instances[1].decode).toHaveBeenCalledTimes(1)
  })

  it('stops the candidate sequence at one eight-second total deadline', async () => {
    vi.useFakeTimers()
    try {
      const manager = new WebsiteManager()
      const resultPromise = manager.loadBestFaviconUrl('https://deadline.test/')
      expect(ControlledImage.instances).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(8_000)
      await expect(resultPromise).resolves.toEqual({ ok: false, reason: 'timeout' })
      expect(ControlledImage.instances).toHaveLength(1)
      expect(ControlledImage.instances[0].src).toBe('')
    } finally {
      vi.useRealTimers()
    }
  })

  it('saves from the real Website card menu and projects only after the page ACK', async () => {
    const mounted = await mountWebsiteLibrary()
    const website = makeWebsite('root-site')
    const coveredWebsite = makeWebsite('covered-site', {
      coverPath: 'C:\\Owned\\selected-cover.png',
      favicon: 'https://site.test:8443/covered-old.png',
    })
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, website, coveredWebsite)
    await nextTick()

    const websiteCard = mediaCardFor(mounted.wrapper, website)
    const coveredCard = mediaCardFor(mounted.wrapper, coveredWebsite)
    expect(websiteCard.vm.coverImagePath).toBe(website.favicon.value)
    expect(coveredCard.vm.coverImagePath).toBe(coveredWebsite.coverPath.value)

    const items = await openMenu(mounted.wrapper, website)
    expect(flatten(items).map(item => item.key)).toContain('refresh-favicon')
    const pageAck = deferred<{ ok: boolean }>()
    mounted.api.sqliteSavePageResources.mockImplementation(async () => pageAck.promise)
    await clickMenuKey(mounted.wrapper, 'refresh-favicon')
    expect(ControlledImage.instances).toHaveLength(1)

    // Mount the independent projections after the menu has dispatched, while the write is still pending.
    const websiteDetail = mountWebsiteDetail(website)
    const coveredDetail = mountWebsiteDetail(coveredWebsite)
    expect(websiteDetail.get('.detail-image img').attributes('src')).toBe(website.favicon.value)
    expect(coveredDetail.get('.detail-image img').attributes('src')).toBe('file:///C:/Owned/selected-cover.png')

    const latestOpenWith = {
      mode: 'program',
      programId: 'latest-browser',
      retained: { profile: { name: 'latest profile' } },
    }
    website.openWith.value = latestOpenWith as any
    website.isFavorite.value = true
    website.visitedSessions.value = ['latest-visit']
    ControlledImage.instances[0].load()
    await flushPromises()

    expect(mounted.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    const [pageId, savedRows] = mounted.api.sqliteSavePageResources.mock.calls[0] as [string, Array<Record<string, unknown>>]
    expect(pageId).toBe('websites')
    expect(savedRows[0]).toMatchObject({
      id: 'root-site',
      resourceType: 'website',
      favicon: 'https://site.test:8443/favicon.ico?__grm_favicon_refresh=1',
      coverPath: '',
      openWith: latestOpenWith,
      isFavorite: true,
      visitedSessions: ['latest-visit'],
    })
    expect(savedRows[1]).toMatchObject({
      id: 'covered-site',
      favicon: 'https://site.test:8443/covered-old.png',
      coverPath: 'C:\\Owned\\selected-cover.png',
    })
    expect(website.favicon.value).toBe('https://site.test:8443/old-favicon.png')
    expect(websiteCard.vm.coverImagePath).toBe('https://site.test:8443/old-favicon.png')
    expect(websiteDetail.get('.detail-image img').attributes('src')).toBe('https://site.test:8443/old-favicon.png')
    expect(coveredDetail.get('.detail-image img').attributes('src')).toBe('file:///C:/Owned/selected-cover.png')

    pageAck.resolve({ ok: true })
    await flushPromises()
    await nextTick()
    expect(website.favicon.value).toBe('https://site.test:8443/favicon.ico?__grm_favicon_refresh=1')
    expect(websiteCard.vm.coverImagePath).toBe(website.favicon.value)
    expect(websiteDetail.get('.detail-image img').attributes('src')).toBe(website.favicon.value)
    expect(coveredCard.vm.coverImagePath).toBe(coveredWebsite.coverPath.value)
    expect(coveredDetail.get('.detail-image img').attributes('src')).toBe('file:///C:/Owned/selected-cover.png')
  })

  it('uses scoped-window and cache-only resource savers without falling back to a page save', async () => {
    const scopedWebsite = makeWebsite('scoped-site').getSaveData()
    const scoped = await mountWebsiteLibrary({
      folderWindowScope: { folderId: 'owned-scoped-folder', pageId: 'websites' },
      childRowsByFolder: new Map([['owned-scoped-folder', [scopedWebsite]]]),
    })
    const scopedResource = scoped.wrapper.vm.items[0] as Website
    expect(scopedResource).toBeTruthy()
    const scopedItems = await openMenu(scoped.wrapper, scopedResource)
    expect(flatten(scopedItems).map(item => item.key)).toContain('refresh-favicon')
    await clickMenuKey(scoped.wrapper, 'refresh-favicon')
    expect(ControlledImage.instances).toHaveLength(1)
    ControlledImage.instances[0].load()
    await flushPromises()
    expect(scoped.api.sqliteSaveResource).toHaveBeenCalledWith('website', expect.objectContaining({
      id: 'scoped-site',
      favicon: 'https://site.test:8443/favicon.ico?__grm_favicon_refresh=1',
      openWith: scopedResource.openWith.value,
    }))
    expect(scoped.api.sqliteSavePageResources).not.toHaveBeenCalled()
    scoped.wrapper.unmount()
    wrappers.delete(scoped.wrapper)

    ControlledImage.instances = []
    const cacheFolderId = 'owned-cache-folder'
    const cacheSource = {
      ...makeWebsite('cache-site', { parentFolderId: cacheFolderId }).getSaveData(),
      parentFolderId: cacheFolderId,
    }
    const cache = await mountWebsiteLibrary({
      folderRows: [{
        id: cacheFolderId,
        name: 'Owned cache folder',
        pageId: 'websites',
        resourceType: 'website',
        parentFolderId: null,
        tags: [],
      }],
      childRowsByFolder: new Map([[cacheFolderId, [cacheSource]]]),
    })
    await (cache.wrapper.vm.folderTree as any).expand(cacheFolderId, 'websites')
    await flushPromises()
    await nextTick()
    const cacheCard = cache.wrapper.findAllComponents(MediaCard).find(candidate =>
      String(Website.extractPrimitiveValue((candidate.props('item') as Website).id)) === 'cache-site',
    )
    expect(cacheCard).toBeTruthy()
    const cacheResource = cacheCard!.props('item') as Website
    const cacheItems = await openMenu(cache.wrapper, cacheResource)
    expect(flatten(cacheItems).map(item => item.key)).toContain('refresh-favicon')
    await clickMenuKey(cache.wrapper, 'refresh-favicon')
    expect(ControlledImage.instances).toHaveLength(1)
    ControlledImage.instances[0].load()
    await flushPromises()
    await nextTick()
    expect(cache.api.sqliteSaveResource).toHaveBeenCalledTimes(1)
    expect(cache.api.sqliteSaveResource).toHaveBeenCalledWith('website', expect.objectContaining({
      id: 'cache-site',
      favicon: 'https://site.test:8443/favicon.ico?__grm_favicon_refresh=1',
    }))
    expect(cache.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(cacheResource.favicon.value).toBe('https://site.test:8443/favicon.ico?__grm_favicon_refresh=1')
    const persistedCacheSource = (cache.wrapper.vm.folderTree.childrenCache.value.get(cacheFolderId).resources as Array<Record<string, unknown>>)[0]
    expect(persistedCacheSource.favicon).toBe('https://site.test:8443/favicon.ico?__grm_favicon_refresh=1')
  })

  it('invalidates an in-flight A request when the page replaces it with same-id B', async () => {
    const mounted = await mountWebsiteLibrary()
    const resourceA = makeWebsite('same-site')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, resourceA)
    await nextTick()
    await openMenu(mounted.wrapper, resourceA)
    await clickMenuKey(mounted.wrapper, 'refresh-favicon')
    expect(ControlledImage.instances).toHaveLength(1)

    await openMenu(mounted.wrapper, resourceA)
    await clickMenuKey(mounted.wrapper, 'refresh-favicon')
    expect(ControlledImage.instances).toHaveLength(1)

    const resourceB = makeWebsite('same-site', { favicon: 'https://site.test:8443/B-old.png' })
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, resourceB)
    await nextTick()
    await flushPromises()
    expect(ControlledImage.instances[0].onload).toBeNull()
    ControlledImage.instances[0].load()
    await flushPromises()

    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(resourceA.favicon.value).toBe('https://site.test:8443/old-favicon.png')
    expect(resourceB.favicon.value).toBe('https://site.test:8443/B-old.png')
  })

  it('does not project an already-submitted A write onto same-id B after a late ACK', async () => {
    const mounted = await mountWebsiteLibrary()
    const resourceA = makeWebsite('late-ack-site')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, resourceA)
    await nextTick()
    const pageAck = deferred<{ ok: boolean }>()
    mounted.api.sqliteSavePageResources.mockImplementation(async () => pageAck.promise)
    const toast = vi.spyOn(notify, 'toast')
    toast.mockClear()

    await openMenu(mounted.wrapper, resourceA)
    await clickMenuKey(mounted.wrapper, 'refresh-favicon')
    ControlledImage.instances[0].load()
    await flushPromises()
    expect(mounted.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(mounted.api.sqliteSavePageResources.mock.calls[0][1][0].favicon)
      .toBe('https://site.test:8443/favicon.ico?__grm_favicon_refresh=1')

    const resourceB = makeWebsite('late-ack-site', { favicon: 'https://site.test:8443/B-old.png' })
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, resourceB)
    await nextTick()
    pageAck.resolve({ ok: true })
    await flushPromises()

    expect(resourceA.favicon.value).toBe('https://site.test:8443/old-favicon.png')
    expect(resourceB.favicon.value).toBe('https://site.test:8443/B-old.png')
    expect(toast).not.toHaveBeenCalledWith('success', '刷新图标', expect.any(String))
  })

  it('keeps the old favicon when the page save does not acknowledge the candidate', async () => {
    const mounted = await mountWebsiteLibrary()
    const website = makeWebsite('failed-save-site')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, website)
    await nextTick()
    mounted.api.sqliteSavePageResources.mockImplementation(async () => ({ ok: false }))
    const toast = vi.spyOn(notify, 'toast')
    toast.mockClear()

    await openMenu(mounted.wrapper, website)
    await clickMenuKey(mounted.wrapper, 'refresh-favicon')
    expect(ControlledImage.instances).toHaveLength(1)
    ControlledImage.instances[0].load()
    await flushPromises()

    expect(mounted.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(website.favicon.value).toBe('https://site.test:8443/old-favicon.png')
    expect(mediaCardFor(mounted.wrapper, website).vm.coverImagePath).toBe('https://site.test:8443/old-favicon.png')
    expect(toast).toHaveBeenCalledTimes(1)
    expect(toast).toHaveBeenCalledWith('error', '刷新图标', '保存失败，原图标已保留')
  })

  it('keeps the old favicon when the page save rejects', async () => {
    const mounted = await mountWebsiteLibrary()
    const website = makeWebsite('rejected-save-site')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, website)
    await nextTick()
    mounted.api.sqliteSavePageResources.mockRejectedValue(new Error('owned save rejection'))
    const toast = vi.spyOn(notify, 'toast')
    toast.mockClear()

    await openMenu(mounted.wrapper, website)
    await clickMenuKey(mounted.wrapper, 'refresh-favicon')
    expect(ControlledImage.instances).toHaveLength(1)
    ControlledImage.instances[0].load()
    await flushPromises()

    expect(mounted.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(website.favicon.value).toBe('https://site.test:8443/old-favicon.png')
    expect(mediaCardFor(mounted.wrapper, website).vm.coverImagePath).toBe('https://site.test:8443/old-favicon.png')
    expect(toast).toHaveBeenCalledTimes(1)
    expect(toast).toHaveBeenCalledWith('error', '刷新图标', '保存失败，原图标已保留')
  })

  it('cancels the request when the original website URL changes before load', async () => {
    const mounted = await mountWebsiteLibrary()
    const website = makeWebsite('changed-url-site')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, website)
    await nextTick()
    await openMenu(mounted.wrapper, website)
    await clickMenuKey(mounted.wrapper, 'refresh-favicon')
    expect(ControlledImage.instances).toHaveLength(1)

    const currentWebsite = mounted.wrapper.vm.items[0] as Website
    currentWebsite.resourcePath.value = 'https://new-site.test/private?different=secret'
    await nextTick()
    expect(ControlledImage.instances[0].onload).toBeNull()
    ControlledImage.instances[0].load()
    await flushPromises()

    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(website.favicon.value).toBe('https://site.test:8443/old-favicon.png')
  })

  it('cancels the request when the active resource page changes before load', async () => {
    const mounted = await mountWebsiteLibrary()
    const website = makeWebsite('page-switch-site')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, website)
    await nextTick()
    await openMenu(mounted.wrapper, website)
    await clickMenuKey(mounted.wrapper, 'refresh-favicon')
    expect(ControlledImage.instances).toHaveLength(1)

    await mounted.router.push('/videos')
    await mounted.wrapper.setProps({ resourceType: 'Video' })
    await nextTick()
    await flushPromises()
    expect(ControlledImage.instances[0].onload).toBeNull()
    ControlledImage.instances[0].load()
    await flushPromises()

    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(website.favicon.value).toBe('https://site.test:8443/old-favicon.png')
  })

  it('aborts the owned image callback on unmount and never saves a late result', async () => {
    const mounted = await mountWebsiteLibrary()
    const website = makeWebsite('unmounted-site')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, website)
    await nextTick()
    await openMenu(mounted.wrapper, website)
    await clickMenuKey(mounted.wrapper, 'refresh-favicon')
    expect(ControlledImage.instances).toHaveLength(1)

    mounted.wrapper.unmount()
    wrappers.delete(mounted.wrapper)
    expect(ControlledImage.instances[0].onload).toBeNull()
    ControlledImage.instances[0].load()
    await flushPromises()

    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(website.favicon.value).toBe('https://site.test:8443/old-favicon.png')
  })
})
