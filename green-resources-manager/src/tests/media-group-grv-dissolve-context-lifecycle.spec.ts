import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, type PropType } from 'vue'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { Game } from '@resources/game.ts'

import GenericResourceView from '../components/MyhubResourceView.vue'
import ResourceLibraryGroupSection from '../components/resource-library/ResourceLibraryGroupSection.vue'
import ResourceContextPanel from '../components/library-shell/ResourceContextPanel.vue'
import MediaGroupDetailPanel from '../components/MediaGroupDetailPanel.vue'
import type {
  MediaGroupData,
  MediaGroupMemberData,
  MediaGroupReadMember,
  MediaGroupReadMembersInput,
  MediaGroupReadMembersResult,
} from '../types/MediaGroup'
import i18n, { getCurrentLanguage, setLanguage } from '../locales'
import saveManager from '../utils/SaveManager'

const { gamePageConfig } = vi.hoisted(() => {
  const config = {
    id: 'games',
    name: '游戏',
    icon: '',
    settingsKey: 'games',
    defaultPageSize: 24,
    resourceTypes: ['Game'],
    type: 'Game',
    displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
    sortOptions: [{ id: 'name-asc', label: '名称 ↑', field: 'name', order: 'asc' as const }],
    emptyStateConfig: { icon: '', title: '空', description: '', buttonText: '添加', buttonAction: '' },
    filterConfig: [],
    dialogConfig: { addTitle: '添加', editTitle: '编辑', addButtonText: '添加', editButtonText: '保存' },
    toolbarConfig: { items: [], addButtonText: '添加' },
  }
  return { gamePageConfig: config }
})

vi.mock('../configs/pages/PageConfigLoader', () => {
  const singleton = {
    getPageConfig: vi.fn((id: string) => id === 'games' ? gamePageConfig : undefined),
    getToolbarConfig: vi.fn(() => ({ items: [], addButtonText: '添加' })),
    getAllPageConfigs: vi.fn(() => [{ config: gamePageConfig }]),
  }
  return { pageConfigLoader: singleton, default: singleton, getPageConfigById: vi.fn() }
})

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))

interface ToolbarItem {
  type?: string
  action?: string
  label?: string
}

interface PublicToolbarConfig {
  items?: ToolbarItem[]
}

const PublicToolbarBaseView = defineComponent({
  name: 'BaseView',
  props: {
    toolbarConfig: {
      type: Object as PropType<PublicToolbarConfig>,
      default: () => ({ items: [] }),
    },
  },
  emits: [
    'update:scale', 'empty-state-action', 'add-item', 'add-folder', 'button-click',
    'sort-changed', 'search-query-changed', 'sort-by-changed', 'context-menu-click',
    'page-change', 'toggle-multi-select',
  ],
  setup(props, { emit, slots }) {
    return () => {
      const buttons = (props.toolbarConfig.items ?? [])
        .filter((item) => item.type === 'button')
        .map((item) => h('button', {
          type: 'button',
          'data-testid': item.action === 'toggleViewMode' ? 'grm-public-toolbar-toggle-groups' : undefined,
          onClick: () => emit('button-click', item),
        }, item.label ?? item.action ?? 'button'))
      return h('div', { class: 'grm-public-toolbar-stub' }, [...buttons, ...(slots.default?.() ?? [])])
    }
  },
})

function displayStub(name: string, props: string[] = []) {
  return defineComponent({ name, props, template: '<div />' })
}

