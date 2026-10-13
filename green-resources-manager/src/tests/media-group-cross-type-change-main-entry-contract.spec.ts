import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, type PropType } from 'vue'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createI18n } from 'vue-i18n'
import i18n from '../locales'
import type {
  MediaGroupChangeMainInput,
  MediaGroupData,
  MediaGroupMemberData,
  MediaGroupReadMember,
  MediaGroupReadMembersInput,
  MediaGroupReadMembersResult,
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

import GenericResourceView from '../components/GenericResourceView.vue'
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

const AppIconStub = displayStub('AppIcon', ['name', 'decorative', 'size'])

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
  AppIcon: AppIconStub,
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

const testI18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  messages: {
    'zh-CN': {
      common: { close: '关闭', resourceReferenceInvalid: '资源引用无效或已失效' },
      mediaGroups: {
        noCandidates: '暂无候选资源', noAlternateVideo: '无可换主资源',
        memberCount: '{count} 个成员', mainMissing: '缺少主资源', mainMissingHint: '缺少主资源',
        loadMore: '加载更多', openDetail: '打开详情', modeGroups: '媒体组', scanning: '扫描中',
        mainResource: '主资源', cover: '封面', gallery: '图库', alternateVideo: '备选视频',
        subtitle: '字幕', audioTrack: '音轨', attachment: '附件', changeMain: '更换主资源',
        addMember: '添加成员', dissolve: '解散',
      },
    },
  },
})

type PageId = 'games' | 'novels' | 'videos'

interface Scenario {
  pageId: PageId
  resourceType: 'Game' | 'Novel' | 'Video'
  targetMemberId: string
  targetResourceId: string
}

function makeMember(
  groupId: string,
  id: string,
  resourceType: string,
  resourceId: string,
  role: MediaGroupMemberData['role'],
  sortOrder: number,
): MediaGroupMemberData {
  return {
    id,
    groupId,
    resourceType,
    resourceId,
    role,
    sortOrder,
    addedAt: '2026-10-07T00:00:00.000Z',
    updatedAt: '2026-10-07T00:00:00.000Z',
  }
}

function makeGroup(pageId: PageId): MediaGroupData {
  const groupId = `group-${pageId}`
  const mainType = pageId === 'games' ? 'games' : pageId === 'novels' ? 'novel' : 'video'
  const mainResourceId = `${pageId}-main-resource`
  const targetType = pageId === 'games' ? 'games' : pageId === 'novels' ? 'novel' : 'video'
  const targetResourceId = pageId === 'games'
    ? 'games-attachment-resource'
    : pageId === 'novels'
      ? 'novels-attachment-resource'
      : 'videos-alternate-resource'
  const targetMemberId = pageId === 'games'
    ? 'games-attachment-member'
    : pageId === 'novels'
      ? 'novels-attachment-member'
      : 'videos-alternate-member'
  const targetRole: MediaGroupMemberData['role'] = pageId === 'videos' ? 'alternateVideo' : 'attachment'

  const members: MediaGroupMemberData[] = [
    makeMember(groupId, `${pageId}-main-member`, mainType, mainResourceId, 'main', 0),
    makeMember(groupId, targetMemberId, targetType, targetResourceId, targetRole, 1),
  ]
  let nextSortOrder = members.length
  if (pageId !== 'videos') {
    members.push(makeMember(
      groupId,
      `${pageId}-video-alternate-member`,
      'video',
      `${pageId}-video-alternate-resource`,
      'alternateVideo',
      nextSortOrder++,
    ))
  }
  const crossPageTypes = pageId === 'games'
    ? ['novel']
    : pageId === 'novels'
      ? ['games']
      : ['games', 'novel']
  for (const [index, resourceType] of crossPageTypes.entries()) {
    members.push(makeMember(
      groupId,
      `${pageId}-cross-page-${index}-member`,
      resourceType,
      `${pageId}-cross-page-${index}-resource`,
      'attachment',
      nextSortOrder++,
    ))
  }
  members.push(
    makeMember(groupId, `${pageId}-cover-member`, 'singleImage', `${pageId}-cover-resource`, 'cover', nextSortOrder++),
    makeMember(groupId, `${pageId}-unknown-member`, 'unknown-resource-type', `${pageId}-unknown-resource`, 'attachment', nextSortOrder++),
    makeMember(groupId, `${pageId}-container-member`, 'videoFolder', `${pageId}-container-resource`, 'attachment', nextSortOrder),
  )

  return {
    id: groupId,
    pageId,
    canonicalGroupKey: `canonical-${pageId}`,
    displayName: `测试资源组 ${pageId}`,
    version: 7,
    hasMain: true,
    members,
    createdAt: '2026-10-07T00:00:00.000Z',
    updatedAt: '2026-10-07T00:00:00.000Z',
  }
}

