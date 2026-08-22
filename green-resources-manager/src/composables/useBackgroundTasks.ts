/**
 * Round 22C4：App 自动备份后台任务域 —— 设置读取、interval 状态、定时器启停、备份执行、
 * 设置变更事件监听与卸载清理的单一实现。
 *
 * 本文件是以下 App 自动备份行为的唯一实现：
 * - state.autoBackupInterval（默认 0，分钟；0 表示禁用）
 * - state.autoBackupTimer（注入 timer host 返回的句柄，默认 number | null）
 * - state.lastBackupTime（默认 null）
 * - loadAutoBackupSettings：读取 settings，autoBackupEnabled 为 true 时 interval =
 *   settings.autoBackupInterval || 5，否则 0；加载后按 interval 启停定时器；
 *   settings 缺失或加载失败不抛出未处理拒绝
 * - performAutoBackup：再次读取 settings，maxBackupCount = settings?.maxBackupCount || 5，
 *   调用 saveManager.backupEntireSaveData(maxBackups)；成功更新 lastBackupTime 并成功通知，
 *   success:false / 抛错走失败通知且不更新 lastBackupTime
 * - startAutoBackupTimer：先停止既有 timer；interval <= 0 不创建 timer；
 *   interval 毫秒值严格为 autoBackupInterval * 60 * 1000
 * - setAutoBackupInterval / stopAutoBackupTimer / dispose（清除 timer 与 listener，幂等）
 * - auto-backup-interval-changed 事件：interval || 0 更新后重启 timer；
 *   listener 使用稳定函数引用，register() 只注册一次，dispose() 精确移除
 *
 * 依赖注入（不复制整个 App 实例；不含 any/as any/@ts-ignore/@ts-nocheck/unknown as X/宽泛索引签名）：
 * - saveManager：最小接口（仅 loadSettings / backupEntireSaveData）
 * - notifier：最小通知接口（仅 success / error）
 * - timerHost：setInterval/clearInterval（可注入；生产默认 window）
 * - eventHost：addEventListener/removeEventListener（可注入；生产默认 window）
 * - now()：返回当前时间的 getter（可注入以稳定测试 lastBackupTime）
 *
 * 使用时长跟踪、文件丢失检测、缩放提示、安全键等其他后台任务不在本域，继续留在 App.vue。
 */
import { reactive } from 'vue'

/** 自动备份设置中 autoBackupInterval 缺失/为 0 时的默认值（分钟）。 */
export const DEFAULT_AUTO_BACKUP_INTERVAL = 5
/** 自动备份设置中 maxBackupCount 缺失/为 0 时的默认保留数量。 */
export const DEFAULT_MAX_BACKUP_COUNT = 5
/** auto-backup-interval-changed 事件名。 */
export const AUTO_BACKUP_INTERVAL_CHANGED_EVENT = 'auto-backup-interval-changed'

/** 自动备份所需的 settings 最小字段。 */
export interface BackgroundTasksSettings {
  autoBackupEnabled?: boolean
  autoBackupInterval?: number
  maxBackupCount?: number
}

/** 自动备份备份结果。 */
export interface BackgroundTasksBackupResult {
  success: boolean
  backupPath?: string
  error?: string
}

/** SaveManager 所需最小接口（自动备份域只依赖这两个方法）。 */
export interface BackgroundTasksSaveManager {
  loadSettings(): Promise<BackgroundTasksSettings | null>
  backupEntireSaveData(maxBackups?: number): Promise<BackgroundTasksBackupResult>
}

/** 通知服务所需最小接口（仅 success/error）。 */
export interface BackgroundTasksNotifier {
  success(title: string, message: string): unknown
  error(title: string, message: string): unknown
}

/** 定时器 host 所需最小接口。 */
export interface BackgroundTasksTimerHost {
  setInterval(handler: () => void, timeout: number): number
  clearInterval(timer: number): void
}

/** 设置变更事件 detail。 */
export interface BackgroundTasksIntervalDetail {
  interval?: number
}

