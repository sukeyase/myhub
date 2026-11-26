import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, type PropType } from 'vue'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import i18n from '../locales'
import type {
  MediaGroupAddMemberInput,
  MediaGroupChangeMainInput,
  MediaGroupChangeRoleInput,
  MediaGroupCreateInput,
  MediaGroupDissolveInput,
  MediaGroupData,
  MediaGroupGetInput,
  MediaGroupListInput,
  MediaGroupMergeInput,
  MediaGroupMemberData,
  MediaGroupRemoveMemberInput,
  MediaGroupReadMember,
  MediaGroupReadMembersInput,
  MediaGroupReadMembersResult,
  MediaGroupSplitInput,
} from '../types/MediaGroup'

const { pageConfigs } = vi.hoisted(() => {
  const makePageConfig = (id: string, name: string, resourceType: string) => ({
    id,
    name,
    icon: '',
    settingsKey: id,
    defaultPageSize: 24,
    resourceTypes: [resourceType],
    displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
    sortOptions: [{ id: 'name-asc', label: '名称 ↑', field: 'name', order: 'asc' }],
    emptyStateConfig: { icon: '', title: '空', description: '', buttonText: '添加', buttonAction: '' },
    filterConfig: [],
    dialogConfig: { addTitle: '添加', editTitle: '编辑', addButtonText: '添加', editButtonText: '保存' },
    toolbarConfig: { items: [], addButtonText: '添加' },
  })

  return {
    pageConfigs: [
      makePageConfig('games', '游戏', 'Game'),
      makePageConfig('novels', '小说', 'Novel'),
      makePageConfig('videos', '视频', 'Video'),
    ],
  }
})

vi.mock('../configs/pages/PageConfigLoader', () => {
  const singleton = {
    getPageConfig: vi.fn((id: string) => pageConfigs.find((config) => config.id === id)),
    getToolbarConfig: vi.fn(() => ({ items: [], addButtonText: '添加' })),
  }
  return { pageConfigLoader: singleton, default: singleton, getPageConfigById: vi.fn() }
})

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))

import GenericResourceView from '../components/MyhubResourceView.vue'
import ResourceLibraryGroupSection from '../components/resource-library/ResourceLibraryGroupSection.vue'
import MediaGroupDetailPanel from '../components/MediaGroupDetailPanel.vue'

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
  ResourceContextPanel: defineComponent({ name: 'ResourceContextPanel', template: '<div><slot /></div>' }),
}

const GROUP_ID = 'grv-picker-group-games'
const GROUP_VERSION = 7
const CHANGE_MAIN_MEMBER_ID = 'grv-picker-games-attachment-member'
const IMAGE_CANDIDATE_ID = 'grv-picker-image-candidate'
const IMAGE_CANDIDATE_VALUE = `singleImage::${IMAGE_CANDIDATE_ID}`
const UNGROUPED_LIMIT = 100

const EXPECTED_TEXT = {
  'zh-CN': {
    addMember: '添加成员',
    changeMain: '更换主资源',
    cover: '封面',
    gallery: '图库',
    cancel: '取消',
    confirm: '确认',
    close: '关闭',
    loadMore: '加载更多',
  },
  en: {
    addMember: 'Add Member',
    changeMain: 'Change Main Resource',
    cover: 'Cover',
    gallery: 'Gallery',
    cancel: 'Cancel',
    confirm: 'Confirm',
    close: 'Close',
    loadMore: 'Load more',
  },
} as const

interface UngroupedCandidate {
  resourceType: string
  resourceId: string
}

interface UngroupedListInput {
  pageId: string
  limit?: number
  offset?: number
}

function makeMember(
  id: string,
  resourceType: string,
  resourceId: string,
  role: MediaGroupMemberData['role'],
  sortOrder: number,
): MediaGroupMemberData {
  return {
    id,
    groupId: GROUP_ID,
    resourceType,
    resourceId,
    role,
    sortOrder,
    addedAt: '2026-10-07T00:00:00.000Z',
    updatedAt: '2026-10-07T00:00:00.000Z',
  }
}

function makeGroup(): MediaGroupData {
  const members = [
    makeMember('grv-picker-games-main-member', 'games', 'grv-picker-games-main-resource', 'main', 0),
    makeMember(CHANGE_MAIN_MEMBER_ID, 'games', 'grv-picker-games-attachment-resource', 'attachment', 1),
  ]

  return {
    id: GROUP_ID,
    pageId: 'games',
    canonicalGroupKey: 'grv-picker-games-canonical',
    displayName: '游戏资源组测试夹具',
    version: GROUP_VERSION,
    hasMain: true,
    members,
    createdAt: '2026-10-07T00:00:00.000Z',
    updatedAt: '2026-10-07T00:00:00.000Z',
  }
}

