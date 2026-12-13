/**
 * BaseView bottom-pagination regression coverage.
 *
 * Uses the real BaseView and FunPagination components. Only outer toolbar,
 * context-menu, empty-state, appearance, and persistence boundaries
 * are controlled; the page controls, input synchronization, and emitted
 * events remain production components.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { h, nextTick } from 'vue'
import BaseView from '../components/BaseView.vue'
import FunPagination from '../fun-ui/navigation/Pagination/FunPagination.vue'
import { __resetThemeAssetsForTest } from '../composables/themeAssets/useThemeAssets'

const appearance = vi.hoisted(() => {
  const handlers = new Set<(detail: Record<string, unknown>) => void>()
  const unsubscribes: Array<ReturnType<typeof vi.fn>> = []
  const manager = {
    getAppearance: vi.fn((): { themeId?: unknown } | null => ({ themeId: 'a' })),
    onAppearanceChanged: vi.fn(
      (callback: (detail: Record<string, unknown>) => void): (() => void) | undefined => {
        handlers.add(callback)
        const unsubscribe = vi.fn(() => {
          handlers.delete(callback)
        })
        unsubscribes.push(unsubscribe)
        return unsubscribe
      },
    ),
  }
  return { handlers, manager, unsubscribes }
})

const themeRuntimeMock = vi.hoisted(() => ({
  resolveThemeEmptyState: vi.fn((): string | null => null),
}))

vi.mock('../composables/useAppearance', () => ({
  __esModule: true,
  default: appearance.manager,
  useAppearance: () => appearance.manager,
}))

vi.mock('../utils/themeRuntime', async () => {
  const actual = await vi.importActual<typeof import('../utils/themeRuntime')>('../utils/themeRuntime')
  return {
    ...actual,
    resolveThemeEmptyState: themeRuntimeMock.resolveThemeEmptyState,
  }
})

// BaseView imports its toolbar module even when VTU replaces the rendered shell.
// Keep any persistence or notification edge unavailable to this component spec.
vi.mock('../utils/SaveManager.ts', () => ({
  default: {
    loadSettings: vi.fn().mockResolvedValue({ screenshotLocation: 'default', screenshotsPath: '' }),
    saveSettings: vi.fn().mockResolvedValue(true),
    saveThumbnail: vi.fn().mockResolvedValue('/mock/saved.jpg'),
    deleteThumbnail: vi.fn().mockResolvedValue(true),
    dataDirectory: '/mock/data',
    thumbnailDirectories: { videos: '/mock/videos' },
  },
}))

vi.mock('../utils/NotificationService.ts', () => ({
  default: { native: vi.fn(), toast: vi.fn() },
}))

vi.mock('../utils/AlertService.ts', () => ({
  default: { warning: vi.fn(), error: vi.fn() },
}))

vi.mock('../utils/GameEngineDetector.ts', () => ({
  detectGameEngine: vi.fn().mockResolvedValue(null),
}))

interface PaginationConfig {
  currentPage: number
  totalPages: number
  pageSize: number
  totalItems: number
  itemType: string
}

function makePaginationConfig(overrides: Partial<PaginationConfig> = {}): PaginationConfig {
  return {
    currentPage: 2,
    totalPages: 4,
    pageSize: 2,
    totalItems: 8,
    itemType: '资源',
    ...overrides,
  }
}

function makeProps(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const resource = { id: 'resource-1', name: '一段较长的资源标题，用来确认插槽内容仍在内容区域中' }
  return {
    items: [resource],
    filteredItems: [resource],
    folders: [],
    hasVisibleContent: true,
    emptyStateConfig: {
      emptyIcon: '',
      emptyTitle: '还没有内容',
      emptyDescription: '点击添加按钮开始',
      emptyButtonText: '',
      emptyButtonAction: null,
      noResultsIcon: 'search',
      noResultsTitle: '没有找到匹配的内容',
      noResultsDescription: '尝试使用不同的搜索词',
      noPageDataIcon: 'file',
      noPageDataTitle: '当前页没有内容',
      noPageDataDescription: '',
    },
    toolbarConfig: {
      items: [],
      addButtonText: '添加',
      addFolderButtonText: '添加文件夹',
      importBookmarkButtonText: '导入书签',
      searchPlaceholder: '搜索...',
      sortOptions: [],
      pageType: 'games',
    },
    contextMenuItems: [],
    paginationConfig: makePaginationConfig(),
    ...overrides,
  }
}

const GameToolbarStub = {
  template: '<header data-test="toolbar">工具栏</header>',
}

const FunEmptyStateStub = {
  props: ['title', 'description', 'showButton', 'buttonText'],
  template:
    '<section class="fun-empty-state" data-test="empty-state"><slot name="icon" /><h3>{{ title }}</h3><p>{{ description }}</p><button v-if="showButton" type="button">{{ buttonText }}</button></section>',
}

let wrappers: VueWrapper[] = []

function track<T extends VueWrapper>(wrapper: T): T {
  wrappers.push(wrapper)
  return wrapper
}

function mountBaseView(overrides: Record<string, unknown> = {}): VueWrapper {
  return track(
    mount(BaseView, {
      props: makeProps(overrides) as any,
      slots: {
        default: () =>
          h('article', { 'data-test': 'resource-content' }, [
            h('h2', { 'data-test': 'resource-title' }, '一段较长的资源标题，用来确认插槽内容仍在内容区域中'),
          ]),
      },
      global: {
        components: { 'fun-pagination': FunPagination },
        stubs: {
          GameToolbar: GameToolbarStub,
          'fun-empty-state': FunEmptyStateStub,
          'fun-context-menu': { template: '<div />' },
        },
      },
    }),
  )
}

function resetAppearanceMock(): void {
  appearance.handlers.clear()
  appearance.unsubscribes.length = 0
  appearance.manager.getAppearance.mockReset()
  appearance.manager.getAppearance.mockReturnValue({ themeId: 'a' })
  appearance.manager.onAppearanceChanged.mockReset()
  appearance.manager.onAppearanceChanged.mockImplementation(
    (callback: (detail: Record<string, unknown>) => void): (() => void) | undefined => {
      appearance.handlers.add(callback)
      const unsubscribe = vi.fn(() => {
        appearance.handlers.delete(callback)
      })
      appearance.unsubscribes.push(unsubscribe)
      return unsubscribe
    },
  )
}

beforeEach(() => {
  __resetThemeAssetsForTest()
  resetAppearanceMock()
  wrappers = []
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve({ ok: true, headers: { get: () => '0' } })),
  )
})

afterEach(async () => {
  const unmountErrors: unknown[] = []
  for (const wrapper of wrappers) {
    try {
      wrapper.unmount()
    } catch (error) {
      unmountErrors.push(error)
    }
  }
  wrappers = []
  await nextTick()

  try {
    expect(unmountErrors, 'all mounted BaseView instances must unmount').toEqual([])
    expect(appearance.handlers.size, 'BaseView must release its appearance listener').toBe(0)
    for (const unsubscribe of appearance.unsubscribes) {
      expect(unsubscribe).toHaveBeenCalledTimes(1)
    }
  } finally {
    __resetThemeAssetsForTest()
    vi.unstubAllGlobals()
  }
})

describe('BaseView bottom pagination', () => {
  it('shows the total on a single page without navigation and restores controls when pages grow', async () => {
    const wrapper = mountBaseView({
      paginationConfig: makePaginationConfig({ currentPage: 1, totalPages: 1, totalItems: 2 }),
    })
    const summary = wrapper.get('.fun-pagination')
    expect(summary.element.tagName).toBe('P')
    expect(summary.text()).toBe('共 2 个资源')
    expect(summary.find('button, input').exists()).toBe(false)

    await wrapper.setProps({
      paginationConfig: makePaginationConfig({ currentPage: 1, totalPages: 2, totalItems: 4 }),
    })
    expect(wrapper.get('nav.fun-pagination').find('.fun-pagination__button--next').exists()).toBe(true)
  })

  it('places the real pagination after the resource slot, outside the scrollable content wrapper', () => {
    const wrapper = mountBaseView()
    const root = wrapper.get('.base-view').element
    const baseContent = wrapper.get('.base-view-content').element
    const toolbar = wrapper.get('[data-test="toolbar"]').element
    const content = wrapper.get('[data-test="resource-content"]').element
    const contentWrapper = wrapper.get('.content-wrapper').element
    const pagination = wrapper.get('.fun-pagination').element

    expect(toolbar.parentElement).toBe(baseContent)
    expect(contentWrapper.parentElement).toBe(baseContent)
    expect(content.parentElement).toBe(contentWrapper)
    expect(pagination.parentElement).toBe(baseContent)
    expect(pagination.tagName).toBe('NAV')
    expect(pagination.getAttribute('aria-label')).toBe('分页')
    expect(pagination.querySelector('[aria-current="page"]')?.textContent).toContain('第 2 页')
    expect(pagination.closest('.content-wrapper')).toBeNull()
    expect(toolbar.closest('.base-view')).toBe(root)
    expect(pagination.closest('.base-view')).toBe(root)
    expect(toolbar.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(content.compareDocumentPosition(pagination) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('forwards one next-page event from the real pagination control', async () => {
    const wrapper = mountBaseView()

    await wrapper.get('.fun-pagination__button--next').trigger('click')

    expect(wrapper.emitted('page-change')).toEqual([[3]])
  })

  it('forwards one previous-page event from the real pagination control', async () => {
    const wrapper = mountBaseView()

    await wrapper.get('.fun-pagination__button--prev').trigger('click')

    expect(wrapper.emitted('page-change')).toEqual([[1]])
  })

  it('forwards one Enter-key page jump with the numeric page payload', async () => {
    const wrapper = mountBaseView()
    const input = wrapper.get('.fun-pagination__jump-input')

    await input.setValue('4')
    await input.trigger('keyup', { key: 'Enter' })

    expect(wrapper.emitted('page-change')).toEqual([[4]])
  })

  it('forwards one button page jump with the numeric page payload', async () => {
    const wrapper = mountBaseView()

    await wrapper.get('.fun-pagination__jump-input').setValue('1')
    await wrapper.get('.fun-pagination__jump-button').trigger('click')

    expect(wrapper.emitted('page-change')).toEqual([[1]])
  })

  it('ignores empty, fractional and out-of-range page jumps', async () => {
    const wrapper = mountBaseView()
    const input = wrapper.get('.fun-pagination__jump-input')
    const jumpButton = wrapper.get('.fun-pagination__jump-button')

    for (const value of ['', '1.5', '0', '5']) {
      await input.setValue(value)
      await input.trigger('keyup', { key: 'Enter' })
      await jumpButton.trigger('click')
    }

    expect(wrapper.emitted('page-change')).toBeUndefined()
  })

  it.each([
    { name: 'first page', page: 1, selector: '.fun-pagination__button--prev' },
    { name: 'last page', page: 4, selector: '.fun-pagination__button--next' },
  ])('does not move past the $name boundary', async ({ page, selector }) => {
    const wrapper = mountBaseView({
      paginationConfig: makePaginationConfig({ currentPage: page }),
    })
    const button = wrapper.get(selector).element as HTMLButtonElement

    expect(button.disabled).toBe(true)
    button.click()
    await nextTick()

    expect(wrapper.emitted('page-change')).toBeUndefined()
  })

  it('syncs the jump input and visible range when the parent changes pagination props', async () => {
    const wrapper = mountBaseView()
    const inputBeforeUpdate = wrapper.get('.fun-pagination__jump-input').element

    await wrapper.setProps({
      paginationConfig: makePaginationConfig({ currentPage: 3, totalPages: 5, totalItems: 10 }),
    })

    const inputAfterUpdate = wrapper.get('.fun-pagination__jump-input').element as HTMLInputElement
    expect(inputAfterUpdate).toBe(inputBeforeUpdate)
    expect(inputAfterUpdate.value).toBe('3')
    expect(wrapper.get('.fun-pagination__info-range').text()).toContain('显示第 5 - 6 个，共 10 个资源')
  })

  it.each([
    { name: 'zero pages', paginationConfig: makePaginationConfig({ totalPages: 0 }) },
    { name: 'zero items', paginationConfig: makePaginationConfig({ totalItems: 0 }) },
  ])('hides pagination for $name and keeps the empty state inside the content area', ({ paginationConfig }) => {
    const wrapper = mountBaseView({
      items: [],
      filteredItems: [],
      hasVisibleContent: false,
      paginationConfig,
    })
    const emptyState = wrapper.get('[data-test="empty-state"]').element

    expect(wrapper.find('.fun-pagination').exists()).toBe(false)
    expect(emptyState.closest('.content-wrapper')).toBe(wrapper.get('.content-wrapper').element)
  })

  it('does not show the empty state when visible content is supplied by the parent', () => {
    const wrapper = mountBaseView({
      items: [],
      filteredItems: [],
      hasVisibleContent: true,
    })

    expect(wrapper.find('[data-test="empty-state"]').exists()).toBe(false)
  })

  it('does not show the empty state while visible child folders are present', () => {
    const wrapper = mountBaseView({
      items: [],
      filteredItems: [],
      hasVisibleContent: false,
      folders: [{ id: 'folder-1', name: '子文件夹' }],
    })

    expect(wrapper.find('[data-test="empty-state"]').exists()).toBe(false)
  })
})
