import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useGameRunningStore } from '../../stores/game-running'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { computed, defineComponent, nextTick, ref, toRaw } from 'vue'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../../configs/batchImportResourceMap'
import { Game } from '../../configs/resources/game.ts'
import { Software } from '../../configs/resources/soft.ts'
import { AudioFolder } from '../../configs/resources/audioFolder.ts'
import { Video } from '../../configs/resources/video.ts'
import { VideoFolder } from '../../configs/resources/videoFolder.ts'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import BaseView from '../../components/BaseView.vue'
import MediaCard from '../../components/MediaCard.vue'
import ResourcesEditDialog from '../../components/ResourcesEditDialog.vue'
import FunContextMenu from '../../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import confirmService from '../../utils/ConfirmService'
import notify from '../../utils/NotificationService.ts'
import i18n from '../../locales'
import * as ResourceActionHandlers from '../../utils/ResourceActionHandlers'
import * as screenshotPaths from '../../composables/game/useGameScreenshot'
import coverManager from '../../utils/CoverManager.ts'
import type { ResourceFilterResult } from '../../composables/useResourceFilter'
import type { FilterItem } from '../../types/filter'

type ResourceTypeKey = 'Game' | 'Software' | 'Image' | 'SingleImage' | 'Video' | 'Novel' | 'Website' | 'Audio' | 'Other' | 'Anime' | 'AudioFolder'

type MenuItem = {
  key: string
  icon: string
  label: string
  children?: MenuItem[]
}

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

const PAGE_CONFIGS: Record<'Game' | 'Audio' | 'Anime', PageConfig> = {
  Game: makePageConfig('Game', 'games', '游戏'),
  Audio: makePageConfig('Audio', 'audio', '音频'),
  Anime: makePageConfig('Anime', 'anime-series', '番剧'),
}

function makePageConfig(type: string, id: string, name: string): PageConfig {
  return {
    id,
    name,
    icon: '',
    description: '',
    settingsKey: id,
    defaultPageSize: 24,
    resourceTypes: [type],
    type,
    displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
    sortOptions: [{ id: 'name-asc', label: '名称', field: 'name', order: 'asc' }],
    emptyStateConfig: { icon: '', title: `暂无${name}`, description: '', buttonText: '添加', buttonAction: '' },
    filterConfig: [],
    dialogConfig: { addTitle: `添加${name}`, editTitle: `编辑${name}`, addButtonText: '添加', editButtonText: '保存' },
    toolbarConfig: { items: [] },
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
  props: {
    visible: { type: Boolean, default: false },
    mode: { type: String, default: 'add' },
    resourceClass: { type: Function, default: null },
    resourceData: { type: Object, default: null },
  },
  emits: ['close', 'confirm', 'randomize-thumbnail'],
  template: `<div v-if="visible" class="resource-edit-dialog-test-stub" :data-mode="mode">
    <span data-testid="edit-resource-class">{{ resourceClass?.name }}</span>
    <span data-testid="edit-resource-fields">{{ Object.keys(resourceData || {}).join(',') }}</span>
    <button type="button" data-testid="cancel-edit" @click="$emit('close')">取消</button>
    <button type="button" data-testid="confirm-edit" @click="$emit('confirm', { id: resourceData?.id?.value ?? resourceData?.id, name: 'QA menu edit confirmation' })">保存</button>
  </div>`,
})

const pageOrder = [
  { fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false },
  { fileName: 'AudioPage.json', order: 2, isDefault: true, isHidden: false },
  { fileName: 'AnimePage.json', order: 3, isDefault: true, isHidden: false },
]

const wrappers = new Set<VueWrapper>()
let previousElectronApi: unknown

beforeAll(async () => {
  await import('../../components/MyhubResourceView.vue')
}, 30000)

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

function makeResource(typeKey: ResourceTypeKey, id: string, overrides: Record<string, unknown> = {}): BaseResources {
  const descriptor = PRODUCTION_RESOURCE_CLASS_MAP[typeKey]
  if (!descriptor) throw new Error(`Missing production resource descriptor: ${typeKey}`)
  const raw = {
    id,
    name: `QA-${typeKey}-${id}`,
    description: '',
    tags: [],
    resourcePath: `C:\\QA\\${id}`,
    resourceType: descriptor.resourceTypeValue,
    ...(typeKey === 'Game' || typeKey === 'Software' ? { folderSize: 1 } : {}),
    isFavorite: false,
    ...overrides,
  }
  return descriptor.resourceClass.fromJSON(raw) as BaseResources
}

function makeRawResource(typeKey: ResourceTypeKey, id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const descriptor = PRODUCTION_RESOURCE_CLASS_MAP[typeKey]
  if (!descriptor) throw new Error(`Missing production resource descriptor: ${typeKey}`)
  return {
    id,
    name: `QA-${typeKey}-${id}`,
    description: '',
    tags: [],
    resourcePath: `C:\\QA\\${id}`,
    resourceType: descriptor.resourceTypeValue,
    ...(typeKey === 'Game' || typeKey === 'Software' ? { folderSize: 1 } : {}),
    isFavorite: false,
    ...overrides,
  }
}

function clonePlainRows(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return JSON.parse(JSON.stringify(rows)) as Array<Record<string, unknown>>
}

function flattenItems(items: MenuItem[]): MenuItem[] {
  return items.flatMap((item) => [item, ...(item.children ? flattenItems(item.children) : [])])
}

function menuItemsOf(wrapper: VueWrapper): MenuItem[] {
  const menu = wrapper.findComponent(FunContextMenu)
  if (!menu.exists() || !menu.props('visible')) throw new Error('Real FunContextMenu is not open')
  return menu.props('menuItems') as MenuItem[]
}

function menuItemDom(label: string): HTMLElement {
  const element = Array.from(document.body.querySelectorAll<HTMLElement>('.fun-context-item'))
    .find((candidate) => candidate.querySelector('.fun-context-label')?.textContent === label)
  if (!element) throw new Error(`Rendered context-menu row is missing: ${label}`)
  return element
}

async function openResourceMenu(wrapper: VueWrapper, resource: BaseResources, parentSelector = ''): Promise<MenuItem[]> {
  await nextTick()
  const parent = parentSelector ? wrapper.find(parentSelector) : null
  const cards = parent?.exists()
    ? parent.findAllComponents(MediaCard)
    : wrapper.findAllComponents(MediaCard)
  const card = cards.find((candidate) => toRaw(candidate.props('item')) === toRaw(resource))
  if (!card) throw new Error(`No real MediaCard was rendered for ${BaseResources.extractPrimitiveValue(resource.id)}`)
  await card.trigger('contextmenu', { button: 2, clientX: 120, clientY: 160 })
  await nextTick()
  await flushPromises()
  return menuItemsOf(wrapper)
}

function mediaCardWithin(wrapper: VueWrapper, containerSelector: string, resource?: BaseResources | string) {
  const container = wrapper.find(containerSelector)
  if (!container.exists()) throw new Error(`MediaCard container is missing: ${containerSelector}`)
  const card = wrapper.findAllComponents(MediaCard).find((candidate) =>
    container.element.contains(candidate.element) &&
    (!resource || (typeof resource === 'string'
      ? String(BaseResources.extractPrimitiveValue((candidate.props('item') as BaseResources).id)) === resource
      : toRaw(candidate.props('item')) === toRaw(resource))),
  )
  if (!card) throw new Error(`No MediaCard VueWrapper is rendered within ${containerSelector}`)
  return card
}

async function clickMenuKey(wrapper: VueWrapper, key: string): Promise<void> {
  const entry = flattenItems(menuItemsOf(wrapper)).find((item) => item.key === key)
  if (!entry) throw new Error(`Rendered context menu does not contain ${key}`)
  menuItemDom(entry.label).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await nextTick()
  await flushPromises()
}

type FixtureOptions = {
  modernSession?: boolean
  type?: 'Game' | 'Audio' | 'Anime'
  useActualEditDialog?: boolean
  useActualDetail?: boolean
  folderRows?: Array<Record<string, unknown>>
  childRows?: Array<Record<string, unknown>>
  treeChildFolderRows?: Array<Record<string, unknown>>
  folderWindowScope?: { folderId: string; pageId: string } | null
}

