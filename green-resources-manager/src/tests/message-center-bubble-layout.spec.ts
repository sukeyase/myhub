import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import i18n from '../locales'
import confirmService from '../utils/ConfirmService'
import notificationService from '../utils/NotificationService.ts'
import AppSearchField from '../components/common/AppSearchField.vue'
import MessageFilterBar from '../components/message-center/MessageFilterBar.vue'
import MessageCenterView from '../pages/MessageCenterView.vue'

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

  const notify = () => {
    for (const listener of Array.from(state.listeners)) listener()
  }

  return {
    state,
    getMessages: vi.fn((): FixtureMessage[] => [...state.messages]),
    subscribe: vi.fn((listener: () => void) => {
      state.listeners.add(listener)
      return () => state.listeners.delete(listener)
    }),
    removeMessage: vi.fn((id: string) => {
      state.messages = state.messages.filter((message) => message.id !== id)
      notify()
    }),
    markAsRead: vi.fn((id: string) => {
      state.messages = state.messages.map((message) =>
        message.id === id ? { ...message, read: true } : message,
      )
      notify()
    }),
    clearAllMessages: vi.fn(() => {
      state.messages = []
      notify()
    }),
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

vi.mock('../utils/ConfirmService', () => ({
  default: { confirm: fixtures.confirm },
}))

vi.mock('../utils/NotificationService.ts', () => ({
  default: {
    success: fixtures.notificationSuccess,
    error: fixtures.notificationError,
    info: fixtures.notificationInfo,
    testNotifications: fixtures.testNotifications,
  },
}))

type MessageType = 'success' | 'error' | 'warning' | 'info'
type Message = {
  id: string
  type: MessageType
  title: string
  content: string
  timestamp: string
  read: boolean
}

const pageFile = resolve(process.cwd(), 'src', 'pages', 'MessageCenterView.vue')
const pageSource = readFileSync(pageFile, 'utf8')
const builtInThemeSource = readFileSync(resolve(process.cwd(), 'src', 'styles', 'themes', 'abd.css'), 'utf8')
const baseTokenSource = readFileSync(resolve(process.cwd(), 'src', 'styles', 'base', 'tokens.css'), 'utf8')
const surfaceMaterialSource = readFileSync(resolve(process.cwd(), 'src', 'styles', 'components', 'surface-material.scss'), 'utf8')
const parsedPage = parse(pageSource, { filename: pageFile })
if (parsedPage.errors.length > 0) {
  throw new Error(parsedPage.errors.map(String).join('\n'))
}
const pageStyle = parsedPage.descriptor.styles[0]
if (!pageStyle) throw new Error('MessageCenterView.vue has no style block')
const pageScopeId = Reflect.get(MessageCenterView as unknown as object, '__scopeId')
if (typeof pageScopeId !== 'string') throw new Error('MessageCenterView.vue has no Vue scope id')
const compiledPageStyle = compileStyle({
  filename: pageFile,
  id: pageScopeId,
  source: pageStyle.content,
  scoped: pageStyle.scoped,
})
if (compiledPageStyle.errors.length > 0) {
  throw new Error(compiledPageStyle.errors.map(String).join('\n'))
}

const filterBarFile = resolve(process.cwd(), 'src', 'components', 'message-center', 'MessageFilterBar.vue')
const filterBarSource = readFileSync(filterBarFile, 'utf8')
const parsedFilterBar = parse(filterBarSource, { filename: filterBarFile })
if (parsedFilterBar.errors.length > 0) {
  throw new Error(parsedFilterBar.errors.map(String).join('\n'))
}
const filterBarStyle = parsedFilterBar.descriptor.styles[0]
if (!filterBarStyle) throw new Error('MessageFilterBar.vue has no style block')
const filterBarScopeId = Reflect.get(MessageFilterBar as unknown as object, '__scopeId')
if (typeof filterBarScopeId !== 'string') throw new Error('MessageFilterBar.vue has no Vue scope id')
const compiledFilterBarStyle = compileStyle({
  filename: filterBarFile,
  id: filterBarScopeId,
  source: filterBarStyle.content,
  scoped: filterBarStyle.scoped,
})
if (compiledFilterBarStyle.errors.length > 0) {
  throw new Error(compiledFilterBarStyle.errors.map(String).join('\n'))
}

const searchFieldFile = resolve(process.cwd(), 'src', 'components', 'common', 'AppSearchField.vue')
const searchFieldSource = readFileSync(searchFieldFile, 'utf8')
const parsedSearchField = parse(searchFieldSource, { filename: searchFieldFile })
if (parsedSearchField.errors.length > 0) {
  throw new Error(parsedSearchField.errors.map(String).join('\n'))
}
const searchFieldStyle = parsedSearchField.descriptor.styles.find(style => style.scoped)
if (!searchFieldStyle) throw new Error('AppSearchField.vue has no scoped style block')
if (searchFieldStyle.lang !== 'scss') throw new Error('AppSearchField.vue scoped style block is expected to use SCSS')
const searchFieldScopeId = Reflect.get(AppSearchField as unknown as object, '__scopeId')
if (typeof searchFieldScopeId !== 'string') throw new Error('AppSearchField.vue has no Vue scope id')
const compiledSearchFieldStyle = compileStyle({
  filename: searchFieldFile,
  id: searchFieldScopeId,
  source: searchFieldStyle.content,
  scoped: searchFieldStyle.scoped,
  preprocessLang: 'scss',
})
if (compiledSearchFieldStyle.errors.length > 0) {
  throw new Error(compiledSearchFieldStyle.errors.map(String).join('\n'))
}

const wrappers: VueWrapper[] = []
let injectedStyle: HTMLStyleElement | null = null
let clipboardDescriptor: PropertyDescriptor | undefined
let previousLocale: typeof i18n.global.locale.value | undefined

function makeMessage(
  id: string,
  type: MessageType,
  title: string,
  content: string,
  timestamp = '2026-09-21T14:20:00.000Z',
): Message {
  return { id, type, title, content, timestamp, read: false }
}

function seedThreeMessages(): Message[] {
  return [
    makeMessage('short', 'success', '索引整理完成', '更新了 18 条搜索索引。', '2026-09-21T13:06:00.000Z'),
    makeMessage('medium', 'warning', '2 项资源暂不可用', '连接对应的存储位置后，可以从资源库继续查看这些记录。', '2026-09-21T13:58:00.000Z'),
    makeMessage('long', 'info', '本地资源已添加', '已记录 6 项资源，原有文件位置保持不变。'.repeat(3), '2026-09-21T14:20:00.000Z'),
  ]
}

function mountPage(): VueWrapper {
  const wrapper = mount(MessageCenterView, {
    global: {
      stubs: {
        AppIcon: {
          props: ['name', 'size'],
          template: '<span class="test-icon" :data-icon="name" :data-size="size" aria-hidden="true"></span>',
        },
      },
    },
  })
  wrappers.push(wrapper)
  return wrapper
}

function mountThemedPage(theme: 'a' | 'b' | 'd', scheme: 'light' | 'dark' = 'light'): VueWrapper {
  const wrapper = mountPage()
  const themeHost = wrapper.element.parentElement
  if (!themeHost) throw new Error('MessageCenterView mount has no theme host')
  themeHost.setAttribute('data-theme', theme)
  themeHost.setAttribute('data-color-scheme', scheme)
  return wrapper
}

function unmountPage(wrapper: VueWrapper): void {
  wrapper.unmount()
  const wrapperIndex = wrappers.indexOf(wrapper)
  if (wrapperIndex !== -1) wrappers.splice(wrapperIndex, 1)
}

function styleRulesFor(element: Element): CSSStyleRule[] {
  const rules = injectedStyle?.sheet?.cssRules
  if (!rules) return []

  return Array.from(rules).filter((rule): rule is CSSStyleRule => {
    if (rule.type !== 1) return false
    const styleRule = rule as CSSStyleRule
    return styleRule.selectorText.split(',').some((selector) => {
      try {
        return element.matches(selector.trim())
      } catch {
        return false
      }
    })
  })
}

function hasDeclaration(element: Element, property: string, value: string): boolean {
  return styleRulesFor(element).some((rule) => rule.style.getPropertyValue(property).trim() === value)
}

function responsiveStyleRulesFor(element: Element, maxWidth: number): CSSStyleRule[] {
  const mediaRule = Array.from(injectedStyle?.sheet?.cssRules ?? []).find((rule) => {
    return rule.type === 4
      && (rule as CSSMediaRule).conditionText.replace(/\s/g, '') === `(max-width:${maxWidth}px)`
  }) as CSSMediaRule | undefined
  if (!mediaRule) return []

  return Array.from(mediaRule.cssRules).filter((rule): rule is CSSStyleRule => {
    if (rule.type !== 1) return false
    return (rule as CSSStyleRule).selectorText.split(',').some((selector) => {
      try {
        return element.matches(selector.trim())
      } catch {
        return false
      }
    })
  })
}

function hasResponsiveDeclaration(element: Element, maxWidth: number, property: string, value: string): boolean {
  return responsiveStyleRulesFor(element, maxWidth)
    .some((rule) => rule.style.getPropertyValue(property).trim() === value)
}

function finalColorRuleFor(element: Element): CSSStyleRule | undefined {
  const colorRules = styleRulesFor(element).filter((rule) => rule.style.getPropertyValue('color').trim())
  return colorRules[colorRules.length - 1]
}

function inheritedColorRuleFor(element: Element): CSSStyleRule | undefined {
  let current: Element | null = element
  while (current) {
    const colorRule = finalColorRuleFor(current)
    if (colorRule) return colorRule
    current = current.parentElement
  }
  return undefined
}

function themeToken(theme: 'a' | 'b' | 'd', token: 'text-primary' | 'text-secondary' | 'bg-page' | 'bg-card'): string {
  const blockPattern = new RegExp(`\\[data-theme="${theme}"\\]\\s*\\{([^}]*)\\}`, 'g')
  const block = Array.from(builtInThemeSource.matchAll(blockPattern), (match) => match[1])
    .find((candidate) => candidate.includes(`--${token}:`))
  if (!block) throw new Error(`Missing built-in theme block: ${theme}`)
  const value = block.match(new RegExp(`--${token}:\\s*(#[0-9a-fA-F]{6})\\s*;`))?.[1]
  if (!value) throw new Error(`Missing ${token} for built-in theme ${theme}`)
  return value
}

function dThemeToken(
  scheme: 'light' | 'dark',
  token: 'text-primary' | 'bg-page' | 'bg-card' | 'bg-popover',
): string {
  const tokens = new Map<string, string>()
  const rulePattern = /([^{}]+)\{([^{}]*)\}/g
  for (const match of builtInThemeSource.matchAll(rulePattern)) {
    const selector = match[1].trim()
    if (!selector.includes('[data-theme="d"]')) continue

    const isDarkOnly = selector.includes('[data-color-scheme="dark"]')
    const isLightOnly = selector.includes('[data-color-scheme="light"]')
    if ((isDarkOnly && scheme !== 'dark') || (isLightOnly && scheme !== 'light')) continue

    for (const declaration of match[2].matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
      tokens.set(declaration[1], declaration[2].trim())
    }
  }

  // The shared A/B/D rule, D palette, and applicable scheme overrides are
  // merged in source order so the last D declaration supplies the token.
  const value = tokens.get(token)
  if (!value) throw new Error(`Missing D ${scheme} ${token} token`)
  if (!/^#[0-9a-fA-F]{6}$/.test(value)) throw new Error(`Expected a D ${scheme} hex token for ${token}: ${value}`)
  return value
}

function dMessageSurfaceOpacity(surfaceToken: 'bg-primary' | 'bg-secondary', colorToken: 'bg-page' | 'bg-card'): number {
  const percentage = builtInThemeSource.match(
    new RegExp(`--${surfaceToken}:\\s*color-mix\\(in srgb,\\s*var\\(--${colorToken}\\)\\s*(\\d+)%\\s*,\\s*transparent\\)`),
  )?.[1]
  if (!percentage) throw new Error(`Missing D ${surfaceToken} surface opacity for ${colorToken}`)
  return Number(percentage) / 100
}

function bThemeToken(
  scheme: 'light' | 'dark',
  token: 'text-primary' | 'text-secondary' | 'bg-card' | 'bg-popover' | 'color-primary-soft',
): string {
  const baseBlock = builtInThemeSource.match(/\[data-theme="b"\]\s*\{([^}]*)\}/)?.[1]
  const schemeBlock = scheme === 'dark'
    ? builtInThemeSource.match(/\[data-theme="b"\]\[data-color-scheme="dark"\]\s*\{([^}]*)\}/)?.[1]
    : builtInThemeSource.match(/:root\[data-theme="b"\]\[data-color-scheme="light"\]\s*\{([^}]*)\}/)?.[1]
  if (!baseBlock) throw new Error('Missing base B theme block')

  const tokenValue = (block: string | undefined) =>
    block?.match(new RegExp(`--${token}:\\s*([^;]+);`))?.[1]?.trim()
  const value = tokenValue(schemeBlock) ?? tokenValue(baseBlock)
  if (!value) throw new Error(`Missing B ${scheme} ${token} token`)
  return value
}

