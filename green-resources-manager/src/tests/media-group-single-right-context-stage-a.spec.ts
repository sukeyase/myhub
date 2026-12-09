import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, shallowMount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { defineComponent } from 'vue'
import { createI18n } from 'vue-i18n'

import { Game } from '@resources/game.ts'
import { Novel } from '@resources/novel.ts'
import { SingleImage } from '@resources/singleImage.ts'
import { Audio } from '@resources/audio.ts'
import GenericResourceView from '../components/MyhubResourceView.vue'
import MediaGroupDetailPanel from '../components/MediaGroupDetailPanel.vue'
import ResourceContextPanel from '../components/library-shell/ResourceContextPanel.vue'
import ResourceLibraryGroupSection from '../components/resource-library/ResourceLibraryGroupSection.vue'
import { __resetWorkspacePanelSessionForTest } from '../composables/useWorkspacePanels'
import { getCurrentLanguage, setLanguage } from '../locales'
import saveManager from '../utils/SaveManager'
import type { MediaGroupData, MediaGroupMemberData } from '../types/MediaGroup'

const PAGE_CONFIGS = {
  games: {
    id: 'games', name: '游戏', icon: '', settingsKey: 'games', defaultPageSize: 24,
    resourceTypes: ['Game'], type: 'Game',
    displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
    sortOptions: [{ id: 'name-asc', label: '名称 ↑', field: 'name', order: 'asc' }],
    emptyStateConfig: { icon: '', title: '暂无游戏', description: '', buttonText: '添加', buttonAction: '' },
    filterConfig: [],
    dialogConfig: { addTitle: '添加游戏', editTitle: '保存游戏', addButtonText: '添加', editButtonText: '保存' },
    toolbarConfig: { items: [{ type: 'button', label: '添加', action: 'showAddDialog' }], addButtonText: '添加游戏' },
  },
  videos: {
    id: 'videos', name: '视频', icon: '', settingsKey: 'videos', defaultPageSize: 24,
    resourceTypes: ['Video'], type: 'Video',
    displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
    sortOptions: [{ id: 'name-asc', label: '名称 ↑', field: 'name', order: 'asc' }],
    emptyStateConfig: { icon: '', title: '暂无视频', description: '', buttonText: '添加', buttonAction: '' },
    filterConfig: [],
    dialogConfig: { addTitle: '添加视频', editTitle: '保存视频', addButtonText: '添加', editButtonText: '保存' },
    toolbarConfig: { items: [{ type: 'button', label: '添加', action: 'showAddDialog' }], addButtonText: '添加视频' },
  },
}

vi.mock('../configs/pages/PageConfigLoader', () => {
  const loader = {
    getPageConfig: vi.fn((id: string) => {
      if (id === 'games') return PAGE_CONFIGS.games
      if (id === 'videos') return PAGE_CONFIGS.videos
      if (id === 'novels') return { ...PAGE_CONFIGS.videos, id: 'novels', name: '小说', resourceTypes: ['Novel'], type: 'Novel' }
      return undefined
    }),
    getToolbarConfig: vi.fn(() => ({ items: [], addButtonText: '添加' })),
    getAllPageConfigs: vi.fn(() => [
      { config: PAGE_CONFIGS.games },
      { config: PAGE_CONFIGS.videos },
    ]),
  }
  return { pageConfigLoader: loader, default: loader, getPageConfigById: vi.fn() }
})

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))

const originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
const languageStorageKey = 'app-language'
let originalLanguage = getCurrentLanguage()
let originalSavedLanguage: string | null = null
const mountedWrappers: VueWrapper[] = []
const ownerCleanupChecks: Array<() => void> = []

const ControlledWorkspaceShell = defineComponent({
  name: 'AdaptiveWorkspaceShell',
  props: {
    leftOpen: { type: Boolean, default: true },
    rightOpen: { type: Boolean, default: false },
  },
  emits: ['update:left-open', 'update:right-open'],
  template: '<div class="controlled-workspace-shell" data-testid="controlled-workspace-shell" :data-right-open="rightOpen ? \'true\' : \'false\'"><button type="button" data-testid="controlled-shell-close-right" @click="$emit(\'update:right-open\', false)">关闭右栏</button><slot name="header" /><slot name="left" /><slot name="main" /><slot name="right" /></div>',
})

