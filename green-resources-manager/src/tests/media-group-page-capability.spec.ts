import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createRequire } from 'node:module'
import i18n from '../locales'
import { canOwnManualMediaGroup, canViewMediaGroupsForResourcePage } from '../utils/mediaResourceIdentity'

const { pages, missingPages } = vi.hoisted(() => ({
  pages: [
    ['games', 'Game'], ['videos', 'Video'], ['novels', 'Novel'],
    ['single-image', 'SingleImage'], ['images', 'Manga'], ['software', 'Software'],
    ['audio', 'Audio'], ['anime-series', 'Anime'], ['websites', 'Website'], ['other', 'Other'],
  ].map(([id, type]) => ({
    id, type, name: id, settingsKey: id, icon: '', defaultPageSize: 24, resourceTypes: [type],
    displayLayoutConfig: { minWidth: 200, maxWidth: 400 }, sortOptions: [], filterConfig: [],
    emptyStateConfig: { icon: '', title: '空', description: '', buttonText: '', buttonAction: '' },
    dialogConfig: { addTitle: '添加', editTitle: '编辑', addButtonText: '添加', editButtonText: '保存' },
    toolbarConfig: { items: [], addButtonText: '添加' },
  })),
  missingPages: new Set<string>(),
}))

vi.mock('../configs/pages/PageConfigLoader', () => {
  const singleton = {
    getPageConfig: vi.fn((id: string) => missingPages.has(id) ? undefined : pages.find(page => page.id === id)),
    getToolbarConfig: vi.fn(() => ({ items: [], addButtonText: '添加' })),
  }
  return { pageConfigLoader: singleton, default: singleton, getPageConfigById: vi.fn() }
})
vi.mock('../utils/NotificationService.ts', () => ({ default: { toast: vi.fn(), native: vi.fn() } }))

import GenericResourceView from '../components/MyhubResourceView.vue'
import Toolbar from '../components/Toolbar.vue'
import FunButton from '../fun-ui/basic/Button/FunButton.vue'
import notify from '../utils/NotificationService'

// Real GRV, Toolbar and FunButton own the public click path. Unrelated content
// is stubbed; IPC is synthetic and this fixture never opens a real database.
const PublicBaseView = defineComponent({
  name: 'BaseView', props: ['toolbarConfig'], emits: ['button-click'],
  setup(props, { emit, slots }) {
    return () => h('div', [h(Toolbar, {
      items: props.toolbarConfig.items, pageType: props.toolbarConfig.pageType,
      sortOptions: [], onButtonClick: (item: unknown) => emit('button-click', item),
    }), slots['toolbar-secondary']?.(), slots.default?.()])
  },
})
const Shell = defineComponent({ template: '<div><slot name="header" /><slot name="main" /><slot name="right" /></div>' })
const Frame = defineComponent({ template: '<div><slot name="categories" /><slot /></div>' })
const CreateDialog = defineComponent({
  name: 'GroupCreateDialog', props: ['visible'],
  template: '<div v-if="visible" data-testid="group-create-dialog" />',
})
const unrelated = [
  'AppPageHeader', 'AppIcon', 'LayoutControl', 'FilterSidebar', 'MediaCard', 'DetailPanel',
  'ResourcesEditDialog', 'ResourceFolderEditDialog', 'BatchImportDialog', 'BookmarkImportDialog',
  'BatchAddTagDialog', 'BatchDeleteTagDialog', 'BatchDeleteConfirmDialog', 'PathUpdateDialog',
  'ScraperUpdateDialog', 'AlbumPagesGrid', 'ComicViewer', 'PdfReader', 'TextReader', 'EbookReader',
  'ContentView', 'FolderVideosGrid', 'FolderPickerDialog', 'FolderDeleteConfirmDialog', 'FolderBreadcrumb',
  'ResourceFolderCard', 'CategoryPickerDialog', 'GroupMergeConfirmDialog', 'GroupSplitDialog',
  'GroupPickerDialog', 'RecommendationSection', 'ResourceLibraryCollection', 'ResourceLibraryFolderTree',
  'ResourceLibraryContextContent', 'ResourceFilterSummary', 'TypeCapsuleBar', 'MediaGroupDetailPanel',
]
const cleanup: Array<() => void> = []