function makeUngroupedImageCandidates(): UngroupedCandidate[] {
  // The current composable exposes hasMore only when the first page reaches its 100-row limit.
  return Array.from({ length: UNGROUPED_LIMIT }, (_unused, index) => ({
    resourceType: 'singleImage',
    resourceId: index === 0 ? IMAGE_CANDIDATE_ID : `grv-picker-extra-image-${index}`,
  }))
}

function createApi(group: MediaGroupData, ungroupedCandidates: UngroupedCandidate[]) {
  const mediaGroupList = vi.fn(async (request: MediaGroupListInput) => ({
    ok: true as const,
    data: request.pageId === group.pageId ? [group] : [],
  }))
  const mediaGroupGet = vi.fn(async (request: MediaGroupGetInput) => ({
    ok: true as const,
    data: request.groupId === group.id ? group : null,
  }))
  const mediaGroupReadMembers = vi.fn(async (
    request: MediaGroupReadMembersInput,
  ): Promise<MediaGroupReadMembersResult> => {
    if (request.groupId !== group.id) {
      return { ok: false, code: 'GROUP_NOT_FOUND', message: 'Group not found' }
    }
    if (request.expectedVersion !== group.version) {
      return { ok: false, code: 'VERSION_CONFLICT', message: 'Group version changed' }
    }

    return {
      ok: true,
      data: {
        groupId: group.id,
        version: group.version,
        members: group.members.map((member): MediaGroupReadMember => ({
          memberId: member.id,
          resourceType: member.resourceType,
          resourceId: member.resourceId,
          role: member.role,
          sortOrder: member.sortOrder,
          status: 'ready',
          name: member.resourceId,
          format: 'fixture',
        })),
      },
    }
  })
  const mediaGroupListUngrouped = vi.fn(async (_request: UngroupedListInput) => ({
    ok: true as const,
    data: ungroupedCandidates,
  }))
  const unsubscribeCallbacks: Array<ReturnType<typeof vi.fn>> = []
  const onMediaGroupsChanged = vi.fn(() => {
    const unsubscribe = vi.fn()
    unsubscribeCallbacks.push(unsubscribe)
    return unsubscribe
  })

  return {
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, size: 0 })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'grv-picker-activity' } })),
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    categoriesForResource: vi.fn(async () => ({ ok: true, data: { categoryIds: [] } })),
    mediaGroupList,
    mediaGroupListUngrouped,
    mediaGroupGet,
    mediaGroupReadMembers,
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    mediaGroupCreate: vi.fn(async (_request: MediaGroupCreateInput) => ({ ok: true, data: { groupId: 'grv-picker-created-group' } })),
    mediaGroupAddMember: vi.fn(async (_request: MediaGroupAddMemberInput) => ({ ok: true, data: { memberId: 'grv-picker-added-member' } })),
    mediaGroupRemoveMember: vi.fn(async (_request: MediaGroupRemoveMemberInput) => ({ ok: true })),
    mediaGroupChangeRole: vi.fn(async (_request: MediaGroupChangeRoleInput) => ({ ok: true })),
    mediaGroupChangeMain: vi.fn(async (_request: MediaGroupChangeMainInput) => ({ ok: true })),
    mediaGroupMerge: vi.fn(async (_request: MediaGroupMergeInput) => ({ ok: true })),
    mediaGroupSplit: vi.fn(async (_request: MediaGroupSplitInput) => ({ ok: true, data: { newGroupId: 'grv-picker-split-group' } })),
    mediaGroupDissolve: vi.fn(async (_request: MediaGroupDissolveInput) => ({ ok: true })),
    onMediaGroupsChanged,
    unsubscribeCallbacks,
  }
}

type TestApi = ReturnType<typeof createApi>

function installElectronApi(api: TestApi): () => void {
  const targetWindow = window
  const previousDescriptor = Object.getOwnPropertyDescriptor(targetWindow, 'electronAPI')
  if (previousDescriptor && !previousDescriptor.configurable) {
    throw new Error('Cannot replace a non-configurable electronAPI descriptor')
  }

  Object.defineProperty(targetWindow, 'electronAPI', {
    configurable: true,
    enumerable: previousDescriptor?.enumerable ?? true,
    writable: true,
    value: api,
  })

  let restored = false
  return () => {
    if (restored) return
    restored = true
    if (previousDescriptor) Object.defineProperty(targetWindow, 'electronAPI', previousDescriptor)
    else Reflect.deleteProperty(targetWindow, 'electronAPI')
  }
}

