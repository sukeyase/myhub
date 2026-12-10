import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { defineComponent, nextTick, toRaw } from 'vue'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import { Manga } from '../../configs/resources/manga.ts'
import { Website } from '../../configs/resources/website.ts'
import { useResourceLibraryActions } from '../../composables/useResourceLibraryActions'
import type { ActionExecutionResult } from '../../utils/ResourceActionHandlers'
import BaseView from '../../components/BaseView.vue'
import MediaCard from '../../components/MediaCard.vue'
import ResourceOpenWithDialog from '../../components/ResourceOpenWithDialog.vue'
import FunContextMenu from '../../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import type { ResourceOpenWithOptionsRequest } from '../../types/resourceOpenWith'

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

const PAGE_CONFIG: PageConfig = {
  id: 'websites', name: '网站', icon: '', description: '', settingsKey: 'websites',
  defaultPageSize: 24, resourceTypes: ['Website'], type: 'Website',
  displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
  sortOptions: [{ id: 'name-asc', label: '名称', field: 'name', order: 'asc' }],
  emptyStateConfig: { icon: '', title: '暂无网站', description: '', buttonText: '添加', buttonAction: '' },
  filterConfig: [],
  dialogConfig: { addTitle: '添加网站', editTitle: '编辑网站', addButtonText: '添加', editButtonText: '保存' },
  toolbarConfig: { items: [] },
}
const VIDEO_PAGE_CONFIG: PageConfig = {
  ...PAGE_CONFIG,
  id: 'videos', name: '视频', settingsKey: 'videos', resourceTypes: ['Video'], type: 'Video',
}
const MANGA_PAGE_CONFIG: PageConfig = {
  ...PAGE_CONFIG,
  id: 'images', name: '漫画', settingsKey: 'image', resourceTypes: ['Manga'], type: 'Manga',
}
const GAME_PAGE_CONFIG: PageConfig = {
  ...PAGE_CONFIG,
  id: 'games', name: '游戏', settingsKey: 'games', resourceTypes: ['Game'], type: 'Game',
}
const PAGE_ORDER = [
  { fileName: 'WebsitePage.json', order: 1, isDefault: true, isHidden: false },
  { fileName: 'VideoPage.json', order: 2, isDefault: true, isHidden: false },
  { fileName: 'GamePage.json', order: 3, isDefault: true, isHidden: false },
  { fileName: 'ImagePage.json', order: 4, isDefault: true, isHidden: false },
]
const wrappers = new Set<VueWrapper>()
let previousElectronApi: unknown

function simpleStub(template = '<div><slot /></div>') {
  return { template }
}

const FunCardStub = defineComponent({
  name: 'FunCard',
  emits: ['click', 'contextmenu'],
  template: '<div class="fun-card-stub" @click="$emit(\'click\', $event)" @contextmenu="$emit(\'contextmenu\', $event)"><slot /></div>',
})

function makeWebsite(id: string, openWith: unknown = null, name = `QA Website ${id}`): Website {
  return Website.fromJSON({
    id,
    name,
    description: '',
    tags: [],
    resourceType: 'website',
    resourcePath: `https://owned.test/${id}?token=owned`,
    visitedSessions: [],
    openWith,
    isFavorite: false,
  })
}

function makeManga(id: string, path = `D:\\Owned\\${id}.cbz`): Manga {
  return Manga.fromJSON({
    id,
    name: `QA Manga ${id}`,
    description: '',
    tags: [],
    resourceType: 'manga',
    resourcePath: path,
    // These viewer tests own the archive request count. Metadata was already measured.
    pagesCount: 1,
    storageBinding: null,
    visitedSessions: [],
    openWith: null,
    isFavorite: false,
  })
}

function flatten(items: MenuItem[]): MenuItem[] {
  return items.flatMap(item => [item, ...(item.children ? flatten(item.children) : [])])
}

