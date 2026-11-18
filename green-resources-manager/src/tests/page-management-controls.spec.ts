import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { PageConfig } from '../types/page'

const memory = vi.hoisted(() => {
  const pages: PageConfig[] = []
  const copyPages = (items: PageConfig[]) => items.map((page) => ({ ...page }))
  const pageConfigManager = {
    init: vi.fn(async () => undefined),
    getPages: vi.fn(async () => copyPages(pages)),
    reloadAsync: vi.fn(async () => undefined),
    savePageOrder: vi.fn(async (nextPages: PageConfig[]) => {
      pages.splice(0, pages.length, ...copyPages(nextPages))
      return true
    }),
  }
  const pageConfigLoader = {
    ready: vi.fn(async () => undefined),
    getAllPageConfigs: vi.fn(() => []),
    savePageOrder: vi.fn(async () => true),
    getPageConfig: vi.fn(() => undefined),
    hasPage: vi.fn(() => false),
  }
  const alertService = {
    warning: vi.fn(async () => undefined),
    error: vi.fn(async () => undefined),
  }

  return { pages, copyPages, pageConfigManager, pageConfigLoader, alertService }
})

// These mocks are registered before PageManagementSettings is imported. The real
// PageConfigLoader snapshots window.electronAPI at module evaluation time.
vi.mock('../utils/PageConfigManager', () => ({
  default: memory.pageConfigManager,
  pageConfigManager: memory.pageConfigManager,
}))

vi.mock('../configs/pages/PageConfigLoader', () => ({
  PageConfigLoader: { getInstance: () => memory.pageConfigLoader },
  pageConfigLoader: memory.pageConfigLoader,
  getPageConfigById: vi.fn(() => undefined),
}))

vi.mock('../utils/AlertService.ts', () => ({ default: memory.alertService }))

vi.mock('../components/PageConfigEditor.vue', async () => {
  const { defineComponent, h } = await vi.importActual<typeof import('vue')>('vue')

  return {
    default: defineComponent({
      name: 'PageConfigEditorBoundaryStub',
      props: {
        visible: { type: Boolean, default: false },
        pageId: { type: String, default: '' },
      },
      emits: ['close', 'save'],
      setup(props, { emit }) {
        return () =>
          h(
            'div',
            {
              'data-testid': 'page-config-editor',
              'data-visible': String(props.visible),
              'data-page-id': props.pageId,
            },
            [
              h(
                'button',
                { type: 'button', 'data-editor-close': '', onClick: () => emit('close') },
                '关闭编辑器',
              ),
              h(
                'button',
                { type: 'button', 'data-editor-save': '', onClick: () => emit('save') },
                '保存编辑器',
              ),
            ],
          )
      },
    }),
  }
})

import PageManagementSettings from '../components/settings/PageManagementSettings.vue'

const wrappers: VueWrapper[] = []
const originalElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')

function createPages(): PageConfig[] {
  return [
    {
      id: 'games',
      name: '我的游戏库',
      icon: 'game',
      type: 'Game',
      isDefault: true,
      isHidden: false,
      order: 1,
    },
    {
      id: 'novels',
      name: '小说收藏',
      icon: 'novel',
      type: 'Novel',
      isDefault: true,
      isHidden: true,
      order: 2,
    },
    {
      id: 'websites',
      name: '课程站点',
      icon: 'website',
      type: 'Website',
      isDefault: false,
      isHidden: false,
      order: 3,
    },
  ]
}

function setMemoryPages(pages: PageConfig[]) {
  memory.pages.splice(0, memory.pages.length, ...memory.copyPages(pages))
}

function findPageRow(wrapper: VueWrapper, name: string) {
  const row = wrapper.findAll('.page-item').find((item) => item.text().includes(name))
  expect(row, `Expected a rendered page row containing ${name}`).toBeDefined()
  return row!
}

async function mountPageManagement() {
  const wrapper = mount(PageManagementSettings)
  wrappers.push(wrapper)
  await flushPromises()
  return wrapper
}

function restoreElectronApi() {
  if (originalElectronApi) {
    Object.defineProperty(window, 'electronAPI', originalElectronApi)
  } else {
    Reflect.deleteProperty(window, 'electronAPI')
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  setMemoryPages(createPages())
  memory.pageConfigManager.getPages.mockImplementation(async () => memory.copyPages(memory.pages))
  memory.pageConfigManager.reloadAsync.mockResolvedValue(undefined)
  memory.pageConfigManager.savePageOrder.mockImplementation(async (nextPages: PageConfig[]) => {
    setMemoryPages(nextPages)
    return true
  })
  restoreElectronApi()
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  vi.restoreAllMocks()
  restoreElectronApi()
})