const GRV_STUBS = {
  BaseView: PublicToolbarBaseView,
  AdaptiveWorkspaceShell: defineComponent({
    name: 'AdaptiveWorkspaceShell',
    props: ['leftOpen', 'rightOpen'],
    template: '<div><slot name="header" /><slot name="left" /><slot name="main" /><slot name="right" /></div>',
  }),
  AppPageHeader: displayStub('AppPageHeader'),
  LibraryPageFrame: defineComponent({
    name: 'LibraryPageFrame',
    template: '<div><slot name="categories" /><slot /></div>',
  }),
  FilterSidebar: displayStub('FilterSidebar'),
  AppIcon: displayStub('AppIcon', ['name', 'decorative', 'size']),
  MediaCard: displayStub('MediaCard', ['item', 'type', 'isElectronEnvironment', 'fileExists', 'scale', 'isRunning', 'isMultiSelectMode', 'isSelected', 'tagsClickable']),
  DetailPanel: displayStub('DetailPanel', ['visible', 'item', 'type', 'isRunning', 'onUpdateResource', 'onToggleFavorite']),
  ExpandableResourceFolderCard: displayStub('ExpandableResourceFolderCard', ['folder', 'childCount', 'scale', 'isExpanded']),
  FolderTreeChildren: displayStub('FolderTreeChildren', ['pageId', 'parentFolderId', 'expandedIds', 'nodeStates', 'childrenCache']),
  ResourcesEditDialog: displayStub('ResourcesEditDialog'),
  ResourceFolderEditDialog: displayStub('ResourceFolderEditDialog'),
  BatchImportDialog: displayStub('BatchImportDialog'),
  BookmarkImportDialog: displayStub('BookmarkImportDialog'),
  BatchAddTagDialog: displayStub('BatchAddTagDialog'),
  BatchDeleteTagDialog: displayStub('BatchDeleteTagDialog'),
  BatchDeleteConfirmDialog: displayStub('BatchDeleteConfirmDialog'),
  PathUpdateDialog: displayStub('PathUpdateDialog'),
  ScraperUpdateDialog: displayStub('ScraperUpdateDialog'),
  AlbumPagesGrid: displayStub('AlbumPagesGrid'),
  ComicViewer: displayStub('ComicViewer'),
  PdfReader: displayStub('PdfReader'),
  TextReader: displayStub('TextReader'),
  EbookReader: displayStub('EbookReader'),
  ContentView: displayStub('ContentView'),
  FolderVideosGrid: displayStub('FolderVideosGrid'),
  FolderPickerDialog: displayStub('FolderPickerDialog'),
  FolderDeleteConfirmDialog: displayStub('FolderDeleteConfirmDialog'),
  FolderBreadcrumb: displayStub('FolderBreadcrumb'),
  ResourceFolderCard: displayStub('ResourceFolderCard'),
  CategoryPickerDialog: displayStub('CategoryPickerDialog'),
  GroupCreateDialog: displayStub('GroupCreateDialog', ['visible', 'ungrouped', 'createGroup', 'hasMore', 'loading', 'loadError']),
  GroupMergeConfirmDialog: displayStub('GroupMergeConfirmDialog', ['visible', 'sourceGroups', 'targetGroup', 'submitting', 'hasMore']),
  GroupSplitDialog: displayStub('GroupSplitDialog', ['visible', 'group', 'submitting']),
  GroupPickerDialog: displayStub('GroupPickerDialog'),
  RecommendationSection: displayStub('RecommendationSection'),
  ResourceLibraryCollection: displayStub('ResourceLibraryCollection'),
  ResourceLibraryFolderTree: displayStub('ResourceLibraryFolderTree'),
  ResourceLibraryContextContent: displayStub('ResourceLibraryContextContent'),
  TypeCapsuleBar: displayStub('TypeCapsuleBar'),
}

type ElectronApi = NonNullable<Window['electronAPI']>
type DissolveInput = Parameters<ElectronApi['mediaGroupDissolve']>[0]
type DissolveResult = Awaited<ReturnType<ElectronApi['mediaGroupDissolve']>>

interface Deferred<T> {
  readonly promise: Promise<T>
  readonly settled: boolean
  resolve(value: T): void
}

interface LocaleSnapshot {
  readonly locale: string
  readonly appLanguage: string | null
  readonly htmlLang: string | null
}

function makeDeferred<T>(): Deferred<T> {
  let settled = false
  let resolvePromise: (value: T) => void = () => undefined
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve
  })
  return {
    promise,
    get settled() { return settled },
    resolve(value) {
      if (settled) return
      settled = true
      resolvePromise(value)
    },
  }
}

