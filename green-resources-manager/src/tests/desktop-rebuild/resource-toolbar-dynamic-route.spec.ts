/** Real JSON -> PageConfigManager -> dynamic route -> ResourceView -> GRV -> Toolbar.
 * Only the Electron boundary is synthetic; no database or resource files are written.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, shallowMount, type VueWrapper } from '@vue/test-utils'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { defineComponent, effectScope, reactive, ref } from 'vue'
import { useResourceFilter } from '../../composables/useResourceFilter'
import type { SortOptionConfig } from '../../types/sort'

const boundary = await vi.hoisted(async () => {
  const { readFileSync } = await import('node:fs')
  const previous = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const rows: Record<string, unknown[]> = {}
  const api = {
    readJsonFile: vi.fn(async (path: string) => path.startsWith('configs/pages/')
      ? { success: true, data: JSON.parse(readFileSync(path, 'utf8')) }
      : { success: false }),
    sqliteGetSettings: vi.fn(async () => ({ ok: true, settings: {} })),
    sqliteSaveSettings: vi.fn(async () => ({ ok: true })),
    sqliteGetPageData: vi.fn(async (id: string) => ({ ok: true, data: rows[id] ?? [] })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
  }
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: api })
  return { api, previous, rows }
})

import { loadDynamicRoutes } from '../../router'
import { pageConfigLoader } from '../../configs/pages/PageConfigLoader'
import MyhubResourceView from '../../components/MyhubResourceView.vue'
import Toolbar from '../../components/Toolbar.vue'
import ResourcesEditDialog from '../../components/ResourcesEditDialog.vue'
import saveManager from '../../utils/SaveManager'
import i18n from '../../locales'

let wrappers: VueWrapper[] = []
let previousPinia: ReturnType<typeof getActivePinia>
let storage: Array<[string, string]>
beforeEach(() => {
  previousPinia = getActivePinia()
  storage = Object.entries(localStorage)
  Object.keys(boundary.rows).forEach(key => delete boundary.rows[key])
  vi.clearAllMocks()
  saveManager.__resetSettingsSaveStateForTest()
})
afterEach(async () => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  await flushPromises()
  saveManager.__resetSettingsSaveStateForTest()
  setActivePinia(previousPinia)
  localStorage.clear()
  storage.forEach(([key, value]) => localStorage.setItem(key, value))
  vi.restoreAllMocks()
})
afterAll(() => {
  if (boundary.previous) Object.defineProperty(window, 'electronAPI', boundary.previous)
  else Reflect.deleteProperty(window, 'electronAPI')
})

async function openPage(id: string, overrides?: Record<string, unknown>, folderId?: string) {
  const routes = await loadDynamicRoutes()
  const route = routes.find(route => route.name === id)!
  expect(route).toBeDefined()
  const navigation = (route.props as { pageConfig: Record<string, unknown> }).pageConfig
  // Guard the actual integration boundary: supplying full JSON here hid this bug.
  expect(navigation).not.toHaveProperty('toolbarConfig')
  expect(navigation).not.toHaveProperty('sortOptions')
  if (overrides) route.props = { pageConfig: { ...navigation, ...overrides } }
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push(`/${id}`)
  await router.isReady()
  const host = folderId ? MyhubResourceView : defineComponent({ components: { RouterView }, template: '<RouterView />' })
  const wrapper = shallowMount(host, {
    ...(folderId ? { props: { pageConfig: navigation, folderWindowScope: { folderId, pageId: id } } } : {}),
    global: {
      plugins: [createPinia(), router, i18n],
      stubs: {
        RouterView: false, ResourceView: false, MyhubResourceView: false,
        AdaptiveWorkspaceShell: { template: '<div><slot name="main" /></div>' },
        LibraryPageFrame: { template: '<div><slot name="categories" /><slot /></div>' },
        BaseView: false, GameToolbar: false, Toolbar: false, ResourceViewOptions: false, AppSegmentedControl: false,
        AppSearchField: false, AppButton: false, AppSelect: false,
        'fun-button': { template: '<button><slot /></button>' },
        'fun-empty-state': true, 'fun-pagination': true, 'fun-context-menu': true,
      },
    },
  })
  wrappers.push(wrapper)
  await flushPromises()
  return wrapper
}
function button(wrapper: VueWrapper, label: string) {
  const found = wrapper.findAll('[role="toolbar"] button, .grv-scope-actions button')
    .find(button => button.text() === label)
  expect(found, label).toBeDefined()
  return found!
}
function assertControls(wrapper: VueWrapper, id: string) {
  const config = pageConfigLoader.getPageConfig(id)!
  const toolbar = wrapper.findComponent(Toolbar)
  expect(toolbar.findAll('input[type="text"]')).toHaveLength(1)
  expect(toolbar.findAll('button[role="combobox"]')).toHaveLength(1)
  expect(toolbar.get('.grm-desktop-toolbar__action--multi-select').classes()).toContain('fun-button--soft')
  const actions = config.toolbarConfig.items.filter(item => item.type === 'button')
  expect(toolbar.findAll('button.fun-button--solid')).toHaveLength(1)
  actions.forEach((item, index) => {
    const scopeAction = item.action === 'showBookmarkImportDialog'
    const region = scopeAction ? wrapper.get('.grv-scope-actions') : toolbar
    const matching = region.findAll('button').filter(control => control.text() === item.label)
    expect(matching).toHaveLength(1)
    expect(matching[0].classes()).toContain(index === 0 ? 'fun-button--solid' : 'fun-button--soft')
  })
  const settings = toolbar.get('.grm-desktop-toolbar__group--secondary')
  const coverOption = settings.find('[data-testid="resource-cover-fit-cover"]')
  expect(coverOption.exists()).toBe(id === 'images' || id === 'single-image')
  if (coverOption.exists()) {
    expect(settings.text().indexOf(coverOption.text())).toBeLessThan(
      settings.text().indexOf(settings.get('[data-testid="resource-view-list"]').text()),
    )
  }
  expect(toolbar.props('sortOptions')).toEqual(config.sortOptions.map(({ id, label }) => ({ id, label })))
  for (const type of ['multi-select', 'layout', 'sort']) {
    expect(toolbar.props('items').filter((item: { type: string }) => item.type === type)).toHaveLength(1)
  }
  expect(toolbar.props('pageType')).toBe(id)
}
const pageIds = ['games', 'software', 'images', 'single-image', 'videos', 'anime-series', 'novels', 'websites', 'audio', 'other']
describe('resource toolbar on actual dynamic routes', () => {
  for (const populated of [false, true]) {
    it.each(pageIds)(`keeps configured controls on %s (${populated ? 'populated' : 'empty'})`, async id => {
      await pageConfigLoader.ready()
      if (populated) boundary.rows[id] = [{ id: 'synthetic-resource', name: 'Synthetic resource', resourceType: id === 'anime-series' ? 'videoFolder' : pageConfigLoader.getPageConfig(id)!.resourceTypes[0] }]
      const wrapper = await openPage(id)
      assertControls(wrapper, id)
      expect(wrapper.findComponent(MyhubResourceView).vm.items).toHaveLength(populated ? 1 : 0)
    })
  }
  it.each(['images', 'single-image'])('hides the cover fit control only in the compact list on %s', async id => {
    await pageConfigLoader.ready()
    const wrapper = await openPage(id)
    for (const mode of ['grid', 'list', 'masonry'] as const) {
      await wrapper.get('[data-testid="resource-view-' + mode + '"]').trigger('click')
      expect(wrapper.find('[data-testid="resource-cover-fit-cover"]').exists()).toBe(mode !== 'list')
    }
  })

  it.each(['novels', 'single-image'])('opens and cancels Add, searches and sorts in %s without saving', async id => {
    await pageConfigLoader.ready()
    const resourceType = pageConfigLoader.getPageConfig(id)!.resourceTypes[0]
    boundary.rows[id] = [{ id: 'a', name: 'Alpha', resourceType }, { id: 'b', name: 'Beta', resourceType }]
    const wrapper = await openPage(id)
    const config = pageConfigLoader.getPageConfig(id)!
    await button(wrapper, config.toolbarConfig.items.find(item => item.action === 'showAddDialog')!.label!).trigger('click')
    const dialog = wrapper.findAllComponents(ResourcesEditDialog).find(dialog => dialog.props('mode') === 'add')!
    expect(dialog.props('visible')).toBe(true)
    dialog.vm.$emit('close')
    await flushPromises()
    expect(dialog.props('visible')).toBe(false)
    const toolbar = wrapper.findComponent(Toolbar)
    await toolbar.find('input[type="text"]').setValue('Beta')
    expect(wrapper.findComponent(MyhubResourceView).vm.filteredItems).toHaveLength(1)
    await toolbar.find('input[type="text"]').setValue('')
    await toolbar.find('select').setValue('name-desc')
    expect(wrapper.findComponent(MyhubResourceView).vm.sortBy).toBe('name-desc')
    expect(wrapper.findComponent(MyhubResourceView).vm.filteredItems[0].name.value).toBe('Beta')
    expect(boundary.api.sqliteSavePageResources).not.toHaveBeenCalled()
  })
  it('routes restored import through the existing coordinator and preserves folder targeting', async () => {
    const wrapper = await openPage('novels')
    const grv = wrapper.findComponent(MyhubResourceView)
    const open = vi.spyOn(grv.vm.batchImportCoordinator, 'openForResourcePage').mockResolvedValue(undefined)
    const label = pageConfigLoader.getPageConfig('novels')!.toolbarConfig.items.find(item => item.action === 'showBatchImportDialog')!.label!
    await button(wrapper, label).trigger('click')
    expect(open).toHaveBeenCalledTimes(1)
    expect(open.mock.calls[0][0]).toMatchObject({ pageId: 'novels', resourceType: 'Novel', targetFolderContext: null })
    const scoped = await openPage('novels', undefined, 'synthetic-folder')
    assertControls(scoped, 'novels')
    const scopedGrv = scoped.findComponent(MyhubResourceView)
    const scopedOpen = vi.spyOn(scopedGrv.vm.batchImportCoordinator, 'openForResourcePage').mockResolvedValue(undefined)
    scopedOpen.mockClear()
    await button(scoped, label).trigger('click')
    expect(scopedOpen).toHaveBeenCalledTimes(1)
    expect(scopedOpen.mock.calls[0][0]).toMatchObject({ pageId: 'novels', targetFolderContext: { targetFolderId: 'synthetic-folder' } })
    await scopedGrv.vm.handleButtonClick({ action: 'untrusted-action' })
    expect(scopedOpen).toHaveBeenCalledTimes(1)
    expect(boundary.api.sqliteSavePageResources).not.toHaveBeenCalled()
  })
  it('preserves controls through list and media-group mode changes without duplicating them', async () => {
    const wrapper = await openPage('novels')
    const key = 'myhub.resource-view-mode.novels'
    const previous = localStorage.getItem(key)
    try {
      await wrapper.get('[data-testid="resource-view-list"]').trigger('click')
      assertControls(wrapper, 'novels')
      await wrapper.get('[data-testid="resource-view-grid"]').trigger('click')
      expect(wrapper.findComponent(Toolbar).text()).not.toContain('媒体组')
      await button(wrapper, '媒体组').trigger('click')
      assertControls(wrapper, 'novels')
      expect(button(wrapper, '创建媒体组')).toBeDefined()
    } finally {
      if (previous === null) localStorage.removeItem(key)
      else localStorage.setItem(key, previous)
    }
  })
  it('respects explicit empty toolbar and sort overrides', async () => {
    const wrapper = await openPage('novels', { toolbarConfig: { items: [] }, sortOptions: [] })
    const toolbar = wrapper.findComponent(Toolbar)
    expect(toolbar.find('input[type="text"]').exists()).toBe(false)
    expect(toolbar.find('select').exists()).toBe(false)
    expect(toolbar.text()).not.toContain('添加小说')
  })
  it('preserves explicit toolbar-local sort options ahead of JSON defaults', async () => {
    boundary.rows.novels = [{ id: 'a', name: 'Alpha', resourceType: 'novel' }, { id: 'b', name: 'Beta', resourceType: 'novel' }]
    const wrapper = await openPage('novels', {
      toolbarConfig: { items: [{ type: 'sort' }], sortOptions: [{ id: 'name-desc', label: 'Override order' }] },
    })
    const toolbar = wrapper.findComponent(Toolbar)
    expect(toolbar.props('sortOptions')).toEqual([{ id: 'name-desc', label: 'Override order' }])
    await toolbar.find('select').setValue('name-desc')
    expect(wrapper.findComponent(MyhubResourceView).vm.filteredItems.map(item => item.name.value)).toEqual(['Beta', 'Alpha'])
  })
  it('does not invent a comparator for an unknown label-only sort ID', async () => {
    boundary.rows.novels = [{ id: 'b', name: 'Beta', resourceType: 'novel' }, { id: 'a', name: 'Alpha', resourceType: 'novel' }]
    const wrapper = await openPage('novels', {
      toolbarConfig: { items: [{ type: 'sort' }], sortOptions: [{ id: 'unknown-order', label: 'Unknown order' }] },
    })
    await wrapper.findComponent(Toolbar).find('select').setValue('unknown-order')
    expect(wrapper.findComponent(MyhubResourceView).vm.filteredItems.map(item => item.name.value)).toEqual(['Beta', 'Alpha'])
  })
  it('preserves explicit empty toolbar-local sort options', async () => {
    const wrapper = await openPage('novels', { toolbarConfig: { items: [], sortOptions: [] } })
    expect(wrapper.findComponent(Toolbar).props('sortOptions')).toEqual([])
    expect(wrapper.findComponent(Toolbar).find('select').exists()).toBe(false)
  })
  it('keeps custom explicit controls and does not duplicate a provided mode action', async () => {
    const wrapper = await openPage('novels', {
      id: 'custom-books',
      toolbarConfig: { items: [{ type: 'button', label: 'Custom list', action: 'toggleGridList' }] },
      sortOptions: [],
    })
    const toolbar = wrapper.findComponent(Toolbar)
    expect(toolbar.props('pageType')).toBe('custom-books')
    expect(toolbar.props('items').filter((item: { action?: string }) => item.action === 'toggleGridList')).toHaveLength(1)
    expect(toolbar.text()).not.toContain('添加小说')
    await button(wrapper, 'Custom list').trigger('click')
    expect(wrapper.findComponent(MyhubResourceView).vm.viewMode).toBe('list')
  })
  it('uses the registered custom page JSON rather than the shared resource-type defaults', async () => {
    await pageConfigLoader.ready()
    const original = pageConfigLoader.getPageConfig.bind(pageConfigLoader)
    const custom = reactive({
      ...original('novels')!, id: 'custom-books',
      toolbarConfig: { items: [{ type: 'button', label: 'Add custom book', action: 'showAddDialog' }] },
      sortOptions: [{ id: 'custom-name-desc', label: 'Custom title order', field: 'name', order: 'desc' }] as SortOptionConfig[],
    })
    vi.spyOn(pageConfigLoader, 'getPageConfig').mockImplementation(id => id === custom.id ? custom : original(id))
    boundary.rows.novels = [{ id: 'a', name: 'Alpha', resourceType: 'novel', readProgress: 90 }, { id: 'b', name: 'Beta', resourceType: 'novel', readProgress: 10 }]
    const wrapper = await openPage('novels', { id: custom.id })
    const toolbar = wrapper.findComponent(Toolbar)
    expect(button(wrapper, 'Add custom book')).toBeDefined()
    expect(toolbar.text()).not.toContain('添加小说')
    expect(toolbar.props('sortOptions')).toEqual([{ id: 'custom-name-desc', label: 'Custom title order' }])
    await toolbar.find('select').setValue('custom-name-desc')
    expect(wrapper.findComponent(MyhubResourceView).vm.filteredItems.map(item => item.name.value)).toEqual(['Beta', 'Alpha'])
    expect(boundary.api.sqliteSavePageResources).not.toHaveBeenCalled()
    expect(toolbar.props('pageType')).toBe(custom.id)
    custom.sortOptions[0].field = 'readProgress'
    await flushPromises()
    expect(wrapper.findComponent(MyhubResourceView).vm.filteredItems.map(item => item.name.value)).toEqual(['Alpha', 'Beta'])
    custom.sortOptions[0].order = 'asc'
    await flushPromises()
    expect(wrapper.findComponent(MyhubResourceView).vm.filteredItems.map(item => item.name.value)).toEqual(['Beta', 'Alpha'])
  })
  it('uses reactive sort-only definitions without replacing the canonical filter owner', async () => {
    await pageConfigLoader.ready()
    const scope = effectScope()
    try {
      const items = ref([
        { name: { value: 'Beta' }, priority: { value: 1 }, isFavorite: { value: false } },
        { name: { value: 'Alpha' }, priority: { value: 9 }, isFavorite: { value: false } },
      ])
      const selected = ref('custom-priority')
      const definitions = ref<SortOptionConfig[]>([{ id: 'custom-priority', label: 'Priority', field: 'priority', order: 'desc' }])
      const filter = scope.run(() => useResourceFilter(items, ref(''), selected, 'novels', {}, { getSortOptions: () => definitions.value }))!
      const names = () => filter.filteredItems.value.map(item => item.name.value)
      expect(names()).toEqual(['Alpha', 'Beta'])
      definitions.value = [{ id: 'custom-priority', label: 'Title', field: 'name', order: 'desc' }]
      expect(names()).toEqual(['Beta', 'Alpha'])
      definitions.value = []
      selected.value = 'name-asc'
      expect(names()).toEqual(['Beta', 'Alpha'])
      // The optional seam does not change any existing consumer's defaults.
      const canonical = scope.run(() => useResourceFilter(items, ref(''), ref('name-asc'), 'novels'))!
      expect(canonical.filteredItems.value.map(item => item.name.value)).toEqual(['Alpha', 'Beta'])
      expect(Object.keys(filter.filterStates)).toEqual(Object.keys(canonical.filterStates))
    } finally {
      scope.stop()
    }
  })
  it('does not borrow a system toolbar for an unresolved custom page', async () => {
    const wrapper = await openPage('novels', { id: 'missing-custom-books' })
    const toolbar = wrapper.findComponent(Toolbar)
    expect(toolbar.props('pageType')).toBe('missing-custom-books')
    expect(toolbar.find('input[type="text"]').exists()).toBe(false)
    expect(toolbar.find('select').exists()).toBe(false)
    expect(toolbar.text()).not.toContain('添加小说')
  })
})
