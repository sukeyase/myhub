import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import FunNotification from '../fun-ui/feedback/Notification/FunNotification.vue'

const notificationSource = readFileSync(resolve(process.cwd(), 'src', 'components', 'common', 'AppToastHost.vue'), 'utf8')
const ownedWrappers: VueWrapper[] = []

function mountNotification(inline = false) {
  const wrapper = mount(FunNotification, {
    props: { inline },
    global: {
      stubs: {
        AppIcon: { template: '<span data-stub="icon" />' },
      },
    },
  })
  ownedWrappers.push(wrapper)
  return wrapper
}

describe('FunNotification：独立消费者与紧凑 inline 轨道', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    for (const wrapper of ownedWrappers.splice(0)) wrapper.unmount()
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('默认保持独立布局，inline 模式空时不占通知行', () => {
    const standalone = mountNotification()
    const inline = mountNotification(true)

    expect(standalone.get('.fun-notification-container').classes()).not.toContain('fun-notification-container--inline')
    expect(inline.get('.fun-notification-container').classes()).toContain('fun-notification-container--inline')
    expect(inline.get('.fun-notification-container').classes()).not.toContain('fun-notification-container--inline-active')

  })

  it('inline 模式保留多条与长文，列表是滚动 owner，主动关闭移除指定 Toast', async () => {
    const wrapper = mountNotification(true)
    const longMessage = '长文通知内容。'.repeat(80)
    wrapper.vm.showToast({ title: '成功', message: '第一条', persistent: true })
    wrapper.vm.showToast({ title: '警告', message: '第二条', persistent: true })
    wrapper.vm.showToast({ title: '长文', message: longMessage, persistent: true })
    await nextTick()

    const container = wrapper.get('.fun-notification-container')
    const list = wrapper.get('.fun-notification-list')
    expect(container.classes()).toContain('fun-notification-container--inline-active')
    expect(list.attributes('aria-live')).toBe('polite')
    expect(list.attributes('aria-relevant')).toBe('additions text')
    expect(wrapper.findAll('.fun-notification-toast')).toHaveLength(3)
    const longToast = wrapper.findAll('.fun-notification-toast').find((toast) => toast.get('.fun-notification-toast__title').text() === '长文')
    expect(longToast).toBeDefined()
    expect(longToast!.get('.fun-notification-toast__message').text()).toBe(longMessage)

    expect(notificationSource).toMatch(
      /\.fun-notification-container--inline \.fun-notification-toast\s*\{[\s\S]*?flex:\s*0 0 auto;[\s\S]*?overflow:\s*visible;/,
    )
    expect(notificationSource).toMatch(
      /\.fun-notification-container--inline \.fun-notification-list\s*\{[\s\S]*?overflow-y:\s*auto;[\s\S]*?pointer-events:\s*auto;/,
    )

    const warningToast = wrapper.findAll('.fun-notification-toast').find((toast) => toast.get('.fun-notification-toast__title').text() === '警告')
    expect(warningToast).toBeDefined()
    const close = warningToast!.get('.fun-notification-toast__close')
    expect(close.attributes('type')).toBe('button')
    expect(close.attributes('aria-label')).toContain('关闭通知')
    await close.trigger('click')
    await nextTick()
    expect(wrapper.findAll('.fun-notification-toast').map((toast) => toast.get('.fun-notification-toast__title').text())).toEqual(['成功', '长文'])
  })

  it('coalesces repeated transient information without extending its timer', async () => {
    const wrapper = mountNotification(true)
    const options = { type: 'info' as const, title: 'Refresh complete', duration: 100 }
    const id = wrapper.vm.showToast(options)
    vi.advanceTimersByTime(75)
    expect(wrapper.vm.showToast(options)).toBe(id)
    expect(wrapper.vm.showToast({ ...options, type: 'error' })).not.toBe(id)
    await nextTick()
    expect(wrapper.findAll('.fun-notification-toast')).toHaveLength(2)
    vi.advanceTimersByTime(25)
    await nextTick()
    expect(wrapper.find('.fun-notification-toast--info').exists()).toBe(false)
    expect(wrapper.find('.fun-notification-toast--error').exists()).toBe(true)
  })

  it('非 persistent Toast 保留原 timer，persistent Toast 不受 timer 清理', async () => {
    const wrapper = mountNotification(true)
    wrapper.vm.showToast({ title: '定时', message: '应自动消失', duration: 120 })
    const persistentId = wrapper.vm.showToast({ title: '持久', message: '等待主动关闭', duration: 120, persistent: true })
    await nextTick()

    vi.advanceTimersByTime(119)
    await nextTick()
    expect(wrapper.findAll('.fun-notification-toast')).toHaveLength(2)

    vi.advanceTimersByTime(1)
    await nextTick()
    expect(wrapper.find('.fun-notification-toast').text()).toContain('持久')
    expect(wrapper.findAll('.fun-notification-toast')).toHaveLength(1)

    wrapper.vm.removeToast(persistentId)
    await nextTick()
    expect(wrapper.find('.fun-notification-container').classes()).not.toContain('fun-notification-container--inline-active')
    expect(wrapper.findAll('.fun-notification-toast')).toHaveLength(0)
  })
})