const LibraryPageFrameStub = defineComponent({
  name: 'LibraryPageFrame',
  template: '<div class="test-library-page-frame"><slot name="categories" /><slot /></div>',
})

const ResourceLibraryContextContentStub = defineComponent({
  name: 'ResourceLibraryContextContent',
  props: { selectedItem: { type: Object, default: null } },
  template: '<div data-testid="grv-resource-detail-context" />',
})

const AppIconStub = defineComponent({
  name: 'AppIcon',
  props: ['name', 'decorative', 'size'],
  template: '<span class="test-app-icon" aria-hidden="true" />',
})

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value)
}

interface GrvViewModel {
  viewMode: string
  toggleViewMode: () => void
  selectedGroup: MediaGroupData | null
  showGroupDetailPanel: boolean
  selectedItem: unknown
  workspaceRightOpen: boolean
}

function isGrvViewModel(value: unknown): value is GrvViewModel {
  if (!isRecordValue(value)) return false
  return typeof value['viewMode'] === 'string'
    && typeof value['toggleViewMode'] === 'function'
    && typeof value['showGroupDetailPanel'] === 'boolean'
    && typeof value['workspaceRightOpen'] === 'boolean'
    && 'selectedGroup' in value
    && 'selectedItem' in value
}

function getGrvViewModel(wrapper: VueWrapper): GrvViewModel {
  const value: unknown = wrapper.vm
  if (!isGrvViewModel(value)) throw new Error('GenericResourceView 缺少受控媒体组状态')
  return value
}

function gameIdentity(value: unknown): { id: string; resourceType: string } | null {
  if (!(value instanceof Game)) return null
  return { id: value.id.value, resourceType: value.resourceType.value }
}

function makeGroup(
  pageId: string,
  memberType: string,
  memberId: string,
  includeAlternate = false,
): MediaGroupData {
  const id = 'g10'
  const members: MediaGroupMemberData[] = [
    {
      id: 'member-main-10', groupId: id, resourceType: memberType, resourceId: memberId,
      role: 'main', sortOrder: 0, addedAt: '2026-10-07T00:00:00.000Z', updatedAt: '2026-10-07T00:00:00.000Z',
    },
  ]
  if (includeAlternate) {
    members.push({
      id: 'member-remove-10', groupId: id, resourceType: 'video', resourceId: 'alternate-video-10',
      role: 'alternateVideo', sortOrder: 1, addedAt: '2026-10-07T00:00:00.000Z', updatedAt: '2026-10-07T00:00:00.000Z',
    })
  }
  return {
    id,
    pageId,
    canonicalGroupKey: 'controlled-group-key-10',
    displayName: '完整资源组标题：成员上下文',
    version: 1,
    hasMain: true,
    members,
    createdAt: '2026-10-07T00:00:00.000Z',
    updatedAt: '2026-10-07T00:00:00.000Z',
  }
}

function makeGameRow(): unknown {
  const game = new Game()
  game.id.value = 'controlled-game-10'
  game.name.value = '当前页受控游戏'
  game.resourceType.value = 'game'
  return game.getSaveData()
}

function createGroupMutationSpies() {
  return {
    mediaGroupCreate: vi.fn(async () => ({ ok: true, data: { groupId: 'unused-group' } })),
    mediaGroupAddMember: vi.fn(async () => ({ ok: true, data: 'unused-member' })),
    mediaGroupRemoveMember: vi.fn(async () => ({ ok: true })),
    mediaGroupChangeRole: vi.fn(async () => ({ ok: true })),
    mediaGroupChangeMain: vi.fn(async () => ({ ok: true })),
    mediaGroupMerge: vi.fn(async () => ({ ok: true })),
    mediaGroupSplit: vi.fn(async () => ({ ok: true, data: { newGroupId: 'unused-split' } })),
    mediaGroupDissolve: vi.fn(async () => ({ ok: true })),
  }
}

function createDangerActionSpies() {
  return {
    launchGame: vi.fn(async () => ({ success: false })),
    launchGameWithLocale: vi.fn(async () => ({ success: false })),
    openExternal: vi.fn(async () => ({ success: false })),
  }
}

