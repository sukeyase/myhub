import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse as parseSfc } from '@vue/compiler-sfc'
import { compile as compileSass } from 'sass'
import postcss, { type Root, type Rule } from 'postcss'
import MessageCenterView from '../pages/MessageCenterView.vue'
import MessageFilterBar from '../components/message-center/MessageFilterBar.vue'

const fixtures = vi.hoisted(() => {
  type FixtureMessage = {
    id: string
    type: 'success' | 'error' | 'warning' | 'info'
    title: string
    content: string
    timestamp: string
    read: boolean
  }

  const state: { messages: FixtureMessage[]; listeners: Set<() => void> } = {
    messages: [],
    listeners: new Set(),
  }

  return {
    state,
    getMessages: vi.fn((): FixtureMessage[] => [...state.messages]),
    subscribe: vi.fn((listener: () => void) => {
      state.listeners.add(listener)
      return () => state.listeners.delete(listener)
    }),
    removeMessage: vi.fn(),
    markAsRead: vi.fn(),
    clearAllMessages: vi.fn(),
    confirm: vi.fn(async () => true),
    notificationSuccess: vi.fn(),
    notificationError: vi.fn(),
    notificationInfo: vi.fn(),
    testNotifications: vi.fn(),
  }
})

vi.mock('../fun-ui/feedback/Notification/NotificationStore', () => ({
  default: {
    getMessages: fixtures.getMessages,
    subscribe: fixtures.subscribe,
    removeMessage: fixtures.removeMessage,
    markAsRead: fixtures.markAsRead,
    clearAllMessages: fixtures.clearAllMessages,
  },
}))

vi.mock('../utils/ConfirmService', () => ({ default: { confirm: fixtures.confirm } }))

vi.mock('../utils/NotificationService.ts', () => ({
  default: {
    success: fixtures.notificationSuccess,
    error: fixtures.notificationError,
    info: fixtures.notificationInfo,
    testNotifications: fixtures.testNotifications,
  },
}))

function compileScopedStyle(file: string, component: unknown): Root {
  const source = readFileSync(file, 'utf8')
  const parsed = parseSfc(source, { filename: file })
  if (parsed.errors.length > 0) throw new Error(parsed.errors.map(String).join('\n'))

  const style = parsed.descriptor.styles.find(candidate => candidate.scoped)
  if (!style) throw new Error(`${file} has no scoped style block`)

  const scopeId = Reflect.get(component as object, '__scopeId')
  if (typeof scopeId !== 'string') throw new Error(`${file} has no Vue scope id`)

  const compiled = compileStyle({
    filename: file,
    id: scopeId,
    source: style.content,
    scoped: style.scoped,
  })
  if (compiled.errors.length > 0) throw new Error(compiled.errors.map(String).join('\n'))
  return postcss.parse(compiled.code, { from: file })
}

const pageFile = resolve(process.cwd(), 'src', 'pages', 'MessageCenterView.vue')
const filterBarFile = resolve(process.cwd(), 'src', 'components', 'message-center', 'MessageFilterBar.vue')
const pageCss = compileScopedStyle(pageFile, MessageCenterView)
const filterBarCss = compileScopedStyle(filterBarFile, MessageFilterBar)
const surfaceMaterialFile = resolve(process.cwd(), 'src', 'styles', 'components', 'surface-material.scss')
const surfaceMaterialCss = postcss.parse(
  compileSass(surfaceMaterialFile, { style: 'expanded' }).css,
  { from: surfaceMaterialFile },
)
const pageScopeId = Reflect.get(MessageCenterView as unknown as object, '__scopeId') as string
const filterBarScopeId = Reflect.get(MessageFilterBar as unknown as object, '__scopeId') as string

type Mounted = { host: HTMLElement; wrapper: VueWrapper }
const mounted: Mounted[] = []
const themeAttributes = ['data-theme', 'data-color-scheme', 'data-surface-material'] as const
let previousThemeAttributes: Record<(typeof themeAttributes)[number], string | null>

function makeMessage(index: number) {
  return {
    id: `message-${index}`,
    type: (index % 2 === 0 ? 'success' : 'warning') as 'success' | 'warning',
    title: `通知标题 ${index}`,
    content: `通知正文 ${index}`,
    timestamp: '2026-10-22T14:20:00.000Z',
    read: index % 2 === 0,
  }
}