function createApi(group: MediaGroupData) {
  let currentGroup = group
  const mediaGroupList = vi.fn(async (request: { pageId: string }) => ({
    ok: true,
    data: request.pageId === group.pageId ? [currentGroup] : [],
  }))
  const mediaGroupGet = vi.fn(async (request: { groupId: string }) => ({
    ok: true,
    data: request.groupId === currentGroup.id ? currentGroup : null,
  }))
  const mediaGroupReadMembers = vi.fn(async (
    request: MediaGroupReadMembersInput,
  ): Promise<MediaGroupReadMembersResult> => {
    if (request.groupId !== currentGroup.id) {
      return { ok: false, code: 'GROUP_NOT_FOUND', message: 'Group not found' }
    }
    if (request.expectedVersion !== currentGroup.version) {
      return { ok: false, code: 'VERSION_CONFLICT', message: 'Group version changed' }
    }

    return {
      ok: true,
      data: {
        groupId: currentGroup.id,
        version: currentGroup.version,
        members: currentGroup.members.map((member): MediaGroupReadMember => {
          const publicMember = {
            memberId: member.id,
            resourceType: member.resourceType,
            resourceId: member.resourceId,
            role: member.role,
            sortOrder: member.sortOrder,
          }
          if (member.resourceType === 'unknown-resource-type' || member.resourceType === 'videoFolder') {
            return { ...publicMember, status: 'invalid', code: 'INVALID_RESOURCE_TYPE' }
          }
          return { ...publicMember, status: 'ready', name: member.resourceId, format: 'fixture' }
        }),
      },
    }
  })
  const mediaGroupChangeMain = vi.fn(async (request: MediaGroupChangeMainInput) => {
    const previousMainId = currentGroup.members.find((member) => member.role === 'main')?.id
    const oldMainRole: MediaGroupMemberData['role'] = group.pageId === 'videos' ? 'alternateVideo' : 'attachment'
    const members = currentGroup.members.map((member): MediaGroupMemberData => {
      if (member.id === request.newMainMemberId) return { ...member, role: 'main' }
      if (member.id === previousMainId) return { ...member, role: oldMainRole }
      return member
    })
    currentGroup = {
      ...currentGroup,
      version: currentGroup.version + 1,
      members,
    }
    return { ok: true }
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
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'activity-test' } })),
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    categoriesForResource: vi.fn(async () => ({ ok: true, data: { categoryIds: [] } })),
    mediaGroupList,
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGet,
    mediaGroupReadMembers,
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    mediaGroupCreate: vi.fn(async () => ({ ok: true, data: { groupId: 'group-created-test' } })),
    mediaGroupAddMember: vi.fn(async () => ({ ok: true, data: { memberId: 'member-added-test' } })),
    mediaGroupChangeMain,
    mediaGroupMerge: vi.fn(async () => ({ ok: true })),
    mediaGroupSplit: vi.fn(async () => ({ ok: true, data: { newGroupId: 'group-split-test' } })),
    mediaGroupDissolve: vi.fn(async () => ({ ok: true })),
    onMediaGroupsChanged: vi.fn(() => () => undefined),
  }
}

type TestApi = ReturnType<typeof createApi>

