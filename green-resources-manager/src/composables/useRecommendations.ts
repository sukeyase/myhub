/**
 * useRecommendations — 推荐查询状态管理（Phase 19 Round 2 修订 v3）
 *
 * 契约：
 * - context 支持 RecommendationContext | null；
 * - null → 零 loadSettings、零 recommendQuery、清空 hits、作废 op、清理 timer；
 * - recommendations-toggled 事件监听（同一函数引用 add/remove）；
 * - enabled=false → disable()；enabled=true + context 非 null → refresh()。
 */
import { reactive, watch, onBeforeUnmount, type Ref, type WatchStopHandle } from 'vue'
import type {
  RecommendationContext,
  RecommendationErrorCode,
  RecommendationHit,
  RecommendationResult,
} from '../types/recommendation'
import saveManager from '../utils/SaveManager'
import i18n from '../locales'
import notify from '../utils/NotificationService'
import { feedbackService } from './recommendationFeedbackService'

const RETRY_DELAY_MS = 3000

export interface RecommendationState {
  operationId: string | null
  context: RecommendationContext | null
  loading: boolean
  hits: RecommendationHit[]
  total: number
  disabled: boolean
  warnings: string[]
  error: string | null
  errorCode: RecommendationErrorCode | null
  retryTimer: ReturnType<typeof setTimeout> | null
  busyRetryCount: number
  /** Round 3: 每次 composable 生命周期 loadStore 失败仅提示一次 */
  feedbackLoadFailedShown: boolean
}

function mapErrorCodeToLocale(code: string): string {
  const locale = i18n.global.locale.value as string
  const MAP: Record<string, Record<string, string>> = {
    INVALID_INPUT: { 'zh-CN': '输入无效', 'zh-TW': '輸入無效', en: 'Invalid input', ja: '入力が無効です' },
    UNAUTHORIZED: { 'zh-CN': '未授权', 'zh-TW': '未授權', en: 'Unauthorized', ja: '認証されていません' },
    CONTEXT_NOT_FOUND: { 'zh-CN': '上下文未找到', 'zh-TW': '上下文未找到', en: 'Context not found', ja: 'コンテキストが見つかりません' },
    CONTEXT_TYPE_MISMATCH: { 'zh-CN': '上下文类型不匹配', 'zh-TW': '上下文類型不匹配', en: 'Context type mismatch', ja: 'コンテキストタイプが一致しません' },
    DATABASE_BUSY: { 'zh-CN': '数据库繁忙', 'zh-TW': '資料庫忙碌', en: 'Database busy', ja: 'データベースがビジーです' },
    DATABASE_ERROR: { 'zh-CN': '数据库错误', 'zh-TW': '資料庫錯誤', en: 'Database error', ja: 'データベースエラー' },
  }
  return MAP[code]?.[locale] ?? MAP.DATABASE_ERROR[locale]
}

export interface UseRecommendationsOptions {
  context: Ref<RecommendationContext | null> | (() => RecommendationContext | null) | RecommendationContext | null
  limit?: Ref<number> | number
}

function unwrapRefOrFn<T>(value: Ref<T> | (() => T) | T): T {
  if (typeof value === 'function') return (value as () => T)()
  if (typeof value === 'object' && value !== null && 'value' in value) return (value as Ref<T>).value
  return value as T
}