function makeGroup(id: string, version: number, displayName: string): MediaGroupData {
  const timestamp = '2026-10-07T00:00:00.000Z'
  const members: MediaGroupMemberData[] = [
    {
      id: id + '-main-member', groupId: id, resourceType: 'games', resourceId: id + '-main-game',
      role: 'main', sortOrder: 0, addedAt: timestamp, updatedAt: timestamp,
    },
    {
      id: id + '-attachment-member', groupId: id, resourceType: 'games', resourceId: id + '-attachment-game',
      role: 'attachment', sortOrder: 1, addedAt: timestamp, updatedAt: timestamp,
    },
  ]
  return {
    id,
    pageId: 'games',
    canonicalGroupKey: 'owned-dissolve-fixture::' + id,
    displayName,
    version,
    hasMain: true,
    members,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
}

function makeGameRow(id: string, name: string): unknown {
  const game = new Game()
  game.id.value = id
  game.name.value = name
  game.resourceType.value = 'game'
  game.folderSize.value = 1
  game.resourcePath.value = 'owned-fixture://games/' + id + '.exe'
  return game.getSaveData()
}

const GROUP_G1 = makeGroup('owned-dissolve-G1', 7, '资源组 G1')
const GROUP_G2 = makeGroup('owned-dissolve-G2', 9, '资源组 G2')
const INITIAL_GROUPS = [GROUP_G1, GROUP_G2]
const CLEANUP_DISSOLVE_FAILURE: DissolveResult = {
  ok: false,
  code: 'DATABASE_ERROR',
  message: 'Owned fixture cleanup settlement.',
}

function createApi(groups: readonly MediaGroupData[], dissolve: Deferred<DissolveResult>) {
  const knownGroups = [...groups]
  let backendGroups = [...groups]
  const pageRows = groups.flatMap((group) => group.members.map((member) =>
    makeGameRow(member.resourceId, group.displayName + ' ' + member.role)))

  const sqliteGetPageData = vi.fn(async (pageId: string) => ({
    ok: true as const,
    data: pageId === 'games' ? pageRows : [],
  }))
  const sqlitePatchSettings = vi.fn(async (
    _operations: Parameters<ElectronApi['sqlitePatchSettings']>[0],
    _initialSettings?: Parameters<ElectronApi['sqlitePatchSettings']>[1],
  ) => ({ ok: true as const }))
  const sqliteSaveResource = vi.fn(async (_resourceType: string, _resource: unknown) => ({ ok: true as const }))
  const sqliteSavePageResources = vi.fn(async (_pageId: string, _resources: unknown[]) => ({ ok: true as const }))
  const sqliteDeleteResource = vi.fn(async (_tableName: string, _resourceId: string) => ({ ok: true as const }))
  const sqliteAddResourceToPage = vi.fn(async (_pageId: string, _resourceType: string, _resourceId: string) => ({ ok: true as const }))
  const deleteFile = vi.fn(async (_path: string) => ({ success: true as const }))
  const deleteDirectory = vi.fn(async (_path: string) => ({ success: true as const }))
  const folderCreate = vi.fn(async () => ({ ok: true as const }))
  const folderUpdate = vi.fn(async () => ({ ok: true as const }))
  const folderDelete = vi.fn(async () => ({ ok: true as const }))
  const folderAssign = vi.fn(async () => ({ ok: true as const }))
  const folderUnassign = vi.fn(async () => ({ ok: true as const }))
  const folderMove = vi.fn(async () => ({ ok: true as const }))
  const folderMoveResources = vi.fn(async () => ({ ok: true as const }))
  const activityAdd = vi.fn(async () => ({ ok: true as const, data: { id: 'owned-dissolve-activity' } }))
  const launchGame = vi.fn(async () => ({ success: false as const }))
  const launchGameWithLocale = vi.fn(async () => ({ success: false as const }))
  const terminateGame = vi.fn(async () => ({ success: false as const }))
  const openExternal = vi.fn(async () => ({ success: false as const }))
  const mediaGroupUnsubscribe = vi.fn()
  const favoriteUnsubscribe = vi.fn()
  const onMediaGroupsChanged = vi.fn((_listener: Parameters<ElectronApi['onMediaGroupsChanged']>[0]) => mediaGroupUnsubscribe)
  const onResourceFavoriteChanged = vi.fn((_listener: Parameters<ElectronApi['onResourceFavoriteChanged']>[0]) => favoriteUnsubscribe)

  const mediaGroupList = vi.fn(async (request: Parameters<ElectronApi['mediaGroupList']>[0]) => ({
    ok: true as const,
    data: request.pageId === 'games' ? [...backendGroups] : [],
  }))
  const mediaGroupListUngrouped = vi.fn(async (_request: Parameters<ElectronApi['mediaGroupListUngrouped']>[0]) => ({
    ok: true as const,
    data: [],
  }))
  const mediaGroupReadMembers = vi.fn(async (
    request: MediaGroupReadMembersInput,
  ): Promise<MediaGroupReadMembersResult> => {
    const group = knownGroups.find((candidate) => candidate.id === request.groupId)
    if (!group || group.version !== request.expectedVersion) {
      return { ok: false, code: 'VERSION_CONFLICT', message: 'Owned fixture snapshot mismatch.' }
    }
    const members: MediaGroupReadMember[] = group.members.map((member) => ({
      memberId: member.id,
      resourceType: member.resourceType,
      resourceId: member.resourceId,
      role: member.role,
      sortOrder: member.sortOrder,
      status: 'ready',
      name: 'Public ' + group.displayName + ' ' + member.role,
      format: 'EXE',
    }))
    return { ok: true, data: { groupId: group.id, version: group.version, members } }
  })
  const mediaGroupDissolve = vi.fn(async (request: DissolveInput): Promise<DissolveResult> => {
    const result = await dissolve.promise
    if (result.ok) backendGroups = backendGroups.filter((group) => group.id !== request.groupId)
    return result
  })

  const groupMutations = {
    mediaGroupCreate: vi.fn(async (_request: Parameters<ElectronApi['mediaGroupCreate']>[0]) => ({
      ok: true as const, data: { groupId: 'unused-group' },
    })),
    mediaGroupAddMember: vi.fn(async (_request: Parameters<ElectronApi['mediaGroupAddMember']>[0]) => ({
      ok: true as const, data: 'unused-member',
    })),
    mediaGroupRemoveMember: vi.fn(async (_request: Parameters<ElectronApi['mediaGroupRemoveMember']>[0]) => ({ ok: true as const })),
    mediaGroupChangeRole: vi.fn(async (_request: Parameters<ElectronApi['mediaGroupChangeRole']>[0]) => ({ ok: true as const })),
    mediaGroupChangeMain: vi.fn(async (_request: Parameters<ElectronApi['mediaGroupChangeMain']>[0]) => ({ ok: true as const })),
    mediaGroupMerge: vi.fn(async (_request: Parameters<ElectronApi['mediaGroupMerge']>[0]) => ({ ok: true as const })),
    mediaGroupSplit: vi.fn(async (_request: Parameters<ElectronApi['mediaGroupSplit']>[0]) => ({
      ok: true as const, data: { newGroupId: 'unused-split-group' },
    })),
    mediaGroupDissolve,
  }

  const sideEffectSpies = {
    activityAdd,
    sqlitePatchSettings,
    sqliteSaveResource,
    sqliteSavePageResources,
    sqliteDeleteResource,
    sqliteAddResourceToPage,
    deleteFile,
    deleteDirectory,
    folderCreate,
    folderUpdate,
    folderDelete,
    folderAssign,
    folderUnassign,
    folderMove,
    folderMoveResources,
    launchGame,
    launchGameWithLocale,
    terminateGame,
    openExternal,
  }

  const electronApi = {
    folderList: vi.fn(async (_request: Parameters<ElectronApi['folderList']>[0]) => ({ ok: true as const, data: [] })),
    folderChildren: vi.fn(async (_request: Parameters<ElectronApi['folderChildren']>[0]) => ({ ok: true as const, data: [] })),
    folderGet: vi.fn(async (_request: Parameters<ElectronApi['folderGet']>[0]) => ({ ok: true as const, data: null })),
    sqliteGetPageData,
    sqliteGetSettings: vi.fn(async () => ({ ok: true as const, settings: {} })),
    sqlitePatchSettings,
    sqliteSaveResource,
    sqliteSavePageResources,
    sqliteDeleteResource,
    sqliteAddResourceToPage,
    checkFileExists: vi.fn(async () => ({ exists: true as const })),
    getFileStats: vi.fn(async () => ({ success: true as const, size: 0 })),
    deleteFile,
    deleteDirectory,
    activityAdd,
    categoryList: vi.fn(async () => ({ ok: true as const, data: { categories: [] } })),
    categoriesForResource: vi.fn(async () => ({ ok: true as const, data: { categoryIds: [] } })),
    mediaGroupList,
    mediaGroupListUngrouped,
    mediaGroupGet: vi.fn(async (_request: Parameters<ElectronApi['mediaGroupGet']>[0]) => ({ ok: true as const, data: null })),
    mediaGroupGetByResource: vi.fn(async (_request: Parameters<ElectronApi['mediaGroupGetByResource']>[0]) => ({ ok: true as const, data: null })),
    mediaGroupReadMembers,
    onMediaGroupsChanged,
    onResourceFavoriteChanged,
    ...groupMutations,
    ...sideEffectSpies,
  }
  const windowOpen = vi.spyOn(window, 'open').mockReturnValue(null)
  return {
    electronApi,
    mediaGroupList,
    mediaGroupListUngrouped,
    mediaGroupReadMembers,
    onMediaGroupsChanged,
    onResourceFavoriteChanged,
    mediaGroupUnsubscribe,
    favoriteUnsubscribe,
    groupMutations,
    sideEffectSpies,
    windowOpen,
  }
}

type TestApi = ReturnType<typeof createApi>
type Fixture = Awaited<ReturnType<typeof createFixture>>

function installWindowProperty(property: 'electronAPI' | 'confirm', value: unknown): () => void {
  const previous = Object.getOwnPropertyDescriptor(window, property)
  if (previous?.configurable === false && (!('value' in previous) || previous.writable !== true)) {
    throw new Error('Cannot safely replace the owned window property: ' + property)
  }
  Object.defineProperty(window, property, {
    configurable: previous?.configurable ?? true,
    enumerable: previous?.enumerable ?? true,
    writable: previous && 'writable' in previous ? previous.writable : true,
    value,
  })
  let restored = false
  return () => {
    if (restored) return
    restored = true
    if (previous) Object.defineProperty(window, property, previous)
    else Reflect.deleteProperty(window, property)
  }
}

function captureLocale(): LocaleSnapshot {
  return {
    locale: getCurrentLanguage(),
    appLanguage: window.localStorage.getItem('app-language'),
    htmlLang: document.documentElement.getAttribute('lang'),
  }
}

function restoreLocale(snapshot: LocaleSnapshot): void {
  setLanguage(snapshot.locale)
  if (snapshot.appLanguage === null) window.localStorage.removeItem('app-language')
  else window.localStorage.setItem('app-language', snapshot.appLanguage)
  if (snapshot.htmlLang === null) document.documentElement.removeAttribute('lang')
  else document.documentElement.setAttribute('lang', snapshot.htmlLang)
}

const activeFixtureCleanups = new Set<() => Promise<void>>()

async function createFixture(confirmResult: boolean) {
  const previousPinia = getActivePinia()
  const previousLocale = captureLocale()
  const dissolve = makeDeferred<DissolveResult>()
  const api = createApi(INITIAL_GROUPS, dissolve)
  const confirmSpy = vi.fn((_message?: string) => confirmResult)
  let restoreApi: (() => void) | null = null
  let restoreConfirm: (() => void) | null = null
  let router: ReturnType<typeof createRouter> | null = null
  let wrapper: VueWrapper | null = null
  let wrapperMounted = false
  let cleanupPromise: Promise<void> | null = null

  const cleanup = (): Promise<void> => {
    if (cleanupPromise) return cleanupPromise
    cleanupPromise = (async () => {
      try {
        if (!dissolve.settled) dissolve.resolve(CLEANUP_DISSOLVE_FAILURE)
        await flushPromises()
      } finally {
        try {
          if (wrapperMounted && wrapper) {
            wrapperMounted = false
            wrapper.unmount()
          }
        } finally {
          try {
            await flushPromises()
          } finally {
            try {
              router?.options.history.destroy()
            } finally {
              try {
                setActivePinia(previousPinia)
              } finally {
                try {
                  restoreConfirm?.()
                } finally {
                  try {
                    restoreApi?.()
                  } finally {
                    try {
                      restoreLocale(previousLocale)
                    } finally {
                      saveManager.__resetSettingsSaveStateForTest()
                      activeFixtureCleanups.delete(cleanup)
                    }
                  }
                }
              }
            }
          }
        }
      }
    })()
    return cleanupPromise
  }

  activeFixtureCleanups.add(cleanup)
  try {
    setLanguage('zh-CN')
    restoreConfirm = installWindowProperty('confirm', confirmSpy)
    restoreApi = installWindowProperty('electronAPI', api.electronApi)
    const pinia = createPinia()
    router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/games', name: 'games', component: { template: '<div />' } }],
    })
    await router.push({ name: 'games' })
    await router.isReady()
    setActivePinia(pinia)
    saveManager.__resetSettingsSaveStateForTest()
    wrapper = mount(GenericResourceView, {
      props: { resourceType: 'Game' },
      global: { plugins: [pinia, router, i18n], stubs: GRV_STUBS },
    })
    wrapperMounted = true
    await vi.waitFor(() => expect(api.electronApi.sqliteGetPageData).toHaveBeenCalledWith('games'), { timeout: 3000 })
    await flushPromises()
    if (wrapper === null) throw new Error('The owned GenericResourceView fixture did not mount')
    return {
      wrapper,
      api,
      confirmSpy,
      dissolve,
      unmount() {
        if (!wrapperMounted || !wrapper) return
        wrapperMounted = false
        wrapper.unmount()
      },
      cleanup,
    }
  } catch (error) {
    await cleanup()
    throw error
  }
}