interface LocaleSnapshot {
  locale: string
  appLanguage: string | null
  htmlLang: string | null
}

interface GrvFixture {
  wrapper: VueWrapper
  api: TestApi
  cleanup: () => Promise<void>
}

const fixtureCleanups: Array<() => Promise<void>> = []
const fixtureApis: TestApi[] = []

function captureLocale(): LocaleSnapshot {
  return {
    locale: i18n.global.locale.value as string,
    appLanguage: window.localStorage.getItem('app-language'),
    htmlLang: document.documentElement.getAttribute('lang'),
  }
}

function setLocale(locale: 'zh-CN' | 'en'): void {
  window.localStorage.setItem('app-language', locale)
  document.documentElement.setAttribute('lang', locale)
  i18n.global.locale.value = locale
}

function restoreLocale(snapshot: LocaleSnapshot): void {
  i18n.global.locale.value = snapshot.locale as typeof i18n.global.locale.value
  if (snapshot.appLanguage === null) window.localStorage.removeItem('app-language')
  else window.localStorage.setItem('app-language', snapshot.appLanguage)
  if (snapshot.htmlLang === null) document.documentElement.removeAttribute('lang')
  else document.documentElement.setAttribute('lang', snapshot.htmlLang)
}

async function mountGrv(locale: 'zh-CN' | 'en'): Promise<GrvFixture> {
  const group = makeGroup()
  const ungroupedCandidates = locale === 'zh-CN' ? makeUngroupedImageCandidates() : []
  const api = createApi(group, ungroupedCandidates)
  const previousPinia = getActivePinia()
  const previousLocale = captureLocale()
  let restoreApi: (() => void) | null = null
  let router: ReturnType<typeof createRouter> | null = null
  let wrapper: VueWrapper | null = null
  let cleanupPromise: Promise<void> | null = null

  const cleanup = (): Promise<void> => {
    if (cleanupPromise) return cleanupPromise
    cleanupPromise = (async () => {
      try {
        wrapper?.unmount()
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
                restoreApi?.()
              } finally {
                restoreLocale(previousLocale)
              }
            }
          }
        }
      }
    })()
    return cleanupPromise
  }

  fixtureCleanups.push(cleanup)
  fixtureApis.push(api)

  try {
    setLocale(locale)
    restoreApi = installElectronApi(api)
    const pinia = createPinia()
    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/games', name: 'games', component: { template: '<div />' } },
        { path: '/novels', name: 'novels', component: { template: '<div />' } },
        { path: '/videos', name: 'videos', component: { template: '<div />' } },
      ],
    })
    await router.push({ name: 'games' })
    await router.isReady()
    setActivePinia(pinia)
    wrapper = mount(GenericResourceView, {
      props: { resourceType: 'Game' },
      global: { plugins: [pinia, router, i18n], stubs: GRV_STUBS },
    })
    await flushPromises()
    return { wrapper, api, cleanup }
  } catch (error) {
    await cleanup()
    throw error
  }
}

function findButtonByText(
  root: VueWrapper | DOMWrapper<Element>,
  selector: string,
  text: string,
): DOMWrapper<Element> | undefined {
  return root.findAll(selector).find((button) => button.text().trim() === text)
}

async function openGroupContext(fixture: GrvFixture): Promise<void> {
  const toolbarToggle = fixture.wrapper.find('[data-testid="grm-public-toolbar-toggle-groups"]')
  expect(toolbarToggle.exists()).toBe(true)
  await toolbarToggle.trigger('click')
  await flushPromises()

  expect(fixture.api.mediaGroupList).toHaveBeenCalledWith(expect.objectContaining({ pageId: 'games' }))
  expect(fixture.wrapper.findComponent(ResourceLibraryGroupSection).exists()).toBe(true)
  const openDetail = fixture.wrapper.find('[data-testid="rlg-group-open-detail"]')
  expect(openDetail.exists()).toBe(true)
  await openDetail.trigger('click')
  await flushPromises()

  expect(fixture.wrapper.findComponent(MediaGroupDetailPanel).exists()).toBe(true)
  expect(fixture.wrapper.find('.mgdp-context').exists()).toBe(true)
  expect(fixture.wrapper.find('.mgdp-overlay').exists()).toBe(false)
  expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledWith({
    groupId: GROUP_ID,
    expectedVersion: GROUP_VERSION,
  })
}