function installElectronApi(api: object): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: api,
  })
}

function expectNoCalls(spies: Record<string, unknown>): void {
  for (const spy of Object.values(spies)) expect(spy).not.toHaveBeenCalled()
}

interface MountOptions {
  resourceType: 'Game' | 'Video' | 'Novel'
  rows?: unknown[]
  groups?: MediaGroupData[]
  pages?: Record<string, unknown[]>
  ungrouped?: Array<{ resourceType: string; resourceId: string }>
  savedClosed?: boolean
  memberships?: string[]
}

async function mountGrv(options: MountOptions) {
  const pageId = options.resourceType === 'Game' ? 'games' : options.resourceType === 'Novel' ? 'novels' : 'videos'
  const sqliteGetPageData = vi.fn(async (requestedPageId: string) => ({
    ok: true,
    data: requestedPageId === pageId ? (options.rows ?? []) : (options.pages?.[requestedPageId] ?? []),
  }))
  const sqliteGetSettings = vi.fn(async () => ({ ok: true, settings: options.savedClosed ? { workspaceLayoutSettingsV1: { 'resource-library:categories': { rightOpen: false } } } : {} }))
  const sqlitePatchSettings = vi.fn(async (_operations: unknown, _defaults?: unknown) => ({ ok: true }))
  const activityAdd = vi.fn(async (_input: unknown) => ({ ok: true, data: { id: 'controlled-activity' } }))
  const mediaGroupList = vi.fn(async (_input: unknown) => ({ ok: true, data: options.groups ?? [] }))
  const mediaGroupListUngrouped = vi.fn(async (_input: unknown) => ({ ok: true, data: options.ungrouped ?? [] }))
  const sqliteSavePageResources = vi.fn(async () => ({ ok: true }))
  const sqliteSaveResource = vi.fn(async () => ({ ok: true }))
  const mediaGroupUnsubscribe = vi.fn()
  const favoriteUnsubscribe = vi.fn()
  const onMediaGroupsChanged = vi.fn(() => mediaGroupUnsubscribe)
  const onResourceFavoriteChanged = vi.fn(() => favoriteUnsubscribe)
  const groupMutations = createGroupMutationSpies()
  const dangerActions = createDangerActionSpies()
  const windowOpen = vi.spyOn(window, 'open').mockReturnValue(null)

  installElectronApi({
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    sqliteGetPageData,
    sqliteGetSettings,
    sqlitePatchSettings,
    sqliteSavePageResources,
    sqliteSaveResource,
    checkFileExists: vi.fn(async () => ({ exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, size: 0 })),
    activityAdd,
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    categoriesForResource: vi.fn(async () => ({ ok: true, data: { categoryIds: options.memberships ?? [] } })),
    mediaGroupList,
    mediaGroupListUngrouped,
    mediaGroupGet: vi.fn(async () => ({ ok: true, data: null })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    onMediaGroupsChanged,
    onResourceFavoriteChanged,
    ...groupMutations,
    ...dangerActions,
  })

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/videos', name: 'videos', component: { template: '<div />' } },
      { path: '/novels', name: 'novels', component: { template: '<div />' } },
      { path: '/single-image', name: 'single-image', component: { template: '<div />' } },
      { path: '/audio', name: 'audio', component: { template: '<div />' } },
      { path: '/category/:categoryId', name: 'category-detail', component: { template: '<div />' } },
    ],
  })
  await router.push('/' + pageId)
  await router.isReady()
  const pinia = createPinia()
  setActivePinia(pinia)
  const testI18n = createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: {
      'zh-CN': {
        common: { close: '关闭', mediaGroups: { openDetail: '资源组详情' } },
        recommendation: { generalRecommendation: '相关推荐' },
      },
    },
  })
  const wrapper = shallowMount(GenericResourceView, {
    props: { resourceType: options.resourceType },
    global: {
      plugins: [pinia, router, testI18n],
      stubs: {
        AdaptiveWorkspaceShell: ControlledWorkspaceShell,
        LibraryPageFrame: LibraryPageFrameStub,
        BaseView: {
          template: '<div class="base-view-stub"><slot /></div>',
          props: ['items', 'filteredItems', 'folders', 'emptyStateConfig', 'toolbarConfig', 'contextMenuItems', 'paginationConfig', 'sortBy', 'searchQuery', 'scale', 'showLayoutControl', 'isMultiSelectMode', 'hasVisibleContent'],
          emits: ['update:scale', 'empty-state-action', 'add-item', 'add-folder', 'button-click', 'sort-changed', 'search-query-changed', 'sort-by-changed', 'context-menu-click', 'page-change', 'toggle-multi-select'],
        },
        ResourceLibraryGroupSection: false,
        ResourcePackageCardShell: false,
        ResourceContextPanel: false,
        MediaGroupDetailPanel: false,
        ResourceLibraryContextContent: ResourceLibraryContextContentStub,
        AppIcon: AppIconStub,
      },
    },
  })
  mountedWrappers.push(wrapper)
  ownerCleanupChecks.push(() => expect(mediaGroupUnsubscribe).toHaveBeenCalledTimes(1))
  ownerCleanupChecks.push(() => expect(favoriteUnsubscribe).toHaveBeenCalledTimes(1))
  await vi.waitFor(() => expect(sqliteGetPageData).toHaveBeenCalledWith(pageId), { timeout: 3000 })
  await flushPromises()

  return {
    wrapper,
    router,
    api: { activityAdd, sqliteGetPageData, sqliteSavePageResources, sqliteSaveResource, sqlitePatchSettings, groupMutations, dangerActions, windowOpen },
  }
}

