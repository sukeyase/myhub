import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import confirmService from '../utils/ConfirmService'
import notificationService from '../utils/NotificationService.ts'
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

const wrappers: VueWrapper[] = []
let injectedStyle: HTMLStyleElement | null = null
let clipboardDescriptor: PropertyDescriptor | undefined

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

function resolveThemeColor(color: string, theme: 'a' | 'b' | 'd'): string {
  if (/^#[0-9a-fA-F]{6}$/.test(color)) return color
  if (color === 'var(--text-secondary)') return themeToken(theme, 'text-secondary')
  throw new Error(`Unsupported message text color declaration: ${color}`)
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

function themeToken(theme: 'a' | 'b' | 'd', token: 'text-primary' | 'text-secondary' | 'bg-page' | 'bg-card'): string {
  const blockPattern = new RegExp(`\\[data-theme="${theme}"\\]\\s*\\{([^}]*)\\}`, 'g')
  const block = Array.from(builtInThemeSource.matchAll(blockPattern), (match) => match[1])
    .find((candidate) => candidate.includes(`--${token}:`))
  if (!block) throw new Error(`Missing built-in theme block: ${theme}`)
  const value = block.match(new RegExp(`--${token}:\\s*(#[0-9a-fA-F]{6})\\s*;`))?.[1]
  if (!value) throw new Error(`Missing ${token} for built-in theme ${theme}`)
  return value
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
  injectedStyle = document.createElement('style')
  injectedStyle.textContent = compiledPageStyle.code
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
  it('keeps a named region and a responsive, accessible toolbar without a duplicate visible heading', async () => {
    const wrapper = mountPage()
    await nextTick()

    const region = wrapper.find('section.message-center-view')
    expect(region.exists()).toBe(true)
    expect(region.attributes('role')).toBe('region')

    const heading = region.find('#message-center-heading')
    expect(heading.exists()).toBe(true)
    expect(heading.element.tagName).toBe('H3')
    expect(heading.text()).toBe('信息中心')
    expect(region.attributes('aria-labelledby')).toBe('message-center-heading')
    expect(heading.classes()).toContain('visually-hidden')
    expect(hasDeclaration(heading.element, 'position', 'absolute')).toBe(true)
    expect(hasDeclaration(heading.element, 'width', '1px')).toBe(true)
    expect(hasDeclaration(heading.element, 'height', '1px')).toBe(true)
    expect(hasDeclaration(heading.element, 'overflow', 'hidden')).toBe(true)

    const toolbar = region.get('.grm-desktop-message-toolbar')
    const toolbarHeadings = toolbar.findAll('h1, h2, h3')
    expect(toolbarHeadings).toHaveLength(1)
    expect(toolbarHeadings[0].classes()).toContain('visually-hidden')
    expect(toolbarHeadings.filter((candidate) => !candidate.classes().includes('visually-hidden'))).toHaveLength(0)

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
    expect(hasDeclaration(actionGroup.element, 'flex-wrap', 'wrap')).toBe(true)
    expect(hasResponsiveDeclaration(actionGroup.element, 768, 'width', '100%')).toBe(true)
    expect(hasResponsiveDeclaration(actionGroup.element, 768, 'justify-content', 'flex-start')).toBe(true)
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

  it('uses B-specific message text colors that clear the r38 bubble and status backgrounds', async () => {
    const wrapper = mountPage()
    await nextTick()

    const themeHost = wrapper.element.parentElement
    expect(themeHost).not.toBeNull()
    if (!themeHost) return
    themeHost.setAttribute('data-theme', 'b')

    const body = wrapper.get('.message-text').element
    const statusLabel = wrapper.get('.message-status-label').element
    const bodyRule = finalColorRuleFor(body)
    const statusRule = finalColorRuleFor(statusLabel)
    expect(bodyRule?.selectorText).toContain('[data-theme="b"]')
    expect(statusRule?.selectorText).toContain('[data-theme="b"]')

    const bodyColor = bodyRule?.style.getPropertyValue('color').trim() ?? ''
    const statusColor = statusRule?.style.getPropertyValue('color').trim() ?? ''
    expect(bodyColor).toBe('#5c5f54')
    expect(statusColor).toBe('#5c5f54')
    if (!/^#[0-9a-fA-F]{6}$/.test(bodyColor) || !/^#[0-9a-fA-F]{6}$/.test(statusColor)) return

    // These are the exact B/800 initial PNG backgrounds sampled in the r38 review.
    for (const background of ['#f5f2eb', '#ede7dd']) {
      expect(contrastRatio(bodyColor, background)).toBeGreaterThan(4.5)
      expect(contrastRatio(statusColor, background)).toBeGreaterThan(4.5)
    }
  })

  it.each([
    ['bubble body', '.message-text', '#f0f7ff'],
    ['status label', '.message-status-label', '#e7effb'],
  ] as const)('clears the D/800 r39 %s background at 5:1', async (_surface, selector, background) => {
    const wrapper = mountPage()
    await nextTick()

    const themeHost = wrapper.element.parentElement
    expect(themeHost).not.toBeNull()
    if (!themeHost) return
    themeHost.setAttribute('data-theme', 'd')

    const text = wrapper.get(selector).element
    const colorRule = inheritedColorRuleFor(text)
    expect(colorRule).toBeDefined()
    if (!colorRule) return

    const declaredColor = colorRule.style.getPropertyValue('color').trim()
    const foreground = resolveThemeColor(declaredColor, 'd')
    const ratio = contrastRatio(foreground, background)
    expect(ratio).toBeGreaterThanOrEqual(5)
    expect(colorRule.selectorText).toContain('[data-theme="d"]')
    expect(colorRule.selectorText).toContain('.message-center-view')
  })

  it('keeps the D-specific message text override out of A and B', async () => {
    const wrapper = mountPage()
    await nextTick()

    const themeHost = wrapper.element.parentElement
    expect(themeHost).not.toBeNull()
    if (!themeHost) return

    const body = wrapper.get('.message-text').element
    const statusLabel = wrapper.get('.message-status-label').element
    for (const theme of ['a', 'b'] as const) {
      themeHost.setAttribute('data-theme', theme)

      const bodyRules = styleRulesFor(body)
      const statusLabelRules = styleRulesFor(statusLabel)
      expect(bodyRules.some((rule) => rule.selectorText.includes('[data-theme="d"]'))).toBe(false)
      expect(statusLabelRules.some((rule) => rule.selectorText.includes('[data-theme="d"]'))).toBe(false)

      const expectedColor = theme === 'b' ? '#5c5f54' : 'var(--text-secondary)'
      expect(finalColorRuleFor(body)?.style.getPropertyValue('color').trim()).toBe(expectedColor)
      expect(inheritedColorRuleFor(statusLabel)?.style.getPropertyValue('color').trim()).toBe(expectedColor)
    }
  })

  it('stacks filters by 900px and preserves horizontal labels and a full-width search field', async () => {
    const wrapper = mountPage()
    await nextTick()

    const filterContainer = wrapper.get('.filter-container').element
    const filterTabs = wrapper.get('.filter-tabs').element
    const tabButtons = wrapper.findAll('.filter-tabs .tab-btn')
    const searchContainer = wrapper.get('.search-container').element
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
    expect(hasResponsiveDeclaration(filterContainer, 900, 'flex-direction', 'column')).toBe(true)
    expect(hasResponsiveDeclaration(filterContainer, 900, 'align-items', 'stretch')).toBe(true)
    expect(hasResponsiveDeclaration(filterTabs, 900, 'flex-wrap', 'wrap')).toBe(true)
    expect(tabButtons.every((button) => hasResponsiveDeclaration(button.element, 900, 'white-space', 'nowrap'))).toBe(true)
    expect(hasResponsiveDeclaration(searchContainer, 900, 'width', '100%')).toBe(true)
    expect(hasResponsiveDeclaration(searchInput, 900, 'width', '100%')).toBe(true)
    expect(hasResponsiveDeclaration(searchInput, 900, 'min-width', '0')).toBe(true)
    expect(hasResponsiveDeclaration(searchInput, 900, 'box-sizing', 'border-box')).toBe(true)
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