async function enterGroups(fixture: Fixture): Promise<void> {
  const toolbarToggle = fixture.wrapper.find('[data-testid="grm-public-toolbar-toggle-groups"]')
  expect(toolbarToggle.exists()).toBe(true)
  await toolbarToggle.trigger('click')
  await flushPromises()
  expect(fixture.api.mediaGroupList).toHaveBeenCalledWith(expect.objectContaining({ pageId: 'games' }))
  expect(fixture.wrapper.find('[data-testid="resource-library-group-section"]').exists()).toBe(true)
}

async function openGroupContext(fixture: Fixture, group: MediaGroupData): Promise<void> {
  const rows = fixture.wrapper.findAll('[data-testid="rlg-group"]')
  const row = rows.find((candidate) =>
    candidate.find('[data-testid="rlg-group-title"]').text().trim() === group.displayName)
  if (!row) throw new Error('The real group row is missing for ' + group.id)
  const openDetail = row.find('[data-testid="rlg-group-open-detail"]')
  expect(openDetail.exists()).toBe(true)
  await openDetail.trigger('click')
  await flushPromises()
  await vi.waitFor(() => {
    expect(fixture.wrapper.find('.mgdp-context').attributes('aria-label')).toBe(group.displayName)
  }, { timeout: 1000 })
  expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledWith({
    groupId: group.id,
    expectedVersion: group.version,
  })
  expectVisibleGroupContext(fixture.wrapper, group)
}