async function enterGroups(wrapper: VueWrapper): Promise<void> {
  const vm = getGrvViewModel(wrapper)
  vm.toggleViewMode()
  await flushPromises()
  expect(vm.viewMode).toBe('groups')
  expect(wrapper.findComponent(ResourceLibraryGroupSection).exists()).toBe(true)
}

async function openGroup(wrapper: VueWrapper): Promise<void> {
  await enterGroups(wrapper)
  const section = wrapper.findComponent(ResourceLibraryGroupSection)
  const openButton = section.find('[data-testid="rlg-group-open-detail"]')
  expect(openButton.exists()).toBe(true)
  await openButton.trigger('click')
  await flushPromises()
  expect(getGrvViewModel(wrapper).showGroupDetailPanel).toBe(true)
}

function expectNoGroupPresentationMutations(groupMutations: ReturnType<typeof createGroupMutationSpies>): void {
  expectNoCalls(groupMutations)
}

function expectNoDangerActions(dangerActions: ReturnType<typeof createDangerActionSpies>, windowOpen: unknown): void {
  expectNoCalls(dangerActions)
  expect(windowOpen).not.toHaveBeenCalled()
}

beforeEach(() => {
  originalLanguage = getCurrentLanguage()
  originalSavedLanguage = window.localStorage.getItem(languageStorageKey)
  setLanguage('zh-CN')
  __resetWorkspacePanelSessionForTest()
  saveManager.__resetSettingsSaveStateForTest()
})

afterEach(async () => {
  try {
    for (const wrapper of mountedWrappers.splice(0)) wrapper.unmount()
    await flushPromises()
    for (const check of ownerCleanupChecks.splice(0)) check()
  } finally {
    __resetWorkspacePanelSessionForTest()
    saveManager.__resetSettingsSaveStateForTest()
    setLanguage(originalLanguage)
    if (originalSavedLanguage === null) window.localStorage.removeItem(languageStorageKey)
    else window.localStorage.setItem(languageStorageKey, originalSavedLanguage)
    if (originalElectronApiDescriptor === undefined) Reflect.deleteProperty(window, 'electronAPI')
    else Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
    vi.restoreAllMocks()
  }
})