/** 事件 host 所需最小接口（listener 接收 CustomEvent）。 */
export interface BackgroundTasksEventHost {
  addEventListener(type: string, listener: (event: CustomEvent<BackgroundTasksIntervalDetail>) => void): void
  removeEventListener(type: string, listener: (event: CustomEvent<BackgroundTasksIntervalDetail>) => void): void
}

export interface BackgroundTasksState {
  autoBackupInterval: number
  autoBackupTimer: number | null
  lastBackupTime: Date | null
}

export interface BackgroundTasksApi {
  state: BackgroundTasksState
  register(): void
  loadAutoBackupSettings(): Promise<void>
  performAutoBackup(): Promise<void>
  setAutoBackupInterval(interval: number): void
  startAutoBackupTimer(): void
  stopAutoBackupTimer(): void
  dispose(): void
}

export interface BackgroundTasksDeps {
  saveManager: BackgroundTasksSaveManager
  notifier: BackgroundTasksNotifier
  timerHost?: BackgroundTasksTimerHost
  eventHost?: BackgroundTasksEventHost
  now?: () => Date
}

function defaultTimerHost(): BackgroundTasksTimerHost | null {
  return typeof window !== 'undefined' ? window : null
}

function defaultEventHost(): BackgroundTasksEventHost | null {
  return typeof window !== 'undefined' ? window : null
}

function defaultNow(): Date {
  return new Date()
}

/** 从 unknown 错误中提取可读 message（无类型断言逃逸）。 */
interface ErrorLike {
  message: unknown
}

function hasMessage(error: unknown): error is ErrorLike {
  return typeof error === 'object' && error !== null && 'message' in error
}

