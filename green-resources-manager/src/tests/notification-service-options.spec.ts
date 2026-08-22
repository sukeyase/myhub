/**
 * NotificationService NotificationOptions.silent 契约（Round 22B）
 * silent=true 不写消息中心；silent=false/缺省 保持当前行为。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockAddMessage } = vi.hoisted(() => ({ mockAddMessage: vi.fn() }))

vi.mock('../fun-ui/feedback/Notification/NotificationStore', () => ({
  default: { addMessage: mockAddMessage },
}))

import notify from '../utils/NotificationService'
import notificationStore from '../fun-ui/feedback/Notification/NotificationStore'

describe('NotificationService silent 语义', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    notify.init({
      success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), showToast: vi.fn(),
    })
  })

  it('silent=true → 不写消息中心', () => {
    notify.success('title', 'message', { silent: true })
    expect(notificationStore.addMessage).not.toHaveBeenCalled()
  })

  it('silent=false → 写消息中心', () => {
    notify.success('title', 'message', { silent: false })
    expect(notificationStore.addMessage).toHaveBeenCalledWith({ type: 'success', title: 'title', content: 'message' })
  })

  it('silent 缺省 → 写消息中心（保持当前行为）', () => {
    notify.error('title', 'message')
    expect(notificationStore.addMessage).toHaveBeenCalledWith({ type: 'error', title: 'title', content: 'message' })
  })
})
