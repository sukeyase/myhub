/**
 * Round 22C5：App 应用使用时长跟踪生命周期收敛 —— SaveManager.startUsageTracking /
 * endUsageTracking 的启动、停止、重复调用、pending 竞态与卸载清理的单一实现。
 *
 * 生命周期语义：
 * - start()：idle 时启动一次；starting 时共享同一 in-flight 启动（不产生第二个调用）；
 *   active 时幂等无操作；disposed 后安全无副作用（本状态域无重注册需求）。
 * - dispose()/stop()（唯一生命周期结束实现 endTransition 的两个入口）：
 *   - active 时调用 endUsageTracking 恰好一次；
 *   - starting（start 仍 pending）时标记停止请求，待 start 成功后串联一次 end，
 *     不留下已启动但未结束的会话；start 最终失败则不得错误调用 end；
 *   - 重复调用完全幂等，不重复 end；
 *   - 不产生 unhandled rejection；旧异步结果不得在卸载后恢复活跃状态。
 * - start/end 抛错维持当前容错语义：日志记录，不阻断 App 启动/卸载。
 *
 * 依赖注入（不复制 App 实例；不含 any/as any/@ts-ignore/@ts-nocheck/unknown as X/宽泛索引签名）：
 * - saveManager：最小接口（仅 startUsageTracking / endUsageTracking）；
 * - logger：最小日志接口（log/error），生产默认 console。
 *
 * 不使用真实 timer（本状态域没有周期任务需求）；不更改 SaveManager 持久化格式或 IPC 行为。
 */

/** 使用时长跟踪生命周期阶段。 */
type AppUsageTrackingPhase = 'idle' | 'starting' | 'active' | 'ended'

/** SaveManager 所需最小接口（使用时长域只依赖这两个方法）。 */
export interface AppUsageTrackingSaveManager {
  startUsageTracking(): Promise<boolean>
  endUsageTracking(): Promise<boolean>
}

/** 日志所需最小接口（保持当前成功/失败语义；错误不转为用户通知）。 */
export interface AppUsageTrackingLogger {
  log(message: string): void
  error(message: string, error: unknown): void
}

export interface AppUsageTrackingDeps {
  saveManager: AppUsageTrackingSaveManager
  logger?: AppUsageTrackingLogger
}

export interface AppUsageTrackingApi {
  start(): Promise<void>
  stop(): Promise<void>
  dispose(): void
}

const defaultLogger: AppUsageTrackingLogger = {
  log: (message) => console.log(message),
  error: (message, error) => console.error(message, error),
}

export function useAppUsageTracking(deps: AppUsageTrackingDeps): AppUsageTrackingApi {
  const { saveManager } = deps
  const logger = deps.logger ?? defaultLogger

  let phase: AppUsageTrackingPhase = 'idle'
  let startInFlight: Promise<void> | null = null
  /** dispose/stop 后永久失效：后续 start 安全无副作用（无重注册需求）。 */
  let disposed = false
  /** start 仍 pending 时收到结束请求：成功后必须串联一次 end。 */
  let endRequestedWhileStarting = false

  async function runEnd(): Promise<void> {
    try {
      await saveManager.endUsageTracking()
      logger.log('应用使用时长跟踪已停止')
    } catch (error) {
      logger.error('停止应用使用时长跟踪失败:', error)
    }
  }

  async function runStart(): Promise<void> {
    try {
      await saveManager.startUsageTracking()
      if (phase !== 'starting') return
      if (endRequestedWhileStarting) {
        // 卸载发生在 start pending 期间：串联一次 end，不留下已启动未结束的会话
        phase = 'ended'
        await runEnd()
      } else {
        phase = 'active'
        logger.log('应用使用时长跟踪已开始')
      }
    } catch (error) {
      if (phase !== 'starting') return
      phase = 'ended'
      logger.error('开始应用使用时长跟踪失败:', error)
    }
  }

  function start(): Promise<void> {
    if (disposed || phase === 'active' || phase === 'ended') return Promise.resolve()
    if (phase === 'starting' && startInFlight) return startInFlight
    phase = 'starting'
    startInFlight = runStart()
    return startInFlight
  }

  /**
   * 唯一生命周期结束实现：stop() 与 dispose() 均委托此实现。
   * active → end 一次；starting → 标记停止请求并由 runStart 串联 end；其余无操作。
   * 返回的 Promise 恒 resolve（内部全部吞错），dispose() 可安全 void 化。
   */
  function endTransition(): Promise<void> {
    disposed = true
    if (phase === 'active') {
      phase = 'ended'
      return runEnd()
    }
    if (phase === 'starting') {
      endRequestedWhileStarting = true
      return startInFlight ?? Promise.resolve()
    }
    return Promise.resolve()
  }

  function stop(): Promise<void> {
    return endTransition()
  }

  function dispose(): void {
    void endTransition()
  }

  return { start, stop, dispose }
}