export function useRecommendations(options: UseRecommendationsOptions) {
  const state = reactive<RecommendationState>({
    operationId: null,
    context: null,
    loading: false,
    hits: [],
    total: 0,
    disabled: false,
    warnings: [],
    error: null,
    errorCode: null,
    retryTimer: null,
    busyRetryCount: 0,
    feedbackLoadFailedShown: false,
  })

  let disposed = false
  let stopWatch: WatchStopHandle | null = null

  function clearRetryTimer() {
    if (state.retryTimer !== null) {
      clearTimeout(state.retryTimer)
      state.retryTimer = null
    }
  }

  async function refreshInternal() {
    const opId = crypto.randomUUID()
    state.operationId = opId
    state.loading = true
    state.error = null
    state.errorCode = null
    clearRetryTimer()

    // Resolve context: null → no query
    const rawCtx = unwrapRefOrFn(options.context)
    if (rawCtx === null || rawCtx === undefined) {
      state.context = null
      state.hits = []
      state.loading = false
      state.operationId = opId // invalidate old op
      return
    }

    // Clone plain snapshot for IPC
    let contextSnapshot: RecommendationContext
    try {
      contextSnapshot = JSON.parse(JSON.stringify(rawCtx)) as RecommendationContext
    } catch {
      state.error = mapErrorCodeToLocale('DATABASE_ERROR')
      state.errorCode = 'DATABASE_ERROR'
      state.loading = false
      return
    }
    state.context = contextSnapshot
    const limitCaptured = (unwrapRefOrFn(options.limit) ?? 10) as number

    const settings = await saveManager.loadSettings()
    if (state.operationId !== opId || disposed) return
    if (settings?.recommendations?.enabled === false) {
      state.disabled = true
      state.hits = []
      state.loading = false
      return
    }
    state.disabled = false

    // Round 3: 读取本地反馈（excludeEntityKeys + tagPenalties）
    const fb = feedbackService.loadStore()
    const feedbackPayload: Record<string, any> = {}
    if (fb.ok && fb.store) {
      if (fb.store.dismissedEntityKeys.length > 0) feedbackPayload.excludeEntityKeys = fb.store.dismissedEntityKeys
      if (Object.keys(fb.store.reducedTags).length > 0) feedbackPayload.tagPenalties = fb.store.reducedTags
    } else if (!fb.ok) {
      // loadStore 失败：按空反馈继续查询；每次 composable 生命周期仅提示一次公开错误
      if (!state.feedbackLoadFailedShown) {
        state.feedbackLoadFailedShown = true
        notify.toast('error', i18n.global.t('recommendation.feedbackLoadFailed') as string, '')
      }
    }

    let result: RecommendationResult
    try {
      result = await window.electronAPI.recommendQuery({
        context: contextSnapshot, limit: limitCaptured, ...feedbackPayload,
      })
    } catch {
      if (state.operationId !== opId || disposed) return
      state.error = mapErrorCodeToLocale('DATABASE_ERROR')
      state.errorCode = 'DATABASE_ERROR'
      state.loading = false
      return
    }

    if (state.operationId !== opId || disposed) return

    if (!result.ok) {
      const failed = result as Extract<RecommendationResult, { ok: false }>
      state.error = mapErrorCodeToLocale(failed.code)
      state.errorCode = failed.code
      state.loading = false
      if (failed.code === 'DATABASE_BUSY' && state.busyRetryCount === 0) {
        state.busyRetryCount = 1
        const retryOpId = opId
        state.retryTimer = setTimeout(() => {
          if (state.operationId !== retryOpId || disposed || state.disabled) return
          state.retryTimer = null
          void refreshInternal()
        }, RETRY_DELAY_MS)
      }
      return
    }

    state.hits = result.data.hits
    state.total = result.data.total
    state.disabled = result.data.disabled
    state.warnings = result.data.warnings
    state.loading = false
  }

  function refresh() {
    state.busyRetryCount = 0
    void refreshInternal()
  }

  function disable() {
    clearRetryTimer()
    state.operationId = crypto.randomUUID()
    state.disabled = true
    state.hits = []
    state.total = 0
    state.error = null
    state.errorCode = null
    state.loading = false
  }

  // context change: null → disable(); non-null → refresh
  stopWatch = watch(
    () => unwrapRefOrFn(options.context),
    (newCtx) => {
      if (newCtx === null || newCtx === undefined) {
        disable()
      } else {
        state.busyRetryCount = 0
        void refreshInternal()
      }
    },
  )

  // recommendations-toggled event listener (same function ref for add/remove)
  const onToggled = (e: Event) => {
    const enabled = (e as CustomEvent).detail?.enabled
    if (enabled === false) {
      disable()
    } else if (enabled === true) {
      const ctx = unwrapRefOrFn(options.context)
      if (ctx !== null && ctx !== undefined) {
        refresh()
      }
    }
  }
  window.addEventListener('recommendations-toggled', onToggled)

  onBeforeUnmount(() => {
    disposed = true
    state.operationId = null
    clearRetryTimer()
    if (stopWatch) stopWatch()
    window.removeEventListener('recommendations-toggled', onToggled)
  })

  return { state, refresh, disable }
}
