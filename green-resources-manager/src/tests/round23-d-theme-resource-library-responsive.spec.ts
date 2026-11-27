/**
 * Round 23D 阶段四内部步骤②：D 主题资源库三栏工作区与响应式表现契约。
 *
 * 只验证现有 AdaptiveWorkspaceShell、LibraryPageFrame、ResourceLibraryCollection
 * 的表现结构与真实断点模式；不构造资源状态、不替换状态所有者、不触发外部 IPC。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import AdaptiveWorkspaceShell from '../components/ui-shell/AdaptiveWorkspaceShell.vue'
import LibraryPageFrame from '../components/library-shell/LibraryPageFrame.vue'
import { resourceLibraryCollectionFor } from './helpers/typed-resource-collection-components'

type MediaEntry = {
  matches: boolean
  listeners: Set<EventListenerOrEventListenerObject>
}

const ResourceLibraryCollection = resourceLibraryCollectionFor<{ id: string }>()

const mediaEntries = new Map<string, MediaEntry>()
const mountedWrappers: VueWrapper[] = []
let nativeMatchMedia: typeof window.matchMedia

function installMediaHarness(): void {
  nativeMatchMedia = window.matchMedia
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => {
      let entry = mediaEntries.get(query)
      if (entry === undefined) {
        entry = { matches: false, listeners: new Set() }
        mediaEntries.set(query, entry)
      }
      return {
        get matches() {
          return entry.matches
        },
        media: query,
        onchange: null,
        addEventListener(_type: string, listener: EventListenerOrEventListenerObject | null) {
          if (listener !== null) entry?.listeners.add(listener)
        },
        removeEventListener(_type: string, listener: EventListenerOrEventListenerObject | null) {
          if (listener !== null) entry?.listeners.delete(listener)
        },
        addListener(listener: EventListenerOrEventListenerObject | null) {
          if (listener !== null) entry?.listeners.add(listener)
        },
        removeListener(listener: EventListenerOrEventListenerObject | null) {
          if (listener !== null) entry?.listeners.delete(listener)
        },
        dispatchEvent() {
          return true
        },
      }
    },
  })
}

function setViewportWidth(width: number): void {
  const nextMatches: Record<string, boolean> = {
    '(max-width: 800px)': width <= 800,
    '(max-width: 1100px)': width <= 1100,
  }
  for (const [query, entry] of mediaEntries) {
    const next = nextMatches[query] ?? false
    if (entry.matches === next) continue
    entry.matches = next
    for (const listener of entry.listeners) {
      if (typeof listener === 'function') listener(new Event('change'))
      else listener.handleEvent(new Event('change'))
    }
  }
}

function mountShell(): VueWrapper {
  const wrapper = mount(AdaptiveWorkspaceShell, {
    props: { leftOpen: true, rightOpen: true, idPrefix: 'resource-library-test' },
    slots: {
      header: '<h1>资源库</h1>',
      left: '<div data-testid="left-content">文件夹</div>',
      main: '<div data-testid="main-content">集合</div>',
      right: '<div data-testid="right-content">详情</div>',
    },
    global: {
      stubs: { AppIcon: { template: '<span aria-hidden="true" />' } },
    },
    attachTo: document.body,
  })
  mountedWrappers.push(wrapper)
  return wrapper
}

beforeEach(() => {
  document.body.innerHTML = ''
  mediaEntries.clear()
  installMediaHarness()
})

afterEach(() => {
  for (const wrapper of mountedWrappers.splice(0)) wrapper.unmount()
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: nativeMatchMedia })
  document.body.innerHTML = ''
})

describe('D 主题资源库三栏工作区', () => {
  it('保持 1440+ 三栏内联、主区可收缩且左右控件具备可访问关联', () => {
    const wrapper = mountShell()
    const root = wrapper.find('.adaptive-workspace-shell')

    expect(root.attributes('data-viewport-mode')).toBe('desktop')
    expect(wrapper.findAll('.adaptive-workspace-shell__panel--overlay')).toHaveLength(0)
    expect(wrapper.find('.adaptive-workspace-shell__main').exists()).toBe(true)
    expect(wrapper.find('[data-testid="left-content"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="right-content"]').exists()).toBe(true)
    expect(wrapper.find('.adaptive-workspace-shell__toggle--left').attributes('aria-controls')).toBe('resource-library-test-left-panel')
    expect(wrapper.find('.adaptive-workspace-shell__toggle--right').attributes('aria-controls')).toBe('resource-library-test-right-panel')
  })

  it('在 1100px 进入右栏遮罩模式，800px 进入左右遮罩模式，Escape 仍关闭打开面板', async () => {
    const wrapper = mountShell()

    setViewportWidth(1100)
    await nextTick()
    expect(wrapper.find('.adaptive-workspace-shell').attributes('data-viewport-mode')).toBe('tablet')
    expect(wrapper.find('.adaptive-workspace-shell__panel--left').classes()).not.toContain('adaptive-workspace-shell__panel--overlay')
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').classes()).toContain('adaptive-workspace-shell__panel--overlay')
    expect(wrapper.find('.adaptive-workspace-shell__backdrop').exists()).toBe(true)

    setViewportWidth(800)
    await nextTick()
    expect(wrapper.find('.adaptive-workspace-shell').attributes('data-viewport-mode')).toBe('compact')
    expect(wrapper.find('.adaptive-workspace-shell__panel--left').classes()).toContain('adaptive-workspace-shell__panel--overlay')
    expect(wrapper.find('.adaptive-workspace-shell__panel--right').classes()).toContain('adaptive-workspace-shell__panel--overlay')
    expect(wrapper.findAll('.adaptive-workspace-shell__overlay-close-row')).toHaveLength(0)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(wrapper.emitted('update:leftOpen')).toEqual([[false]])
    expect(wrapper.emitted('update:rightOpen')).toEqual([[false]])
  })

  it('资源工作区 opt-in 后在遮罩面板内部提供独立关闭行与剩余内容区', async () => {
    const wrapper = mount(AdaptiveWorkspaceShell, {
      attrs: { class: 'generic-resource-workspace' },
      props: { leftOpen: true, rightOpen: false, overlayCloseRail: true, idPrefix: 'resource-overlay-rail' },
      slots: {
        header: '<h1>资源库</h1>',
        left: '<div data-testid="left-content">文件夹首节点</div>',
        main: '<div data-testid="main-content">集合</div>',
      },
      global: { stubs: { AppIcon: { template: '<span aria-hidden="true" />' } } },
      attachTo: document.body,
    })
    mountedWrappers.push(wrapper)

    setViewportWidth(800)
    await nextTick()

    const root = wrapper.get('.adaptive-workspace-shell')
    const header = wrapper.get('.adaptive-workspace-shell__header')
    const toggle = wrapper.get('.adaptive-workspace-shell__toggle--left')
    const panel = wrapper.get('.adaptive-workspace-shell__panel--left')
    const closeRow = panel.get('.adaptive-workspace-shell__overlay-close-row')
    const body = panel.get('.adaptive-workspace-shell__overlay-body')
    expect(root.classes()).toContain('generic-resource-workspace')
    expect(root.classes()).toContain('adaptive-workspace-shell--overlay-close-rail')
    expect(panel.classes()).toContain('adaptive-workspace-shell__panel--overlay')
    expect(toggle.element.parentElement).toBe(header.element)
    expect(panel.element.parentElement).toBe(root.element)
    expect(toggle.element.parentElement).not.toBe(panel.element)
    expect(closeRow.element.parentElement).toBe(panel.element)
    expect(body.element.parentElement).toBe(panel.element)
    expect(closeRow.element.nextElementSibling).toBe(body.element)
    expect(wrapper.get('[data-testid="left-content"]').element.parentElement).toBe(body.element)

    await closeRow.get('button').trigger('click')
    expect(wrapper.emitted('update:leftOpen')).toEqual([[false]])
    expect(wrapper.emitted('update:rightOpen')).toBeUndefined()

    const shellStyles = readFileSync(resolve(process.cwd(), 'src/styles/components/adaptive-workspace-shell.scss'), 'utf8')
    expect(shellStyles).toContain('--workspace-control-size: max(2.75rem, 44px);')
    expect(shellStyles).toContain('.adaptive-workspace-shell--overlay-close-rail .adaptive-workspace-shell__overlay-close-row')
    expect(shellStyles).toContain('.adaptive-workspace-shell--overlay-close-rail .adaptive-workspace-shell__overlay-body')
    expect(shellStyles).not.toContain('--workspace-overlay-top')
  })

  it('800px opt-in 浮层打开时旧 header toggle 让位，关闭后恢复且焦点回到可用入口', async () => {
    const wrapper = mount(AdaptiveWorkspaceShell, {
      attrs: { class: 'generic-resource-workspace' },
      props: { leftOpen: true, rightOpen: false, overlayCloseRail: true, idPrefix: 'resource-overlay-toggle' },
      slots: {
        header: '<h1>资源库</h1>',
        left: '<div data-testid="left-content">文件夹首节点</div>',
        main: '<div data-testid="main-content">集合</div>',
      },
      global: { stubs: { AppIcon: { template: '<span aria-hidden="true" />' } } },
      attachTo: document.body,
    })
    mountedWrappers.push(wrapper)

    setViewportWidth(800)
    await nextTick()

    // 浮层打开：旧 toggle 被 [hidden]/[inert] 抑制，对应面板内新关闭按钮成为唯一可用入口
    const suppressedToggle = wrapper.get('.adaptive-workspace-shell__toggle--left')
    expect(suppressedToggle.attributes('hidden')).toBeDefined()
    expect(suppressedToggle.attributes('inert')).toBeDefined()
    const panel = wrapper.get('.adaptive-workspace-shell__panel--left')
    expect(panel.findAll('.adaptive-workspace-shell__overlay-close')).toHaveLength(1)
    expect(panel.find('.adaptive-workspace-shell__toggle--left').exists()).toBe(false)
    expect(wrapper.findAll('button.adaptive-workspace-shell__toggle')).toHaveLength(1)

    // 关闭只发一次对应 false，且不会连带关闭另一侧
    await panel.get('.adaptive-workspace-shell__overlay-close').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('update:leftOpen')).toEqual([[false]])
    expect(wrapper.emitted('update:rightOpen')).toBeUndefined()

    // 本文件是直接挂载（无父状态所有者），受控父组件更新由 setProps 复现：
    // 面板移除、旧 toggle 恢复可用（不再被抑制）
    await wrapper.setProps({ leftOpen: false })
    await flushPromises()
    expect(wrapper.find('.adaptive-workspace-shell__panel--left').exists()).toBe(false)
    expect(wrapper.find('.adaptive-workspace-shell__panel--left .adaptive-workspace-shell__overlay-close').exists()).toBe(false)
    const restoredToggle = wrapper.get('.adaptive-workspace-shell__toggle--left')
    expect(restoredToggle.attributes('hidden')).toBeUndefined()
    expect(restoredToggle.attributes('inert')).toBeUndefined()
    expect((restoredToggle.element as HTMLButtonElement).hidden).toBe(false)

    // 顶部右上原 X（新关闭行）与旧 header toggle 互斥：同一时刻只有一个是可用关闭入口
    const shellStyles = readFileSync(resolve(process.cwd(), 'src/styles/components/adaptive-workspace-shell.scss'), 'utf8')
    const suppressionRule = shellStyles.match(
      /\.adaptive-workspace-shell--overlay-close-rail\.adaptive-workspace-shell--compact\.adaptive-workspace-shell--left-open[\s\S]*?\{\s*display:\s*none;\s*\}/,
    )?.[0] ?? ''
    expect(suppressionRule).toContain('display: none;')
    expect(suppressionRule).toContain('.adaptive-workspace-shell__toggle--left')
    expect(suppressionRule).not.toContain('z-index:')
  })

  it('LibraryPageFrame 保留标题、搜索、categories、主体与详情的展示槽位', () => {
    const wrapper = mount(LibraryPageFrame, {
      props: { ariaLabel: '资源库页面', categoriesLabel: '类型范围', detailLabel: '资源详情' },
      slots: {
        header: '<h1 data-testid="frame-header">资源库</h1>',
        actions: '<button data-testid="frame-action" type="button">动作</button>',
        search: '<input data-testid="frame-search" />',
        categories: '<button data-testid="frame-category" type="button">全部</button>',
        default: '<div data-testid="frame-main">集合</div>',
        detail: '<div data-testid="frame-detail">详情</div>',
      },
    })
    mountedWrappers.push(wrapper)

    expect(wrapper.find('.library-page-frame').attributes('aria-label')).toBe('资源库页面')
    expect(wrapper.find('[data-testid="frame-header"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="frame-action"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="frame-search"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="frame-category"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="frame-main"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="frame-detail"]').exists()).toBe(true)
    expect(wrapper.find('.library-page-frame__body--with-detail').exists()).toBe(true)
  })

  it('ResourceLibraryCollection 保持 scale/min/max 合同、bounded track、20px 间距与补充内容契约', async () => {
    const wrapper = mount(ResourceLibraryCollection, {
      props: {
        items: [{ id: 'resource-1' }],
        itemKey: 'id',
        baseWidth: 240,
        scale: 100,
        hasVisibleFolders: true,
      },
      slots: {
        item: '<article data-testid="collection-item">真实资源</article>',
        supplemental: '<div data-testid="collection-supplemental">真实文件夹</div>',
      },
    })
    mountedWrappers.push(wrapper)

    expect(wrapper.find('.resource-library-collection').exists()).toBe(true)
    const items = wrapper.find('.resource-collection__items')
    expect(items.attributes('data-view-mode')).toBe('grid')
    expect(items.attributes('style'))
      .toContain('grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px, max(180px, calc((100% - var(--resource-library-grid-gap, 20px)) / 2))), 1fr))')
    expect(items.attributes('style')).toContain('gap: 20px')
    expect(items.attributes('style')).toContain('padding: 10px 20px')
    expect(wrapper.find('[data-testid="collection-item"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="collection-supplemental"]').exists()).toBe(true)

    await wrapper.setProps({ baseWidth: 400 })
    const cappedItems = wrapper.find('.resource-collection__items')
    expect(cappedItems.attributes('style'))
      .toContain('minmax(min(100%, 300px, max(180px, calc((100% - var(--resource-library-grid-gap, 20px)) / 2))), 1fr)')
    expect(cappedItems.attributes('style')).not.toContain('minmax(min(100%, 400px)')

    const libraryStyles = readFileSync(resolve(process.cwd(), 'src/styles/components/library-shell.scss'), 'utf8')
    expect(libraryStyles).toMatch(/@media \(max-width: 767px\)[\s\S]*grid-template-columns: 1fr !important/)
    expect(libraryStyles).toContain('.resource-library-collection .resource-collection__items--responsive')
    expect(libraryStyles).toContain('var(--resource-library-grid-template-columns) !important')
    expect(libraryStyles).toContain('--resource-library-grid-gap: var(--spacing-md, 0.75rem)')
    expect(libraryStyles).toContain('gap: var(--resource-library-grid-gap) !important')
    expect(libraryStyles).toContain('.generic-resource-workspace .grv-right-context-panel .resource-context-panel__content')
    expect(libraryStyles).toContain('max-width: 100%')
    expect(libraryStyles).toContain('min-width: 0')
  })

  it('D 主题样式只建立响应式玻璃展示边界，不创建固定画布或页面横向溢出', () => {
    const shellStyles = readFileSync(resolve(process.cwd(), 'src/styles/components/adaptive-workspace-shell.scss'), 'utf8')
    const libraryStyles = readFileSync(resolve(process.cwd(), 'src/styles/components/library-shell.scss'), 'utf8')

    expect(shellStyles).toContain('@media (min-width: 1101px) and (max-width: 1439px)')
    expect(shellStyles).toContain('@media (min-width: 1440px)')
    expect(shellStyles).toContain('@media (max-width: 1100px)')
    expect(shellStyles).toContain('@media (max-width: 800px)')
    expect(shellStyles).toContain('grid-template:')
    expect(shellStyles).toContain('min-width: 0')
    expect(shellStyles).toContain('backdrop-filter:')
    expect(libraryStyles).toContain('color-mix(')
    expect(libraryStyles).toContain('overflow-x: hidden')
    expect(libraryStyles).not.toMatch(/min-width:\s*1672px/)
    expect(libraryStyles).not.toMatch(/\.generic-resource-workspace[\s\S]*position:\s*absolute/)
    expect(shellStyles).toContain('.adaptive-workspace-shell.generic-resource-workspace')
    expect(shellStyles).toContain('.adaptive-workspace-shell.category-center-workspace__shell')
  })

  it('共享滚动与 fixed 遮罩坐标不被 D 主题玻璃层破坏', () => {
    const shellStyles = readFileSync(resolve(process.cwd(), 'src/styles/components/adaptive-workspace-shell.scss'), 'utf8')
    const libraryStyles = readFileSync(resolve(process.cwd(), 'src/styles/components/library-shell.scss'), 'utf8')
    const rootBlock = shellStyles.match(/\.adaptive-workspace-shell\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''

    expect(rootBlock).not.toContain('backdrop-filter:')
    expect(shellStyles).toMatch(/\.adaptive-workspace-shell__main\s*\{[\s\S]*?overflow: auto;/)
    expect(libraryStyles).toMatch(
      /\.generic-resource-workspace \.adaptive-workspace-shell__main\s*\{\s*overflow: hidden;\s*\}/,
    )
  })
})