async function mountGrv(options: FixtureOptions = {}) {
  const type = options.type ?? 'Game'
  const folderRows = options.folderRows ?? []
  const childRows = options.childRows ?? []
  const treeChildFolderRows = options.treeChildFolderRows ?? []
  let storedChildRows = clonePlainRows(childRows)
  const resolveResourcePath = vi.fn(async (_binding: unknown, _originalPath?: string, _isWebsite?: boolean) => ({
    success: true,
    status: 'AVAILABLE',
    resolvedPath: 'D:\\resolved\\owned-resource',
  }))
  const openFolder = vi.fn(async (_path: string) => ({ success: true }))
  const api: Record<string, any> = {
    readJsonFile: vi.fn(async (filePath: string) => {
      if (filePath === 'configs/pages/pageOrder.json') return { success: true, data: pageOrder }
      if (filePath === 'configs/pages/GamePage.json') return { success: true, data: PAGE_CONFIGS.Game }
      if (filePath === 'configs/pages/AudioPage.json') return { success: true, data: PAGE_CONFIGS.Audio }
      if (filePath === 'configs/pages/AnimePage.json') return { success: true, data: PAGE_CONFIGS.Anime }
      return { success: false, error: 'not found' }
    }),
    writeJsonFile: vi.fn(async () => ({ success: true })),
    folderList: vi.fn(async () => ({ ok: true, data: clonePlainRows(folderRows) })),
    folderChildren: vi.fn(async () => ({ ok: true, data: clonePlainRows(storedChildRows) })),
    folderTreeChildren: vi.fn(async () => ({ ok: true, data: clonePlainRows(treeChildFolderRows) })),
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
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn(async (resourceType: string, data: Record<string, unknown>, guard?: { kind: string }) => {
      const index = storedChildRows.findIndex((row) =>
        String(row.id) === String(data.id) && String(row.resourceType) === resourceType,
      )
      if (index >= 0) storedChildRows[index] = clonePlainRows([data])[0]
      return { ok: true, ...(guard ? { persisted: data } : {}) }
    }),
    sqliteDeleteResource: vi.fn(async (resourceType: string, resourceId: string) => {
      storedChildRows = storedChildRows.filter((row) =>
        !(String(row.id) === resourceId && String(row.resourceType) === resourceType),
      )
      return { ok: true }
    }),
    sqliteAddResourceToPage: vi.fn(async () => ({ ok: true })),
    resolveResourcePath,
    openFolder,
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    openExternal: vi.fn(async () => ({ success: true })),
    checkFileExists: vi.fn(async () => ({ success: true, exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, isFile: true, size: 1 })),
    getFolderSize: vi.fn(async () => ({ success: true, size: 1 })),
    scraperDbSearch: vi.fn(async (_table: string, _name: string, _path: string): Promise<{
      ok: boolean; matches?: Array<Record<string, unknown>>; message?: string
    }> => ({ ok: true, matches: [] })),
    scraperDbApply: vi.fn(async (): Promise<{
      ok: boolean; message?: string; committedData?: Record<string, unknown>; filledFields?: string[]
    }> => ({ ok: false, message: 'no scraper fixture result' })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'activity-owned' } })),
    onFoldersChanged: vi.fn(() => () => {}),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
    onResourceFavoriteChanged: vi.fn(() => () => {}),
    favoriteSet: vi.fn(async () => ({ ok: true })),
  }
  if (options.modernSession) api.launchGameSession = vi.fn()
  Object.assign(window, { electronAPI: api })

  const { default: GenericResourceView } = await import('../../components/MyhubResourceView.vue')
  const { pageConfigLoader } = await import('../../configs/pages/PageConfigLoader.ts')
  await pageConfigLoader.ready()
  const currentPage = PAGE_CONFIGS[type]
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/audio', name: 'audio', component: { template: '<div />' } },
      { path: '/anime-series', name: 'anime-series', component: { template: '<div />' } },
      { path: '/search', name: 'search', component: { template: '<div />' } },
    ],
  })
  await router.push(`/${currentPage.id}`)
  await router.isReady()
  const i18n = createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: {
      'zh-CN': {
        home: { favoriteToggleOff: '收藏', favoriteToggleOn: '取消收藏' },
        categories: {
          contextMenu: { manage: '管理分类', batchAdd: '批量添加分类', batchRemove: '批量移出分类' },
          picker: { skippedInvalid: '跳过无效资源：{count}' },
        },
        common: { detail: { rightEmptyHint: '选择资源查看详情' } },
      },
    },
  })
  const wrapper = mount(GenericResourceView, {
    props: options.folderWindowScope
      ? { resourceType: type, pageConfig: currentPage, folderWindowScope: options.folderWindowScope, workspaceTabState: null }
      : { resourceType: type },
    global: {
      plugins: [router, i18n],
      components: { 'fun-context-menu': FunContextMenu },
      stubs: {
        AdaptiveWorkspaceShell: options.useActualDetail ? false : {
          template: '<div><slot name="header" /><slot name="left" /><slot name="main" /><slot name="right" /></div>',
        },
        AppPageHeader: simpleStub(),
        LibraryPageFrame: { template: '<div><slot name="categories" /><slot /></div>' },
        ResourceContextPanel: options.useActualDetail ? false : simpleStub(),
        ResourceLibraryContextContent: options.useActualDetail ? false : simpleStub(),
        ResourceLibraryFolderTree: simpleStub(),
        TypeCapsuleBar: simpleStub(),
        FilterSidebar: simpleStub(),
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
        ExpandableResourceFolderCard: simpleStub(),
        FolderChildrenGrid: simpleStub(),
        FolderTreeChildren: false,
        FolderBreadcrumb: simpleStub(),
        FolderDeleteConfirmDialog: simpleStub(),
        FolderPickerDialog: simpleStub(),
        ResourceFolderCard: simpleStub(),
        FolderVideosGrid: simpleStub(),
        ...(options.useActualEditDialog ? {} : { ResourcesEditDialog: ResourcesEditDialogStub }),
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
  return {
    wrapper,
    api,
    router,
    pageConfig: currentPage,
    replaceChildRows(rows: Array<Record<string, unknown>>) { storedChildRows = clonePlainRows(rows) },
  }
}

async function openScraperDialog(
  mounted: Awaited<ReturnType<typeof mountGrv>>,
  resource: BaseResources,
  matches: Array<Record<string, unknown>>,
  parentSelector = '',
) {
  mounted.api.scraperDbSearch.mockResolvedValueOnce({ ok: true, matches })
  await openResourceMenu(mounted.wrapper, resource, parentSelector)
  await clickMenuKey(mounted.wrapper, 'scraper')
  if (mounted.wrapper.vm.showScraperDialog !== true) throw new Error('The real GRV scraper dialog did not open')
}

function showPathUpdateDialog(
  mounted: Awaited<ReturnType<typeof mountGrv>>,
  resource: BaseResources,
  newPath: string,
) {
  mounted.wrapper.vm.pathUpdateInfo = {
    existingItem: resource,
    newPath,
    newFileName: newPath.split(/[\\/]/).pop() || '',
  }
  mounted.wrapper.vm.showPathUpdateDialog = true
}

async function submitAddForm(mounted: Awaited<ReturnType<typeof mountGrv>>, data: Record<string, unknown>) {
  mounted.wrapper.vm.showAddDialogHandler()
  await nextTick()
  const dialog = mounted.wrapper.findAllComponents(ResourcesEditDialogStub)
    .find(component => component.props('mode') === 'add' && component.props('visible') === true)
  if (!dialog) throw new Error('The actual GRV add dialog did not open')
  dialog.vm.$emit('confirm', data)
  await flushPromises()
}

describe('all-resource instance context menu business owners', () => {
  it.each([
    ['false', 'false'] as const,
    ['reject', 'reject'] as const,
  ])('keeps add rows staged when the normal page save %s', async (_label, settlement) => {
    const mounted = await mountGrv({ type: 'Game' })
    const toast = vi.spyOn(notify, 'toast')
    const existing = makeResource('Game', 'form-add-existing')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, existing)
    if (settlement === 'false') {
      mounted.api.sqliteAddResourceToPage.mockResolvedValueOnce({ ok: false, message: 'owned add save false' })
    } else {
      mounted.api.sqliteAddResourceToPage.mockRejectedValueOnce(new Error('owned add save reject'))
    }

    await submitAddForm(mounted, { name: 'staged add' })

    expect(mounted.api.sqliteAddResourceToPage).toHaveBeenCalledTimes(1)
    expect(mounted.api.sqliteAddResourceToPage.mock.calls[0]).toEqual([
      'games',
      'game',
      expect.objectContaining({ name: 'staged add', resourceType: 'game' }),
    ])
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(mounted.wrapper.vm.items).toHaveLength(1)
    expect(toRaw(mounted.wrapper.vm.items[0])).toBe(toRaw(existing))
    expect(toast.mock.calls.some(([kind]) => kind === 'error')).toBe(true)
  })

  it('keeps normal update fields unchanged when cover processing rejects', async () => {
    const mounted = await mountGrv({ type: 'Game' })
    const toast = vi.spyOn(notify, 'toast')
    const existing = makeResource('Game', 'form-cover-failure', { coverPath: 'before.png' }) as Game
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, existing)
    vi.spyOn(coverManager, 'processCoverForResource').mockRejectedValueOnce(new Error('owned cover rejected'))

    await mounted.wrapper.vm.handleEditConfirm({ id: 'form-cover-failure', coverPath: 'after.png' })

    expect(BaseResources.extractPrimitiveValue(existing.coverPath)).toBe('before.png')
    expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(toast.mock.calls.some(([kind, title]) => kind === 'error' && title === '保存失败')).toBe(true)
  })

  it('preserves structured openWith and storageBinding values through model hydration', async () => {
    const mounted = await mountGrv({ type: 'Game' })
    const original = makeResource('Video', 'form-structured-values', {
      openWith: { mode: 'program', value: 'before', nested: { value: 'before-nested' } },
    }) as Video
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, original)
    const openWith = { mode: 'program', value: 'literal-open-with-value', nested: { value: 'nested-open-with-value' } }
    const storageBinding = {
      version: 1,
      stableId: 'volser:ABCD-1234',
      identitySource: 'volume-serial',
      identityReliable: true,
      relativePath: 'Videos\owned.mp4',
      entryKind: 'file',
      originalDriveLetter: 'E:',
      volumeLabelHint: 'QA volume',
      createdAt: '2026-11-18T00:00:00.000Z',
      updatedAt: '2026-11-18T00:00:00.000Z',
      metadata: { value: 'literal-binding-value' },
    }

    await mounted.wrapper.vm.handleEditConfirm({
      id: 'form-structured-values',
      openWith,
      storageBinding,
    })

    expect(mounted.api.sqliteSaveResource).toHaveBeenCalledWith('movie', expect.objectContaining({
      openWith,
      storageBinding,
    }))
    expect(original.openWith.value).toEqual(openWith)
    expect(original.storageBinding.value).toEqual(storageBinding)
  })

  it('keeps folder-window form updates on the per-resource candidate saver', async () => {
    const folderId = 'owned-form-folder-window'
    const mounted = await mountGrv({
      type: 'Game',
      folderWindowScope: { folderId, pageId: 'games' },
      childRows: [makeRawResource('Game', 'form-folder-update', { parentFolderId: folderId })],
    })
    const original = mounted.wrapper.vm.items[0] as Game
    expect(BaseResources.extractPrimitiveValue(original.id)).toBe('form-folder-update')

    await mounted.wrapper.vm.handleEditConfirm({ id: 'form-folder-update', name: 'folder candidate acknowledged' })

    expect(mounted.api.sqliteSaveResource).toHaveBeenCalledWith('game', expect.objectContaining({
      id: 'form-folder-update',
      name: 'folder candidate acknowledged',
    }))
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(BaseResources.extractPrimitiveValue(original.name)).toBe('folder candidate acknowledged')
  })

  it('preserves VideoFolder episodes and count through a normal edit ACK and reload', async () => {
    const mounted = await mountGrv({ type: 'Anime' })
    const episodes = [
      { name: 'episode one', path: 'C:\\QA\\episode-one.mp4', size: 101, thumbnail: 'one.png' },
      { name: 'episode two', path: 'C:\\QA\\episode-two.mp4', size: 202, thumbnail: 'two.png' },
    ]
    const original = makeResource('Anime', 'form-video-folder-preserve', {
      folderVideos: episodes,
      videoCount: episodes.length,
    }) as VideoFolder
    original.folderVideos![0].isGeneratingThumbnail = true
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, original)
    let committedRow: Record<string, unknown> | null = null
    mounted.api.sqliteSaveResource.mockImplementationOnce(async (_resourceType: string, row: Record<string, unknown>) => {
      committedRow = JSON.parse(JSON.stringify(row)) as Record<string, unknown>
      mounted.api.sqliteGetPageData.mockImplementation(async () => ({
        ok: true,
        data: committedRow ? [committedRow] : [],
      }))
      return { ok: true }
    })

    await mounted.wrapper.vm.handleEditConfirm({
      id: 'form-video-folder-preserve',
      name: 'renamed anime folder',
    })

    expect(mounted.api.sqliteSaveResource).toHaveBeenCalledWith('animation', expect.objectContaining({
      id: 'form-video-folder-preserve',
      name: 'renamed anime folder',
      folderVideos: episodes,
    }))
    expect(mounted.wrapper.vm.items).toHaveLength(1)
    const reloaded = mounted.wrapper.vm.items[0] as VideoFolder
    expect(reloaded).toBeInstanceOf(VideoFolder)
    expect(reloaded.name.value).toBe('renamed anime folder')
    expect(reloaded.folderVideos?.map(({ name, path, size, thumbnail }) => ({ name, path, size, thumbnail }))).toEqual(episodes)
    expect(reloaded.videoCount).toBe(2)
    expect((committedRow?.folderVideos as unknown[])).toEqual(episodes)
    expect(original.folderVideos?.[0].isGeneratingThumbnail).toBe(true)

    const addedEpisode = { name: 'episode three', path: 'C:\\QA\\episode-three.mp4', size: 303, thumbnail: 'three.png' }
    const episodesAfterPatch = [...episodes, addedEpisode]
    const patchTarget = mounted.wrapper.vm.items[0] as VideoFolder
    mounted.api.sqliteSaveResource.mockImplementationOnce(async (_resourceType: string, row: Record<string, unknown>) => {
      committedRow = JSON.parse(JSON.stringify(row)) as Record<string, unknown>
      return { ok: true }
    })
    await mounted.wrapper.vm.handleEditConfirm({
      id: 'form-video-folder-preserve',
      folderVideos: episodesAfterPatch,
      videoCount: episodesAfterPatch.length,
    })

    expect(mounted.api.sqliteSaveResource).toHaveBeenLastCalledWith('animation', expect.objectContaining({
      id: 'form-video-folder-preserve',
      folderVideos: episodesAfterPatch,
      videoCount: episodesAfterPatch.length,
    }))
    expect(patchTarget.folderVideos?.map(({ name, path, size, thumbnail }) => ({ name, path, size, thumbnail })))
      .toEqual(episodesAfterPatch)
    expect(patchTarget.videoCount).toBe(3)
    expect(mounted.wrapper.vm.items[0].videoCount).toBe(3)

    mounted.api.sqliteSaveResource.mockImplementationOnce(async (_resourceType: string, row: Record<string, unknown>) => {
      committedRow = JSON.parse(JSON.stringify(row)) as Record<string, unknown>
      return { ok: true }
    })
    await mounted.wrapper.vm.handleEditConfirm({
      id: 'form-video-folder-preserve',
      folderVideos: [],
      videoCount: undefined,
    })
    const clearedPayload = mounted.api.sqliteSaveResource.mock.calls[mounted.api.sqliteSaveResource.mock.calls.length - 1][1]
    expect(mounted.api.sqliteSaveResource).toHaveBeenLastCalledWith('animation', expect.any(Object))
    expect(Object.prototype.hasOwnProperty.call(clearedPayload, 'folderVideos')).toBe(false)
    expect(mounted.wrapper.vm.items[0].folderVideos).toBeUndefined()
    expect(mounted.wrapper.vm.items[0].videoCount).toBeUndefined()
  })

  it('does not project a held normal update into a same-id replacement instance', async () => {
    const mounted = await mountGrv({ type: 'Game' })
    const toast = vi.spyOn(notify, 'toast')
    const loadsBefore = mounted.api.sqliteGetPageData.mock.calls.length
    const original = makeResource('Game', 'form-held-replacement', { name: 'before' })
    const replacement = makeResource('Game', 'form-held-replacement', { name: 'replacement' })
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, original)
    const save = deferred<{ ok: boolean }>()
    mounted.api.sqliteSaveResource.mockImplementationOnce(() => save.promise)

    const update = {
      id: 'form-held-replacement',
      name: 'persisted candidate',
      rating: 4,
      comment: 'annotation remains part of the model patch',
      playTime: 12,
      playCount: 3,
      visitedSessions: ['2026-11-18T00:00:00.000Z'],
    }
    const editing = mounted.wrapper.vm.handleEditConfirm(update)
    await flushPromises()
    expect(mounted.api.sqliteSaveResource).toHaveBeenCalledWith('game',
      expect.objectContaining({
        id: 'form-held-replacement',
        name: 'persisted candidate',
        rating: 4,
        comment: 'annotation remains part of the model patch',
        playTime: 12,
        playCount: 3,
        visitedSessions: ['2026-11-18T00:00:00.000Z'],
      }),
    )

    mounted.wrapper.vm.items = [replacement]
    save.resolve({ ok: true })
    await editing
    await flushPromises()

    expect(BaseResources.extractPrimitiveValue(original.name)).toBe('before')
    expect(BaseResources.extractPrimitiveValue(replacement.name)).toBe('replacement')
    expect(mounted.api.sqliteGetPageData).toHaveBeenCalledTimes(loadsBefore)
    expect(toast.mock.calls.some(([kind, title]) => kind === 'success' && title === '保存成功')).toBe(false)
  })

  it('tracks a held normal cover write through page-exit preparation', async () => {
    const mounted = await mountGrv({ type: 'Game' })
    let pageRows: Record<string, unknown>[] = []
    const existing = makeResource('Game', 'form-cover-exit', { coverPath: 'before.png' })
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, existing)
    pageRows = [existing.getSaveData()]
    mounted.api.sqliteGetPageData.mockImplementation(async () => ({ ok: true, data: pageRows }))
    const cover = deferred<Record<string, unknown>>()
    const save = deferred<{ ok: boolean }>()
    vi.spyOn(coverManager, 'processCoverForResource').mockReturnValue(cover.promise as any)
    mounted.api.sqliteSaveResource.mockImplementationOnce(async (_resourceType: string, row: Record<string, unknown>) => {
      pageRows = [row]
      return save.promise
    })

    const editing = mounted.wrapper.vm.handleEditConfirm({ id: 'form-cover-exit', coverPath: 'local-cover.png' })
    await flushPromises()
    expect(coverManager.processCoverForResource).toHaveBeenCalled()
    const owner = mounted.wrapper.vm.getPageExitOwners()[0]
    let exitSettled = false
    const preparing = Promise.resolve(owner.prepareExit('grv-resource-form-cover-exit')).then((result: unknown) => {
      exitSettled = true
      return result
    })
    await Promise.resolve()
    expect(exitSettled).toBe(false)

    cover.resolve({ coverPath: 'games/covers/accepted.png' })
    await flushPromises()
    expect(mounted.api.sqliteSaveResource).toHaveBeenCalledWith('game',
      expect.objectContaining({ id: 'form-cover-exit', coverPath: 'games/covers/accepted.png' }),
    )
    expect(exitSettled).toBe(false)
    save.resolve({ ok: true })
    await editing

    expect(await preparing).toEqual({ ok: true })
    expect(BaseResources.extractPrimitiveValue(mounted.wrapper.vm.items[0]?.coverPath)).toBe('games/covers/accepted.png')
  })

  it('opens the real card menu from its caption without selecting or launching the resource', async () => {
    const mounted = await mountGrv({ type: 'Game' })
    const key = 'myhub.resource-view-mode.games'
    const previousMode = localStorage.getItem(key)
    mounted.wrapper.vm.setCollectionViewMode('grid')
    if (previousMode === null) localStorage.removeItem(key)
    else localStorage.setItem(key, previousMode)
    const resource = makeResource('Game', 'caption-menu', { isFavorite: true })
    mounted.wrapper.vm.items.push(resource)
    await flushPromises()

    const card = mediaCardWithin(mounted.wrapper, '.resource-library-collection', resource)
    const trigger = card.get<HTMLButtonElement>('.media-info .resource-library-more')
    expect(trigger.attributes('aria-label')).toContain('QA-Game-caption-menu')
    expect(trigger.attributes('aria-expanded')).toBe('false')
    expect(card.find('.media-image .favorite-indicator').exists()).toBe(true)
    const triggerRect = vi.spyOn(trigger.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(84, 44, 32, 32))
    const nativeRect = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('fun-context-menu') ? new DOMRect(0, 0, 196, 240) : nativeRect.call(this)
    })

    await trigger.trigger('click', { detail: 1, clientX: 99, clientY: 61 })
    await flushPromises()
    const anchoredItems = menuItemsOf(mounted.wrapper)
    const menu = document.body.querySelector<HTMLElement>('.fun-context-menu')!
    const first = menu.querySelector<HTMLButtonElement>('[role="menuitem"]')!
    expect(menu.getAttribute('role')).toBe('menu')
    expect(menu.style.left).toBe('84px')
    expect(menu.style.top).toBe('76px')
    expect(trigger.attributes('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(first)
    expect(mounted.wrapper.vm.showDetailDialog).toBe(false)
    expect(mounted.api.resolveResourcePath).not.toHaveBeenCalled()

    const compress = anchoredItems.find(item => item.key === 'compress')!
    const branchButton = menuItemDom(compress.label)
    branchButton.focus()
    branchButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(document.activeElement).toBe(menuItemDom(compress.children![0]!.label))
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }))
    await nextTick()
    expect(document.activeElement).toBe(branchButton)
    expect(menu.querySelector('.fun-context-submenu')).toBeNull()

    const end = new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true })
    branchButton.dispatchEvent(end)
    const menuItems = menu.querySelectorAll('[role="menuitem"]')
    expect(document.activeElement).toBe(menuItems[menuItems.length - 1])
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.activeElement!.dispatchEvent(escape)
    await nextTick()
    expect(escape.defaultPrevented).toBe(true)
    expect(mounted.wrapper.findComponent(FunContextMenu).exists()).toBe(false)
    expect(trigger.attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger.element)

    triggerRect.mockReturnValue(new DOMRect(window.innerWidth - 40, window.innerHeight - 40, 32, 32))
    await trigger.trigger('click')
    await flushPromises()
    const edgeMenu = document.body.querySelector<HTMLElement>('.fun-context-menu')!
    expect(edgeMenu.style.left).toBe(`${window.innerWidth - 204}px`)
    expect(edgeMenu.style.top).toBe(`${window.innerHeight - 280}px`)
    card.element.focus()
    await nextTick()
    expect(mounted.wrapper.findComponent(FunContextMenu).exists()).toBe(false)
    expect(trigger.attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(card.element)
    trigger.element.focus()

    const pointerItems = await openResourceMenu(mounted.wrapper, resource)
    expect(pointerItems).toEqual(anchoredItems)
    const pointerMenu = document.body.querySelector<HTMLElement>('.fun-context-menu')!
    expect(pointerMenu.style.left).toBe('120px')
    expect(pointerMenu.style.top).toBe('160px')
    expect(pointerMenu.hasAttribute('role')).toBe(false)
    expect(document.activeElement).toBe(trigger.element)
    await clickMenuKey(mounted.wrapper, 'detail')
    expect(toRaw(mounted.wrapper.vm.selectedItem)).toBe(toRaw(resource))
  })

  it('opens the existing batch-only menu from the focused card button without changing selection', async () => {
    const mounted = await mountGrv({ type: 'Game' })
    const key = 'myhub.resource-view-mode.games'
    const previousMode = localStorage.getItem(key)
    mounted.wrapper.vm.setCollectionViewMode('grid')
    if (previousMode === null) localStorage.removeItem(key)
    else localStorage.setItem(key, previousMode)
    const resource = makeResource('Game', 'caption-batch')
    mounted.wrapper.vm.items.push(resource)
    mounted.wrapper.vm.toggleMultiSelectMode()
    await flushPromises()
    const card = mediaCardWithin(mounted.wrapper, '.resource-library-collection', resource)
    const checkbox = card.get<HTMLInputElement>('.media-image input[type="checkbox"]')
    await checkbox.setValue(true)
    const trigger = card.get<HTMLButtonElement>('.media-info .resource-library-more')
    trigger.element.focus()
    // A browser dispatches a click with detail 0 for native button keyboard activation.
    trigger.element.click()
    await flushPromises()

    expect(menuItemsOf(mounted.wrapper).map(item => item.key)).toEqual([
      'batchAddTag', 'batchDeleteTag', 'batchAddCategory', 'batchRemoveCategory', 'batchDelete',
    ])
    expect(checkbox.element.checked).toBe(true)
    expect(mounted.wrapper.vm.showDetailDialog).toBe(false)
    expect(document.activeElement).toBe(document.body.querySelector('[role="menuitem"]'))
    await clickMenuKey(mounted.wrapper, 'batchAddTag')
    expect(mounted.wrapper.vm.showBatchAddTagDialog).toBe(true)
    expect(checkbox.element.checked).toBe(true)
  })

  it('uses each registered leaf instance menu and keeps AudioFolder and VideoFolder container actions separate', async () => {
    const mounted = await mountGrv({ type: 'Game' })
    const expectedPrimary: Array<[ResourceTypeKey, string]> = [
      ['Game', 'launch'],
      ['Software', 'launch'],
      ['Image', 'open'],
      ['SingleImage', 'open'],
      ['Video', 'play'],
      ['Novel', 'read'],
      ['Website', 'visit'],
      ['Audio', 'play'],
      ['Other', 'launch'],
    ]

    for (const [typeKey, primaryKey] of expectedPrimary) {
      const resource = makeResource(typeKey, `leaf-${typeKey}`)
      mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, resource)
      await nextTick()
      const entries = await openResourceMenu(mounted.wrapper, resource)
      const keys = flattenItems(entries).map((item) => item.key)
      expect(keys, `${typeKey} menu`).toContain('detail')
      expect(keys, `${typeKey} menu`).toContain(primaryKey)
      expect(keys, `${typeKey} menu`).toContain('toggleFavorite')
      expect(keys.indexOf('toggleFavorite'), `${typeKey} favorite placement`).toBe(keys.indexOf(primaryKey) + 1)
      ;(mounted.wrapper.findComponent(BaseView).vm as any).closeContextMenu()
      await nextTick()
    }

    const audio = await mountGrv({ type: 'Audio' })
    const audioResource = makeResource('Audio', 'mixed-audio')
    const audioFolder = makeResource('AudioFolder', 'mixed-audio-folder', { audioCount: 2 })
    audio.wrapper.vm.items.splice(0, audio.wrapper.vm.items.length, audioResource, audioFolder)
    await nextTick()

    const audioKeys = flattenItems(await openResourceMenu(audio.wrapper, audioResource)).map((item) => item.key)
    expect(audioKeys).toContain('play')
    expect(audioKeys).toContain('addToPlaylist')
    expect(audioKeys).not.toContain('open')
    expect(audioKeys).not.toContain('launch')
    ;(audio.wrapper.findComponent(BaseView).vm as any).closeContextMenu()
    await nextTick()

    const audioFolderKeys = flattenItems(await openResourceMenu(audio.wrapper, audioFolder)).map((item) => item.key)
    expect(audioFolderKeys).toEqual(expect.arrayContaining(['detail', 'open', 'edit', 'remove']))
    expect(audioFolderKeys).not.toContain('play')
    expect(audioFolderKeys).not.toContain('addToPlaylist')
    expect(audioFolderKeys).not.toContain('toggleFavorite')
    await clickMenuKey(audio.wrapper, 'detail')
    expect(toRaw(audio.wrapper.vm.selectedItem)).toBe(toRaw(audioFolder))

    const anime = await mountGrv({ type: 'Anime' })
    const videoFolder = makeResource('Anime', 'video-folder', { resourceType: 'animation' })
    anime.wrapper.vm.items.splice(0, anime.wrapper.vm.items.length, videoFolder)
    await nextTick()
    const videoFolderKeys = flattenItems(await openResourceMenu(anime.wrapper, videoFolder)).map((item) => item.key)
    expect(videoFolderKeys).toEqual(expect.arrayContaining(['detail', 'open', 'edit', 'remove']))
    expect(videoFolderKeys).not.toContain('play')
    expect(videoFolderKeys.indexOf('toggleFavorite')).toBe(videoFolderKeys.indexOf('open') + 1)
  })

  it('routes VideoFolder open through the registered action handler and the normal path guard', async () => {
    const mounted = await mountGrv({ type: 'Anime' })
    const videoFolder = makeResource('Anime', 'open-video-folder', {
      resourceType: 'animation',
      resourcePath: 'C:\\QA\\video-folder',
    })
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, videoFolder)
    await nextTick()
    const executeAction = vi.spyOn(ResourceActionHandlers, 'executeActionHandler')

    const entries = await openResourceMenu(mounted.wrapper, videoFolder)
    expect(flattenItems(entries).map((item) => item.key)).toContain('open')
    await clickMenuKey(mounted.wrapper, 'open')

    expect(executeAction).toHaveBeenCalled()
    expect(mounted.api.resolveResourcePath).toHaveBeenCalled()
    expect(mounted.api.openFolder).toHaveBeenCalledWith('D:\\resolved\\owned-resource')
  })

  it('opens the actual AudioFolder edit fields and cancel does not write the page', async () => {
    const mounted = await mountGrv({ type: 'Audio', useActualEditDialog: true })
    const audioFolder = AudioFolder.fromJSON(makeRawResource('AudioFolder', 'edit-audio-folder', {
      name: 'QA audio folder',
      description: 'QA audio folder description',
      artist: 'QA audio artist',
    }))
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, audioFolder)
    await nextTick()
    const entries = await openResourceMenu(mounted.wrapper, audioFolder)
    expect(flattenItems(entries).map((item) => item.key)).toContain('edit')
    await clickMenuKey(mounted.wrapper, 'edit')

    const editDialog = mounted.wrapper.findAllComponents(ResourcesEditDialog)
      .find((component) => component.props('mode') === 'edit' && component.props('visible') === true)
    expect(editDialog).toBeTruthy()
    const visibleEditDialog = editDialog!
    expect(visibleEditDialog.props('mode')).toBe('edit')
    expect(visibleEditDialog.props('visible')).toBe(true)
    expect(visibleEditDialog.props('resourceClass')).toBe(PRODUCTION_RESOURCE_CLASS_MAP.AudioFolder.resourceClass)
    const dialogResourceData = visibleEditDialog.props('resourceData') as Partial<AudioFolder>
    expect(BaseResources.extractPrimitiveValue(dialogResourceData.id)).toBe('edit-audio-folder')
    expect(BaseResources.extractPrimitiveValue(dialogResourceData.name)).toBe('QA audio folder')
    expect(BaseResources.extractPrimitiveValue(dialogResourceData.description)).toBe('QA audio folder description')
    expect(BaseResources.extractPrimitiveValue(dialogResourceData.artist)).toBe('QA audio artist')
    const audioFolderFields = Object.keys((visibleEditDialog.vm as any).formFields)
    expect(audioFolderFields).toContain('name')
    expect(audioFolderFields).toContain('description')
    expect(audioFolderFields).toContain('artist')
    expect(audioFolderFields).not.toContain('audioCount')
    expect(audioFolderFields).not.toContain('duration')
    const cancelButton = document.body.querySelector<HTMLElement>('.modal-overlay .btn-cancel')
    expect(cancelButton).toBeTruthy()
    cancelButton!.click()
    await flushPromises()
    expect(mounted.wrapper.vm.showEditDialog).toBe(false)
    expect(toRaw(mounted.wrapper.vm.items[0])).toBe(toRaw(audioFolder))
    expect(BaseResources.extractPrimitiveValue(audioFolder.name)).toBe('QA audio folder')
    expect(BaseResources.extractPrimitiveValue(audioFolder.description)).toBe('QA audio folder description')
    expect(BaseResources.extractPrimitiveValue(audioFolder.artist)).toBe('QA audio artist')
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()
  })

  it('returns focus to the chosen detail after Escape and shows saved metadata after its ACK', async () => {
    const originalMatchMedia = window.matchMedia.bind(window)
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
      const result = originalMatchMedia(query)
      if (query === '(max-width: 800px)' || query === '(max-width: 1100px)') {
        Object.defineProperty(result, 'matches', { value: true })
      }
      return result
    })
    const { wrapper, api, router } = await mountGrv({ type: 'Audio', useActualDetail: true, useActualEditDialog: true })
    const resource = makeResource('AudioFolder', 'detail-edit', { name: 'Owned album before', artist: 'Owned artist' })
    wrapper.vm.items.push(resource)
    await nextTick()
    await mediaCardWithin(wrapper, '.resource-library-collection', resource).trigger('click')
    const panel = wrapper.get('[data-workspace-panel="right"]')
    expect(panel.classes()).toContain('adaptive-workspace-shell__panel--overlay')
    const edit = panel.get<HTMLButtonElement>('.btn-edit')

    edit.element.focus()
    await edit.trigger('click')
    const modal = document.querySelector<HTMLElement>('.resource-edit-overlay .modal-content')!
    expect(document.activeElement).toBe(modal)
    expect(panel.get('.detail-title').text()).toBe('Owned album before')
    expect(toRaw(wrapper.vm.selectedItem)).toBe(toRaw(resource))
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    modal.dispatchEvent(escape)
    await nextTick()
    expect(escape.defaultPrevented).toBe(true)
    expect(wrapper.get('[data-workspace-panel="right"] .detail-title').text()).toBe('Owned album before')
    expect(document.activeElement).toBe(edit.element)
    expect(api.sqliteSaveResource).not.toHaveBeenCalled()

    const ack = deferred<{ ok: boolean; persisted?: Record<string, unknown> }>()
    api.sqliteSaveResource.mockImplementationOnce(() => ack.promise)
    await edit.trigger('click')
    const name = document.querySelector<HTMLInputElement>('.resource-edit-overlay input#name')!
    const form = document.querySelector<HTMLFormElement>('.resource-edit-overlay form')!
    name.value = 'Owned album after'
    name.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()

    expect(api.sqliteSaveResource).toHaveBeenCalledExactlyOnceWith('audioFolder', expect.objectContaining({
      id: 'detail-edit', name: 'Owned album after', artist: 'Owned artist',
    }), { kind: 'resource-fields', before: { name: 'Owned album before' } })
    expect(wrapper.get('[data-workspace-panel="right"] .detail-title').text()).toBe('Owned album before')
    expect(wrapper.vm.showEditDialog).toBe(true)

    ack.resolve({ ok: true, persisted: { ...resource.getSaveData(), name: 'Owned album after' } })
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('audio')
    expect(wrapper.vm.showEditDialog).toBe(false)
    expect(toRaw(wrapper.vm.selectedItem)).toBe(toRaw(resource))
    expect(wrapper.get('[data-workspace-panel="right"] .detail-title').text()).toBe('Owned album after')
    expect(document.activeElement).toBe(edit.element)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('keeps an actual guarded form draft open on a field conflict', async () => {
    const { wrapper, api } = await mountGrv({ type: 'Game', useActualDetail: true, useActualEditDialog: true })
    const resource = makeResource('Game', 'field-conflict', { name: 'Original' })
    wrapper.vm.items.push(resource)
    await nextTick()
    await mediaCardWithin(wrapper, '.resource-library-collection', resource).trigger('click')
    await wrapper.get('.btn-edit').trigger('click')
    api.sqliteSaveResource.mockResolvedValueOnce({ ok: false, message: 'RESOURCE_FIELDS_CONFLICT' })
    const input = document.querySelector<HTMLInputElement>('.resource-edit-overlay input#name')!
    input.value = 'Draft'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(api.sqliteSaveResource).toHaveBeenCalledExactlyOnceWith('game',
      expect.objectContaining({ name: 'Draft' }), { kind: 'resource-fields', before: { name: 'Original' } })
    expect(wrapper.vm.showEditDialog).toBe(true)
    expect(input.value).toBe('Draft')
    expect(wrapper.get('.detail-title').text()).toBe('Original')
  })

  it('keeps a later same-id selection and its dialog when an earlier edit is acknowledged', async () => {
    const { wrapper, api } = await mountGrv({ type: 'Game', useActualDetail: true })
    const game = makeResource('Game', 'shared-detail-id', { name: 'Owned game' })
    const software = makeResource('Software', 'shared-detail-id', { name: 'Owned software' })
    wrapper.vm.items.push(game, software)
    await nextTick()
    const ack = deferred<{ ok: boolean; persisted?: Record<string, unknown> }>()
    api.sqliteSaveResource.mockImplementationOnce(() => ack.promise)
    await mediaCardWithin(wrapper, '.resource-library-collection', game).trigger('click')
    await wrapper.get('.btn-edit').trigger('click')
    const dialog = wrapper.findAllComponents(ResourcesEditDialogStub).find((component) => component.props('mode') === 'edit')!
    await dialog.get('[data-testid="confirm-edit"]').trigger('click')
    await flushPromises()
    expect(api.sqliteSaveResource).toHaveBeenCalledExactlyOnceWith('game', expect.objectContaining({
      id: 'shared-detail-id', name: 'QA menu edit confirmation',
    }), { kind: 'resource-fields', before: { name: 'Owned game' } })

    await dialog.get('[data-testid="cancel-edit"]').trigger('click')
    await mediaCardWithin(wrapper, '.resource-library-collection', software).trigger('click')
    await wrapper.get('.btn-edit').trigger('click')
    expect(dialog.props('resourceClass')).toBe(Software)
    ack.resolve({ ok: true, persisted: { ...game.getSaveData(), name: 'QA menu edit confirmation' } })
    await flushPromises()

    expect(wrapper.vm.showEditDialog).toBe(true)
    expect(toRaw(wrapper.vm.selectedItem)).toBe(toRaw(software))
    expect(wrapper.get('.detail-title').text()).toBe('Owned software')
    expect(BaseResources.extractPrimitiveValue(game.name)).toBe('QA menu edit confirmation')
    expect(BaseResources.extractPrimitiveValue(software.name)).toBe('Owned software')
    expect(api.sqliteSaveResource).toHaveBeenCalledTimes(1)
  })

  it('keeps a folder-only detail tied to the refreshed card after editing', async () => {
    const folder = { id: 'detail-edit-folder', name: 'Owned folder', pageId: 'games', resourceType: 'game', parentFolderId: null }
    const child = makeRawResource('Game', 'owned-child', { parentFolderId: folder.id, name: 'Owned child before' })
    const { wrapper, api } = await mountGrv({ folderRows: [folder], childRows: [child], useActualDetail: true })
    await wrapper.vm.folderTree.expand(folder.id, 'games')
    await flushPromises()

    const card = mediaCardWithin(wrapper, '.folder-tree-children')
    const original = card.props('item')
    await card.trigger('click')
    await wrapper.get('.btn-edit').trigger('click')
    const dialog = wrapper.findAllComponents(ResourcesEditDialogStub).find((component) => component.props('mode') === 'edit')!
    await dialog.get('[data-testid="confirm-edit"]').trigger('click')
    await flushPromises()

    const refreshed = mediaCardWithin(wrapper, '.folder-tree-children').props('item')
    expect(api.sqliteSaveResource).toHaveBeenCalledExactlyOnceWith('game', expect.objectContaining({
      id: 'owned-child', parentFolderId: folder.id, name: 'QA menu edit confirmation',
    }), { kind: 'resource-fields', before: { name: 'Owned child before' } })
    expect(wrapper.vm.showEditDialog).toBe(false)
    expect(toRaw(refreshed)).not.toBe(toRaw(original))
    expect(toRaw(wrapper.vm.selectedItem)).toBe(toRaw(refreshed))
    expect(wrapper.get('.detail-title').text()).toBe('QA menu edit confirmation')
    await wrapper.get('.btn-edit').trigger('click')
    expect(wrapper.vm.showEditDialog).toBe(true)
  })

  it('rejects late same-id edit and remove confirmations without writing or reporting success', async () => {
    const mounted = await mountGrv({ type: 'Game' })
    const toast = vi.spyOn(notify, 'toast')
    const confirm = vi.spyOn(confirmService, 'confirm')
    const resourceA = makeResource('Game', 'same-context-id')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, resourceA)
    await nextTick()

    await openResourceMenu(mounted.wrapper, resourceA)
    await clickMenuKey(mounted.wrapper, 'edit')
    const editDialog = mounted.wrapper.findAllComponents(ResourcesEditDialogStub)
      .find((component) => component.props('mode') === 'edit')
    const resourceB = makeResource('Game', 'same-context-id', { name: 'QA replacement B' })
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, resourceB)
    mounted.wrapper.vm.showDetail(resourceB)
    await nextTick()
    await editDialog!.get('[data-testid="confirm-edit"]').trigger('click')
    await flushPromises()
    expect(BaseResources.extractPrimitiveValue(resourceB.name)).toBe('QA replacement B')
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(toast.mock.calls.some(([kind, title]) => kind === 'success' && title === '保存成功')).toBe(false)
    expect(mounted.wrapper.vm.showEditDialog).toBe(true)
    expect(toRaw(mounted.wrapper.vm.selectedItem)).toBe(toRaw(resourceB))
    await editDialog!.get('[data-testid="cancel-edit"]').trigger('click')
    await flushPromises()
    ;(mounted.wrapper.findComponent(BaseView).vm as any).closeContextMenu()
    await nextTick()

    const removeA = makeResource('Game', 'same-remove-id')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, removeA)
    mounted.wrapper.vm.showDetail(removeA)
    await nextTick()
    const confirmation = deferred<boolean>()
    confirm.mockReturnValue(confirmation.promise)
    await openResourceMenu(mounted.wrapper, removeA)
    await clickMenuKey(mounted.wrapper, 'remove')
    expect(confirm).toHaveBeenCalledTimes(1)
    const removeB = makeResource('Game', 'same-remove-id', { name: 'QA replacement B' })
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, removeB)
    mounted.wrapper.vm.showDetail(removeB)
    await nextTick()
    confirmation.resolve(true)
    await flushPromises()
    expect(mounted.wrapper.vm.items).toHaveLength(1)
    expect(toRaw(mounted.wrapper.vm.items[0])).toBe(toRaw(removeB))
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(toast.mock.calls.some(([kind, title]) => kind === 'success' && title === '删除成功')).toBe(false)
    expect(mounted.wrapper.vm.showDetailDialog).toBe(true)
    expect(toRaw(mounted.wrapper.vm.selectedItem)).toBe(toRaw(removeB))
  })

  it('keeps B detail selected when A removal succeeds after its confirmation is pending', async () => {
    const mounted = await mountGrv({ type: 'Game' })
    const toast = vi.spyOn(notify, 'toast')
    const confirm = vi.spyOn(confirmService, 'confirm')
    const confirmation = deferred<boolean>()
    confirm.mockReturnValue(confirmation.promise)
    const resourceA = makeResource('Game', 'remove-a')
    const resourceB = makeResource('Game', 'detail-b')
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, resourceA, resourceB)
    mounted.wrapper.vm.showDetail(resourceA)
    await nextTick()

    await openResourceMenu(mounted.wrapper, resourceA)
    await clickMenuKey(mounted.wrapper, 'remove')
    expect(confirm).toHaveBeenCalledTimes(1)
    mounted.wrapper.vm.showDetail(resourceB)
    expect(toRaw(mounted.wrapper.vm.selectedItem)).toBe(toRaw(resourceB))
    confirmation.resolve(true)
    await flushPromises()

    expect(mounted.wrapper.vm.items.map((item: BaseResources) => BaseResources.extractPrimitiveValue(item.id))).toEqual(['detail-b'])
    expect(mounted.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
    expect(mounted.wrapper.vm.showDetailDialog).toBe(true)
    expect(toRaw(mounted.wrapper.vm.selectedItem)).toBe(toRaw(resourceB))
    expect(toast.mock.calls.some(([kind, title]) => kind === 'success' && title === String(i18n.global.t('common.resourceTrash.removeRecordSuccessTitle')))).toBe(true)
  })

  it('uses a real folderChildren row for the expanded child and keeps scoped-window menu ownership', async () => {
    const folder = { id: 'tree-folder', name: 'QA tree folder', pageId: 'games', resourceType: 'game', parentFolderId: null }
    const childRaw = makeRawResource('Game', 'tree-child', { parentFolderId: folder.id })
    const mounted = await mountGrv({
      type: 'Game',
      folderRows: [folder],
      childRows: [childRaw],
      treeChildFolderRows: [],
    })
    const sameIdOtherType = makeResource('Software', 'tree-child', { name: 'QA same id other type' })
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, sameIdOtherType)
    await (mounted.wrapper.vm.folderTree as any).expand(folder.id, 'games')
    await flushPromises()
    await nextTick()
    const childCard = mediaCardWithin(mounted.wrapper, '.folder-tree-children')
    const childResource = childCard.props('item') as BaseResources
    expect(childResource).toBeInstanceOf(PRODUCTION_RESOURCE_CLASS_MAP.Game.resourceClass)
    const childTrigger = childCard.get('.resource-library-more')
    await childTrigger.trigger('click')
    await flushPromises()
    const childMenu = flattenItems(menuItemsOf(mounted.wrapper))
    expect(childMenu.map((item) => item.key)).toContain('toggleFavorite')
    await clickMenuKey(mounted.wrapper, 'detail')
    expect(toRaw(mounted.wrapper.vm.selectedItem)).toBe(toRaw(childResource))

    const childEditMenu = flattenItems(await openResourceMenu(mounted.wrapper, childResource, '.folder-tree-children'))
    expect(childEditMenu.map((item) => item.key)).toContain('edit')
    await clickMenuKey(mounted.wrapper, 'edit')
    const staleChildEditDialog = mounted.wrapper.findAllComponents(ResourcesEditDialogStub)
      .find((component) => component.props('mode') === 'edit')
    const toast = vi.spyOn(notify, 'toast')
    const replacementRaw = makeRawResource('Game', 'tree-child', {
      parentFolderId: folder.id,
      name: 'QA replacement child B',
    })
    mounted.replaceChildRows([replacementRaw])
    await (mounted.wrapper.vm.folderTree as any).loadChildren(folder.id, 'games')
    await flushPromises()
    await nextTick()
    expect(staleChildEditDialog?.props('resourceClass')).toBe(PRODUCTION_RESOURCE_CLASS_MAP.Game.resourceClass)
    await mounted.wrapper.vm.handleEditConfirm({ id: 'tree-child', name: 'QA stale child edit' })
    expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(toast.mock.calls.some(([kind, title]) => kind === 'success' && title === '保存成功')).toBe(false)
    expect(mounted.wrapper.vm.showEditDialog).toBe(true)
    await staleChildEditDialog!.get('[data-testid="cancel-edit"]').trigger('click')
    await flushPromises()

    const replacementCard = mediaCardWithin(mounted.wrapper, '.folder-tree-children')
    const replacementChild = replacementCard.props('item') as BaseResources
    expect(BaseResources.extractPrimitiveValue(replacementChild.name)).toBe('QA replacement child B')
    await openResourceMenu(mounted.wrapper, replacementChild, '.folder-tree-children')
    await clickMenuKey(mounted.wrapper, 'toggleFavorite')
    expect(mounted.api.favoriteSet).toHaveBeenCalledWith({
      resourceType: 'game',
      resourceId: 'tree-child',
      isFavorite: true,
    })
    expect(replacementChild.isFavorite.value).toBe(true)

    await openResourceMenu(mounted.wrapper, replacementChild, '.folder-tree-children')
    await clickMenuKey(mounted.wrapper, 'edit')
    const childEditDialog = mounted.wrapper.findAllComponents(ResourcesEditDialogStub)
      .find((component) => component.props('mode') === 'edit')
    expect(childEditDialog?.props('resourceClass')).toBe(PRODUCTION_RESOURCE_CLASS_MAP.Game.resourceClass)
    mounted.api.sqliteSaveResource.mockResolvedValueOnce({ ok: false, message: 'owned cache save failed' })
    await mounted.wrapper.vm.handleEditConfirm({ id: 'tree-child', name: 'QA tree child failed candidate' })
    expect(replacementChild.name.value).toBe('QA replacement child B')
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(toast.mock.calls.some(([kind, title]) => kind === 'error' && title === '保存失败')).toBe(true)

    const childSave = mounted.wrapper.vm.handleEditConfirm({ id: 'tree-child', name: 'QA tree child edited' })
    await childSave
    await flushPromises()
    await nextTick()
    expect(mounted.api.sqliteSaveResource).toHaveBeenCalledWith('game', expect.objectContaining({
      id: 'tree-child',
      name: 'QA tree child edited',
    }), { kind: 'resource-fields', before: { name: 'QA replacement child B' } })
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    const refreshedCard = mediaCardWithin(mounted.wrapper, '.folder-tree-children', 'tree-child')
    const refreshedResource = refreshedCard.props('item') as BaseResources
    expect(BaseResources.extractPrimitiveValue(refreshedResource.name)).toBe('QA tree child edited')
    expect(refreshedCard.get('.media-title').text()).toContain('QA tree child edited')
    expect(BaseResources.extractPrimitiveValue(mounted.wrapper.vm.items[0].name)).toBe('QA same id other type')

    const confirmation = vi.spyOn(confirmService, 'confirm')
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
    const deleteCallsBeforeCancel = mounted.api.sqliteDeleteResource.mock.calls.length
    await openResourceMenu(mounted.wrapper, refreshedCard.props('item') as BaseResources, '.folder-tree-children')
    await clickMenuKey(mounted.wrapper, 'remove')
    expect(confirmation).toHaveBeenCalledTimes(1)
    expect(mounted.api.sqliteDeleteResource).toHaveBeenCalledTimes(deleteCallsBeforeCancel)

    await openResourceMenu(mounted.wrapper, refreshedCard.props('item') as BaseResources, '.folder-tree-children')
    await clickMenuKey(mounted.wrapper, 'remove')
    expect(confirmation).toHaveBeenCalledTimes(2)
    expect(mounted.api.sqliteDeleteResource).toHaveBeenCalledWith('game', 'tree-child')
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect((mounted.wrapper.vm.folderTree as any).childrenCache.value.get(folder.id)?.resources).toEqual([])
    expect(toRaw(mounted.wrapper.vm.items[0])).toBe(toRaw(sameIdOtherType))

    const scopedRow = makeRawResource('Game', 'scoped-child')
    const scoped = await mountGrv({
      type: 'Game',
      folderWindowScope: { folderId: 'owned-folder-window', pageId: 'games' },
      childRows: [scopedRow],
    })
    const scopedResource = scoped.wrapper.vm.items[0] as BaseResources
    expect(scopedResource).toBeTruthy()
    const scopedCard = mediaCardWithin(scoped.wrapper, '.resource-library-collection', scopedResource)
    await scopedCard.get('.resource-library-more').trigger('click')
    await flushPromises()
    const scopedMenu = flattenItems(menuItemsOf(scoped.wrapper))
    expect(scopedMenu.map((item) => item.key)).toContain('toggleFavorite')
    await clickMenuKey(scoped.wrapper, 'detail')
    expect(toRaw(scoped.wrapper.vm.selectedItem)).toBe(toRaw(scopedResource))
  })

  it('lets only the latest registered scraper search publish and ignores completion after close', async () => {
    const mounted = await mountGrv({ type: 'Game' })
    const itemA = makeResource('Game', 'scraper-search-a', { name: 'Search A' })
    const itemB = makeResource('Game', 'scraper-search-b', { name: 'Search B' })
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, itemA, itemB)
    const searchA = deferred<{ ok: boolean; matches?: Array<Record<string, unknown>> }>()
    const searchB = deferred<{ ok: boolean; matches?: Array<Record<string, unknown>> }>()
    mounted.api.scraperDbSearch
      .mockImplementationOnce(() => searchA.promise)
      .mockImplementationOnce(() => searchB.promise)

    await openResourceMenu(mounted.wrapper, itemA)
    await clickMenuKey(mounted.wrapper, 'scraper')
    await openResourceMenu(mounted.wrapper, itemB)
    await clickMenuKey(mounted.wrapper, 'scraper')
    expect(mounted.api.scraperDbSearch.mock.calls.slice(-2)).toEqual([
      ['games', 'Search A', 'C:\\QA\\scraper-search-a'],
      ['games', 'Search B', 'C:\\QA\\scraper-search-b'],
    ])

    const matchB = { _id: 2, jsonData: { description: 'B result' } }
    searchB.resolve({ ok: true, matches: [matchB] })
    await flushPromises()
    expect(mounted.wrapper.vm.showScraperDialog).toBe(true)
    expect(toRaw(mounted.wrapper.vm.scraperCurrentItem)).toBe(toRaw(itemB))
    expect(mounted.wrapper.vm.scraperMatches).toHaveLength(1)
    searchA.resolve({ ok: true, matches: [{ _id: 1, jsonData: { description: 'A result' } }] })
    await flushPromises()
    expect(toRaw(mounted.wrapper.vm.scraperCurrentItem)).toBe(toRaw(itemB))
    expect(mounted.wrapper.vm.scraperMatches[0]).toMatchObject({ _id: 2 })

    const searchAfterClose = deferred<{ ok: boolean; matches?: Array<Record<string, unknown>> }>()
    mounted.api.scraperDbSearch.mockImplementationOnce(() => searchAfterClose.promise)
    await openResourceMenu(mounted.wrapper, itemA)
    await clickMenuKey(mounted.wrapper, 'scraper')
    mounted.wrapper.vm.closeScraperDialog()
    const toast = vi.spyOn(notify, 'toast')
    const toastCountBeforeLateResult = toast.mock.calls.length
    searchAfterClose.resolve({ ok: true, matches: [{ _id: 3, jsonData: { description: 'late' } }] })
    await flushPromises()
    expect(mounted.wrapper.vm.showScraperDialog).toBe(false)
    expect(mounted.wrapper.vm.scraperCurrentItem).toBeNull()
    expect(mounted.wrapper.vm.scraperMatches).toEqual([])
    expect(toast).toHaveBeenCalledTimes(toastCountBeforeLateResult)
  })

  it('projects only the acknowledged scraper fields without a second row or page save, including a cached child', async () => {
    const mounted = await mountGrv({ type: 'Game' })
    const resource = makeResource('Game', 'scraper-root-ack', {
      description: '',
      playTime: 0,
      isFavorite: false,
      tags: [],
    }) as Game
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, resource)
    const match = {
      _id: 10,
      jsonData: JSON.stringify({
        description: 'Scraped summary', playTime: 99, isFavorite: true, tags: ['scraped'],
        resourceFileName: 'ignored.exe', resourceFolderName: 'ignored-folder', id: 'wrong', resourceType: 'other',
      }),
    }
    await openScraperDialog(mounted, resource, [match])
    const committedData = { ...resource.getSaveData(), description: 'Scraped summary' }
    mounted.api.scraperDbApply.mockResolvedValueOnce({
      ok: true,
      committedData,
      filledFields: ['description'],
    })
    await mounted.wrapper.vm.confirmScraperUpdate(match)

    expect(mounted.api.scraperDbApply).toHaveBeenCalledWith('games', 'scraper-root-ack', match.jsonData)
    expect(resource.description.value).toBe('Scraped summary')
    expect(resource.playTime.value).toBe(0)
    expect(resource.isFavorite.value).toBe(false)
    expect(resource.tags.value).toEqual([])
    expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()

    const folder = { id: 'scraper-cache-folder', name: 'Scraper cache folder', pageId: 'games', resourceType: 'game', parentFolderId: null }
    const childRaw = makeRawResource('Game', 'scraper-cache-child', { parentFolderId: folder.id, description: '' })
    const cached = await mountGrv({ type: 'Game', folderRows: [folder], childRows: [childRaw] })
    const sameIdRoot = makeResource('Software', 'scraper-cache-child')
    cached.wrapper.vm.items.splice(0, cached.wrapper.vm.items.length, sameIdRoot)
    await (cached.wrapper.vm.folderTree as any).expand(folder.id, 'games')
    await flushPromises()
    await nextTick()
    const childCard = mediaCardWithin(cached.wrapper, '.folder-tree-children')
    const child = childCard.props('item') as Game
    const childMatch = { _id: 11, jsonData: { description: 'Cached summary' } }
    await openScraperDialog(cached, child, [childMatch], '.folder-tree-children')
    const childCommitted = { ...child.getSaveData(), description: 'Cached summary' }
    cached.api.scraperDbApply.mockImplementationOnce(async () => {
      cached.replaceChildRows([childCommitted])
      return { ok: true, committedData: childCommitted, filledFields: ['description'] }
    })
    await cached.wrapper.vm.confirmScraperUpdate(childMatch)
    await flushPromises()
    await nextTick()
    expect(cached.api.scraperDbApply).toHaveBeenCalledWith('games', 'scraper-cache-child', JSON.stringify(childMatch.jsonData))
    expect(cached.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(cached.api.sqliteSavePageResources).not.toHaveBeenCalled()
    const refreshedChild = mediaCardWithin(cached.wrapper, '.folder-tree-children', 'scraper-cache-child').props('item') as Game
    expect(refreshedChild.description.value).toBe('Cached summary')
    expect(BaseResources.extractPrimitiveValue(cached.wrapper.vm.items[0].name)).toBe(
      BaseResources.extractPrimitiveValue(sameIdRoot.name),
    )
  })

  it('keeps an acknowledged scraper apply committed but silent after same-id target retirement', async () => {
    const mounted = await mountGrv({ type: 'Game' })
    const resource = makeResource('Game', 'scraper-retired-ack', { description: '' }) as Game
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, resource)
    const match = { _id: 14, jsonData: { description: 'committed after retirement' } }
    await openScraperDialog(mounted, resource, [match])
    const ack = deferred<{
      ok: boolean; committedData?: Record<string, unknown>; filledFields?: string[]
    }>()
    mounted.api.scraperDbApply.mockImplementationOnce(() => ack.promise)
    const toast = vi.spyOn(notify, 'toast')
    const toastCount = toast.mock.calls.length
    const operation = mounted.wrapper.vm.confirmScraperUpdate(match)
    await flushPromises()
    expect(mounted.api.scraperDbApply).toHaveBeenCalledTimes(1)

    const replacement = makeResource('Game', 'scraper-retired-ack', { description: 'replacement stays' }) as Game
    mounted.wrapper.vm.items = [replacement]
    await nextTick()
    ack.resolve({
      ok: true,
      committedData: { ...resource.getSaveData(), description: 'committed after retirement' },
      filledFields: ['description'],
    })
    await operation

    expect(resource.description.value).toBe('')
    expect(replacement.description.value).toBe('replacement stays')
    expect(mounted.wrapper.vm.showScraperDialog).toBe(true)
    expect(toast).toHaveBeenCalledTimes(toastCount)
    expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('reports an ACK as committed when its projection data is unavailable', async () => {
    const mounted = await mountGrv({ type: 'Game' })
    const resource = makeResource('Game', 'scraper-ack-without-readback', { description: '' }) as Game
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, resource)
    const match = { _id: 15, jsonData: { description: 'saved but not readable' } }
    await openScraperDialog(mounted, resource, [match])
    const toast = vi.spyOn(notify, 'toast')
    mounted.api.scraperDbApply.mockResolvedValueOnce({ ok: true, filledFields: ['description'] })

    await mounted.wrapper.vm.confirmScraperUpdate(match)

    expect(resource.description.value).toBe('')
    expect(toast.mock.calls.some(([kind, title]) => kind === 'warning' && title === '刮削已写入')).toBe(true)
    expect(toast.mock.calls.some(([kind]) => kind === 'error')).toBe(false)
    expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it.each(['same-id replacement', 'page change', 'unmount'])('does not save a path candidate after a held size probe and %s', async scenario => {
    const mounted = await mountGrv({ type: 'Game' })
    const resource = makeResource('Game', 'path-held-size-' + scenario.replace(/[^a-z]/g, ''), {
      resourcePath: 'C:\\QA\\old.exe',
      fileExists: false,
      folderSize: 9,
    }) as Game
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, resource)
    const size = deferred<{ success: boolean; isFile: boolean; size: number }>()
    mounted.api.getFileStats.mockImplementationOnce(() => size.promise)
    showPathUpdateDialog(mounted, resource, 'D:\\QA\\new.exe')
    const operation = mounted.wrapper.vm.confirmPathUpdate()
    await flushPromises()
    expect(mounted.api.getFileStats).toHaveBeenCalledWith('D:\\QA\\new.exe')

    let replacement: BaseResources | null = null
    if (scenario === 'same-id replacement') {
      replacement = makeResource('Game', BaseResources.extractPrimitiveValue(resource.id) as string, {
        resourcePath: 'E:\\QA\\replacement.exe',
        fileExists: false,
      })
      mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, replacement)
    } else if (scenario === 'page change') {
      await mounted.wrapper.setProps({ resourceType: 'Audio' })
      await flushPromises()
    } else {
      mounted.wrapper.unmount()
    }
    size.resolve({ success: true, isFile: true, size: 64 })
    await operation

    expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(BaseResources.extractPrimitiveValue(resource.resourcePath)).toBe('C:\\QA\\old.exe')
    expect(BaseResources.extractPrimitiveValue(resource.fileExists)).toBe(false)
    if (replacement) {
      expect(BaseResources.extractPrimitiveValue((replacement as Game).resourcePath)).toBe('E:\\QA\\replacement.exe')
    }
  })

  it.each([
    ['false', 'false'] as const,
    ['reject', 'reject'] as const,
  ])('leaves scraper and path models untouched when their row writes %s', async (_label, settlement) => {
    const mounted = await mountGrv({ type: 'Game' })
    const resource = makeResource('Game', 'scraper-failure-' + settlement, {
      description: '', resourcePath: 'C:\\QA\\old.exe', fileExists: false,
    }) as Game
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, resource)
    const match = { _id: 12, jsonData: { description: 'must not project' } }
    await openScraperDialog(mounted, resource, [match])
    if (settlement === 'false') {
      mounted.api.scraperDbApply.mockResolvedValueOnce({ ok: false, message: 'synthetic apply rejected' })
    } else {
      mounted.api.scraperDbApply.mockRejectedValueOnce(new Error('synthetic apply rejected'))
    }
    await mounted.wrapper.vm.confirmScraperUpdate(match)
    expect(resource.description.value).toBe('')
    expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()

    showPathUpdateDialog(mounted, resource, 'D:\\QA\\new.exe')
    if (settlement === 'false') {
      mounted.api.sqliteSaveResource.mockResolvedValueOnce({ ok: false, message: 'synthetic path save failed' })
    } else {
      mounted.api.sqliteSaveResource.mockRejectedValueOnce(new Error('synthetic path save failed'))
    }
    await mounted.wrapper.vm.confirmPathUpdate()
    expect(mounted.api.scraperDbApply).toHaveBeenCalledTimes(1)
    expect(mounted.api.sqliteSaveResource).toHaveBeenCalledTimes(1)
    expect(BaseResources.extractPrimitiveValue(resource.resourcePath)).toBe('C:\\QA\\old.exe')
    expect(BaseResources.extractPrimitiveValue(resource.fileExists)).toBe(false)
    expect(mounted.wrapper.vm.showPathUpdateDialog).toBe(true)
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('deduplicates a repeated scraper apply and repeated path confirmation while each write is pending', async () => {
    const mounted = await mountGrv({ type: 'Game' })
    const resource = makeResource('Game', 'double-confirm-owner', {
      description: '', resourcePath: 'C:\\QA\\old.exe', fileExists: false, folderSize: 2,
    }) as Game
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, resource)
    const match = { _id: 13, jsonData: { description: 'single committed summary' } }
    await openScraperDialog(mounted, resource, [match])
    const scraperAck = deferred<{
      ok: boolean; committedData?: Record<string, unknown>; filledFields?: string[]
    }>()
    mounted.api.scraperDbApply.mockImplementationOnce(() => scraperAck.promise)
    const firstApply = mounted.wrapper.vm.confirmScraperUpdate(match)
    await flushPromises()
    const secondApply = mounted.wrapper.vm.confirmScraperUpdate(match)
    expect(mounted.api.scraperDbApply).toHaveBeenCalledTimes(1)
    scraperAck.resolve({
      ok: true,
      committedData: { ...resource.getSaveData(), description: 'single committed summary' },
      filledFields: ['description'],
    })
    await Promise.all([firstApply, secondApply])
    expect(resource.description.value).toBe('single committed summary')
    expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()

    showPathUpdateDialog(mounted, resource, 'D:\\QA\\single-path.exe')
    expect(mounted.wrapper.vm.showPathUpdateDialog).toBe(true)
    expect(toRaw(mounted.wrapper.vm.pathUpdateInfo.existingItem)).toBe(toRaw(resource))
    const pathAck = deferred<{ ok: boolean }>()
    mounted.api.sqliteSaveResource.mockImplementationOnce(() => pathAck.promise)
    const firstPath = mounted.wrapper.vm.confirmPathUpdate()
    await flushPromises()
    expect(mounted.api.getFileStats).toHaveBeenCalledWith('D:\\QA\\single-path.exe')
    const secondPath = mounted.wrapper.vm.confirmPathUpdate()
    expect(mounted.api.sqliteSaveResource).toHaveBeenCalledTimes(1)
    pathAck.resolve({ ok: true })
    await Promise.all([firstPath, secondPath])
    expect(BaseResources.extractPrimitiveValue(resource.resourcePath)).toBe('D:\\QA\\single-path.exe')
    expect(BaseResources.extractPrimitiveValue(resource.fileExists)).toBe(true)
    expect(mounted.api.sqliteSaveResource).toHaveBeenCalledWith('game', expect.objectContaining({
      id: 'double-confirm-owner',
      name: 'QA-Game-double-confirm-owner',
      resourcePath: 'D:\\QA\\single-path.exe',
    }))
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
  })
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}


