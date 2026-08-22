/**
 * 音频播放确认测试 — 使用生产模块
 * dispatchAudioPlaybackConfirmed + createAudioConfirmationListener
 * 被 GlobalAudioPlayer 和 ResourceActionHandlers 实际调用
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  dispatchAudioPlaybackConfirmed,
  createAudioConfirmationListener,
} from '../utils/audioPlaybackConfirmation'

const CONFIRM_EVENT = 'global-play-audio-confirmed'

describe('dispatchAudioPlaybackConfirmed — 生产函数', () => {
  it('null requestId 不发送事件', () => {
    const spy = vi.fn()
    window.addEventListener(CONFIRM_EVENT, spy)
    dispatchAudioPlaybackConfirmed(null)
    expect(spy).not.toHaveBeenCalled()
    window.removeEventListener(CONFIRM_EVENT, spy)
  })

  it('有效 requestId 发送包含正确 _activityRequestId 的事件', () => {
    const events: CustomEvent[] = []
    const handler = (e: Event) => events.push(e as CustomEvent)
    window.addEventListener(CONFIRM_EVENT, handler)
    dispatchAudioPlaybackConfirmed('req_abc123')
    window.removeEventListener(CONFIRM_EVENT, handler)
    expect(events.length).toBe(1)
    expect(events[0].detail._activityRequestId).toBe('req_abc123')
  })
})

describe('createAudioConfirmationListener — 生产函数', () => {
  it('匹配的 requestId 触发回调一次', () => {
    const fn = vi.fn()
    createAudioConfirmationListener('req_match', fn)
    dispatchAudioPlaybackConfirmed('req_match')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('不匹配的 requestId 不触发', () => {
    const fn = vi.fn()
    createAudioConfirmationListener('req_target', fn)
    dispatchAudioPlaybackConfirmed('req_other')
    expect(fn).not.toHaveBeenCalled()
    // cleanup by sending matching event
    dispatchAudioPlaybackConfirmed('req_target')
  })

  it('同一 requestId 确认两次只触发一次回调', () => {
    const fn = vi.fn()
    createAudioConfirmationListener('req_once', fn)
    dispatchAudioPlaybackConfirmed('req_once')
    dispatchAudioPlaybackConfirmed('req_once')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('两个不同 requestId 各自独立触发', () => {
    const fn1 = vi.fn()
    const fn2 = vi.fn()
    createAudioConfirmationListener('req_a', fn1)
    createAudioConfirmationListener('req_b', fn2)
    dispatchAudioPlaybackConfirmed('req_a')
    expect(fn1).toHaveBeenCalledTimes(1)
    expect(fn2).toHaveBeenCalledTimes(0)
    dispatchAudioPlaybackConfirmed('req_b')
    expect(fn1).toHaveBeenCalledTimes(1)
    expect(fn2).toHaveBeenCalledTimes(1)
  })
})

describe('createAudioConfirmationListener — 超时', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('超时后回调不再触发', () => {
    const fn = vi.fn()
    createAudioConfirmationListener('req_timeout', fn, 100)
    vi.advanceTimersByTime(150)
    dispatchAudioPlaybackConfirmed('req_timeout')
    expect(fn).not.toHaveBeenCalled()
  })
})

describe('createAudioConfirmationListener — 手动清理', () => {
  it('cleanup 后回调不再触发', () => {
    const fn = vi.fn()
    const cleanup = createAudioConfirmationListener('req_clean', fn)
    cleanup()
    dispatchAudioPlaybackConfirmed('req_clean')
    expect(fn).not.toHaveBeenCalled()
  })
})