describe('PageManagementSettings public controls', () => {
  it('renders a real non-placeholder visibility icon and accurate state for a hidden page', async () => {
    const wrapper = await mountPageManagement()
    const hiddenRow = findPageRow(wrapper, '小说收藏')
    const visibilityButton = hiddenRow.get('button[title="显示页面"]')
    const icon = visibilityButton.find('svg.app-icon')

    // Keep this first: the current hidden-page control has no SVG, so main can
    // capture the intended controlled red against the real component.
    expect(icon.exists()).toBe(true)
    expect(icon.attributes('data-icon-key')).not.toBe('placeholder')
    expect(visibilityButton.attributes('type')).toBe('button')
    expect(visibilityButton.attributes('aria-label')).toBe('显示页面')
    expect(hiddenRow.text()).toContain('已隐藏')
  })

  it('renders page metadata, all four named controls, and disabled ordering boundaries', async () => {
    const wrapper = await mountPageManagement()
    const gameRow = findPageRow(wrapper, '我的游戏库')
    const novelRow = findPageRow(wrapper, '小说收藏')
    const websiteRow = findPageRow(wrapper, '课程站点')

    expect(gameRow.text()).toContain('我的游戏库')
    expect(gameRow.text()).toContain('游戏')
    expect(gameRow.text()).toContain('系统')
    expect(novelRow.text()).toContain('小说收藏')
    expect(novelRow.text()).toContain('小说')
    expect(novelRow.text()).toContain('已隐藏')
    expect(gameRow.findAll('button')).toHaveLength(4)
    expect(gameRow.find('button[aria-label="隐藏页面"]').exists()).toBe(true)
    expect(gameRow.find('button[aria-label="编辑页面"]').exists()).toBe(true)
    expect(gameRow.findAll('button').every((button) => button.attributes('type') === 'button')).toBe(
      true,
    )
    expect(gameRow.get('button[aria-label="上移页面"]').attributes('disabled')).toBeDefined()
    expect(websiteRow.get('button[aria-label="下移页面"]').attributes('disabled')).toBeDefined()
    expect(gameRow.get('button[aria-label="下移页面"]').attributes('disabled')).toBeUndefined()
  })

  it('toggles a hidden page back to visible through its public visibility button', async () => {
    const wrapper = await mountPageManagement()
    const hiddenRow = findPageRow(wrapper, '小说收藏')

    await hiddenRow.get('button[aria-label="显示页面"]').trigger('click')
    await flushPromises()

    const restoredRow = findPageRow(wrapper, '小说收藏')
    const visibilityButton = restoredRow.get('button[aria-label="隐藏页面"]')
    expect(memory.pageConfigManager.savePageOrder).toHaveBeenCalledOnce()
    expect(memory.pages.find((page) => page.id === 'novels')?.isHidden).toBe(false)
    expect(restoredRow.text()).not.toContain('已隐藏')
    expect(visibilityButton.attributes('aria-label')).toBe('隐藏页面')
    expect(visibilityButton.find('svg.app-icon').attributes('data-icon-key')).not.toBe('placeholder')
    expect(wrapper.emitted('pages-updated')).toHaveLength(1)
  })

  it('saves keyboard-operable up and down moves while respecting list boundaries', async () => {
    const wrapper = await mountPageManagement()

    await findPageRow(wrapper, '小说收藏').get('button[aria-label="上移页面"]').trigger('click')
    await flushPromises()
    expect(memory.pages.map((page) => page.id)).toEqual(['novels', 'games', 'websites'])

    await findPageRow(wrapper, '小说收藏').get('button[aria-label="下移页面"]').trigger('click')
    await flushPromises()
    expect(memory.pages.map((page) => page.id)).toEqual(['games', 'novels', 'websites'])
    expect(memory.pageConfigManager.savePageOrder).toHaveBeenCalledTimes(2)
    expect(wrapper.emitted('pages-updated')).toHaveLength(2)
  })

  it('persists a drag-and-drop reorder through the rendered drag handle', async () => {
    const wrapper = await mountPageManagement()
    const dragHandle = findPageRow(wrapper, '我的游戏库').get('.page-drag-handle').element
    const dropTarget = findPageRow(wrapper, '课程站点').element
    const dragStart = new Event('dragstart', { bubbles: true, cancelable: true })
    const drop = new Event('drop', { bubbles: true, cancelable: true })

    expect(dragHandle.getAttribute('draggable')).toBe('true')
    dragHandle.dispatchEvent(dragStart)
    dropTarget.dispatchEvent(drop)
    await flushPromises()

    expect(memory.pages.map((page) => page.id)).toEqual(['novels', 'websites', 'games'])
    expect(memory.pageConfigManager.savePageOrder).toHaveBeenCalledOnce()
    expect(wrapper.emitted('pages-updated')).toHaveLength(1)
  })

  it('restores the rendered order after the manager returns false', async () => {
    const wrapper = await mountPageManagement()
    memory.pageConfigManager.savePageOrder.mockResolvedValueOnce(false)

    await findPageRow(wrapper, '小说收藏').get('button[aria-label="上移页面"]').trigger('click')
    await flushPromises()

    expect(memory.pageConfigManager.getPages).toHaveBeenCalledTimes(2)
    expect(memory.pages.map((page) => page.id)).toEqual(['games', 'novels', 'websites'])
    const renderedRows = wrapper.findAll('.page-item')
    expect(renderedRows).toHaveLength(3)
    expect(renderedRows[0].text()).toContain('我的游戏库')
    expect(renderedRows[1].text()).toContain('小说收藏')
    expect(renderedRows[2].text()).toContain('课程站点')
    expect(wrapper.emitted('pages-updated')).toBeUndefined()
  })

  it('passes an owned editor the selected page id and handles close and save events', async () => {
    const wrapper = await mountPageManagement()

    await findPageRow(wrapper, '小说收藏').get('button[aria-label="编辑页面"]').trigger('click')
    await flushPromises()
    const editor = wrapper.get('[data-testid="page-config-editor"]')
    expect(editor.attributes('data-visible')).toBe('true')
    expect(editor.attributes('data-page-id')).toBe('novels')

    await editor.get('[data-editor-close]').trigger('click')
    await flushPromises()
    expect(editor.attributes('data-visible')).toBe('false')
    expect(editor.attributes('data-page-id')).toBe('')

    await findPageRow(wrapper, '课程站点').get('button[aria-label="编辑页面"]').trigger('click')
    await flushPromises()
    const reopenedEditor = wrapper.get('[data-testid="page-config-editor"]')
    expect(reopenedEditor.attributes('data-page-id')).toBe('websites')
    await reopenedEditor.get('[data-editor-save]').trigger('click')
    await flushPromises()

    expect(memory.pageConfigManager.reloadAsync).toHaveBeenCalledOnce()
    expect(memory.pageConfigManager.getPages).toHaveBeenCalledTimes(2)
    expect(wrapper.emitted('pages-updated')).toHaveLength(1)
  })

  it('opens only the owned configs folder API path', async () => {
    const wrapper = await mountPageManagement()
    const openFolder = vi.fn(async () => undefined)
    const openDirectoryButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('打开配置目录'))
    expect(openDirectoryButton).toBeDefined()
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      writable: true,
      value: { openFolder },
    })

    await openDirectoryButton!.trigger('click')
    await flushPromises()

    expect(openFolder).toHaveBeenCalledOnce()
    expect(openFolder).toHaveBeenCalledWith('configs/pages')
  })

  it('shows one short empty-state message when there are no pages', async () => {
    setMemoryPages([])
    const wrapper = await mountPageManagement()
    const list = wrapper.get('.pages-list')
    const emptyText = list.text().trim()

    expect(list.findAll('.page-item')).toHaveLength(0)
    expect(emptyText.length).toBeGreaterThan(0)
    expect(emptyText.length).toBeLessThanOrEqual(40)
  })

  it('keeps a long page name intact and available as its full title', async () => {
    const longName = '长名称'.repeat(16) + ' English page name '.repeat(4)
    setMemoryPages([{ ...createPages()[0], name: longName }])
    const wrapper = await mountPageManagement()
    const row = findPageRow(wrapper, longName)

    expect(row.text()).toContain(longName)
    expect(row.get('.page-name').attributes('title')).toBe(longName)
  })
})