async function fixture(pageId: string, options: {
  query?: Record<string, string>; listError?: boolean; usePageProps?: boolean;
  resourceType?: string; responsePageId?: string;
} = {}) {
  const page = pages.find(p => p.id === pageId)!
  let changedListener: ((payload: { changeType: string; pageId: string; invalidateScope: string; sourceOpId: string; seq: number }) => void) | null = null
  const unsubscribeChanged = vi.fn()
  const api = {
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    mediaGroupList: vi.fn(async () => options.listError
      ? { ok: false, code: 'DATABASE_ERROR', message: '真实加载失败' }
      : { ok: true, data: [] }),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGet: vi.fn(async () => ({ ok: true, data: {
      id: 'mg_fixture', pageId: options.responsePageId ?? pageId, displayName: '测试媒体组', version: 0, members: [],
    } })),
    onMediaGroupsChanged: vi.fn((listener: (payload: { changeType: string; pageId: string; invalidateScope: string; sourceOpId: string; seq: number }) => void) => {
      changedListener = listener
      return unsubscribeChanged
    }),
    mediaGroupListGallery: vi.fn(async ({ limit, offset }: { limit: number; offset: number; memberPageId?: string }) => ({
      ok: true as const, data: { groups: [], total: 0, limit, offset },
    })),
  }
  const descriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const previousPinia = getActivePinia()
  const pinia = createPinia()
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/', name: 'home', component: { template: '<div />' } },
    ...pages.map(p => ({ path: `/${p.id}`, name: p.id, component: { template: '<div />' } })),
  ] })
  let wrapper: VueWrapper | undefined
  const mountErrors: unknown[] = []
  Object.defineProperty(window, 'electronAPI', { configurable: true, writable: true, value: api })
  cleanup.push(() => {
    wrapper?.unmount()
    router.options.history.destroy()
    setActivePinia(previousPinia)
    if (descriptor) Object.defineProperty(window, 'electronAPI', descriptor)
    else Reflect.deleteProperty(window, 'electronAPI')
  })
  await router.push({ name: pageId, query: options.query })
  await router.isReady()
  setActivePinia(pinia)
  wrapper = mount(GenericResourceView, {
    props: options.usePageProps ? { pageConfig: page } : { resourceType: options.resourceType ?? page.type },
    global: { plugins: [pinia, router, i18n], components: { 'fun-button': FunButton },
      // The existing page loader deliberately throws when configuration is absent.
      // Capture that one negative fixture error and assert it below, never ignore it.
      config: missingPages.has(pageId) ? { errorHandler: error => mountErrors.push(error) } : {}, stubs: {
      ...Object.fromEntries(unrelated.map(name => [name, true])),
      BaseView: PublicBaseView, AdaptiveWorkspaceShell: Shell, LibraryPageFrame: Frame,
      ResourceContextPanel: Frame, GroupCreateDialog: CreateDialog,
    } },
  })
  await flushPromises()
  return { wrapper, api, router, mountErrors, getChangedListener: () => changedListener, unsubscribeChanged }
}

afterEach(() => {
  while (cleanup.length) cleanup.pop()?.()
  missingPages.clear()
  vi.clearAllMocks()
})

function toolbarButton(wrapper: VueWrapper, text: string) {
  return wrapper.findAll('.grm-desktop-toolbar button').find(button => button.text().trim() === text)
}

