import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import AppConfirmDialog from '../components/common/AppConfirmDialog.vue'
import i18n from '../locales'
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
    getMessages: vi.fn(() => state.messages.map(message => ({ ...message }))),
    subscribe: vi.fn((listener: () => void) => {
      state.listeners.add(listener)
      return () => state.listeners.delete(listener)
    }),
    removeMessage: vi.fn((id: string) => {
      state.messages = state.messages.filter(message => message.id !== id)
      notify()
    }),
    markAsRead: vi.fn((id: string) => {
      state.messages = state.messages.map(message =>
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

const wrappers: VueWrapper[] = []
let clipboardDescriptor: PropertyDescriptor | undefined

function makeMessage(index: number, type: MessageType = 'success', title = `消息 ${index}`, content = `正文 ${index}`): Message {
  return {
    id: `message-${index}`,
    type,
    title,
    content,
    timestamp: new Date(Date.UTC(2026, 8, 21, 14, 0, index)).toISOString(),
    read: false,
  }
}

function mountPage(): VueWrapper {
  const wrapper = mount(MessageCenterView, {
    attachTo: document.body,
    global: {
      stubs: {
        AppIcon: {
          props: ['name', 'size'],
          template: '<span :data-icon="name" :data-size="size" aria-hidden="true"></span>',
        },
        AppPageHeader: {
          template: '<header class="app-page-header"><slot name="actions" /></header>',
        },
      },
    },
  })
  wrappers.push(wrapper)
  return wrapper
}

function unmountPage(wrapper: VueWrapper): void {
  wrapper.unmount()
  const index = wrappers.indexOf(wrapper)
  if (index !== -1) wrappers.splice(index, 1)
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(settle => { resolve = settle })
  return { promise, resolve }
}

beforeEach(() => {
  fixtures.state.messages = []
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
  clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  fixtures.state.listeners.clear()
  if (clipboardDescriptor) {
    Object.defineProperty(navigator, 'clipboard', clipboardDescriptor)
    clipboardDescriptor = undefined
  } else {
    Reflect.deleteProperty(navigator, 'clipboard')
  }
  vi.restoreAllMocks()
})

describe('MessageCenterView controller lifecycle', () => {
  it('moves focus to copy when the focused mark-read action disappears', async () => {
    fixtures.state.messages = [makeMessage(1)]
    const wrapper = mountPage()
    await nextTick()

    const markRead = wrapper.get<HTMLButtonElement>('.action-mark-read')
    markRead.element.focus()
    await markRead.trigger('click')
    await flushPromises()

    expect(document.activeElement).toBe(wrapper.get('.action-copy').element)
  })

  it('moves focus to the next row delete action and then refresh after the final deletion', async () => {
    fixtures.state.messages = [makeMessage(1), makeMessage(2)]
    const wrapper = mountPage()
    await nextTick()

    const confirmation = mount(AppConfirmDialog, { attachTo: document.body })
    wrappers.push(confirmation)
    fixtures.confirm.mockImplementation(() => new Promise(resolve => {
      confirmation.vm.showConfirm('删除这条通知？', '从信息中心移除。', resolve)
    }))

    const firstDelete = wrapper.get<HTMLButtonElement>('.action-delete')
    firstDelete.element.focus()
    await firstDelete.trigger('click')
    await nextTick()
    expect(document.activeElement).toBe(confirmation.get('.fun-confirm__button--cancel').element)
    await confirmation.get('.fun-confirm__button--confirm').trigger('click')
    await flushPromises()

    const finalDelete = wrapper.get<HTMLButtonElement>('.action-delete')
    expect(document.activeElement).toBe(finalDelete.element)
    await finalDelete.trigger('click')
    await nextTick()
    await confirmation.get('.fun-confirm__button--confirm').trigger('click')
    await flushPromises()

    expect(document.activeElement).toBe(wrapper.get('.message-refresh').element)
  })

  it('localizes accessible names and tooltips for all message row actions', async () => {
    fixtures.state.messages = [makeMessage(1)]
    const wrapper = mountPage()
    const originalLocale = i18n.global.locale.value
    const cases = [
      ['zh-CN', '标为已读', '复制消息', '删除消息'],
      ['zh-TW', '標為已讀', '複製訊息', '刪除訊息'],
      ['en', 'Mark as read', 'Copy message', 'Delete message'],
      ['ja', '既読にする', 'メッセージをコピー', 'メッセージを削除'],
    ] as const

    try {
      for (const [locale, ...labels] of cases) {
        i18n.global.locale.value = locale
        await nextTick()
        const actions = wrapper.findAll('.message-actions button')
        expect(actions.map(action => action.attributes('aria-label'))).toEqual(labels)
        expect(actions.map(action => action.attributes('title'))).toEqual(labels)
      }
    } finally {
      i18n.global.locale.value = originalLocale
    }
  })

  it('moves focus to refresh when the focused clear-all button becomes disabled', async () => {
    fixtures.state.messages = [makeMessage(1)]
    const wrapper = mountPage()
    await nextTick()

    const clear = wrapper.get<HTMLButtonElement>('.message-clear')
    clear.element.focus()
    await clear.trigger('click')
    await flushPromises()

    expect(clear.element.disabled).toBe(true)
    expect(document.activeElement).toBe(wrapper.get('.message-refresh').element)
  })

  it('clamps the current page after deleting the only message on the last page', async () => {
    fixtures.state.messages = Array.from({ length: 21 }, (_, index) => makeMessage(index))
    const wrapper = mountPage()
    await nextTick()

    const nextPage = wrapper.findAll('.pagination .page-btn')
      .find(button => button.text().includes('下一页'))!
    await nextPage.trigger('click')
    expect(wrapper.find('.page-info').text()).toBe('第 2 页，共 2 页')
    expect(wrapper.findAll('.message-item')).toHaveLength(1)

    await wrapper.get('.message-item button.action-delete').trigger('click')
    await flushPromises()
    await nextTick()

    expect(fixtures.removeMessage).toHaveBeenCalledWith('message-0')
    expect((wrapper.vm as unknown as { currentPage: number }).currentPage).toBe(1)
    expect(wrapper.find('.page-info').exists()).toBe(false)
    expect(wrapper.findAll('.message-item')).toHaveLength(20)
  })

  it('keeps type and search filters applied to a new subscribed snapshot', async () => {
    fixtures.state.messages = [
      makeMessage(1, 'success', 'needle existing', '匹配的旧记录'),
      makeMessage(2, 'info', 'needle other type', '类型不匹配'),
      makeMessage(3, 'success', '其他标题', '查询不匹配'),
    ]
    const wrapper = mountPage()
    await nextTick()

    const successTab = wrapper.findAll('.app-segmented__option')
      .find(button => button.attributes('aria-label')?.startsWith('成功'))!
    await successTab.trigger('click')
    await wrapper.get('.search-input').setValue('needle')
    expect(wrapper.findAll('.message-title').map(title => title.text())).toEqual(['needle existing'])

    fixtures.state.messages.push(makeMessage(4, 'success', 'needle subscribed', '匹配的新记录'))
    for (const listener of Array.from(fixtures.state.listeners)) listener()
    await nextTick()

    expect(wrapper.findAll('.message-title').map(title => title.text())).toEqual([
      'needle subscribed',
      'needle existing',
    ])
    expect(fixtures.getMessages).toHaveBeenCalledTimes(2)
  })

  it('ignores a delayed delete confirmation after unmount even when another view is live', async () => {
    fixtures.state.messages = [makeMessage(1)]
    const approval = deferred<boolean>()
    fixtures.confirm.mockReturnValueOnce(approval.promise)

    const oldView = mountPage()
    await nextTick()
    await oldView.get('.message-item button.action-delete').trigger('click')
    expect(fixtures.confirm).toHaveBeenCalledTimes(1)

    unmountPage(oldView)
    const liveView = mountPage()
    await nextTick()
    expect(fixtures.state.listeners.size).toBe(1)

    approval.resolve(true)
    await flushPromises()
    await nextTick()

    expect(fixtures.removeMessage).not.toHaveBeenCalled()
    expect(liveView.findAll('.message-item')).toHaveLength(1)
  })

  it('reports a rejected clipboard write without leaking a rejection', async () => {
    fixtures.state.messages = [makeMessage(1)]
    const writeText = vi.fn().mockRejectedValue(new Error('clipboard unavailable'))
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const wrapper = mountPage()
    await nextTick()
    await wrapper.get('.message-item button.action-copy').trigger('click')
    await flushPromises()

    expect(writeText).toHaveBeenCalledTimes(1)
    expect(fixtures.notificationError).toHaveBeenCalledWith('复制失败', '无法复制到剪贴板')
    expect(fixtures.notificationSuccess).not.toHaveBeenCalled()
  })
})