function installElectronApi(api: TestApi): () => void {
  const targetWindow = window
  const previousDescriptor = Object.getOwnPropertyDescriptor(targetWindow, 'electronAPI')
  if (previousDescriptor && !previousDescriptor.configurable &&
    (!('writable' in previousDescriptor) || !previousDescriptor.writable)) {
    throw new Error('Cannot safely replace the existing electronAPI descriptor')
  }

  Object.defineProperty(targetWindow, 'electronAPI', {
    configurable: previousDescriptor?.configurable ?? true,
    enumerable: previousDescriptor?.enumerable ?? true,
    writable: previousDescriptor && 'writable' in previousDescriptor ? previousDescriptor.writable : true,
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

interface GrvFixture {
  wrapper: VueWrapper
  api: TestApi
  cleanup: () => void
}

const fixtureCleanups: Array<() => void> = []

async function mountGrv(scenario: Scenario, group: MediaGroupData): Promise<GrvFixture> {
  const api = createApi(group)
  const restoreApi = installElectronApi(api)
  const previousPinia = getActivePinia()
  const pinia = createPinia()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/games', name: 'games', component: { template: '<div />' } },
      { path: '/novels', name: 'novels', component: { template: '<div />' } },
      { path: '/videos', name: 'videos', component: { template: '<div />' } },
    ],
  })
  let wrapper: VueWrapper | null = null
  let active = true
  const cleanup = () => {
    if (!active) return
    active = false
    try {
      wrapper?.unmount()
    } finally {
      try {
        router.options.history.destroy()
      } finally {
        setActivePinia(previousPinia)
        restoreApi()
      }
    }
  }
  fixtureCleanups.push(cleanup)

  try {
    await router.push({ name: scenario.pageId })
    await router.isReady()
    setActivePinia(pinia)
    wrapper = mount(GenericResourceView, {
      props: { resourceType: scenario.resourceType },
      global: { plugins: [pinia, router, testI18n], stubs: GRV_STUBS },
    })
    await flushPromises()
    return { wrapper, api, cleanup }
  } catch (error) {
    cleanup()
    throw error
  }
}

afterEach(() => {
  while (fixtureCleanups.length > 0) fixtureCleanups.pop()?.()
  vi.clearAllMocks()
})

