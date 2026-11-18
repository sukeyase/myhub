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

  it('does not record a refused toast and uses the system fallback', () => {
    const showToast = vi.fn(() => 0)
    const native = vi.spyOn(notify, 'native').mockReturnValue(false)
    notify.init({ showToast })
    try {
      expect(notify.toast('error', 'title', 'message')).toBeNull()
      expect(showToast).toHaveBeenCalledExactlyOnceWith({ type: 'error', title: 'title', message: 'message' })
      expect(native).toHaveBeenCalledExactlyOnceWith('title', 'message')
      expect(mockAddMessage).not.toHaveBeenCalled()
    } finally {
      native.mockRestore()
    }
  })

  it('reports a mixed batch in one delivery with ordered entries and one history record', () => {
    const showToast = vi.fn(() => 12)
    const success = vi.fn(() => true)
    notify.init({ showToast })

    expect(notify.batchResult('批量导入', [
      { fileName: 'first.txt', get success() { return success() }, pagesCount: 3 },
      { folderName: 'second', success: false, error: '读取失败' },
      { name: 'third', success: true },
    ])).toBe(12)

    const message = [
      '成功 2 个，失败 1 个，共 3 个项目',
      '成功项目:',
      '1. "first.txt" (3页)',
      '2. "third"',
      '失败原因:',
      '1. "second": 读取失败',
    ].join('\n')
    expect(success).toHaveBeenCalledTimes(1)
    expect(showToast).toHaveBeenCalledExactlyOnceWith({
      type: 'warning', title: '批量导入', message, persistent: true, duration: 8000,
    })
    expect(mockAddMessage).toHaveBeenCalledExactlyOnceWith({
      type: 'warning', title: '批量导入', content: message,
    })
  })
})