function expectVisibleGroupContext(wrapper: VueWrapper, group: MediaGroupData): void {
  const contexts = wrapper.findAll('.mgdp-context')
  expect(contexts).toHaveLength(1)
  expect(contexts[0]?.attributes('aria-label')).toBe(group.displayName)
  const resourceContexts = wrapper.findAllComponents(ResourceContextPanel)
  expect(resourceContexts).toHaveLength(1)
  expect(resourceContexts[0]?.attributes('aria-label')).toBe(group.displayName)
  expect(wrapper.findAllComponents(MediaGroupDetailPanel)).toHaveLength(1)
  expect(wrapper.findAll('.mgdp-overlay')).toHaveLength(0)
  expect(wrapper.findAll('.mgdp-close')).toHaveLength(0)
  expect(wrapper.text()).toContain(group.displayName)
  for (const member of group.members) {
    expect(wrapper.text()).toContain('Public ' + group.displayName + ' ' + member.role)
  }
}

async function clickDissolve(fixture: Fixture): Promise<void> {
  const label = i18n.global.t('common.mediaGroups.dissolve')
  const button = fixture.wrapper.findAll('.mgdp-context__actions button')
    .find((candidate) => candidate.text().trim() === label)
  if (!button) throw new Error('The real context dissolve button is missing')
  await button.trigger('click')
  await flushPromises()
}