async function exerciseChangeMain(scenario: Scenario): Promise<void> {
  const group = makeGroup(scenario.pageId)
  const fixture = await mountGrv(scenario, group)
  try {
    const { wrapper, api } = fixture
    const toolbarToggle = wrapper.find('[data-testid="grm-public-toolbar-toggle-groups"]')
    expect(toolbarToggle.exists()).toBe(true)
    await toolbarToggle.trigger('click')
    await flushPromises()

    expect(api.mediaGroupList).toHaveBeenCalledWith(expect.objectContaining({ pageId: scenario.pageId }))
    expect(wrapper.findComponent(ResourceLibraryGroupSection).exists()).toBe(true)
    const openDetail = wrapper.find('[data-testid="rlg-group-open-detail"]')
    expect(openDetail.exists()).toBe(true)
    await openDetail.trigger('click')

    const detailPanel = wrapper.findComponent(MediaGroupDetailPanel)
    expect(detailPanel.exists()).toBe(true)
    expect(detailPanel.props('presentation')).toBe('context')
    const contextPanel = wrapper.find('.mgdp-context')
    expect(contextPanel.exists()).toBe(true)
    expect(wrapper.find('.mgdp-overlay').exists()).toBe(false)
    await flushPromises()
    expect(api.mediaGroupReadMembers).toHaveBeenCalledWith({
      groupId: group.id,
      expectedVersion: group.version,
    })
    const contextActions = contextPanel.findAll('.mgdp-context__actions button')
    expect(contextActions.map((button) => button.text().trim()))
      .toEqual([
        i18n.global.t('common.mediaGroups.addMember'),
        i18n.global.t('common.mediaGroups.changeMain'),
        i18n.global.t('common.mediaGroups.dissolve'),
      ])
    const changeMainLabel = i18n.global.t('common.mediaGroups.changeMain')
    const changeMainButton = contextActions.find((button) => button.text().trim() === changeMainLabel)
    expect(changeMainButton).toBeDefined()
    await changeMainButton!.trigger('click')

    const picker = wrapper.find('.grm-dialog-overlay .grm-dialog')
    expect(picker.exists()).toBe(true)
    const candidateIds = picker.findAll('input[type="radio"]').map((radio) => radio.attributes('value'))
    expect(candidateIds).toEqual([scenario.targetMemberId])

    const targetRadio = picker.find(`input[type="radio"][value="${scenario.targetMemberId}"]`)
    expect(targetRadio.exists()).toBe(true)
    await targetRadio.setValue(true)
    const confirm = picker.find('.grm-dialog-footer .grm-btn-primary')
    expect(confirm.attributes('disabled')).toBeUndefined()

    const listCallsBeforeChange = api.mediaGroupList.mock.calls.length
    const detailCallsBeforeChange = api.mediaGroupGet.mock.calls.length
    await confirm.trigger('click')
    await flushPromises()

    expect(api.mediaGroupChangeMain).toHaveBeenCalledTimes(1)
    expect(api.mediaGroupChangeMain).toHaveBeenCalledWith({
      groupId: group.id,
      newMainMemberId: scenario.targetMemberId,
      expectedVersion: group.version,
      sourceOpId: expect.any(String),
    })
    const request = api.mediaGroupChangeMain.mock.calls[0]?.[0]
    expect(request?.sourceOpId.trim().length).toBeGreaterThan(0)
    expect(api.mediaGroupGet).toHaveBeenCalledTimes(detailCallsBeforeChange + 1)
    expect(api.mediaGroupGet).toHaveBeenCalledWith({ groupId: group.id })
    expect(api.mediaGroupList).toHaveBeenCalledTimes(listCallsBeforeChange + 1)
    expect(api.mediaGroupReadMembers).toHaveBeenCalledWith({
      groupId: group.id,
      expectedVersion: group.version + 1,
    })

    const refreshedMainSection = wrapper.findAll('.mgdp-context__role-section').find((section) =>
      section.find('.mgdp-context__role-title').text().startsWith(i18n.global.t('common.mediaGroups.mainResource')),
    )
    expect(refreshedMainSection).toBeDefined()
    const refreshedMainMemberIds = refreshedMainSection
      ?.findAll('[data-testid="mgdp-context-member"]')
      .map((member) => member.attributes('data-member-id')) ?? []
    expect(refreshedMainMemberIds).toEqual([scenario.targetMemberId])

    const refreshedTargetRows = wrapper.findAll('[data-testid="mgdp-context-member"]')
      .filter((member) => member.attributes('data-member-id') === scenario.targetMemberId)
    expect(refreshedTargetRows).toHaveLength(1)
    expect(refreshedTargetRows[0]?.element.closest('.mgdp-context__role-section'))
      .toBe(refreshedMainSection?.element)
    expect(refreshedTargetRows[0]?.find('.mgdp-context__member-name').text())
      .toBe(scenario.targetResourceId)
  } finally {
    fixture.cleanup()
  }
}

describe('GenericResourceView change-main public entry contract', () => {
  it('games page offers only the page-matched game attachment as the new main', async () => {
    await exerciseChangeMain({
      pageId: 'games',
      resourceType: 'Game',
      targetMemberId: 'games-attachment-member',
      targetResourceId: 'games-attachment-resource',
    })
  })

  it('novels page offers only the page-matched novel attachment as the new main', async () => {
    await exerciseChangeMain({
      pageId: 'novels',
      resourceType: 'Novel',
      targetMemberId: 'novels-attachment-member',
      targetResourceId: 'novels-attachment-resource',
    })
  })

  it('videos keeps the alternate-video control and excludes other page identities', async () => {
    await exerciseChangeMain({
      pageId: 'videos',
      resourceType: 'Video',
      targetMemberId: 'videos-alternate-member',
      targetResourceId: 'videos-alternate-resource',
    })
  })
})