function bFrostedSurfaceOpacity(scheme: 'light' | 'dark'): number {
  const selector = `:root[data-surface-material="frosted"][data-theme="b"][data-color-scheme="${scheme}"]`
  const selectorStart = surfaceMaterialSource.indexOf(selector)
  if (selectorStart < 0) throw new Error(`Missing B ${scheme} frosted module rule`)
  const ruleBlock = surfaceMaterialSource.slice(selectorStart).match(/^[^{]*\{([^}]*)\}/)?.[1]
  const percentage = ruleBlock?.match(/background:\s*color-mix\(in srgb,\s*var\(--bg-card\)\s*(\d+)%\s*,\s*transparent\)/)?.[1]
  if (!percentage) throw new Error(`Missing B ${scheme} frosted card opacity`)
  return Number(percentage) / 100
}

type SrgbChannels = [number, number, number]

function hexToSrgbChannels(color: string): SrgbChannels {
  const channels = color.slice(1).match(/.{2}/g)
  if (!color.startsWith('#') || !channels || channels.length !== 3) {
    throw new Error(`Expected an RGB hex color: ${color}`)
  }
  return channels.map(channel => Number.parseInt(channel, 16) / 255) as SrgbChannels
}

function rgbaTokenToSrgb(color: string): { channels: SrgbChannels; alpha: number } {
  const match = color.match(/^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/i)
  if (!match) throw new Error(`Expected an rgba color token: ${color}`)
  return {
    channels: [Number(match[1]) / 255, Number(match[2]) / 255, Number(match[3]) / 255],
    alpha: Number(match[4]),
  }
}