function expectNoGroupMutations(api: TestApi): void {
  for (const mutation of [
    api.mediaGroupCreate,
    api.mediaGroupAddMember,
    api.mediaGroupRemoveMember,
    api.mediaGroupChangeRole,
    api.mediaGroupChangeMain,
    api.mediaGroupMerge,
    api.mediaGroupSplit,
    api.mediaGroupDissolve,
  ]) {
    expect(mutation).not.toHaveBeenCalled()
  }
}

function expectNoRawMediaGroupKeys(root: VueWrapper): void {
  const rootElement: Element = root.element
  const labels = Array.from(rootElement.querySelectorAll('[title], [aria-label]'))
    .flatMap((element) => [element.getAttribute('title'), element.getAttribute('aria-label')])
    .filter((value): value is string => value !== null)
  const visibleStrings = [root.text(), ...labels].join('\n')
  expect(visibleStrings).not.toMatch(/mediaGroups\.[A-Za-z0-9_.]+/)
}

afterEach(async () => {
  const cleanups = fixtureCleanups.splice(0).reverse()
  try {
    for (const cleanup of cleanups) await cleanup()
    for (const api of fixtureApis) {
      expect(api.unsubscribeCallbacks.every((unsubscribe) => unsubscribe.mock.calls.length === 1)).toBe(true)
    }
  } finally {
    fixtureApis.length = 0
    vi.clearAllMocks()
  }
})

describe('GenericResourceView media-group pickers use the real locale catalog', () => {
  it('renders the zh-CN add-member picker from the public group context and closes without a mutation', async () => {
    const fixture = await mountGrv('zh-CN')
    try {
      await openGroupContext(fixture)
      const addMemberButton = findButtonByText(
        fixture.wrapper,
        '.mgdp-context__actions button',
        EXPECTED_TEXT['zh-CN'].addMember,
      )
      expect(addMemberButton).toBeDefined()
      const ungroupedCallsBeforeOpen = fixture.api.mediaGroupListUngrouped.mock.calls.length
      await addMemberButton!.trigger('click')
      await flushPromises()

      const picker = fixture.wrapper.find('.grm-dialog-overlay .grm-dialog[role="dialog"]')
      expect(picker.exists()).toBe(true)
      expect(picker.find('h3').text()).toBe(EXPECTED_TEXT['zh-CN'].addMember)
      expect(picker.findAll('.grm-dialog-footer button').map((button) => button.text().trim()))
        .toEqual([EXPECTED_TEXT['zh-CN'].cancel, EXPECTED_TEXT['zh-CN'].confirm])
      expect(picker.find('.grm-dialog-close').attributes('aria-label')).toBe(EXPECTED_TEXT['zh-CN'].close)

      const candidateValues = picker.findAll('input[type="radio"]')
        .map((radio) => (radio.element as HTMLInputElement).value)
      expect(candidateValues).toContain(IMAGE_CANDIDATE_VALUE)
      const imageRadio = picker.find(`input[type="radio"][value="${IMAGE_CANDIDATE_VALUE}"]`)
      expect(imageRadio.exists()).toBe(true)
      await imageRadio.setValue(true)
      await flushPromises()

      const roleSelect = picker.find('select.grm-select')
      expect(roleSelect.exists()).toBe(true)
      const roleOptions = roleSelect.findAll('option')
      expect(roleOptions.map((option) => option.attributes('value'))).toEqual(['cover', 'gallery'])
      expect(roleOptions.map((option) => option.text().trim()))
        .toEqual([EXPECTED_TEXT['zh-CN'].cover, EXPECTED_TEXT['zh-CN'].gallery])
      expect((roleSelect.element as HTMLSelectElement).value).toBe('cover')

      const loadMore = picker.find('.grm-pagination button')
      expect(loadMore.text().trim()).toBe(EXPECTED_TEXT['zh-CN'].loadMore)
      expect(fixture.api.mediaGroupListUngrouped).toHaveBeenCalledTimes(ungroupedCallsBeforeOpen + 1)
      expect(fixture.api.mediaGroupListUngrouped).toHaveBeenLastCalledWith({
        pageId: 'games',
        limit: UNGROUPED_LIMIT,
        offset: 0,
      })
      expectNoRawMediaGroupKeys(fixture.wrapper)
      expectNoGroupMutations(fixture.api)

      await picker.find('.grm-dialog-close').trigger('click')
      await flushPromises()
      expect(fixture.wrapper.find('.grm-dialog-overlay .grm-dialog[role="dialog"]').exists()).toBe(false)
      expect(fixture.api.mediaGroupListUngrouped).toHaveBeenCalledTimes(ungroupedCallsBeforeOpen + 1)
      expectNoGroupMutations(fixture.api)
    } finally {
      await fixture.cleanup()
    }
  })

  it('renders the en change-main picker from its real context action and cancels without a mutation', async () => {
    const fixture = await mountGrv('en')
    try {
      await openGroupContext(fixture)
      const changeMainButton = findButtonByText(
        fixture.wrapper,
        '.mgdp-context__actions button',
        EXPECTED_TEXT.en.changeMain,
      )
      expect(changeMainButton).toBeDefined()
      await changeMainButton!.trigger('click')
      await flushPromises()

      const picker = fixture.wrapper.find('.grm-dialog-overlay .grm-dialog[role="dialog"]')
      expect(picker.exists()).toBe(true)
      expect(picker.find('h3').text()).toBe(EXPECTED_TEXT.en.changeMain)
      expect(picker.findAll('.grm-dialog-footer button').map((button) => button.text().trim()))
        .toEqual([EXPECTED_TEXT.en.cancel, EXPECTED_TEXT.en.confirm])
      expect(picker.find('.grm-dialog-close').attributes('aria-label')).toBe(EXPECTED_TEXT.en.close)

      const candidateValues = picker.findAll('input[type="radio"]')
        .map((radio) => (radio.element as HTMLInputElement).value)
      expect(candidateValues).toEqual([CHANGE_MAIN_MEMBER_ID])
      expect((picker.find('.grm-dialog-footer .grm-btn-primary').element as HTMLButtonElement).disabled)
        .toBe(true)
      expectNoRawMediaGroupKeys(fixture.wrapper)
      expectNoGroupMutations(fixture.api)

      const cancelButton = findButtonByText(picker, '.grm-dialog-footer button', EXPECTED_TEXT.en.cancel)
      expect(cancelButton).toBeDefined()
      await cancelButton!.trigger('click')
      await flushPromises()
      expect(fixture.wrapper.find('.grm-dialog-overlay .grm-dialog[role="dialog"]').exists()).toBe(false)
      expectNoGroupMutations(fixture.api)
    } finally {
      await fixture.cleanup()
    }
  })
})