function errorMessage(error: unknown): string {
  if (hasMessage(error) && typeof error.message === 'string' && error.message.length > 0) {
    return error.message
  }
  return String(error)
}
export function useBackgroundTasks(deps: BackgroundTasksDeps): BackgroundTasksApi {
  const { saveManager, notifier } = deps
  const timerHost = deps.timerHost ?? defaultTimerHost()
  const eventHost = deps.eventHost ?? defaultEventHost()
  const now = deps.now ?? defaultNow

  const state = reactive<BackgroundTasksState>({
    autoBackupInterval: 0,
    autoBackupTimer: null,
    lastBackupTime: null,
  })

  let listenerRegistered = false
  /**
   * 生命周期是否活跃：初始为 true（创建后可直接调用 loadAutoBackupSettings /
   * performAutoBackup，与既有行为一致）；dispose() 置 false；dispose 后首次
   * register() 恢复 true 并建立新生命周期。它不是永久 disposed 门禁。
   */
  let lifecycleActive = true
  /**
   * 生命周期代次：只在真实 inactive→active（dispose 后首次 register）与
   * active→inactive（dispose）转换时推进；同一活跃生命周期内重复 register()
   * 完全幂等，不推进代次、不使 in-flight load/backup 失效。异步方法
   * （loadAutoBackupSettings / performAutoBackup）在发起时捕获当前代次，
   * 每次 await 恢复后校验代次是否一致；不一致（已卸载或已被新生命周期取代）则
   * 直接返回，不修改状态、不创建/替换 timer、不发通知。
   */
  let generation = 0

  /** 稳定函数引用：register() 注册、dispose() 精确移除同一引用。 */
  function onAutoBackupIntervalChanged(event: CustomEvent<BackgroundTasksIntervalDetail>): void {
    const interval = event.detail.interval || 0
    setAutoBackupInterval(interval)
    console.log('自动备份时间间隔已更新:', state.autoBackupInterval, '分钟')
    startAutoBackupTimer()
  }

  async function loadAutoBackupSettings(): Promise<void> {
    const startedAt = generation
    try {
      const settings = await saveManager.loadSettings()
      // 卸载/换代检查：dispose 或新 register 后，旧代结果不得修改 interval 或创建 timer
      if (generation !== startedAt) return
      if (settings) {
        // 开启了自动备份则使用设置的时间间隔（缺失/为 0 回退默认 5），否则 0
        if (settings.autoBackupEnabled) {
          setAutoBackupInterval(settings.autoBackupInterval || DEFAULT_AUTO_BACKUP_INTERVAL)
        } else {
          setAutoBackupInterval(0)
        }
        console.log('已加载自动备份设置:', settings.autoBackupEnabled ? state.autoBackupInterval + ' 分钟' : '已禁用')
        startAutoBackupTimer()
      }
    } catch (error) {
      if (generation !== startedAt) return
      console.warn('加载自动备份设置失败:', error)
    }
  }

  async function performAutoBackup(): Promise<void> {
    const startedAt = generation
    try {
      console.log('开始执行自动备份...')
      // 再次读取 settings 获取保留备份数量
      const settings = await saveManager.loadSettings()
      // 卸载/换代检查：备份尚未交给 SaveManager，已卸载实例不得再发起真实备份写入
      if (generation !== startedAt) return
      const maxBackups = settings?.maxBackupCount || DEFAULT_MAX_BACKUP_COUNT
      const result = await saveManager.backupEntireSaveData(maxBackups)
      // 已交给 SaveManager 的备份放行不取消；但卸载/换代后不得更新状态或发通知
      if (generation !== startedAt) return
      if (result.success) {
        state.lastBackupTime = now()
        console.log('自动备份成功:', result.backupPath)
        notifier.success('自动备份成功', '存档已备份到: ' + (result.backupPath ?? ''))
      } else {
        console.error('自动备份失败:', result.error)
        notifier.error('自动备份失败', result.error ?? '未知错误')
      }
    } catch (error) {
      if (generation !== startedAt) return
      console.error('执行自动备份失败:', error)
      notifier.error('自动备份失败', errorMessage(error))
    }
  }

  function startAutoBackupTimer(): void {
    // 先停止现有 timer（幂等：同一时刻最多一个 timer）
    stopAutoBackupTimer()

    if (state.autoBackupInterval <= 0) {
      console.log('自动备份已禁用')
      return
    }

    // 间隔毫秒值严格为 分钟 * 60 * 1000
    const intervalMs = state.autoBackupInterval * 60 * 1000
    console.log('启动自动备份定时器，间隔: ' + state.autoBackupInterval + ' 分钟 (' + intervalMs + ' 毫秒)')

    if (!timerHost) return
    state.autoBackupTimer = timerHost.setInterval(() => {
      void performAutoBackup()
    }, intervalMs)
  }

  function stopAutoBackupTimer(): void {
    if (state.autoBackupTimer !== null) {
      if (timerHost) timerHost.clearInterval(state.autoBackupTimer)
      state.autoBackupTimer = null
      console.log('已停止自动备份定时器')
    }
  }

  function setAutoBackupInterval(interval: number): void {
    state.autoBackupInterval = interval
  }

  /**
   * 注册设置变更监听。同一活跃生命周期内重复调用完全幂等：
   * - listener 只注册一次；
   * - 不推进 generation，不使同生命周期 in-flight load/backup 失效；
   * - 仅当处于 inactive（dispose 后）时建立新生命周期：恢复 active 并推进代次，
   *   使旧生命周期 A 的异步结果继续失效。
   * folder-window 不调用则不注册。
   */
  function register(): void {
    if (!lifecycleActive) {
      lifecycleActive = true
      generation += 1
    }
    if (listenerRegistered || !eventHost) return
    eventHost.addEventListener(AUTO_BACKUP_INTERVAL_CHANGED_EVENT, onAutoBackupIntervalChanged)
    listenerRegistered = true
  }

  /**
   * 卸载清理：使当前活跃生命周期失效（推进代次，in-flight 异步结果按 Fix1 规则失效），
   * 清除 timer 并精确移除 listener。重复调用完全幂等：已处于 inactive 时直接返回，
   * 不重复清理、不推进代次。
   */
  function dispose(): void {
    if (!lifecycleActive) return
    lifecycleActive = false
    generation += 1
    stopAutoBackupTimer()
    if (listenerRegistered && eventHost) {
      eventHost.removeEventListener(AUTO_BACKUP_INTERVAL_CHANGED_EVENT, onAutoBackupIntervalChanged)
      listenerRegistered = false
    }
  }

  return {
    state,
    register,
    loadAutoBackupSettings,
    performAutoBackup,
    setAutoBackupInterval,
    startAutoBackupTimer,
    stopAutoBackupTimer,
    dispose,
  }
}