function expectNoGroupMutations(api: TestApi): void {
  for (const mutation of Object.values(api.groupMutations)) expect(mutation).not.toHaveBeenCalled()
}

function expectNoOtherGroupMutations(api: TestApi): void {
  for (const [name, mutation] of Object.entries(api.groupMutations)) {
    if (name !== 'mediaGroupDissolve') expect(mutation).not.toHaveBeenCalled()
  }
}

function expectNoFileSavePlayOrActivityEffects(api: TestApi, explicitOpenCount = 1): void {
  // Explicitly opening each group detail saves only its rightOpen preference.
  // Dissolving/cancelling cannot write settings or save resources/act on files.
  const { sqlitePatchSettings, ...resourceAndFileEffects } = api.sideEffectSpies
  expect(sqlitePatchSettings).toHaveBeenCalledTimes(explicitOpenCount)
  for (const [operations] of sqlitePatchSettings.mock.calls) {
    expect(operations).toEqual([
      {
        op: 'set',
        path: ['workspaceLayoutSettingsV1', 'resource-library:categories', 'rightOpen'],
        value: true,
      },
    ])
  }
  if (explicitOpenCount > 1) expect(sqlitePatchSettings.mock.calls[1]).toEqual(sqlitePatchSettings.mock.calls[0])
  for (const effect of Object.values(resourceAndFileEffects)) expect(effect).not.toHaveBeenCalled()
  expect(api.windowOpen).not.toHaveBeenCalled()
}