describe('资源组单右栏 Stage A｜真实入口合同', () => {
  it('打开组详情时由同一右栏承载真实媒体组详情，并请求打开默认关闭的右栏', async () => {
    const group = makeGroup('videos', 'video', 'video-member-10')
    const { wrapper } = await mountGrv({ resourceType: 'Video', groups: [group] })
    const shell = wrapper.find('[data-testid="controlled-workspace-shell"]')

    expect(shell.attributes('data-right-open')).toBe('false')
    expect(wrapper.findComponent(ResourceContextPanel).exists()).toBe(false)
    await openGroup(wrapper)

    const vm = getGrvViewModel(wrapper)
    expect(vm.selectedGroup?.id).toBe('g10')
    expect(vm.selectedGroup?.displayName).toBe(group.displayName)
    expect(shell.attributes('data-right-open')).toBe('true')

    const contexts = wrapper.findAllComponents(ResourceContextPanel)
    expect(contexts).toHaveLength(1)
    const context = contexts[0]
    expect(context.text()).toContain(group.displayName)
    const groupPanels = context.findAllComponents(MediaGroupDetailPanel)
    expect(groupPanels).toHaveLength(1)
    expect(groupPanels[0].props('visible')).toBe(true)
    const displayedGroup: unknown = groupPanels[0].props('group')
    expect(isRecordValue(displayedGroup) ? displayedGroup['id'] : undefined).toBe('g10')
    expect(wrapper.findAllComponents(MediaGroupDetailPanel)).toHaveLength(1)
    expect(context.element.contains(groupPanels[0].element)).toBe(true)
    expect(wrapper.findAll('.mgdp-overlay')).toHaveLength(0)
  })

  it('从真实组成员入口选择当前页 Game 后关闭组展示并保留唯一资源详情右栏', async () => {
    const group = makeGroup('games', 'game', 'controlled-game-10')
    const { wrapper, api } = await mountGrv({ resourceType: 'Game', rows: [makeGameRow()], groups: [group] })
    await enterGroups(wrapper)

    const section = wrapper.findComponent(ResourceLibraryGroupSection)
    const rawResources: unknown = section.props('resources')
    if (!isUnknownArray(rawResources)) throw new Error('当前页资源集合不是数组')
    const loadedGame = rawResources.find((resource) => gameIdentity(resource)?.id === 'controlled-game-10')
    expect(gameIdentity(loadedGame)).toEqual({ id: 'controlled-game-10', resourceType: 'game' })

    const openButton = section.find('[data-testid="rlg-group-open-detail"]')
    await openButton.trigger('click')
    await flushPromises()
    expect(getGrvViewModel(wrapper).showGroupDetailPanel).toBe(true)
    const groupToggle = section.find('.resource-package-card__toggle')
    expect(groupToggle.exists()).toBe(true)
    await groupToggle.trigger('click')
    const memberButton = section.find('[data-testid="rlg-group-member"]')
    expect(memberButton.exists()).toBe(true)
    expect(memberButton.attributes('disabled')).toBeUndefined()
    await memberButton.trigger('click')
    await flushPromises()

    const vm = getGrvViewModel(wrapper)
    expect(gameIdentity(vm.selectedItem)).toEqual({ id: 'controlled-game-10', resourceType: 'game' })
    expect(vm.showGroupDetailPanel).toBe(false)
    const contexts = wrapper.findAllComponents(ResourceContextPanel)
    expect(contexts).toHaveLength(1)
    const detailContent = contexts[0].findComponent(ResourceLibraryContextContentStub)
    expect(detailContent.exists()).toBe(true)
    expect(detailContent.find('[data-testid="grv-resource-detail-context"]').exists()).toBe(true)
    expect(gameIdentity(detailContent.props('selectedItem'))).toEqual({ id: 'controlled-game-10', resourceType: 'game' })
    expect(wrapper.findAllComponents(MediaGroupDetailPanel)).toHaveLength(0)

    await vi.waitFor(() => expect(api.activityAdd).toHaveBeenCalledTimes(1), { timeout: 1000 })
    expect(api.activityAdd).toHaveBeenCalledWith({
      resourceId: 'controlled-game-10',
      resourceType: 'games',
      pageId: 'games',
      action: 'view',
    })
    expectNoGroupPresentationMutations(api.groupMutations)
    expectNoDangerActions(api.dangerActions, api.windowOpen)
  })

  it('shell 的公开右栏关闭事件取消组展示并保留原显式关闭持久化', async () => {
    const group = makeGroup('videos', 'video', 'video-member-10')
    const { wrapper, api } = await mountGrv({ resourceType: 'Video', groups: [group] })
    await openGroup(wrapper)
    expect(getGrvViewModel(wrapper).showGroupDetailPanel).toBe(true)
    expect(api.sqlitePatchSettings).toHaveBeenCalledTimes(1)
    expect(api.sqlitePatchSettings).toHaveBeenNthCalledWith(1, [
      { op: 'set', path: ['workspaceLayoutSettingsV1', 'resource-library:categories', 'rightOpen'], value: true },
    ], undefined)

    await wrapper.find('[data-testid="controlled-shell-close-right"]').trigger('click')
    await flushPromises()

    const vm = getGrvViewModel(wrapper)
    expect(vm.workspaceRightOpen).toBe(false)
    expect(vm.showGroupDetailPanel).toBe(false)
    expect(wrapper.findAllComponents(MediaGroupDetailPanel)).toHaveLength(0)
    await vi.waitFor(() => expect(api.sqlitePatchSettings).toHaveBeenCalledTimes(2), { timeout: 1000 })
    expect(api.sqlitePatchSettings).toHaveBeenNthCalledWith(2, [
      { op: 'set', path: ['workspaceLayoutSettingsV1', 'resource-library:categories', 'rightOpen'], value: false },
    ], undefined)
    expectNoGroupPresentationMutations(api.groupMutations)
    expectNoDangerActions(api.dangerActions, api.windowOpen)
  })

  it('explicit group details reopen a saved closed pane and can reopen after closing again', async () => {
    const group = makeGroup('videos', 'video', 'video-member-10')
    const { wrapper } = await mountGrv({ resourceType: 'Video', groups: [group], savedClosed: true })
    expect(getGrvViewModel(wrapper).workspaceRightOpen).toBe(false)
    await openGroup(wrapper)
    expect(getGrvViewModel(wrapper).workspaceRightOpen).toBe(true)
    await wrapper.get('[data-testid="controlled-shell-close-right"]').trigger('click')
    expect(getGrvViewModel(wrapper).workspaceRightOpen).toBe(false)
    await wrapper.get('[data-testid="rlg-group-open-detail"]').trigger('click')
    await flushPromises()
    expect(getGrvViewModel(wrapper).workspaceRightOpen).toBe(true)
  })

  it('hydrates nine global candidates without adding foreign rows to the four-novel collection or its saves', async () => {
    const novels = Array.from({ length: 4 }, (_, i) => {
      const item = new Novel(); item.id.value = 'novel-' + i; item.name.value = 'Novel ' + i
      return item.getSaveData()
    })
    const images = Array.from({ length: 3 }, (_, i) => {
      const item = new SingleImage(); item.id.value = 'image-' + i; item.name.value = 'Image ' + i
      return item.getSaveData()
    })
    const audio = Array.from({ length: 2 }, (_, i) => {
      const item = new Audio(); item.id.value = 'audio-' + i; item.name.value = 'Audio ' + i
      return item.getSaveData()
    })
    const ungrouped = [
      ...novels.map((_, i) => ({ resourceType: 'novel', resourceId: 'novel-' + i })),
      ...images.map((_, i) => ({ resourceType: 'singleImage', resourceId: 'image-' + i })),
      ...audio.map((_, i) => ({ resourceType: 'audio', resourceId: 'audio-' + i })),
    ]
    const { wrapper, router, api } = await mountGrv({ resourceType: 'Novel', rows: novels,
      pages: { 'single-image': images, audio }, ungrouped })
    await enterGroups(wrapper)
    const section = wrapper.getComponent(ResourceLibraryGroupSection)
    expect(section.props('resources')).toHaveLength(9)
    expect(Reflect.get(wrapper.vm, 'items')).toHaveLength(4)
    const candidates = section.findAll('[data-testid="rlg-ungrouped-item"]')
    expect(candidates).toHaveLength(9)
    expect(candidates.every(row => row.attributes('disabled') === undefined)).toBe(true)
    expect(candidates.map(row => row.text())).toContain('Image 0')
    const image = candidates.find(row => row.text() === 'Image 0')
    if (!image) throw new Error('Image candidate is missing')
    const navigation = vi.spyOn(router, 'push')
    await image.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('single-image')
    expect(navigation).toHaveBeenCalledWith({ name: 'single-image', query: { pageId: 'single-image', resourceType: 'singleImage', resourceId: 'image-0' } })
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(api.sqliteSaveResource).not.toHaveBeenCalled()
    expect(Reflect.get(wrapper.vm, 'items')).toHaveLength(4)
  })

  it('routes a verified custom-only image to its category without entering the novels write owner', async () => {
    const custom = 'custom-1000000000000-cafe1234'
    const image = new SingleImage(); image.id.value = 'custom-cover'; image.name.value = 'Custom cover'
    const { wrapper, router, api } = await mountGrv({ resourceType: 'Novel', rows: [],
      pages: { [custom]: [image.getSaveData()] }, memberships: [custom],
      ungrouped: [{ resourceType: 'singleImage', resourceId: 'custom-cover' }] })
    await enterGroups(wrapper)
    const navigate = vi.spyOn(router, 'push')
    await wrapper.get('[data-testid="rlg-ungrouped-item"]').trigger('click')
    await flushPromises()
    expect(navigate).toHaveBeenCalledWith({ name: 'category-detail', params: { categoryId: custom },
      query: { pageId: custom, resourceType: 'singleImage', resourceId: 'custom-cover' } })
    expect(Reflect.get(wrapper.vm, 'items')).toHaveLength(0)
    expect(api.activityAdd).not.toHaveBeenCalled()
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(api.sqliteSaveResource).not.toHaveBeenCalled()
  })

  it.each(['leaving groups', 'unmount'])('drops supplemental hydration after %s', async mode => {
    const image = new SingleImage(); image.id.value = 'late-cover'; image.name.value = 'Late cover'
    const { wrapper, api } = await mountGrv({ resourceType: 'Novel', rows: [],
      ungrouped: [{ resourceType: 'singleImage', resourceId: 'late-cover' }] })
    let resolve!: (value: { ok: boolean; data: unknown[] }) => void
    const pending = new Promise<{ ok: boolean; data: unknown[] }>(done => { resolve = done })
    api.sqliteGetPageData.mockImplementation(async pageId => pageId === 'single-image' ? pending : ({ ok: true, data: [] }))
    await enterGroups(wrapper)
    const vm = wrapper.vm
    if (mode === 'unmount') wrapper.unmount()
    else getGrvViewModel(wrapper).toggleViewMode()
    resolve({ ok: true, data: [image.getSaveData()] })
    await flushPromises()
    expect(Reflect.get(vm, 'groupSectionResources')).toHaveLength(0)
    expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
  })

  it('真实 MGDP 默认 standalone 仍保留 close 与四项管理事件及准确成员载荷', async () => {
    const group = makeGroup('videos', 'video', 'video-main-10', true)
    const groupMutations = createGroupMutationSpies()
    const dangerActions = createDangerActionSpies()
    const windowOpen = vi.spyOn(window, 'open').mockReturnValue(null)
    installElectronApi({ ...groupMutations, ...dangerActions })
    const wrapper = mount(MediaGroupDetailPanel, {
      props: { visible: true, group },
      global: {
        mocks: { $t: (key: string) => key },
        stubs: { AppIcon: AppIconStub },
      },
    })
    mountedWrappers.push(wrapper)

    expect(wrapper.find('.mgdp-overlay').exists()).toBe(true)
    expect(wrapper.find('.mgdp-header h2').text()).toBe(group.displayName)
    await wrapper.find('.mgdp-close').trigger('click')
    const actionButtons = wrapper.findAll('.mgdp-footer .mgdp-btn')
    expect(actionButtons).toHaveLength(3)
    await actionButtons[0].trigger('click')
    await actionButtons[1].trigger('click')
    await actionButtons[2].trigger('click')
    const removeButtons = wrapper.findAll('.mgdp-btn-sm')
    expect(removeButtons).toHaveLength(1)
    await removeButtons[0].trigger('click')

    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('change-main')).toHaveLength(1)
    expect(wrapper.emitted('add-member')).toHaveLength(1)
    expect(wrapper.emitted('remove-member')).toEqual([['member-remove-10']])
    expect(wrapper.emitted('dissolve')).toHaveLength(1)
    expectNoGroupPresentationMutations(groupMutations)
    expectNoDangerActions(dangerActions, windowOpen)
  })
})