describe('Q101 captured action host boundaries', () => {
  async function captureUpdate(mounted: Awaited<ReturnType<typeof mountGrv>>, resource: BaseResources) {
    let update!: (id: string, changes: unknown) => Promise<void>
    vi.spyOn(ResourceActionHandlers, 'executeActionHandler').mockImplementationOnce(async (_resource, context) => {
      update = context.updateResource
      return { ok: true }
    })
    await mounted.wrapper.vm.handleDetailAction('launch', resource)
    return update
  }

  it('keeps a rejected normal-page action candidate out of live fields until the page ACK', async () => {
    const mounted = await mountGrv()
    const game = makeResource('Game', 'action-ack', { playCount: 0 }) as Game
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, game)
    await nextTick()
    const update = await captureUpdate(mounted, game)
    mounted.api.sqliteSavePageResources.mockResolvedValueOnce({ ok: false, message: 'owned action rejected' })
    await expect(update('action-ack', { playCount: 1 })).rejects.toThrow('owned action rejected')
    expect(BaseResources.extractPrimitiveValue(game.playCount)).toBe(0)
    expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSavePageResources).toHaveBeenCalledTimes(1)
  })

  it('projects only after ACK and keeps numeric/string ids scoped to the captured resource type', async () => {
    const mounted = await mountGrv()
    const game = makeResource('Game', '42', { playCount: 0 }) as Game
    const software = makeResource('Software', '42', { playCount: 7 }) as Software
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, software, game)
    await nextTick()
    const update = await captureUpdate(mounted, game)
    let resolve!: (reply: { ok: boolean }) => void
    mounted.api.sqliteSavePageResources.mockImplementationOnce(() => new Promise(yes => { resolve = yes }))
    const write = update(42 as unknown as string, { playCount: 1 })
    await flushPromises()
    expect(BaseResources.extractPrimitiveValue(game.playCount)).toBe(0)
    expect(BaseResources.extractPrimitiveValue(software.playCount)).toBe(7)
    expect(mounted.api.sqliteSavePageResources.mock.calls[0][0]).toBe('games')
    expect(mounted.api.sqliteSavePageResources.mock.calls[0][1]).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: '42', resourceType: 'game', playCount: 1 }),
      expect.objectContaining({ id: '42', resourceType: 'software', playCount: 7 }),
    ]))
    expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()
    resolve({ ok: true })
    await write
    expect(BaseResources.extractPrimitiveValue(game.playCount)).toBe(1)
    expect(BaseResources.extractPrimitiveValue(software.playCount)).toBe(7)
  })

  it.each([false, true])('keeps folder-window action candidates row-scoped with ACK=%s', async acknowledged => {
    const folderId = 'action-scope-folder'
    const mounted = await mountGrv({
      folderWindowScope: { folderId, pageId: 'games' },
      childRows: [makeRawResource('Game', 'scoped-action', { parentFolderId: folderId, playCount: 0 })],
    })
    const game = mounted.wrapper.vm.items[0] as Game
    const update = await captureUpdate(mounted, game)
    mounted.api.sqliteSaveResource.mockResolvedValueOnce({ ok: acknowledged, message: 'scoped action rejected' })
    if (acknowledged) await update('scoped-action', { playCount: 1 })
    else await expect(update('scoped-action', { playCount: 1 })).rejects.toThrow('scoped action rejected')
    expect(mounted.api.sqliteSaveResource).toHaveBeenCalledWith('game', expect.objectContaining({ id: 'scoped-action', playCount: 1 }))
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(BaseResources.extractPrimitiveValue(game.playCount)).toBe(acknowledged ? 1 : 0)
  })

  it.each([false, true])('keeps legacy display projection store-owned and modern=%s free of a local tick', async modernSession => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const mounted = await mountGrv({ modernSession })
    try {
      const game = makeResource('Game', 'legacy-display-zero', { playTime: 0 }) as Game
      mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, game)
      await nextTick()
      await flushPromises()
      const store = useGameRunningStore()
      store.addRunningGame({ id: 'legacy-display-zero', pid: 123, windowTitles: [], gameName: 'synthetic' })
      const getTime = vi.spyOn(store, 'getCurrentPlayTime').mockImplementation((_id, baseline) => baseline + 60)
      mounted.api.sqliteSaveResource.mockClear()
      mounted.api.sqliteSavePageResources.mockClear()
      vi.advanceTimersByTime(2000)
      if (modernSession) {
        expect(getTime).not.toHaveBeenCalled()
        expect(BaseResources.extractPrimitiveValue(game.playTime)).toBe(0)
      } else {
        expect(getTime.mock.calls).toEqual([['legacy-display-zero', 0], ['legacy-display-zero', 0]])
        expect(BaseResources.extractPrimitiveValue(game.playTime)).toBe(60)
      }
      window.dispatchEvent(new CustomEvent('game-request-final-playtime', { detail: { gameId: 'legacy-display-zero' } }))
      expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()
      expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
      mounted.wrapper.unmount()
      getTime.mockClear()
      vi.advanceTimersByTime(1000)
      expect(getTime).not.toHaveBeenCalled()
    } finally { if (mounted.wrapper.exists()) mounted.wrapper.unmount(); vi.useRealTimers() }
  })

  it('never redirects a late callback to a same-id replacement instance', async () => {
    const mounted = await mountGrv()
    const game = makeResource('Game', 'reused-action-id', { playCount: 0 }) as Game
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, game)
    await nextTick()
    const update = await captureUpdate(mounted, game)
    const replacement = makeResource('Game', 'reused-action-id', { playCount: 9 }) as Game
    mounted.wrapper.vm.items.splice(0, 1, replacement)
    await nextTick()
    await expect(update('reused-action-id', { playCount: 1 })).rejects.toThrow('RESOURCE_SCOPE_CHANGED')
    expect(BaseResources.extractPrimitiveValue(replacement.playCount)).toBe(9)
    expect(mounted.api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(mounted.api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('opens no screenshot folder after an explicit directory-creation failure', async () => {
    const mounted = await mountGrv()
    const game = makeResource('Game', 'screenshots-ensure') as Game
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, game)
    await nextTick()
    vi.spyOn(screenshotPaths, 'getGameScreenshotFolderPath').mockResolvedValue('C:/synthetic/screenshots')
    mounted.api.ensureDirectory = vi.fn(async () => ({ success: false, error: 'directory denied' }))
    const toast = vi.spyOn(notify, 'toast').mockImplementation(() => null)
    await mounted.wrapper.vm.handleDetailAction('screenshot-folder', game)
    expect(mounted.api.openFolder).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith('error', '打开失败', 'directory denied')
  })

  it('ends screenshot native effects and feedback after unmount while creation settles', async () => {
    const mounted = await mountGrv()
    const game = makeResource('Game', 'screenshots-ended') as Game
    mounted.wrapper.vm.items.splice(0, mounted.wrapper.vm.items.length, game)
    await nextTick()
    vi.spyOn(screenshotPaths, 'getGameScreenshotFolderPath').mockResolvedValue('C:/synthetic/screenshots')
    let resolve!: (reply: { success: boolean }) => void
    mounted.api.ensureDirectory = vi.fn(() => new Promise(yes => { resolve = yes }))
    const toast = vi.spyOn(notify, 'toast').mockImplementation(() => null)
    const action = mounted.wrapper.vm.handleDetailAction('screenshot-folder', game)
    await flushPromises()
    expect(mounted.api.ensureDirectory).toHaveBeenCalledTimes(1)
    mounted.wrapper.unmount()
    toast.mockClear()
    resolve({ success: true })
    await action
    expect(mounted.api.openFolder).not.toHaveBeenCalled()
    expect(toast).not.toHaveBeenCalled()
  })

  it('routes filter commands only to the current composable and rejects malformed keys', async () => {
    const { default: component } = await import('../../components/MyhubResourceView.vue')
    const { useMyhubFilterBridge } = await import('../../components/myhub-resource-view/useMyhubFilterBridge')
    const include = vi.fn()
    const wrongOwner = vi.fn()
    const publish = vi.fn()
    const filteredItems = computed<unknown[]>(() => [])
    const filterComposable = {
      filteredItems,
      filteredGames: filteredItems,
      filterStates: {
        tags: {
          selected: ref<string[]>([]),
          excluded: ref<string[]>([]),
          items: ref<FilterItem[]>([]),
        },
      },
      extractAllFilters: vi.fn(),
      extractAvailabilityFilters: vi.fn(),
      getFilterData: vi.fn(() => ({ filters: [] })),
      stopLocaleWatch: vi.fn(),
      filterByTags: include,
    } satisfies ResourceFilterResult<unknown>
    const bridgeOwner = defineComponent({
      setup() {
        return {
          filterBridgeActions: useMyhubFilterBridge({
            emit: publish,
            getFilters: () => filterComposable,
            canAcceptInput: () => true,
            router: () => undefined,
            hasRouterContext: () => false,
            isFolderWindow: () => false,
            currentPageId: () => 'games',
          }),
        }
      },
      template: '<div />',
    })
    const bridgeWrapper = mount(bridgeOwner)
    const host = {
      filterComposable,
      canAcceptResourceFilterInput: () => true,
      filterByTags: wrongOwner,
      filterBridgeActions: bridgeWrapper.vm.filterBridgeActions,
    }
    try {
      component.methods!.handleFilterEvent.call(host as never, 'filter-select', { filterKey: 'tags', itemName: 'tag-a' })
      expect(include).toHaveBeenCalledWith('tag-a')
      expect(wrongOwner).not.toHaveBeenCalled()
      for (const payload of [null, 17, {}, { filterKey: 17 }, { filterKey: '__proto__', itemName: 'x' }, { filterKey: 'tags' }]) {
        expect(() => component.methods!.handleFilterEvent.call(host as never, 'filter-select', payload)).not.toThrow()
      }
      expect(include).toHaveBeenCalledTimes(1)
      expect(filterComposable.getFilterData).toHaveBeenCalledTimes(1)
      expect(publish).toHaveBeenCalledWith('filter-data-updated', { filters: [] })
    } finally {
      bridgeWrapper.unmount()
    }
  })
})