function expectDissolveRequest(api: TestApi, group: MediaGroupData): void {
  expect(api.groupMutations.mediaGroupDissolve).toHaveBeenCalledTimes(1)
  const request = api.groupMutations.mediaGroupDissolve.mock.calls[0]?.[0]
  if (!request) throw new Error('The owned dissolve request is missing')
  expect(request.groupId).toBe(group.id)
  expect(request.expectedVersion).toBe(group.version)
  expect(request.sourceOpId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
}

function readCallCounts(api: TestApi) {
  return {
    pageData: api.electronApi.sqliteGetPageData.mock.calls.length,
    groups: api.mediaGroupList.mock.calls.length,
    ungrouped: api.mediaGroupListUngrouped.mock.calls.length,
    memberSnapshots: api.mediaGroupReadMembers.mock.calls.length,
    settingsWrites: api.sideEffectSpies.sqlitePatchSettings.mock.calls.length,
  }
}

beforeEach(() => {
  saveManager.__resetSettingsSaveStateForTest()
})

afterEach(async () => {
  try {
    for (const cleanup of Array.from(activeFixtureCleanups).reverse()) await cleanup()
  } finally {
    saveManager.__resetSettingsSaveStateForTest()
    vi.restoreAllMocks()
  }
})

describe('GRV media-group dissolve context lifecycle public DOM behavior', () => {
  it('keeps G1 context open and performs no mutation when the user cancels', async () => {
    const fixture = await createFixture(false)
    try {
      await enterGroups(fixture)
      await openGroupContext(fixture, GROUP_G1)
      await clickDissolve(fixture)

      expect(fixture.confirmSpy).toHaveBeenCalledTimes(1)
      expect(fixture.confirmSpy).toHaveBeenCalledWith(i18n.global.t('common.mediaGroups.confirmDissolve'))
      expect(fixture.api.groupMutations.mediaGroupDissolve).not.toHaveBeenCalled()
      expectNoGroupMutations(fixture.api)
      expectNoFileSavePlayOrActivityEffects(fixture.api)
      expectVisibleGroupContext(fixture.wrapper, GROUP_G1)
    } finally {
      await fixture.cleanup()
    }
  })

  it('closes the dissolved G1 context only after success and leaves G2 in the public group list', async () => {
    const fixture = await createFixture(true)
    try {
      await enterGroups(fixture)
      await openGroupContext(fixture, GROUP_G1)
      await clickDissolve(fixture)

      expect(fixture.confirmSpy).toHaveBeenCalledTimes(1)
      expectDissolveRequest(fixture.api, GROUP_G1)
      expectVisibleGroupContext(fixture.wrapper, GROUP_G1)

      fixture.dissolve.resolve({ ok: true })
      await flushPromises()
      await vi.waitFor(() => {
        expect(fixture.api.mediaGroupList.mock.calls.length).toBeGreaterThanOrEqual(2)
        expect(fixture.wrapper.findAll('.mgdp-context')).toHaveLength(0)
      }, { timeout: 1000 })

      const visibleGroupNames = fixture.wrapper.findAll('[data-testid="rlg-group-title"]')
        .map((title) => title.text().trim())
      expect(visibleGroupNames).toEqual([GROUP_G2.displayName])
      expectNoOtherGroupMutations(fixture.api)
      expectNoFileSavePlayOrActivityEffects(fixture.api)
    } finally {
      await fixture.cleanup()
    }
  })

  it('keeps the newly selected G2 context when the older G1 dissolve succeeds late', async () => {
    const fixture = await createFixture(true)
    try {
      await enterGroups(fixture)
      await openGroupContext(fixture, GROUP_G1)
      await clickDissolve(fixture)
      expectDissolveRequest(fixture.api, GROUP_G1)
      expectVisibleGroupContext(fixture.wrapper, GROUP_G1)

      await openGroupContext(fixture, GROUP_G2)
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledWith({
        groupId: GROUP_G2.id,
        expectedVersion: GROUP_G2.version,
      })
      expectVisibleGroupContext(fixture.wrapper, GROUP_G2)
      expect(fixture.api.groupMutations.mediaGroupDissolve.mock.calls[0]?.[0]?.groupId).toBe(GROUP_G1.id)

      fixture.dissolve.resolve({ ok: true })
      await flushPromises()
      await vi.waitFor(() => expect(fixture.api.mediaGroupList.mock.calls.length).toBeGreaterThanOrEqual(2), { timeout: 1000 })

      expectVisibleGroupContext(fixture.wrapper, GROUP_G2)
      const visibleGroupNames = fixture.wrapper.findAll('[data-testid="rlg-group-title"]')
        .map((title) => title.text().trim())
      expect(visibleGroupNames).toEqual([GROUP_G2.displayName])
      expectNoOtherGroupMutations(fixture.api)
      expectNoFileSavePlayOrActivityEffects(fixture.api, 2)
    } finally {
      await fixture.cleanup()
    }
  })

  it('unsubscribes once and performs no further reads or mutations after unmount with a dissolve pending', async () => {
    const fixture = await createFixture(true)
    try {
      await enterGroups(fixture)
      await openGroupContext(fixture, GROUP_G1)
      await clickDissolve(fixture)
      expectDissolveRequest(fixture.api, GROUP_G1)
      expectVisibleGroupContext(fixture.wrapper, GROUP_G1)

      fixture.unmount()
      await flushPromises()
      expect(fixture.api.mediaGroupUnsubscribe).toHaveBeenCalledTimes(1)
      expect(fixture.api.favoriteUnsubscribe).toHaveBeenCalledTimes(1)

      const readsBeforeLateSuccess = readCallCounts(fixture.api)
      fixture.dissolve.resolve({ ok: true })
      await flushPromises()

      expect(readCallCounts(fixture.api)).toEqual(readsBeforeLateSuccess)
      expect(fixture.api.groupMutations.mediaGroupDissolve).toHaveBeenCalledTimes(1)
      expectNoOtherGroupMutations(fixture.api)
      expectNoFileSavePlayOrActivityEffects(fixture.api)
      expect(fixture.api.mediaGroupUnsubscribe).toHaveBeenCalledTimes(1)
      expect(fixture.api.favoriteUnsubscribe).toHaveBeenCalledTimes(1)
    } finally {
      await fixture.cleanup()
    }
  })
})