function blendSrgb(foreground: SrgbChannels, background: SrgbChannels, opacity: number): SrgbChannels {
  return foreground.map((channel, index) => channel * opacity + background[index] * (1 - opacity)) as SrgbChannels
}

function relativeLuminanceSrgb(channels: SrgbChannels): number {
  const linear = channels.map(value =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  )
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

function contrastRatioSrgb(foreground: SrgbChannels, background: SrgbChannels): number {
  const foregroundLuminance = relativeLuminanceSrgb(foreground)
  const backgroundLuminance = relativeLuminanceSrgb(background)
  return (Math.max(foregroundLuminance, backgroundLuminance) + 0.05)
    / (Math.min(foregroundLuminance, backgroundLuminance) + 0.05)
}

function relativeLuminance(color: string): number {
  const channels = color.slice(1).match(/.{2}/g)
  if (!channels || channels.length !== 3) throw new Error(`Expected an RGB hex color: ${color}`)
  const linear = channels.map((channel) => {
    const value = Number.parseInt(channel, 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

function contrastRatio(foreground: string, background: string): number {
  const foregroundLuminance = relativeLuminance(foreground)
  const backgroundLuminance = relativeLuminance(background)
  return (Math.max(foregroundLuminance, backgroundLuminance) + 0.05)
    / (Math.min(foregroundLuminance, backgroundLuminance) + 0.05)
}

function buttonWithText(wrapper: VueWrapper, text: string) {
  const button = wrapper
    .findAll('.grm-desktop-message-toolbar__actions button')
    .find((candidate) => candidate.text().includes(text))
  if (!button) throw new Error('Could not find toolbar button: ' + text)
  return button
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

beforeEach(() => {
  previousLocale = i18n.global.locale.value
  i18n.global.locale.value = 'zh-CN'
  injectedStyle = document.createElement('style')
  injectedStyle.textContent = `${compiledPageStyle.code}\n${compiledFilterBarStyle.code}\n${compiledSearchFieldStyle.code}`
  document.head.append(injectedStyle)

  fixtures.state.messages = seedThreeMessages()
  fixtures.state.listeners.clear()
  fixtures.getMessages.mockClear()
  fixtures.subscribe.mockClear()
  fixtures.removeMessage.mockClear()
  fixtures.markAsRead.mockClear()
  fixtures.clearAllMessages.mockClear()
  fixtures.confirm.mockReset().mockResolvedValue(true)
  fixtures.notificationSuccess.mockClear()
  fixtures.notificationError.mockClear()
  fixtures.notificationInfo.mockClear()
  fixtures.testNotifications.mockClear()
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  fixtures.state.listeners.clear()
  if (previousLocale !== undefined) i18n.global.locale.value = previousLocale
  previousLocale = undefined
  injectedStyle?.remove()
  injectedStyle = null
  if (clipboardDescriptor) {
    Object.defineProperty(navigator, 'clipboard', clipboardDescriptor)
    clipboardDescriptor = undefined
  } else {
    Reflect.deleteProperty(navigator, 'clipboard')
  }
})

describe('MessageCenterView single-sided bubble layout', () => {
  it('keeps one visible shared page heading, a named region, and responsive toolbar actions', async () => {
    const wrapper = mountPage()
    await nextTick()

    const region = wrapper.find('section.message-center-view')
    expect(region.exists()).toBe(true)
    expect(region.attributes('role')).toBe('region')

    const toolbar = region.get('.app-page-header.grm-desktop-message-toolbar')
    expect(toolbar.element.tagName).toBe('HEADER')
    expect(toolbar.classes()).toContain('app-page-header--scene-readable')
    const heading = toolbar.get('.app-page-header__title')
    expect(heading.element.tagName).toBe('H1')
    expect(heading.text()).toBe('信息中心')
    expect(region.attributes('aria-label')).toBe(heading.text())
    expect(region.attributes('aria-labelledby')).toBeUndefined()
    expect(region.findAll('#message-center-heading')).toHaveLength(0)
    expect(region.findAll('h1')).toHaveLength(1)

    const toolbarHeadings = toolbar.findAll('h1, h2, h3')
    expect(toolbarHeadings).toHaveLength(1)
    expect(toolbarHeadings[0]?.element.tagName).toBe('H1')

    const actionGroup = toolbar.get('.grm-desktop-message-toolbar__actions')
    expect(actionGroup.attributes('role')).toBe('group')
    expect(actionGroup.attributes('aria-label')).toBe('信息中心操作')
    const actions = actionGroup.findAll('button')
    expect(actions.map((button) => button.get('.grm-desktop-message-toolbar__label').text().trim())).toEqual([
      '测试通知',
      '清空所有',
      '刷新',
    ])
    const actionLabels = actions.map((button) => button.get('.grm-desktop-message-toolbar__label'))
    expect(actions.every((button) => button.attributes('type') === 'button')).toBe(true)
    expect(actions.every((button) => button.classes().includes('grm-desktop-message-toolbar__button'))).toBe(true)
    expect(actions.every((button) => hasDeclaration(button.element, 'min-height', '44px'))).toBe(true)
    expect(actions.every((button) => hasDeclaration(button.element, 'white-space', 'normal'))).toBe(true)
    expect(actionLabels.every((label) => hasDeclaration(label.element, 'overflow-wrap', 'anywhere'))).toBe(true)
    expect(hasDeclaration(toolbar.element, 'background', 'var(--bg-card)')).toBe(true)
    expect(hasDeclaration(toolbar.element, 'box-shadow', 'var(--shadow-xs)')).toBe(true)
    expect(hasDeclaration(toolbar.element, 'flex', '0 0 auto')).toBe(true)
    expect(hasDeclaration(toolbar.element, 'margin-block', '0')).toBe(true)
    expect(hasDeclaration(actionGroup.element, 'flex-wrap', 'wrap')).toBe(true)
    expect(hasResponsiveDeclaration(actionGroup.element, 768, 'width', '100%')).toBe(true)
    expect(hasResponsiveDeclaration(actionGroup.element, 768, 'justify-content', 'flex-start')).toBe(true)
    expect(hasResponsiveDeclaration(toolbar.get('.app-page-header__actions').element, 768, 'width', '100%')).toBe(true)
    expect(actions.every((button) => hasResponsiveDeclaration(button.element, 768, 'flex', '1 1 9rem'))).toBe(true)

    const primaryAction = actions[2].element
    expect(hasDeclaration(primaryAction, 'background', 'var(--color-primary-soft)')).toBe(true)
    expect(hasDeclaration(primaryAction, 'border-color', 'var(--color-primary)')).toBe(true)
    const focusRule = Array.from(injectedStyle!.sheet!.cssRules).find((rule) => {
      if (rule.type !== 1) return false
      const styleRule = rule as CSSStyleRule
      return styleRule.selectorText.split(',').some((selector) => {
        const buttonClassIndex = selector.indexOf('.grm-desktop-message-toolbar__button')
        const focusVisibleIndex = selector.indexOf(':focus-visible')
        return buttonClassIndex >= 0 && focusVisibleIndex > buttonClassIndex
      })
    }) as CSSStyleRule | undefined
    expect(focusRule).toBeDefined()

    // happy-dom rewrites the variable-bearing outline shorthand in its CSSOM getter.
    const compiledFocusRule = compiledPageStyle.code.match(
      /\.grm-desktop-message-toolbar__button(?:\[[^\]]+\])+:focus-visible\s*\{([^{}]*)\}/,
    )
    expect(compiledFocusRule).not.toBeNull()
    const focusDeclarations = compiledFocusRule?.[1] ?? ''
    const outline = focusDeclarations.match(/(?:^|;)\s*outline\s*:\s*([^;]+)\s*(?:;|$)/)?.[1]?.trim()
    const outlineOffset = focusDeclarations.match(/(?:^|;)\s*outline-offset\s*:\s*([^;]+)\s*(?:;|$)/)?.[1]?.trim()
    expect(outline).toBe('2px solid var(--color-primary)')
    expect(outlineOffset).toBe('2px')
  })

  it('uses a local time color that clears the text contrast threshold for A, B, and D tokens', async () => {
    const wrapper = mountPage()
    await nextTick()

    const times = wrapper.findAll('time.message-time')
    expect(times).toHaveLength(3)
    for (const time of times) {
      const colorRule = styleRulesFor(time.element).find((rule) => rule.style.getPropertyValue('color'))
      expect(colorRule?.style.getPropertyValue('color').trim()).toBe('var(--text-primary)')
    }

    for (const theme of ['a', 'b', 'd'] as const) {
      const foreground = themeToken(theme, 'text-primary')
      expect(contrastRatio(foreground, themeToken(theme, 'bg-page'))).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(foreground, themeToken(theme, 'bg-card'))).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('uses the current B module primary text token with 4.5:1 contrast in light and dark', async () => {
    expect(bThemeToken('light', 'text-primary')).toBe('#3d4039')
    expect(bThemeToken('light', 'text-secondary')).toBe('#51594b')
    expect(bThemeToken('light', 'bg-card')).toBe('#f4eee3')
    expect(bThemeToken('light', 'bg-popover')).toBe('#f6f0e5')
    expect(bThemeToken('dark', 'text-primary')).toBe('#eef0e6')
    expect(bThemeToken('dark', 'text-secondary')).toBe('#c4ccba')
    expect(bThemeToken('dark', 'bg-card')).toBe('#30372c')
    expect(bThemeToken('dark', 'bg-popover')).toBe('#3d4537')
    expect(baseTokenSource).toMatch(/--bg-tertiary:\s*var\(--bg-popover\);/)

    for (const scheme of ['light', 'dark'] as const) {
      const wrapper = mountThemedPage('b', scheme)
      await nextTick()

      const module = wrapper.get('.message-reading-surface').element
      const body = wrapper.get('.message-text').element
      const bubble = wrapper.get('.message-item').element
      const status = wrapper.get('.message-status').element
      const statusLabel = wrapper.get('.message-status-label').element
      const bodyRule = finalColorRuleFor(body)
      const statusRule = finalColorRuleFor(statusLabel)

      expect(module.getAttribute('data-reading-surface')).toBe('module')
      expect(bodyRule?.selectorText).toContain('[data-theme="b"]')
      expect(bodyRule?.selectorText).toContain(`[data-color-scheme="${scheme}"]`)
      expect(bodyRule?.selectorText).toContain('[data-reading-surface="module"]')
      expect(statusRule?.selectorText).toContain('[data-theme="b"]')
      expect(statusRule?.selectorText).toContain(`[data-color-scheme="${scheme}"]`)
      expect(statusRule?.selectorText).toContain('[data-reading-surface="module"]')

      const bodyColor = bodyRule?.style.getPropertyValue('color').trim() ?? ''
      const statusColor = statusRule?.style.getPropertyValue('color').trim() ?? ''
      expect(bodyColor).toBe('var(--text-primary)')
      expect(statusColor).toBe('var(--text-primary)')

      const bubbleBackgroundRules = styleRulesFor(bubble)
        .filter(rule => rule.style.getPropertyValue('background').trim())
      const bubbleBackgroundRule = bubbleBackgroundRules[bubbleBackgroundRules.length - 1]
      expect(bubbleBackgroundRule?.style.getPropertyValue('background').trim()).toBe('var(--color-primary-soft)')

      const statusBackgroundRule = styleRulesFor(status)
        .find(rule => rule.style.getPropertyValue('background').trim())
      expect(statusBackgroundRule?.style.getPropertyValue('background').trim()).toBe('var(--bg-tertiary)')

      // Offline source model: composite the bubble over both the solid module
      // fallback and the actual frosted 86/94% surface at its adverse backdrop.
      const foreground = hexToSrgbChannels(bThemeToken(scheme, 'text-primary'))
      const card = hexToSrgbChannels(bThemeToken(scheme, 'bg-card'))
      const bubbleToken = rgbaTokenToSrgb(bThemeToken(scheme, 'color-primary-soft'))
      const frostedOpacity = bFrostedSurfaceOpacity(scheme)
      const adverseBackdrop = hexToSrgbChannels(scheme === 'light' ? '#000000' : '#ffffff')
      const moduleSurfaces = [
        { name: 'solid fallback', color: card },
        {
          name: `frosted ${Math.round(frostedOpacity * 100)}% adverse backdrop`,
          color: blendSrgb(card, adverseBackdrop, frostedOpacity),
        },
      ]
      for (const moduleSurface of moduleSurfaces) {
        const bubbleBackground = blendSrgb(bubbleToken.channels, moduleSurface.color, bubbleToken.alpha)
        expect(
          contrastRatioSrgb(foreground, bubbleBackground),
          `${scheme} ${moduleSurface.name} bubble contrast`,
        ).toBeGreaterThanOrEqual(4.5)
      }

      const statusBackground = hexToSrgbChannels(bThemeToken(scheme, 'bg-popover'))
      expect(contrastRatioSrgb(foreground, statusBackground), `${scheme} status pill contrast`)
        .toBeGreaterThanOrEqual(4.5)

      unmountPage(wrapper)
    }
  })

  it.each([
    ['bubble body', '.message-text', '#f0f7ff'],
    ['status label', '.message-status-label', '#e7effb'],
  ] as const)('clears the D/800 r39 %s background at 5:1', async (_surface, selector, background) => {
    const wrapper = mountThemedPage('d', 'light')
    await nextTick()

    const text = wrapper.get(selector).element
    const colorRule = inheritedColorRuleFor(text)
    expect(colorRule).toBeDefined()
    if (!colorRule) return

    const declaredColor = colorRule.style.getPropertyValue('color').trim()
    expect(declaredColor).toBe('var(--text-primary)')
    const foreground = dThemeToken('light', 'text-primary')
    const ratio = contrastRatio(foreground, background)
    expect(ratio).toBeGreaterThanOrEqual(5)
    expect(colorRule.selectorText).toContain('[data-theme="d"]')
    expect(colorRule.selectorText).toContain('.message-center-view')
  })

  it('uses D primary text over the current light and dark message surfaces at 5:1', async () => {
    expect(baseTokenSource).toMatch(/--bg-tertiary:\s*var\(--bg-popover\);/)

    const hoverRule = Array.from(injectedStyle?.sheet?.cssRules ?? []).find((rule) => {
      const selector = rule.type === 1 ? (rule as CSSStyleRule).selectorText : ''
      return selector.includes('.message-item') && selector.includes(':hover')
    }) as CSSStyleRule | undefined
    expect(hoverRule?.style.getPropertyValue('background').trim()).toBe('var(--bg-tertiary)')

    for (const scheme of ['light', 'dark'] as const) {
      const wrapper = mountThemedPage('d', scheme)
      await nextTick()

      const body = wrapper.get('.message-text').element
      const bubble = wrapper.get('.message-item').element
      const messagesContainer = wrapper.get('.messages-container').element
      const status = wrapper.get('.message-status').element
      const statusLabel = wrapper.get('.message-status-label').element
      const bodyRule = finalColorRuleFor(body)
      const statusRule = finalColorRuleFor(statusLabel)
      expect(bodyRule?.selectorText).toContain('[data-theme="d"]')
      expect(bodyRule?.selectorText).toContain('.message-center-view')
      expect(statusRule?.selectorText).toContain('[data-theme="d"]')
      expect(statusRule?.selectorText).toContain('.message-center-view')
      expect(bodyRule?.style.getPropertyValue('color').trim()).toBe('var(--text-primary)')
      expect(statusRule?.style.getPropertyValue('color').trim()).toBe('var(--text-primary)')

      const bubbleBackgroundRule = styleRulesFor(bubble)
        .find((rule) => rule.style.getPropertyValue('background').trim())
      const containerBackgroundRule = styleRulesFor(messagesContainer)
        .find((rule) => rule.style.getPropertyValue('background').trim())
      const statusBackgroundRule = styleRulesFor(status)
        .find((rule) => rule.style.getPropertyValue('background').trim())
      expect(bubbleBackgroundRule?.style.getPropertyValue('background').trim()).toBe('var(--bg-primary)')
      expect(containerBackgroundRule?.style.getPropertyValue('background').trim()).toBe('var(--bg-secondary)')
      expect(statusBackgroundRule?.style.getPropertyValue('background').trim()).toBe('var(--bg-tertiary)')

      const foreground = hexToSrgbChannels(dThemeToken(scheme, 'text-primary'))
      const page = hexToSrgbChannels(dThemeToken(scheme, 'bg-page'))
      const card = hexToSrgbChannels(dThemeToken(scheme, 'bg-card'))
      const adverseBackdrop = hexToSrgbChannels(scheme === 'light' ? '#000000' : '#ffffff')
      const cardSurface = blendSrgb(card, adverseBackdrop, dMessageSurfaceOpacity('bg-secondary', 'bg-card'))
      const messageSurface = blendSrgb(page, cardSurface, dMessageSurfaceOpacity('bg-primary', 'bg-page'))
      expect(contrastRatioSrgb(foreground, messageSurface), `${scheme} message body contrast`)
        .toBeGreaterThanOrEqual(5)

      const statusBackground = hexToSrgbChannels(dThemeToken(scheme, 'bg-popover'))
      expect(contrastRatioSrgb(foreground, statusBackground), `${scheme} status and hover contrast`)
        .toBeGreaterThanOrEqual(5)

      unmountPage(wrapper)
    }
  })

  it('keeps the D-specific message text override out of A and B', async () => {
    for (const [theme, scheme] of [
      ['a', 'light'],
      ['b', 'light'],
      ['b', 'dark'],
    ] as const) {
      const wrapper = mountThemedPage(theme, scheme)
      await nextTick()

      const body = wrapper.get('.message-text').element
      const statusLabel = wrapper.get('.message-status-label').element
      const bodyRules = styleRulesFor(body)
      const statusLabelRules = styleRulesFor(statusLabel)
      expect(bodyRules.some(rule => rule.selectorText.includes('[data-theme="d"]'))).toBe(false)
      expect(statusLabelRules.some(rule => rule.selectorText.includes('[data-theme="d"]'))).toBe(false)
      const expectedColor = theme === 'a' ? 'var(--text-secondary)' : 'var(--text-primary)'
      expect(finalColorRuleFor(body)?.style.getPropertyValue('color').trim()).toBe(expectedColor)
      expect(inheritedColorRuleFor(statusLabel)?.style.getPropertyValue('color').trim()).toBe(expectedColor)

      if (theme === 'b') {
        expect(finalColorRuleFor(body)?.selectorText).toContain(`[data-color-scheme="${scheme}"]`)
        expect(finalColorRuleFor(body)?.selectorText).toContain('[data-reading-surface="module"]')
      }

      unmountPage(wrapper)
    }
  })

  it('lets filter controls wrap intrinsically while keeping labels and the search field intact', async () => {
    const wrapper = mountPage()
    await nextTick()

    const filterContainer = wrapper.get('.filter-container').element
    const filterTabs = wrapper.get('.filter-tabs').element
    const tabButtons = wrapper.findAll('.filter-tabs .tab-btn')
    const searchContainer = wrapper.get('.search-container').element
    const searchIcon = wrapper.get('.search-icon').element
    const searchInput = wrapper.get('.search-input').element

    expect(tabButtons.map((button) => button.text().replace(/\s*\(\d+\)/g, '').trim())).toEqual([
      '全部',
      '成功',
      '错误',
      '警告',
      '信息',
    ])
    expect(filterContainer.children[0]).toBe(filterTabs)
    expect(filterContainer.children[1]).toBe(searchContainer)
    expect(searchContainer.classList.contains('app-search-field')).toBe(true)
    expect(searchIcon.classList.contains('app-search-field__leading-icon')).toBe(true)
    expect(searchInput.classList.contains('app-search-field__input')).toBe(true)
    expect(hasDeclaration(filterContainer, 'display', 'flex')).toBe(true)
    expect(hasDeclaration(filterContainer, 'flex-wrap', 'wrap')).toBe(true)
    expect(hasDeclaration(filterTabs, 'display', 'flex')).toBe(true)
    expect(hasDeclaration(filterTabs, 'flex-wrap', 'wrap')).toBe(true)
    expect(tabButtons.every((button) => hasDeclaration(button.element, 'flex-shrink', '0'))).toBe(true)
    expect(tabButtons.every((button) => hasDeclaration(button.get('.tab-label').element, 'white-space', 'nowrap'))).toBe(true)
    expect(tabButtons.every((button) => hasDeclaration(button.get('.tab-count').element, 'white-space', 'nowrap'))).toBe(true)
    expect(hasDeclaration(searchContainer, 'flex-grow', '1')).toBe(true)
    expect(hasDeclaration(searchContainer, 'flex-basis', '18rem')).toBe(true)
    expect(hasDeclaration(searchContainer, '--app-search-field-control-size', 'var(--control-min-block-size)')).toBe(true)
    expect(hasDeclaration(searchContainer, 'min-height', 'var(--app-search-field-control-size)')).toBe(true)
    expect(hasDeclaration(searchContainer, 'padding', '0px var(--control-padding-inline)')).toBe(true)
    expect(hasDeclaration(searchContainer, 'border-radius', 'var(--radius-lg)')).toBe(true)
    expect(hasDeclaration(searchIcon, 'flex', '0 0 1rem')).toBe(true)
    expect(hasDeclaration(searchInput, 'min-width', '0')).toBe(true)
    expect(hasDeclaration(searchInput, 'box-sizing', 'border-box')).toBe(true)
    expect(hasDeclaration(searchInput, 'padding', 'var(--control-padding-block) var(--spacing-xs)')).toBe(true)
    expect(hasDeclaration(searchInput, 'font-size', 'var(--font-size-base)')).toBe(true)
  })

  it('renders unequal message lengths with status, time, and three accessible actions for unread messages', async () => {
    const wrapper = mountPage()
    await nextTick()

    const bubbles = wrapper.findAll('.message-item')
    expect(bubbles).toHaveLength(3)
    expect(bubbles.map((bubble) => bubble.get('.message-title').text())).toEqual([
      '本地资源已添加',
      '2 项资源暂不可用',
      '索引整理完成',
    ])

    for (const bubble of bubbles) {
      expect(bubble.find('.message-status-icon').exists()).toBe(true)
      expect(bubble.get('.message-status-label').text()).not.toBe('')
      expect(bubble.get('time.message-time').text()).not.toBe('')
      expect(bubble.get('.message-text').text().length).toBeGreaterThan(0)

      const actions = bubble.findAll('.message-actions button')
      expect(actions).toHaveLength(3)
      expect(new Set(actions.map((action) => action.attributes('aria-label')))).toEqual(
        new Set(['标为已读', '复制消息', '删除消息']),
      )
      expect(actions.every((action) => action.attributes('type') === 'button')).toBe(true)
      const markReadButton = bubble.get('button.action-mark-read')
      expect(markReadButton.attributes('title')).toBe('标为已读')
      expect(markReadButton.get('.test-icon').attributes()).toMatchObject({
        'data-icon': 'check-circle',
        'data-size': '16',
      })
    }

    for (const bubble of bubbles) {
      expect(hasDeclaration(bubble.element, 'width', 'fit-content')).toBe(true)
      expect(['34rem', 'min(100%, 34rem)']).toContain(
        styleRulesFor(bubble.element).map((rule) => rule.style.getPropertyValue('max-width').trim()).find(Boolean),
      )
      expect(hasDeclaration(bubble.element, 'align-self', 'flex-start')).toBe(true)
    }
  })

  it('shows mark-read only for unread messages and updates after the store subscription fires', async () => {
    const unreadMessage = makeMessage('unread-target', 'info', '未读记录', '这条记录需要标为已读。')
    const readMessage = { ...makeMessage('read-existing', 'success', '已读记录', '这条记录已经读过。'), read: true }
    fixtures.state.messages = [unreadMessage, readMessage]

    const wrapper = mountPage()
    await nextTick()
    const messageBubbles = wrapper.findAll('.message-item')
    const unreadBubble = messageBubbles.find((bubble) => bubble.get('.message-title').text() === '未读记录')
    const readBubble = messageBubbles.find((bubble) => bubble.get('.message-title').text() === '已读记录')
    expect(unreadBubble).toBeDefined()
    expect(readBubble).toBeDefined()

    const markReadButton = unreadBubble!.get('button.action-mark-read')
    expect(markReadButton.attributes()).toMatchObject({
      type: 'button',
      title: '标为已读',
      'aria-label': '标为已读',
    })
    expect(markReadButton.text()).toContain('标为已读')
    expect(unreadBubble!.findAll('.message-actions button')).toHaveLength(3)
    expect(readBubble!.findAll('.message-actions button')).toHaveLength(2)
    expect(readBubble!.find('.action-mark-read').exists()).toBe(false)

    const markReadFocusRuleExists = Array.from(injectedStyle!.sheet!.cssRules).some((rule) => {
      if (rule.type !== 1) return false
      const styleRule = rule as CSSStyleRule
      return styleRule.selectorText.includes('.action-btn')
        && styleRule.selectorText.includes(':focus-visible')
        && Boolean(styleRule.style.getPropertyValue('outline'))
    })
    expect(markReadFocusRuleExists).toBe(true)

    const writeText = vi.fn(async (_value: string) => undefined)
    clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    await markReadButton.trigger('click')
    await nextTick()

    expect(fixtures.markAsRead).toHaveBeenCalledTimes(1)
    expect(fixtures.markAsRead).toHaveBeenCalledWith(unreadMessage.id)
    expect(fixtures.removeMessage).not.toHaveBeenCalled()
    expect(fixtures.clearAllMessages).not.toHaveBeenCalled()
    expect(fixtures.confirm).not.toHaveBeenCalled()
    expect(writeText).not.toHaveBeenCalled()
    expect(notificationService.success).not.toHaveBeenCalled()
    expect(notificationService.error).not.toHaveBeenCalled()
    expect(notificationService.info).not.toHaveBeenCalled()

    const updatedUnreadBubble = wrapper.findAll('.message-item').find(
      (bubble) => bubble.get('.message-title').text() === '未读记录',
    )
    expect(updatedUnreadBubble).toBeDefined()
    expect(updatedUnreadBubble!.find('.action-mark-read').exists()).toBe(false)
    expect(updatedUnreadBubble!.findAll('.message-actions button')).toHaveLength(2)
    expect(fixtures.state.messages.find((message) => message.id === unreadMessage.id)?.read).toBe(true)
  })

  it('lets the action row wrap within constrained bubble width', async () => {
    const wrapper = mountPage()
    await nextTick()

    const actions = wrapper.get('.message-actions')
    const markReadButton = wrapper.get('.action-mark-read')
    expect(hasDeclaration(actions.element, 'max-width', '100%')).toBe(true)
    expect(hasDeclaration(actions.element, 'flex-wrap', 'wrap')).toBe(true)
    expect(hasDeclaration(markReadButton.element, 'min-width', '76px')).toBe(true)
    expect(hasDeclaration(markReadButton.element, 'min-height', '34px')).toBe(true)
    expect(pageSource).not.toMatch(/overflow-x\s*:\s*(?:auto|scroll)/i)
  })

  it('waits for the single-message confirmation to finish before removing the record', async () => {
    const wrapper = mountPage()
    await nextTick()
    expect(fixtures.getMessages).toHaveBeenCalledTimes(1)
    const approval = deferred<boolean>()
    fixtures.confirm.mockReturnValueOnce(approval.promise)

    await wrapper.get('.message-item button[title="删除消息"]').trigger('click')
    expect(fixtures.confirm).toHaveBeenCalledWith(
      '删除后，这条本地记录将从信息中心移除。',
      '删除这条通知？',
    )
    expect(fixtures.removeMessage).not.toHaveBeenCalled()
    expect(fixtures.state.messages.map((message) => message.id)).toContain('long')

    approval.resolve(true)
    await flushPromises()
    await nextTick()
    expect(fixtures.removeMessage).toHaveBeenCalledTimes(1)
    expect(fixtures.removeMessage).toHaveBeenCalledWith('long')
    expect(wrapper.findAll('.message-item')).toHaveLength(2)
  })

  it('leaves a single message unchanged when its confirmation is cancelled', async () => {
    const wrapper = mountPage()
    await nextTick()
    fixtures.confirm.mockResolvedValueOnce(false)

    await wrapper.get('.message-item button[title="删除消息"]').trigger('click')
    await flushPromises()

    expect(fixtures.confirm).toHaveBeenCalledTimes(1)
    expect(fixtures.removeMessage).not.toHaveBeenCalled()
    expect(fixtures.state.messages).toHaveLength(3)
    expect(wrapper.findAll('.message-item')).toHaveLength(3)
  })

  it('waits for the clear-all confirmation before clearing the store', async () => {
    const wrapper = mountPage()
    await nextTick()
    const approval = deferred<boolean>()
    fixtures.confirm.mockReturnValueOnce(approval.promise)

    await buttonWithText(wrapper, '清空所有').trigger('click')
    expect(fixtures.confirm).toHaveBeenCalledWith(
      '清空后，信息中心中的所有通知记录都将被移除。',
      '清空所有通知？',
    )
    expect(fixtures.clearAllMessages).not.toHaveBeenCalled()
    expect(fixtures.state.messages).toHaveLength(3)

    approval.resolve(true)
    await flushPromises()
    await nextTick()
    expect(fixtures.clearAllMessages).toHaveBeenCalledTimes(1)
    expect(fixtures.state.messages).toHaveLength(0)
    expect(wrapper.findAll('.message-item')).toHaveLength(0)
  })

  it('leaves all messages unchanged when clear-all confirmation is cancelled', async () => {
    const wrapper = mountPage()
    await nextTick()
    fixtures.confirm.mockResolvedValueOnce(false)

    await buttonWithText(wrapper, '清空所有').trigger('click')
    await flushPromises()

    expect(fixtures.confirm).toHaveBeenCalledTimes(1)
    expect(fixtures.clearAllMessages).not.toHaveBeenCalled()
    expect(fixtures.state.messages).toHaveLength(3)
    expect(wrapper.findAll('.message-item')).toHaveLength(3)
  })

  it('keeps type filtering, search, newest-first order, and pagination semantics', async () => {
    fixtures.state.messages = Array.from({ length: 25 }, (_, index) => {
      const type: MessageType = index % 2 === 0 ? 'success' : 'info'
      const title = index === 0 ? 'needle title' : 'message ' + index
      const content = index === 2 ? 'needle body' : 'content ' + index
      const timestamp = new Date(Date.UTC(2026, 8, 21, 0, 0, index)).toISOString()
      return makeMessage('message-' + index, type, title, content, timestamp)
    })

    const wrapper = mountPage()
    await nextTick()
    expect(wrapper.findAll('.message-item')).toHaveLength(20)
    expect(wrapper.find('.message-title').text()).toBe('message 24')
    expect(wrapper.get('.page-info').text()).toBe('第 1 页，共 2 页')

    await wrapper.findAll('.pagination .page-btn').find((button) => button.text().includes('下一页'))!.trigger('click')
    expect(wrapper.findAll('.message-item')).toHaveLength(5)
    expect(wrapper.get('.page-info').text()).toBe('第 2 页，共 2 页')

    await wrapper.findAll('.filter-tabs .tab-btn').find((button) => button.text().includes('成功'))!.trigger('click')
    expect(wrapper.findAll('.message-item')).toHaveLength(13)
    expect(wrapper.find('.page-info').exists()).toBe(false)
    expect(wrapper.findAll('.message-item').every((item) => item.classes().includes('message-success'))).toBe(true)

    await wrapper.get('.search-input').setValue('needle')
    expect(wrapper.findAll('.message-item')).toHaveLength(2)
    expect(new Set(wrapper.findAll('.message-title').map((title) => title.text()))).toEqual(
      new Set(['needle title', 'message 2']),
    )
  })

  it('wraps long unbroken content while the message list owns vertical scrolling', async () => {
    const longContent = 'unbroken-' + 'A'.repeat(800)
    fixtures.state.messages = [makeMessage('long-content', 'info', '很长的通知标题', longContent)]
    const wrapper = mountPage()
    await nextTick()

    const bubble = wrapper.get('.message-item').element
    const body = wrapper.get('.message-text').element
    const list = wrapper.get('.message-list').element
    expect(wrapper.get('.message-text').text()).toBe(longContent)
    expect(hasDeclaration(body, 'overflow-wrap', 'anywhere')).toBe(true)
    expect(['auto', 'scroll']).toContain(
      styleRulesFor(list).map((rule) => rule.style.getPropertyValue('overflow-y').trim()).find(Boolean),
    )
    for (const element of [bubble, body, list]) {
      const overflowX = styleRulesFor(element).map((rule) => rule.style.getPropertyValue('overflow-x').trim())
      expect(overflowX).not.toContain('auto')
      expect(overflowX).not.toContain('scroll')
    }
    expect(pageSource).not.toMatch(/overflow-x\s*:\s*(?:auto|scroll)/i)
  })

  it('keeps copy behavior, store subscription, notification actions, and avoids chat or inline-confirm UI', async () => {
    const wrapper = mountPage()
    await nextTick()
    expect(fixtures.subscribe).toHaveBeenCalledTimes(1)

    const newMessage = makeMessage('subscription', 'success', '订阅更新', '存储通知后仍能刷新页面列表。')
    fixtures.state.messages.unshift(newMessage)
    for (const listener of Array.from(fixtures.state.listeners)) listener()
    await nextTick()
    expect(wrapper.find('.message-title').text()).toBe('订阅更新')

    const writeText = vi.fn(async (_value: string) => undefined)
    clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    await wrapper.get('.message-item button[title="复制消息"]').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('订阅更新\n存储通知后仍能刷新页面列表。'))
    expect(notificationService.success).toHaveBeenCalledWith(
      '复制成功',
      '消息已复制到剪贴板',
      { silent: true },
    )

    await buttonWithText(wrapper, '刷新').trigger('click')
    await buttonWithText(wrapper, '测试通知').trigger('click')
    await flushPromises()
    expect(notificationService.info).toHaveBeenCalledWith('刷新完成', '消息列表已更新', { silent: true })
    expect(notificationService.testNotifications).toHaveBeenCalledTimes(1)

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(wrapper.find('.message-avatar, .message-composer, textarea').exists()).toBe(false)
    expect(wrapper.findAll('input')).toHaveLength(1)
    expect(pageSource).not.toMatch(/\bwindow\.confirm\s*\(/)

    const focusRuleExists = Array.from(injectedStyle!.sheet!.cssRules).some((rule) => {
      if (rule.type !== 1) return false
      const styleRule = rule as CSSStyleRule
      return styleRule.selectorText.includes('.action-btn')
        && styleRule.selectorText.includes(':focus-visible')
        && Boolean(styleRule.style.getPropertyValue('outline'))
    })
    expect(focusRuleExists).toBe(true)
  })

  it('releases its listener on real unmount and resubscribes once after reopening', async () => {
    const otherOwnerListener = vi.fn()
    fixtures.state.listeners.add(otherOwnerListener)

    const wrapper = mountPage()
    await nextTick()
    expect(fixtures.subscribe).toHaveBeenCalledTimes(1)
    const firstViewListener = fixtures.subscribe.mock.calls[0][0]
    expect(fixtures.state.listeners.has(firstViewListener)).toBe(true)
    expect(fixtures.state.listeners.has(otherOwnerListener)).toBe(true)

    unmountPage(wrapper)
    expect(fixtures.state.listeners.has(firstViewListener)).toBe(false)
    expect(fixtures.state.listeners.has(otherOwnerListener)).toBe(true)

    const reopenedWrapper = mountPage()
    await nextTick()
    expect(fixtures.subscribe).toHaveBeenCalledTimes(2)
    const reopenedViewListener = fixtures.subscribe.mock.calls[1][0]
    expect(fixtures.state.listeners.size).toBe(2)
    expect(fixtures.state.listeners.has(reopenedViewListener)).toBe(true)
    expect(fixtures.state.listeners.has(otherOwnerListener)).toBe(true)

    const readsBeforeNotification = fixtures.getMessages.mock.calls.length
    fixtures.state.messages.unshift(
      makeMessage('reopened-subscription', 'info', '重新打开后的更新', '当前视图仍接收一次订阅更新。', '2026-09-21T14:30:00.000Z'),
    )
    for (const listener of Array.from(fixtures.state.listeners)) listener()
    await nextTick()

    expect(fixtures.getMessages).toHaveBeenCalledTimes(readsBeforeNotification + 1)
    expect(reopenedWrapper.findAll('.message-title').filter((title) => title.text() === '重新打开后的更新')).toHaveLength(1)

    unmountPage(reopenedWrapper)
    expect(fixtures.state.listeners.has(reopenedViewListener)).toBe(false)
    expect(fixtures.state.listeners.has(otherOwnerListener)).toBe(true)
    fixtures.state.listeners.delete(otherOwnerListener)
  })
})