describe('manual media-group page capability', () => {
  it('matches the backend seeded page policy without opening or querying a database', () => {
    const require = createRequire(import.meta.url)
    const { SYSTEM_CATEGORY_SEED } = require('../../electron/database/category-ids')
    const { resolveGroupPagePolicyTx } = require('../../electron/database/media-group-repository')
    const prepare = vi.fn(() => { throw new Error('Unexpected database access') })
    for (const seed of SYSTEM_CATEGORY_SEED) {
      let accepted = true
      try { resolveGroupPagePolicyTx({ prepare }, seed.id) } catch (error) {
        expect((error as { bizCode: string }).bizCode).toBe('RESOURCE_TYPE_MISMATCH')
        accepted = false
      }
      expect(seed.allowedResourceTypes.some(canOwnManualMediaGroup), seed.id).toBe(accepted)
    }
    expect(prepare).not.toHaveBeenCalled()
  })

  it.each(['movie', 'video', 'game', 'games', 'novel'])('accepts the existing main identity alias %s', type => {
    expect(canOwnManualMediaGroup(type)).toBe(true)
  })
  it.each(['single-image', 'singleImage', 'manga', 'images', 'image'])('accepts image main identity alias %s', type => {
    expect(canOwnManualMediaGroup(type)).toBe(true)
  })
  it.each([undefined, null, '', 'unknown', 'audio', 'audioFolder', 'animation', 'software', 'website', 'other'])('does not treat companion/unknown %s as a group owner', type => {
    expect(canOwnManualMediaGroup(type)).toBe(false)
  })
  it.each(['single-image', 'images', 'videos'])('permits %s to view compatible group projections', pageId => {
    expect(canViewMediaGroupsForResourcePage(pageId)).toBe(true)
  })

  it.each(['software', 'audio', 'anime-series', 'websites', 'other'])('%s hides unsupported entry and rejects stale public actions without IPC', async pageId => {
    const { wrapper, api } = await fixture(pageId)
    expect(toolbarButton(wrapper, '媒体组')).toBeUndefined()
    expect(toolbarButton(wrapper, '创建媒体组')).toBeUndefined()
    const base = wrapper.findComponent(PublicBaseView)
    base.vm.$emit('button-click', { action: 'toggleViewMode' })
    base.vm.$emit('button-click', { action: 'showGroupCreateDialog' })
    await flushPromises()
    expect(wrapper.find('[data-testid="resource-library-group-section"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="group-create-dialog"]').exists()).toBe(false)
    expect(api.mediaGroupList).not.toHaveBeenCalled()
    expect(api.mediaGroupListUngrouped).not.toHaveBeenCalled()
    expect(api.onMediaGroupsChanged).not.toHaveBeenCalled()
    const reads = api.sqliteGetPageData.mock.calls.length
    await wrapper.get('[data-testid="resource-view-list"]').trigger('click')
    expect(wrapper.get('[data-testid="resource-view-list"]').attributes('aria-pressed')).toBe('true')
    await wrapper.get('[data-testid="resource-view-grid"]').trigger('click')
    expect(wrapper.get('[data-testid="resource-view-grid"]').attributes('aria-pressed')).toBe('true')
    expect(api.sqliteGetPageData).toHaveBeenCalledTimes(reads)
  })

  it.each(['games', 'videos', 'novels', 'single-image', 'images'])('%s preserves empty supported groups, create, return and one subscription', async pageId => {
    const { wrapper, api } = await fixture(pageId)
    await toolbarButton(wrapper, '媒体组')!.trigger('click')
    await flushPromises()
    expect(api.mediaGroupList).toHaveBeenCalledWith(expect.objectContaining({ pageId }))
    expect(api.mediaGroupListUngrouped).toHaveBeenCalledWith(expect.objectContaining({ pageId }))
    expect(wrapper.find('[data-testid="rlg-empty"]').exists()).toBe(true)
    await toolbarButton(wrapper, '创建媒体组')!.trigger('click')
    expect(wrapper.find('[data-testid="group-create-dialog"]').exists()).toBe(true)
    await wrapper.get('[data-testid="resource-view-grid"]').trigger('click')
    expect(wrapper.find('[data-testid="resource-library-group-section"]').exists()).toBe(false)
    await toolbarButton(wrapper, '媒体组')!.trigger('click')
    expect(api.onMediaGroupsChanged).toHaveBeenCalledTimes(1)
  })

  it('does not suppress a real error on a supported page', async () => {
    const { wrapper } = await fixture('videos', { listError: true })
    await toolbarButton(wrapper, '媒体组')!.trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="rlg-error"]').text()).toContain('真实加载失败')
  })

  it('keeps the Image alias owner-capable just like Manga', async () => {
    const { wrapper, api } = await fixture('images', { resourceType: 'Image' })
    expect(toolbarButton(wrapper, '媒体组')).toBeDefined()
    await toolbarButton(wrapper, '媒体组')!.trigger('click')
    await flushPromises()
    expect(api.mediaGroupList).toHaveBeenCalledWith(expect.objectContaining({ pageId: 'images' }))
    expect(api.mediaGroupListUngrouped).toHaveBeenCalledWith(expect.objectContaining({ pageId: 'images' }))
  })

  it('refreshes card badges through the single page listener while the default grid stays open', async () => {
    const { api, getChangedListener } = await fixture('videos')
    expect(api.mediaGroupListGallery).toHaveBeenCalledTimes(1)
    const listener = getChangedListener()
    if (!listener) throw new Error('The default grid did not install its supported-page media-group listener')
    listener({ changeType: 'create', pageId: 'images', invalidateScope: 'groups', sourceOpId: 'foreign-owner-create', seq: 1 })
    await flushPromises()
    expect(api.mediaGroupListGallery).toHaveBeenCalledTimes(2)
    expect(api.mediaGroupListGallery).toHaveBeenLastCalledWith({ limit: 200, offset: 0, memberPageId: 'videos' })
  })

  it('fails closed when the supported resource has no resolved page configuration', async () => {
    missingPages.add('videos')
    const { wrapper, api, mountErrors } = await fixture('videos')
    expect(mountErrors).toHaveLength(1)
    expect((mountErrors[0] as Error).message).toBe('[GenericResourceView] 没有 pageId，无法加载数据')
    expect(toolbarButton(wrapper, '媒体组')).toBeUndefined()
    wrapper.findComponent(PublicBaseView).vm.$emit('button-click', { action: 'toggleViewMode' })
    await flushPromises()
    expect(api.mediaGroupList).not.toHaveBeenCalled()
    expect(api.mediaGroupListUngrouped).not.toHaveBeenCalled()
  })

  it('cleans an unsupported group deep link without fetching or entering groups', async () => {
    const { wrapper, api, router } = await fixture('software', { query: {
      groupId: 'mg_fixture', pageId: 'software', view: 'groups', keep: 'yes',
    } })
    await flushPromises()
    expect(api.mediaGroupGet).not.toHaveBeenCalled()
    expect(api.mediaGroupList).not.toHaveBeenCalled()
    expect(api.mediaGroupListUngrouped).not.toHaveBeenCalled()
    expect(api.onMediaGroupsChanged).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="resource-library-group-section"]').exists()).toBe(false)
    expect(router.currentRoute.value.query).toEqual({ keep: 'yes' })
    expect(notify.toast).toHaveBeenCalledWith('error', i18n.global.t('common.error'), i18n.global.t('common.resourceReferenceInvalid'))
  })

  it.each(['games', 'novels', 'videos', 'single-image', 'images'])('keeps a valid %s group deep link through production-style pageConfig props', async pageId => {
    const { wrapper, api, router } = await fixture(pageId, { usePageProps: true, query: {
      groupId: 'mg_fixture', pageId, view: 'groups',
    } })
    await flushPromises()
    expect(api.mediaGroupGet).toHaveBeenCalledWith({ groupId: 'mg_fixture' })
    expect(wrapper.find('[data-testid="resource-library-group-section"]').exists()).toBe(true)
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('retains the authoritative response page check for a supported deep link', async () => {
    const { wrapper, api } = await fixture('videos', { responsePageId: 'games', query: {
      groupId: 'mg_fixture', pageId: 'videos', view: 'groups',
    } })
    await flushPromises()
    expect(api.mediaGroupGet).toHaveBeenCalledWith({ groupId: 'mg_fixture' })
    expect(wrapper.find('[data-testid="resource-library-group-section"]').exists()).toBe(false)
    expect(notify.toast).toHaveBeenCalledWith('error', i18n.global.t('common.error'), '媒体组未找到')
  })
})
