/**
 * 音频播放确认协调模块
 *
 * 职责：
 * - ResourceActionHandlers 创建带 requestId 的确认监听器
 * - GlobalAudioPlayer 在 play() 成功后发送确认
 * - requestId 作为局部值传递，不依赖组件共享字段
 *
 * GlobalAudioPlayer 和 ResourceActionHandlers 必须使用此模块的函数，
 * 测试也导入同一模块。
 */

export interface AudioConfirmationDetail {
  _activityRequestId: string
}

const CONFIRM_EVENT = 'global-play-audio-confirmed'

/**
 * 发送音频播放确认事件。
 * 仅由 GlobalAudioPlayer 在 await audioElement.play() 成功后调用。
 * @param requestId 播放请求的 requestId（null 时不发送）
 */
export function dispatchAudioPlaybackConfirmed(requestId: string | null): void {
  if (!requestId) return
  window.dispatchEvent(
    new CustomEvent(CONFIRM_EVENT, {
      detail: { _activityRequestId: requestId },
    }),
  )
}

/**
 * 创建一次性音频播放确认监听器。
 * 由 ResourceActionHandlers 的 playAudioHandler 调用。
 *
 * @param expectedRequestId 期望的 requestId
 * @param onMatched 匹配成功时的回调（仅调用一次）
 * @param timeoutMs 超时毫秒数
 * @returns 清理函数（调用即移除监听器和定时器）
 */
export function createAudioConfirmationListener(
  expectedRequestId: string,
  onMatched: () => Promise<void> | void,
  timeoutMs: number = 5000,
): () => void {
  let handled = false

  const listener = (e: Event) => {
    const detail = (e as CustomEvent).detail as AudioConfirmationDetail | undefined
    if (!detail || detail._activityRequestId !== expectedRequestId || handled) return
    handled = true
    cleanup()
    onMatched()
  }

  const timeout = setTimeout(() => {
    cleanup()
  }, timeoutMs)

  function cleanup() {
    clearTimeout(timeout)
    window.removeEventListener(CONFIRM_EVENT, listener)
  }

  window.addEventListener(CONFIRM_EVENT, listener)
  return cleanup
}

/**
 * Phase 11: Wait for audio playback confirmation.
 *
 * Register the listener first, then dispatch 'global-play-audio'.
 * Returns a Promise<boolean> — true if confirmed, false if timeout.
 *
 * Internally manages one listener and one timeout. All paths clean up both.
 *
 * @param expectedRequestId
 * @param timeoutMs default 5000
 * @returns Promise<boolean>
 */
export function waitForAudioPlaybackConfirmation(
  expectedRequestId: string,
  timeoutMs: number = 5000,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false

    const listener = (e: Event) => {
      const detail = (e as CustomEvent).detail as AudioConfirmationDetail | undefined
      if (!detail || detail._activityRequestId !== expectedRequestId || settled) return
      settled = true
      clearTimeout(timeout)
      window.removeEventListener(CONFIRM_EVENT, listener)
      resolve(true)
    }

    const timeout = setTimeout(() => {
      if (settled) return
      settled = true
      window.removeEventListener(CONFIRM_EVENT, listener)
      resolve(false)
    }, timeoutMs)

    window.addEventListener(CONFIRM_EVENT, listener)
  })
}