function renderedMenuItems(wrapper: VueWrapper): MenuItem[] {
  const menu = wrapper.findComponent(FunContextMenu)
  if (!menu.exists() || !menu.props('visible')) throw new Error('Real FunContextMenu is not open')
  return menu.props('menuItems') as MenuItem[]
}

function menuEntryDom(label: string): HTMLElement {
  const match = Array.from(document.body.querySelectorAll<HTMLElement>('.fun-context-item'))
    .find(element => element.querySelector('.fun-context-label')?.textContent === label)
  if (!match) throw new Error(`Rendered menu entry missing: ${label}`)
  return match
}

async function openMenu(wrapper: VueWrapper, resource: BaseResources): Promise<MenuItem[]> {
  const card = wrapper.findAllComponents(MediaCard)
    .find(candidate => toRaw(candidate.props('item')) === toRaw(resource))
  if (!card) throw new Error('Website MediaCard was not rendered')
  await card.trigger('contextmenu', { button: 2, clientX: 100, clientY: 120 })
  await nextTick()
  await flushPromises()
  return renderedMenuItems(wrapper)
}

async function clickMenuKey(wrapper: VueWrapper, key: string): Promise<void> {
  const item = flatten(renderedMenuItems(wrapper)).find(candidate => candidate.key === key)
  if (!item) throw new Error(`Menu key missing: ${key}`)
  menuEntryDom(item.label).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await nextTick()
  await flushPromises()
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

async function mountWebsiteLibrary(options: {
  getOptions?: (request: unknown) => Promise<unknown>
  openResourceWith?: (request: unknown) => Promise<unknown>
  pageType?: 'Website' | 'Video' | 'Game' | 'Manga'
  folderRows?: Array<Record<string, unknown>>
  childRows?: Array<Record<string, unknown>>
} = {}) {
  const pageConfig = options.pageType === 'Video' ? VIDEO_PAGE_CONFIG
    : options.pageType === 'Game' ? GAME_PAGE_CONFIG
      : options.pageType === 'Manga' ? MANGA_PAGE_CONFIG : PAGE_CONFIG
  const pageRows = new Map<string, Array<Record<string, unknown>>>()
  const folderRows = options.folderRows ?? []
  let storedChildRows = structuredClone(options.childRows ?? [])
  const api: Record<string, any> = {
    readJsonFile: vi.fn(async (path: string) => {
      if (path === 'configs/pages/pageOrder.json') return { success: true, data: PAGE_ORDER }
      if (path === 'configs/pages/WebsitePage.json') return { success: true, data: PAGE_CONFIG }
      if (path === 'configs/pages/VideoPage.json') return { success: true, data: VIDEO_PAGE_CONFIG }
      if (path === 'configs/pages/GamePage.json') return { success: true, data: GAME_PAGE_CONFIG }
      if (path === 'configs/pages/ImagePage.json') return { success: true, data: MANGA_PAGE_CONFIG }
      return { success: false, error: 'not found' }
    }),
    writeJsonFile: vi.fn(async () => ({ success: true })),
    sqliteGetPageData: vi.fn(async (pageId: string) => ({ ok: true, data: structuredClone(pageRows.get(pageId) ?? []) })),
    sqliteSavePageResources: vi.fn(async (pageId: string, rows: Array<Record<string, unknown>>) => {
      pageRows.set(pageId, structuredClone(rows))
      return { ok: true }
    }),
    sqliteSaveResource: vi.fn(async (_type: string, row: Record<string, unknown>) => {
      for (const [pageId, rows] of pageRows.entries()) {
        if (rows.some(existing => String(existing.id) === String(row.id) && String(existing.resourceType) === _type)) {
          pageRows.set(pageId, [...rows.filter(existing => !(String(existing.id) === String(row.id) && String(existing.resourceType) === _type)), structuredClone(row)])
          break
        }
      }
      return { ok: true }
    }),
    sqliteDeleteResource: vi.fn(async () => ({ ok: true })),
    sqliteAddResourceToPage: vi.fn(async () => ({ ok: true })),
    folderList: vi.fn(async () => ({ ok: true, data: structuredClone(folderRows) })),
    folderChildren: vi.fn(async () => ({ ok: true, data: structuredClone(storedChildRows) })),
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
    listImageFiles: vi.fn(async (path: string) => ({ success: true, files: [`${path}\\page-01.jpg`] })),
    listImageFilesInArchive: vi.fn(async (_path: string) => ({ success: true, files: ['owned-page-01.jpg'] })),
    getResourceOpenWithOptions: vi.fn(async request => options.getOptions
      ? options.getOptions(request)
      : ({
          success: true,
          defaultChoice: { mode: 'system' },
          effectiveChoice: { mode: 'system' },
          programs: [{ id: 'browser-owned', label: 'Owned Browser' }],
          legacy: false,
        })),
    openResourceWith: vi.fn(async request => options.openResourceWith
      ? options.openResourceWith(request)
      : ({ success: true, disposition: 'external', mode: 'system' })),
    openExternal: vi.fn(async () => ({ success: true })),
    showNotification: vi.fn(async () => ({ success: true })),
    openFolder: vi.fn(async () => ({ success: true })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ success: true, exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, isFile: true, size: 1 })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'owned-activity' } })),
    onFoldersChanged: vi.fn(() => () => {}),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
    onResourceFavoriteChanged: vi.fn(() => () => {}),
    favoriteSet: vi.fn(async () => ({ ok: true })),
  }
  Object.assign(window, { electronAPI: api })

  const { default: GenericResourceView } = await import('../../components/MyhubResourceView.vue')
  const { pageConfigLoader } = await import('../../configs/pages/PageConfigLoader.ts')
  await pageConfigLoader.ready()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/websites', name: 'websites', component: { template: '<div />' } },
      { path: '/videos', name: 'videos', component: { template: '<div />' } },
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/images', name: 'images', component: { template: '<div />' } },
      { path: '/search', name: 'search', component: { template: '<div />' } },
    ],
  })
  await router.push(`/${pageConfig.id}`)
  await router.isReady()
  const i18n = createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: {
      'zh-CN': {
        settings: { openWith: {
          temporary: {
            title: '本次打开方式', onlyThisTime: '仅本次，不更改默认', open: '打开', cancel: '取消',
            empty: '没有可用选择', loading: '读取中', loadFailed: '读取失败', openFailed: '打开失败',
          },
          mode: {
            internalViewer: '本应用查看器', internalPlayer: '内置播放器', system: '系统默认程序',
            systemBrowser: '系统默认浏览器',
          },
          status: { invalidChoice: '打开方式无效', programRemoved: '程序已移除' },
          errors: {
            invalidRequest: '请求无效', invalidSettings: '设置无效', invalidChoice: '选择无效',
            settingsReadFailed: '设置读取失败', programNotFound: '程序已移除', programKindMismatch: '程序不匹配',
            programUnavailable: '程序不可用', targetInvalid: '目标无效', targetUnavailable: '目标不可用',
            dispatchFailed: '打开失败', unsupportedPlatform: '平台不支持', apiUnavailable: '接口不可用', unauthorized: '未授权',
          },
        } },
        home: { favoriteToggleOff: '收藏', favoriteToggleOn: '取消收藏' },
        categories: { contextMenu: { manage: '管理分类', batchAdd: '批量增加分类', batchRemove: '批量移出分类' } },
        common: { detail: { rightEmptyHint: '选择资源查看详情' } },
      },
    },
  })
  const simple = (template = '<div><slot /></div>') => ({ template })
  const contextContentStub = defineComponent({
    name: 'ResourceLibraryContextContent',
    props: { selectedItem: { type: Object, default: null } },
    emits: ['action', 'group-member-select'],
    template: '<div data-testid="context-content"><button type="button" data-testid="detail-primary" @click="$emit(\'action\', \'visit\', selectedItem)">open detail action</button><slot name="extra" /></div>',
  })
  const wrapper = mount(GenericResourceView, {
    props: { resourceType: pageConfig.type, pageConfig },
    global: {
      plugins: [router, i18n, createPinia()],
      components: { 'fun-context-menu': FunContextMenu },
      stubs: {
        AdaptiveWorkspaceShell: {
          props: ['pageId', 'pageType'],
          setup() { return { closePanel: vi.fn() } },
          template: '<div><slot name="header" /><slot name="left" /><slot name="main" /><slot name="right" :closePanel="closePanel" /></div>',
        },
        AppPageHeader: simple(),
        LibraryPageFrame: { template: '<div><slot name="categories" /><slot /></div>' },
        ResourceContextPanel: { template: '<div><slot /></div>' },
        ResourceLibraryContextContent: contextContentStub,
        ResourceLibraryFolderTree: simple(),
        TypeCapsuleBar: simple(),
        FilterSidebar: simple(),
        AppIcon: simple('<span />'),
        'fun-card': defineComponent({ name: 'FunCard', emits: ['click', 'contextmenu'], template: '<div @click="$emit(\'click\', $event)" @contextmenu="$emit(\'contextmenu\', $event)"><slot /></div>' }),
        'fun-tag': simple('<span />'),
        AlbumPagesGrid: simple(), ComicViewer: simple(), PdfReader: simple(), TextReader: simple(),
        EbookReader: simple(), ContentView: simple(), PathUpdateDialog: simple(), ScraperUpdateDialog: simple(),
        ResourceFolderEditDialog: simple(), ExpandableResourceFolderCard: simple(), FolderChildrenGrid: simple(),
        FolderTreeChildren: false, FolderBreadcrumb: simple(), FolderDeleteConfirmDialog: simple(),
        FolderPickerDialog: simple(), ResourceFolderCard: simple(), FolderVideosGrid: simple(),
        BatchAddTagDialog: simple(), BatchDeleteTagDialog: simple(), BatchDeleteConfirmDialog: simple(),
        CategoryPickerDialog: simple(), BookmarkImportDialog: simple(), GroupCreateDialog: simple(),
        GroupMergeConfirmDialog: simple(), GroupSplitDialog: simple(), MediaGroupDetailPanel: simple(),
        RecommendationSection: simple(),
      },
    },
    attachTo: document.body,
  })
  wrappers.add(wrapper)
  await flushPromises()
  await nextTick()
  return {
    wrapper,
    api,
    pageConfig,
    setPageRows: (pageId: string, rows: Array<Record<string, unknown>>) => pageRows.set(pageId, structuredClone(rows)),
    replaceChildRows: (rows: Array<Record<string, unknown>>) => { storedChildRows = structuredClone(rows) },
  }
}

