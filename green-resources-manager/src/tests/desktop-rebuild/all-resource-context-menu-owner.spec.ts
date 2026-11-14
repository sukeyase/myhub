import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { defineComponent, nextTick, toRaw } from 'vue'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../../configs/batchImportResourceMap'
import { AudioFolder } from '../../configs/resources/audioFolder.ts'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import BaseView from '../../components/BaseView.vue'
import MediaCard from '../../components/MediaCard.vue'
import ResourcesEditDialog from '../../components/ResourcesEditDialog.vue'
import FunContextMenu from '../../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import confirmService from '../../utils/ConfirmService'
import notify from '../../utils/NotificationService.ts'
import i18n from '../../locales'
import * as ResourceActionHandlers from '../../utils/ResourceActionHandlers'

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
  type?: 'Game' | 'Audio' | 'Anime'
  useActualEditDialog?: boolean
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
    sqliteSaveResource: vi.fn(async (resourceType: string, data: Record<string, unknown>) => {
      const index = storedChildRows.findIndex((row) =>
        String(row.id) === String(data.id) && String(row.resourceType) === resourceType,
      )
      if (index >= 0) storedChildRows[index] = clonePlainRows([data])[0]
      return { ok: true }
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
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'activity-owned' } })),
    onFoldersChanged: vi.fn(() => () => {}),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
    onResourceFavoriteChanged: vi.fn(() => () => {}),
    favoriteSet: vi.fn(async () => ({ ok: true })),
  }
  Object.assign(window, { electronAPI: api })

  const { default: GenericResourceView } = await import('../../components/GenericResourceView.vue')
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
        AdaptiveWorkspaceShell: { template: '<div><slot name="header" /><slot name="left" /><slot name="main" /><slot name="right" /></div>' },
        AppPageHeader: simpleStub(),
        LibraryPageFrame: { template: '<div><slot name="categories" /><slot /></div>' },
        ResourceContextPanel: simpleStub(),
        ResourceLibraryContextContent: simpleStub(),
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

describe('all-resource instance context menu business owners', () => {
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
    expect(videoFolderKeys).not.toContain('toggleFavorite')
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
    const childMenu = flattenItems(await openResourceMenu(mounted.wrapper, childResource, '.folder-tree-children'))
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
    }))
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
    const scopedMenu = flattenItems(await openResourceMenu(scoped.wrapper, scopedResource))
    expect(scopedMenu.map((item) => item.key)).toContain('toggleFavorite')
    await clickMenuKey(scoped.wrapper, 'detail')
    expect(toRaw(scoped.wrapper.vm.selectedItem)).toBe(toRaw(scopedResource))
  })
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}