const EXPECTED_GROUP_CONTEXT_MENU_LABELS = {
  'zh-CN': ['打开详情', '播放', '添加成员', '更换主资源', '合并媒体组', '拆分媒体组', '解散媒体组'],
  en: ['Open Detail', 'Play', 'Add Member', 'Change Main Resource', 'Merge Groups', 'Split Group', 'Dissolve Group'],
} as const

type GroupContextMenuLocale = keyof typeof EXPECTED_GROUP_CONTEXT_MENU_LABELS

function mockGroupContextMenuViewport(): () => void {
  const clientWidth = vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(789)
  const clientHeight = vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(564)
  return () => {
    clientHeight.mockRestore()
    clientWidth.mockRestore()
  }
}

async function openGroupRightClickMenu(
  fixture: GrvFixture,
  clientX: number,
  clientY: number,
): Promise<DOMWrapper<Element>> {
  const toolbarToggle = fixture.wrapper.find('[data-testid="grm-public-toolbar-toggle-groups"]')
  expect(toolbarToggle.exists()).toBe(true)
  await toolbarToggle.trigger('click')
  await flushPromises()

  expect(fixture.api.mediaGroupList).toHaveBeenCalledWith(expect.objectContaining({ pageId: 'games' }))
  expect(fixture.wrapper.findComponent(ResourceLibraryGroupSection).exists()).toBe(true)
  const groupRow = fixture.wrapper.find('[data-testid="rlg-group"]')
  expect(groupRow.exists()).toBe(true)

  const contextMenuEvent = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
  })
  groupRow.element.dispatchEvent(contextMenuEvent)
  await flushPromises()

  expect(contextMenuEvent.defaultPrevented).toBe(true)
  const menu = fixture.wrapper.find('.group-context-menu')
  expect(menu.exists()).toBe(true)
  return menu
}