beforeEach(() => {
  previousElectronApi = (window as any).electronAPI
  setActivePinia(createPinia())
})

afterEach(async () => {
  for (const wrapper of [...wrappers].reverse()) {
    if (wrapper.exists()) wrapper.unmount()
  }
  wrappers.clear()
  await nextTick()
  if (previousElectronApi === undefined) Reflect.deleteProperty(window, 'electronAPI')
  else Object.assign(window, { electronAPI: previousElectronApi })
  vi.restoreAllMocks()
})

describe('resource-open-with menu owner and temporary dialog', () => {
  it('restores focus on close and leaves it alone when a hidden dialog changes choices', async () => {
    const opener = document.createElement('button')
    const otherControl = document.createElement('button')
    const host = document.createElement('div')
    document.body.append(opener, otherControl, host)
    otherControl.focus()
    const wrapper = mount(ResourceOpenWithDialog, {
      attachTo: host,
      props: {
        visible: false,
        kind: 'website',
        resourceLabel: 'Website',
        returnFocusTarget: opener,
      },
      global: { plugins: [createI18n({ legacy: false, locale: 'en', missingWarn: false })] },
    })

    try {
      await flushPromises()
      expect(document.activeElement).toBe(otherControl)
      await wrapper.setProps({ resourceChoice: { mode: 'system' } })
      await nextTick()
      expect(document.activeElement).toBe(otherControl)

      await wrapper.setProps({ visible: true })
      await flushPromises()
      await wrapper.setProps({ visible: false })
      await nextTick()
      expect(document.activeElement).toBe(opener)

      otherControl.focus()
      await wrapper.setProps({ resourceChoice: null })
      await nextTick()
      expect(document.activeElement).toBe(otherControl)
    } finally {
      wrapper.unmount()
      opener.remove()
      otherControl.remove()
      host.remove()
    }
  })

  it('routes the real context-menu item through one temporary choice and records only after K ACK', async () => {
    const pending = deferred<{ success: true; disposition: 'external'; mode: 'program' }>()
    const mounted = await mountWebsiteLibrary({ openResourceWith: () => pending.promise })
    const website = makeWebsite('temporary-site')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, website)
    await nextTick()
    const cards = mounted.wrapper.findAllComponents(MediaCard)
    const realCard = cards.find(card => toRaw(card.props('item')) === toRaw(website))
    expect(realCard).toBeTruthy()
    expect(realCard!.find('button.resource-library-action').exists()).toBe(false)

    const entries = await openMenu(mounted.wrapper, website)
    expect(flatten(entries).map(item => item.key)).toContain('open-with')
    await clickMenuKey(mounted.wrapper, 'open-with')
    await flushPromises()
    expect(mounted.api.getResourceOpenWithOptions).toHaveBeenCalledWith({ kind: 'website', resourceChoice: null })

    const select = document.body.querySelector<HTMLSelectElement>('[data-testid="open-with-temporary-choice"]')
    expect(select).toBeTruthy()
    select!.value = 'program:browser-owned'
    select!.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()
    document.body.querySelector<HTMLButtonElement>('[data-testid="open-with-confirm"]')!.click()
    await vi.waitFor(() => expect(mounted.api.openResourceWith).toHaveBeenCalledTimes(1))

    expect(mounted.api.openResourceWith).toHaveBeenCalledWith({
      kind: 'website',
      target: 'https://owned.test/temporary-site?token=owned',
      resourceChoice: null,
      temporaryChoice: { mode: 'program', programId: 'browser-owned' },
    })
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(BaseResources.extractPrimitiveValue(website.openWith)).toBeNull()

    pending.resolve({ success: true, disposition: 'external', mode: 'program' })
    await flushPromises()

    expect(mounted.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    const [savedPageId, savedRows] = mounted.api.sqliteSavePageResources.mock.calls[0]
    expect(savedPageId).toBe('websites')
    expect(savedRows[0].openWith).toBeNull()
    expect(savedRows[0].visitedSessions).toHaveLength(1)
  })

  it('cancels the temporary dialog without dispatching or saving', async () => {
    const mounted = await mountWebsiteLibrary()
    const website = makeWebsite('cancel-temporary-site')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, website)
    await nextTick()
    await openMenu(mounted.wrapper, website)
    await clickMenuKey(mounted.wrapper, 'open-with')
    await flushPromises()

    expect(mounted.api.getResourceOpenWithOptions).toHaveBeenCalledTimes(1)
    document.body.querySelector<HTMLButtonElement>('[data-testid="open-with-cancel"]')!.click()
    await flushPromises()

    expect(mounted.api.openResourceWith).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(mounted.api.activityAdd).not.toHaveBeenCalled()
    expect(website.openWith.value).toBeNull()
    expect(website.visitedSessions.value).toHaveLength(0)
  })

  it('falls back to fresh temporary choices for a removed program without clearing the saved override', async () => {
    let optionsPhase: 'mount' | 'menu-open' | 'dialog-open' = 'mount'
    const optionsRequests: Array<{ phase: 'mount' | 'menu-open' | 'dialog-open'; request: ResourceOpenWithOptionsRequest }> = []
    const getOptions = vi.fn(async (request: unknown) => {
      const typedRequest = request as ResourceOpenWithOptionsRequest
      optionsRequests.push({ phase: optionsPhase, request: structuredClone(typedRequest) })
      if (typedRequest.resourceChoice?.mode === 'program' && typedRequest.resourceChoice.programId === 'removed-browser') {
        return { success: false, code: 'OPEN_WITH_PROGRAM_NOT_FOUND', error: 'internal fixture text' }
      }
      return {
        success: true,
        defaultChoice: { mode: 'system' },
        effectiveChoice: { mode: 'system' },
        programs: [{ id: 'browser-live', label: 'Live Browser' }],
        legacy: false,
      }
    })
    const mounted = await mountWebsiteLibrary({ getOptions })
    expect(optionsRequests).toEqual([])
    const website = makeWebsite('removed-program-site', { mode: 'program', programId: 'removed-browser' })
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, website)
    await nextTick()
    optionsPhase = 'menu-open'
    await openMenu(mounted.wrapper, website)
    expect(optionsRequests).toEqual([])
    optionsPhase = 'dialog-open'
    await clickMenuKey(mounted.wrapper, 'open-with')
    await flushPromises()

    expect(optionsRequests[0]?.phase).toBe('dialog-open')
    expect(mounted.wrapper.findComponent(ResourceOpenWithDialog).props('resourceChoice')).toEqual({
      mode: 'program', programId: 'removed-browser',
    })
    expect(getOptions).toHaveBeenNthCalledWith(1, {
      kind: 'website', resourceChoice: { mode: 'program', programId: 'removed-browser' },
    })
    expect(getOptions).toHaveBeenNthCalledWith(2, { kind: 'website', resourceChoice: null })
    expect(document.body.querySelector('[data-testid="open-with-options-notice"]')?.textContent).toContain('程序已移除')

    const select = document.body.querySelector<HTMLSelectElement>('[data-testid="open-with-temporary-choice"]')!
    const trigger = select.previousElementSibling as HTMLButtonElement
    expect(trigger.getAttribute('role')).toBe('combobox')
    expect(document.activeElement).toBe(trigger)
    const key = (value: string) => trigger.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }))
    key('End')
    await nextTick()
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    key('Escape')
    await nextTick()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)
    key('End')
    key('Enter')
    await nextTick()
    expect(select.value).toBe('program:browser-live')
    document.body.querySelector<HTMLButtonElement>('[data-testid="open-with-confirm"]')!.click()
    await flushPromises()

    expect(mounted.api.openResourceWith).toHaveBeenCalledWith({
      kind: 'website',
      target: 'https://owned.test/removed-program-site?token=owned',
      resourceChoice: { mode: 'program', programId: 'removed-browser' },
      temporaryChoice: { mode: 'program', programId: 'browser-live' },
    })
    expect(BaseResources.extractPrimitiveValue(website.openWith)).toEqual({ mode: 'program', programId: 'removed-browser' })
  })

  it('does not dispatch a menu snapshot after a same-id resource object is replaced', async () => {
    const mounted = await mountWebsiteLibrary()
    const websiteA = makeWebsite('same-menu-id')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, websiteA)
    await nextTick()
    await openMenu(mounted.wrapper, websiteA)
    await clickMenuKey(mounted.wrapper, 'open-with')
    await flushPromises()

    const websiteB = makeWebsite('same-menu-id', null, 'Replacement Website B')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, websiteB)
    await nextTick()
    document.body.querySelector<HTMLButtonElement>('[data-testid="open-with-confirm"]')!.click()
    await flushPromises()

    expect(mounted.api.openResourceWith).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(websiteB.visitedSessions.value).toHaveLength(0)
  })

  it('keeps a newer manga viewer when an older K request returns internal late', async () => {
    const pendingA = deferred<{ success: true; disposition: 'internal' }>()
    let pendingAReleased = false
    const releasePendingA = () => {
      if (pendingAReleased) return
      pendingAReleased = true
      pendingA.resolve({ success: true, disposition: 'internal' })
    }
    const mangaA = makeManga('late-viewer-A')
    const mangaB = makeManga('current-viewer-B')
    const mounted = await mountWebsiteLibrary({
      pageType: 'Manga',
      openResourceWith: request => (request as { target: string }).target === 'D:\\Owned\\late-viewer-A.cbz'
        ? pendingA.promise
        : Promise.resolve({ success: true, disposition: 'internal' }),
    })
    const vm = mounted.wrapper.vm as any
    vm.items.splice(0, vm.items.length, mangaA, mangaB)
    await nextTick()

    const actionA = vm.handleResourceAction(mangaA)
    try {
      await vi.waitFor(() => expect(mounted.api.openResourceWith).toHaveBeenCalledTimes(1))

      await expect(vm.handleResourceAction(mangaB)).resolves.toEqual({ ok: true, action: 'read' })
      await flushPromises()
      const currentAlbum = toRaw(vm.currentAlbum)
      const currentPages = vm.pages
      const savedRows = mounted.api.sqliteSavePageResources.mock.calls.length
      const activities = mounted.api.activityAdd.mock.calls.length
      expect(currentAlbum).toBe(toRaw(mangaB))
      expect(vm.showComicViewer).toBe(true)
      expect(currentPages).toHaveLength(1)
      expect(mounted.api.listImageFilesInArchive).toHaveBeenCalledTimes(1)

      releasePendingA()
      await expect(actionA).resolves.toEqual({ ok: false, code: 'RESOURCE_SCOPE_CHANGED' })
      await flushPromises()

      expect(toRaw(vm.currentAlbum)).toBe(currentAlbum)
      expect(vm.pages).toBe(currentPages)
      expect(vm.showComicViewer).toBe(true)
      expect(mounted.api.listImageFilesInArchive).toHaveBeenCalledTimes(1)
      expect(mounted.api.sqliteSavePageResources).toHaveBeenCalledTimes(savedRows)
      expect(mounted.api.activityAdd).toHaveBeenCalledTimes(activities)
    } finally {
      releasePendingA()
      await Promise.allSettled([actionA])
      await flushPromises()
    }
  })

  it('does not let a duplicate same-resource menu entrance retire the pending viewer open', async () => {
    const pending = deferred<{ success: true; disposition: 'internal' }>()
    let pendingReleased = false
    const releasePending = () => {
      if (pendingReleased) return
      pendingReleased = true
      pending.resolve({ success: true, disposition: 'internal' })
    }
    const mounted = await mountWebsiteLibrary({ pageType: 'Manga', openResourceWith: () => pending.promise })
    const manga = makeManga('duplicate-viewer-open')
    const vm = mounted.wrapper.vm as any
    vm.items.splice(0, vm.items.length, manga)
    await nextTick()

    const first = vm.handleDetailAction('open', manga)
    try {
      await vi.waitFor(() => expect(mounted.api.openResourceWith).toHaveBeenCalledTimes(1))
      await openMenu(mounted.wrapper, manga)
      await clickMenuKey(mounted.wrapper, 'open')
      await flushPromises()
      expect(mounted.api.openResourceWith).toHaveBeenCalledTimes(1)

      releasePending()
      await expect(first).resolves.toEqual({ ok: true, action: 'read' })
      await flushPromises()

      expect(toRaw(vm.currentAlbum)).toBe(toRaw(manga))
      expect(vm.showComicViewer).toBe(true)
      expect(vm.pages).toHaveLength(1)
      expect(manga.visitedSessions.value).toHaveLength(1)
      expect(mounted.api.listImageFilesInArchive).toHaveBeenCalledTimes(1)
      expect(mounted.api.openResourceWith).toHaveBeenCalledTimes(1)
      expect(mounted.api.activityAdd).toHaveBeenCalledTimes(1)
    } finally {
      releasePending()
      await Promise.allSettled([first])
      await flushPromises()
    }
  })

  it('writes a cross-page group main visit through its source row owner, not the current page payload', async () => {
    const mounted = await mountWebsiteLibrary({ pageType: 'Video' })
    const source = Manga.fromJSON({
      id: 'foreign-manga-main',
      name: 'Foreign Manga Main',
      resourceType: 'manga',
      resourcePath: 'C:\\Owned\\foreign-manga.zip',
      storageBinding: null,
      visitedSessions: [],
      openWith: { mode: 'program', programId: 'image-owned' },
    })
    const sourceRow = source.getSaveData() as Record<string, unknown>
    mounted.setPageRows('images', [sourceRow])
    const vm = mounted.wrapper.vm as any
    const group = {
      id: 'video-page-group',
      pageId: 'videos',
      version: 1,
      hasMain: true,
      members: [{ memberId: 'foreign-main-member', resourceType: 'manga', resourceId: 'foreign-manga-main', role: 'main' }],
    }
    vm.mg.groups.value = [group]
    vm.selectedGroup = group
    expect(vm.items.some((item: BaseResources) => String(BaseResources.extractPrimitiveValue(item.id)) === 'foreign-manga-main')).toBe(false)

    await vm.handleGroupPlay()

    expect(mounted.api.openResourceWith).toHaveBeenCalledWith({
      kind: 'manga',
      target: 'C:\\Owned\\foreign-manga.zip',
      resourceChoice: { mode: 'program', programId: 'image-owned' },
    })
    expect(mounted.api.resolveResourcePath).toHaveBeenCalledWith(
      null,
      'C:\\Owned\\foreign-manga.zip',
      false,
    )
    expect(mounted.api.sqliteGetPageData.mock.calls.map((call: unknown[]) => call[0])).toContain('images')
    expect(mounted.api.sqliteSaveResource).toHaveBeenCalledTimes(1)
    expect(mounted.api.sqliteSaveResource).toHaveBeenCalledWith('manga', expect.objectContaining({
      id: 'foreign-manga-main',
      resourceType: 'manga',
      resourcePath: 'C:\\Owned\\foreign-manga.zip',
      visitedSessions: expect.arrayContaining([expect.any(String)]),
    }))
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(mounted.api.activityAdd).toHaveBeenCalledWith(expect.objectContaining({
      resourceId: 'foreign-manga-main',
      resourceType: 'manga',
      pageId: 'images',
      action: 'read',
    }))
  })

  it('does not return another temporary choice result to a duplicate request for the same resource', async () => {
    const website = makeWebsite('duplicate-choice')
    const pending = deferred<ActionExecutionResult>()
    const handleResourceAction = vi.fn(() => pending.promise)
    const actions = useResourceLibraryActions({
      handleResourceAction,
      handleContextMenu: vi.fn(),
      handleContextMenuClick: vi.fn(),
      handleFolderCardContextMenu: vi.fn(),
      handleFolderClick: vi.fn(),
      handleFolderTreeOpenWindow: vi.fn(),
      showAddDialogHandler: vi.fn(),
      openAddFolderDialog: vi.fn(),
      isResourceCurrent: () => true,
    })
    const first = actions.onResourceAction(website, { temporaryChoice: { mode: 'system' } })
    const second = await actions.onResourceAction(website, { temporaryChoice: { mode: 'program', programId: 'other' } })

    expect(second).toBeUndefined()
    expect(handleResourceAction).toHaveBeenCalledTimes(1)
    expect(handleResourceAction).toHaveBeenCalledWith(website, { temporaryChoice: { mode: 'system' } })
    pending.resolve({ ok: true, action: 'open' })
    await expect(first).resolves.toEqual({ ok: true, action: 'open' })
  })
})