function setTheme(theme: string, scheme: 'light' | 'dark' = 'light', material = 'frosted') {
  document.documentElement.setAttribute('data-theme', theme)
  document.documentElement.setAttribute('data-color-scheme', scheme)
  document.documentElement.setAttribute('data-surface-material', material)
}

function mountComponent(component: typeof MessageCenterView | typeof MessageFilterBar, props = {}) {
  const host = document.createElement('div')
  document.body.append(host)
  const wrapper = mount(component, {
    attachTo: host,
    props,
    global: {
      stubs: {
        AppIcon: {
          props: ['name', 'size'],
          template: '<span :data-icon="name" :data-size="size" aria-hidden="true"></span>',
        },
      },
    },
  })
  mounted.push({ host, wrapper })
  return wrapper
}

function cssRules(root: Root): Rule[] {
  const result: Rule[] = []
  root.walkRules(rule => {
    result.push(rule)
  })
  return result
}

function selectorMatches(element: Element, selector: string): boolean {
  try {
    return element.matches(selector)
  } catch {
    return false
  }
}

function matchingRules(element: Element, root: Root): Rule[] {
  return cssRules(root).filter(rule => rule.selectors.some(selector => selectorMatches(element, selector)))
}

function declaration(rule: Rule, property: string): string | undefined {
  let value: string | undefined
  rule.walkDecls(property, decl => { value = decl.value.trim() })
  return value
}

function finalDeclaration(element: Element, root: Root, property: string): string | undefined {
  const values = matchingRules(element, root)
    .map(rule => declaration(rule, property))
    .filter((value): value is string => value !== undefined)
  return values[values.length - 1]
}

function hasMatchingDeclaration(element: Element, root: Root, property: string, value: string): boolean {
  return matchingRules(element, root).some(rule => declaration(rule, property) === value)
}