function expectGroupContextMenuSnapshot(
  menu: DOMWrapper<Element>,
  locale: GroupContextMenuLocale,
): void {
  const children = Array.from(menu.element.children)
  const labels = children.map((child) => child.textContent?.trim() ?? '')
  const expectedLabels = EXPECTED_GROUP_CONTEXT_MENU_LABELS[locale]

  expect(children).toHaveLength(8)
  expect(labels.filter((label) => label === '')).toHaveLength(1)
  expect(labels).toEqual([...expectedLabels.slice(0, 6), '', expectedLabels[6]])
  expect((children[6] as HTMLElement).style.borderTop).not.toBe('')
}

function expectNoGroupContextFileOrPlaybackActions(api: TestApi): void {
  expectNoGroupMutations(api)
  expect(api.mediaGroupGet).not.toHaveBeenCalled()
  expect(api.mediaGroupGetByResource).not.toHaveBeenCalled()
  expect(api.activityAdd).not.toHaveBeenCalled()
  expect(api.checkFileExists).not.toHaveBeenCalled()
  expect(api.getFileStats).not.toHaveBeenCalled()
  expect(api.sqliteSavePageResources).not.toHaveBeenCalled()
  expect(api.sqliteSaveResource).not.toHaveBeenCalled()
}

describe('GenericResourceView media-group context menu uses the real locale catalog', () => {
  it('renders the zh-CN menu at the real pointer position and closes it on mouseleave without actions', async () => {
    const restoreViewport = mockGroupContextMenuViewport()
    let fixture: GrvFixture | undefined
    try {
      fixture = await mountGrv('zh-CN')
      const menu = await openGroupRightClickMenu(fixture, 211, 137)
      const menuStyle = (menu.element as HTMLElement).style
      expect(menuStyle.position).toBe('fixed')
      expect(menuStyle.left).toBe('211px')
      expect(menuStyle.top).toBe('137px')
      expectGroupContextMenuSnapshot(menu, 'zh-CN')
      expectNoRawMediaGroupKeys(fixture.wrapper)

      const pageDataReadsBeforeMouseleave = fixture.api.sqliteGetPageData.mock.calls.length
      menu.element.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }))
      await flushPromises()

      expect(fixture.wrapper.find('.group-context-menu').exists()).toBe(false)
      expect(fixture.api.sqliteGetPageData).toHaveBeenCalledTimes(pageDataReadsBeforeMouseleave)
      expect(fixture.api.mediaGroupReadMembers).not.toHaveBeenCalled()
      expectNoGroupContextFileOrPlaybackActions(fixture.api)
    } finally {
      restoreViewport()
      await fixture?.cleanup()
    }
  })

  it('opens the en menu through the real group row and enters only the read-only detail context', async () => {
    const restoreViewport = mockGroupContextMenuViewport()
    let fixture: GrvFixture | undefined
    try {
      fixture = await mountGrv('en')
      const menu = await openGroupRightClickMenu(fixture, 347, 219)
      expectGroupContextMenuSnapshot(menu, 'en')
      expectNoRawMediaGroupKeys(fixture.wrapper)
      expectNoGroupContextFileOrPlaybackActions(fixture.api)

      const pageDataReadsBeforeOpenDetail = fixture.api.sqliteGetPageData.mock.calls.length
      const openDetailItem = findButtonByText(
        menu,
        'div',
        EXPECTED_GROUP_CONTEXT_MENU_LABELS.en[0],
      )
      expect(openDetailItem).toBeDefined()
      openDetailItem!.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      await flushPromises()

      expect(fixture.wrapper.find('.group-context-menu').exists()).toBe(false)
      expect(fixture.wrapper.findAllComponents(MediaGroupDetailPanel)).toHaveLength(1)
      expect(fixture.wrapper.findAll('.mgdp-context')).toHaveLength(1)
      expect(fixture.wrapper.findAll('.mgdp-overlay')).toHaveLength(0)
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledTimes(1)
      expect(fixture.api.mediaGroupReadMembers).toHaveBeenCalledWith({
        groupId: GROUP_ID,
        expectedVersion: GROUP_VERSION,
      })
      expect(fixture.api.sqliteGetPageData).toHaveBeenCalledTimes(pageDataReadsBeforeOpenDetail + 1)
      expectNoRawMediaGroupKeys(fixture.wrapper)
      expectNoGroupContextFileOrPlaybackActions(fixture.api)
    } finally {
      restoreViewport()
      await fixture?.cleanup()
    }
  })
})