function stateRule(element: Element, root: Root, pseudo: ':focus-visible' | ':disabled' | '::before'): Rule | undefined {
  const matcher = new RegExp(pseudo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')
  return cssRules(root).find(rule => rule.selectors.some(selector => {
    if (!selector.includes(pseudo)) return false
    return selectorMatches(element, selector.replace(matcher, ''))
  }))
}

beforeEach(() => {
  previousThemeAttributes = Object.fromEntries(
    themeAttributes.map(attribute => [attribute, document.documentElement.getAttribute(attribute)]),
  ) as Record<(typeof themeAttributes)[number], string | null>
  setTheme('b', 'light')
  fixtures.state.messages = Array.from({ length: 21 }, (_, index) => makeMessage(index))
  fixtures.state.listeners.clear()
  vi.clearAllMocks()
})

afterEach(() => {
  for (const { wrapper, host } of mounted.splice(0)) {
    wrapper.unmount()
    host.remove()
  }
  fixtures.state.listeners.clear()
  for (const attribute of themeAttributes) {
    const previous = previousThemeAttributes[attribute]
    if (previous === null) document.documentElement.removeAttribute(attribute)
    else document.documentElement.setAttribute(attribute, previous)
  }
})

describe('B message reading module cohesion', () => {
  it('keeps the toolbar, real filter bar, list, and pagination inside one continuous module', async () => {
    const wrapper = mountComponent(MessageCenterView)
    await nextTick()

    const region = wrapper.get('section.message-center-view')
    const modules = region.findAll('[data-reading-surface="module"]')
    expect(modules).toHaveLength(1)

    const module = modules[0]!
    expect(module.element.parentElement).toBe(region.element)
    expect(module.element.hasAttribute(pageScopeId)).toBe(true)
    expect(module.element.classList.contains('message-reading-surface')).toBe(true)

    const children = Array.from(module.element.children) as HTMLElement[]
    expect(children).toHaveLength(4)

    const toolbar = children[0]!
    const filterBar = children[1]!
    const container = children[2]!
    const pagination = children[3]!
    expect(toolbar.matches('header.app-page-header.grm-desktop-message-toolbar')).toBe(true)
    expect(toolbar.classList.contains('app-page-header--scene-readable')).toBe(true)
    expect(toolbar.querySelector('.app-page-header__title')?.tagName).toBe('H1')
    expect(toolbar.querySelector('.app-page-header__desc')).not.toBeNull()
    expect(module.element.querySelectorAll('h1')).toHaveLength(1)
    expect(filterBar.matches('.filter-container')).toBe(true)
    expect(container.matches('.messages-container')).toBe(true)
    expect(pagination.matches('.pagination')).toBe(true)
    const list = container.querySelector('.message-list')!
    const bubble = container.querySelector('.message-item')!
    const text = container.querySelector('.message-text')!

    expect(filterBar.hasAttribute(pageScopeId)).toBe(true)
    expect(filterBar.hasAttribute(filterBarScopeId)).toBe(true)
    expect(finalDeclaration(module.element, pageCss, 'display')).toBe('flex')
    expect(finalDeclaration(module.element, pageCss, 'padding')).toBe('var(--spacing-lg)')
    expect(finalDeclaration(module.element, pageCss, 'border-radius')).toBe('var(--radius-xl)')
    expect(hasMatchingDeclaration(module.element, surfaceMaterialCss, 'background', 'var(--bg-card)')).toBe(true)
    expect(hasMatchingDeclaration(module.element, surfaceMaterialCss, 'background', 'color-mix(in srgb, var(--bg-card) 86%, transparent)')).toBe(true)
    expect(finalDeclaration(module.element, pageCss, 'background')).toBeUndefined()

    expect(finalDeclaration(toolbar, pageCss, 'background')).toBe('transparent')
    expect(finalDeclaration(toolbar, pageCss, 'box-shadow')).toBe('none')
    expect(finalDeclaration(filterBar, filterBarCss, 'background')).toBe('transparent')
    expect(finalDeclaration(filterBar, filterBarCss, 'padding')).toBe('0')
    expect(finalDeclaration(container, pageCss, 'background')).toBe('transparent')
    expect(finalDeclaration(container, pageCss, 'border')).toBe('0')
    expect(finalDeclaration(list, pageCss, 'overflow-y')).toBe('auto')
    expect(finalDeclaration(bubble, pageCss, 'background')).toBe('var(--color-primary-soft)')
    expect(finalDeclaration(text, pageCss, 'color')).toBe('var(--text-primary)')
    expect(finalDeclaration(pagination, pageCss, 'background')).toBe('transparent')
    expect(finalDeclaration(pagination, pageCss, 'border-top')).toBe('1px solid var(--border-color)')
  })

  it('matches the same module rules in B light and dark, and keeps them off other themes', async () => {
    const wrapper = mountComponent(MessageCenterView)
    await nextTick()
    const module = wrapper.get('.message-reading-surface').element
    const filterBar = wrapper.get('.filter-container').element
    const text = wrapper.get('.message-text').element
    const pageBSelectors = cssRules(pageCss).flatMap(rule => rule.selectors)
      .filter(selector => /\[data-theme=["']?b["']?\]/.test(selector))
    const filterBarBSelectors = cssRules(filterBarCss).flatMap(rule => rule.selectors)
      .filter(selector => /\[data-theme=["']?b["']?\]/.test(selector))

    expect(pageBSelectors.length).toBeGreaterThan(0)
    expect(pageBSelectors.every(selector => selector.includes('.message-center-view > .message-reading-surface[data-reading-surface="module"]'))).toBe(true)
    expect(filterBarBSelectors.length).toBeGreaterThan(0)
    expect(filterBarBSelectors.every(selector => selector.includes('.message-center-view > .message-reading-surface[data-reading-surface="module"] .filter-container'))).toBe(true)

    for (const [scheme, frostedOpacity] of [['light', '86%'], ['dark', '94%']] as const) {
      setTheme('b', scheme)
      expect(finalDeclaration(module, pageCss, 'display')).toBe('flex')
      expect(finalDeclaration(filterBar, filterBarCss, 'background')).toBe('transparent')
      expect(finalDeclaration(text, pageCss, 'color')).toBe('var(--text-primary)')
      const matchedSurfaceRules = matchingRules(module, surfaceMaterialCss)
      const expectedFrostedBackground = `color-mix(in srgb, var(--bg-card) ${frostedOpacity}, transparent)`
      const frostedRule = cssRules(surfaceMaterialCss).find(rule =>
        declaration(rule, 'background') === expectedFrostedBackground
        && rule.selectors.some(selector => selector.includes(`[data-color-scheme=${scheme}]`)),
      )
      expect(frostedRule).toBeDefined()
      if (scheme === 'light') expect(matchedSurfaceRules).toContain(frostedRule)
    }

    for (const theme of ['a', 'd', 'custom']) {
      setTheme(theme, 'light')
      expect(document.documentElement.getAttribute('data-theme')).toBe(theme)
      expect(document.documentElement.matches('[data-theme="b"]')).toBe(false)
      expect(document.querySelectorAll('[data-theme]')).toHaveLength(1)
      expect(module.parentElement).toBe(wrapper.get('section.message-center-view').element)
      expect(module.hasAttribute(pageScopeId)).toBe(true)
      expect(filterBar.parentElement).toBe(module)
      expect(filterBar.hasAttribute(filterBarScopeId)).toBe(true)
    }
  })

  it('keeps the filter bar unchanged when it has no message-module ancestor', async () => {
    const wrapper = mountComponent(MessageFilterBar, {
      tabs: [{ type: 'all', label: '全部', icon: 'clipboard', count: 21 }],
      activeTab: 'all',
      searchQuery: '',
    })
    await nextTick()

    const filterBar = wrapper.get('.filter-container').element
    expect(filterBar.hasAttribute(filterBarScopeId)).toBe(true)
    expect(filterBar.closest('.message-reading-surface')).toBeNull()
    expect(finalDeclaration(filterBar, filterBarCss, 'background')).toBe('var(--bg-secondary)')
    expect(finalDeclaration(filterBar, filterBarCss, 'border')).toBe('1px solid var(--border-color)')
    expect(finalDeclaration(filterBar, filterBarCss, 'padding')).toBe('var(--spacing-md)')
  })

  it('retains keyboard focus, disabled controls, and the semantic message tail and status', async () => {
    const wrapper = mountComponent(MessageCenterView)
    await nextTick()

    const toolbarButton = wrapper.get('.grm-desktop-message-toolbar__button')
    const tabButton = wrapper.get('.filter-tabs .tab-btn')
    const pageButton = wrapper.get('.pagination .page-btn:disabled')
    const bubble = wrapper.get('.message-item').element
    const statusIcon = wrapper.get('.message-status-icon').element
    const statusLabel = wrapper.get('.message-status-label').element

    const toolbarFocus = stateRule(toolbarButton.element, pageCss, ':focus-visible')
    const tabFocus = stateRule(tabButton.element, filterBarCss, ':focus-visible')
    const disabledToolbar = stateRule(toolbarButton.element, pageCss, ':disabled')
    const disabledPage = stateRule(pageButton.element, pageCss, ':disabled')
    const bubbleTail = stateRule(bubble, pageCss, '::before')

    expect(declaration(toolbarFocus!, 'outline')).toBe('2px solid var(--color-primary)')
    expect(declaration(tabFocus!, 'outline')).toBe('2px solid var(--accent-color)')
    expect(declaration(disabledToolbar!, 'opacity')).toBe('0.56')
    expect(declaration(disabledToolbar!, 'cursor')).toBe('not-allowed')
    expect(declaration(disabledPage!, 'opacity')).toBe('0.5')
    expect(declaration(disabledPage!, 'cursor')).toBe('not-allowed')
    expect(declaration(bubbleTail!, 'background')).toBe('inherit')
    expect(declaration(bubbleTail!, 'border-left')).toBe('1px solid var(--border-color)')
    expect(declaration(bubbleTail!, 'border-bottom')).toBe('1px solid var(--border-color)')
    expect(statusIcon.parentElement).toBe(statusLabel.parentElement)
    expect(statusIcon.querySelector('[data-size="14"]')).not.toBeNull()
    expect(statusLabel.textContent).toBeTruthy()
    expect(readFileSync(pageFile, 'utf8')).not.toContain('#5c5f54')
  })
})
