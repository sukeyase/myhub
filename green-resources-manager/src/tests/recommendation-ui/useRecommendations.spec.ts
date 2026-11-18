/**
 * useRecommendations 测试（Phase 19 Round 1，设计报告 v11 §5 / §6）
 *
 * 覆盖：
 * - operationId 旧结果忽略（recommendQuery 晚到 / settings 读取晚到）
 * - DATABASE_BUSY 最多自动重试一次（fake timer 正确顺序）
 * - settings 读取晚到 / context 慢快切换 / disable 在途 / unmount 在途
 * - 错误码脱敏（六码 × 四语言，共 24 用例；不显示 result.message / 路径 / SQL）
 *
 * 隔离：全部 mock IPC（window.electronAPI.recommendQuery + saveManager.loadSettings），
 * 不打开真实数据库，不访问真实 SaveData。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { setLanguage, getCurrentLanguage } from '../../locales'
import saveManager from '../../utils/SaveManager'
import { useRecommendations } from '../../composables/useRecommendations'
import type { RecommendationContext, RecommendationErrorCode, RecommendationHit, RecommendationResult } from '../../types/recommendation'
import { reactive as vueReactive } from 'vue'

const originalLanguage = getCurrentLanguage()

const ALL_CODES: RecommendationErrorCode[] = [
  'INVALID_INPUT', 'UNAUTHORIZED', 'CONTEXT_NOT_FOUND',
  'CONTEXT_TYPE_MISMATCH', 'DATABASE_BUSY', 'DATABASE_ERROR',
]
const ALL_LOCALES = ['zh-CN', 'zh-TW', 'en', 'ja'] as const

/** 设计报告 §15.4 精确文案 */
const EXPECTED_ERROR_TEXT: Record<string, Record<string, string>> = {
  INVALID_INPUT: { 'zh-CN': '输入无效', 'zh-TW': '輸入無效', en: 'Invalid input', ja: '入力が無効です' },
  UNAUTHORIZED: { 'zh-CN': '未授权', 'zh-TW': '未授權', en: 'Unauthorized', ja: '認証されていません' },
  CONTEXT_NOT_FOUND: { 'zh-CN': '上下文未找到', 'zh-TW': '上下文未找到', en: 'Context not found', ja: 'コンテキストが見つかりません' },
  CONTEXT_TYPE_MISMATCH: { 'zh-CN': '上下文类型不匹配', 'zh-TW': '上下文類型不匹配', en: 'Context type mismatch', ja: 'コンテキストタイプが一致しません' },
  DATABASE_BUSY: { 'zh-CN': '数据库繁忙', 'zh-TW': '資料庫忙碌', en: 'Database busy', ja: 'データベースがビジーです' },
  DATABASE_ERROR: { 'zh-CN': '数据库错误', 'zh-TW': '資料庫錯誤', en: 'Database error', ja: 'データベースエラー' },
}

function hit(overrides: Partial<RecommendationHit> = {}): RecommendationHit {
  return {
    kind: 'resource',
    entityKey: 'resource::games::r1',
    pageId: 'games',
    name: '测试资源',
    tags: [],
    score: 0.9,
    reasons: [{ code: 'tag-overlap', detail: 'x' }],
    availability: 'available',
    resourceType: 'games',
    resourceId: 'r1',
    ...overrides,
  }
}

function okResult(hits: RecommendationHit[] = []): RecommendationResult {
  return { ok: true, data: { hits, total: hits.length, disabled: false, warnings: [] } }
}

function failResult(code: RecommendationErrorCode): RecommendationResult {
  return { ok: false, code, message: '秘密内部路径/C:/secret.sql' }
}

let recommendQueryMock: ReturnType<typeof vi.fn>
let loadSettingsMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  recommendQueryMock = vi.fn<() => Promise<RecommendationResult>>()
  ;(window as any).electronAPI = { recommendQuery: recommendQueryMock }
  loadSettingsMock = vi.spyOn(saveManager, 'loadSettings')
    .mockResolvedValue({ recommendations: { enabled: true } } as any)
})

afterEach(() => {
  delete (window as any).electronAPI
  vi.restoreAllMocks()
  saveManager.__resetSettingsSaveStateForTest()
  setLanguage(originalLanguage)
  vi.useRealTimers()
})

function mountHost(context: any, limit = 3) {
  const w = mount(defineComponent({
    setup() {
      const rec = useRecommendations({ context, limit })
      return { rec }
    },
    render() { return h('div') },
  }))
  return w
}

async function getRec(w: ReturnType<typeof mountHost>) {
  return (w.vm as any).rec
}

describe('operationId 旧结果忽略（设计报告 §6.2）', () => {
  it('recommendQuery 晚到结果丢弃：旧 op 的 hits 不覆盖新 op 结果', async () => {
    let resolveFirst: (r: RecommendationResult) => void = () => {}
    recommendQueryMock
      .mockImplementationOnce(() => new Promise<RecommendationResult>(res => { resolveFirst = res }))
      .mockResolvedValueOnce(okResult([hit({ name: '新结果' })]))

    const w = mountHost({ kind: 'home' })
    const rec = await getRec(w)
    rec.refresh()                       // op1：recommendQuery 挂起
    await flushPromises()
    rec.refresh()                       // op2：settings 快 → recommendQuery 立即成功
    await flushPromises()
    expect(rec.state.hits.map((h: RecommendationHit) => h.name)).toEqual(['新结果'])

    resolveFirst(okResult([hit({ name: '旧结果' })]))   // op1 晚到
    await flushPromises()
    expect(rec.state.hits.map((h: RecommendationHit) => h.name)).toEqual(['新结果'])
    w.unmount()
  })

  it('settings 读取晚到：旧 op 的 settings 返回后不发起新查询', async () => {
    let resolveSettings: (v: any) => void = () => {}
    loadSettingsMock
      .mockImplementationOnce(() => new Promise(res => { resolveSettings = res }))
      .mockResolvedValue({ recommendations: { enabled: true } } as any)
    recommendQueryMock.mockResolvedValue(okResult([hit()]))

    const w = mountHost({ kind: 'home' })
    const rec = await getRec(w)
    rec.refresh()                       // op1：settings 挂起
    await flushPromises()
    rec.refresh()                       // op2：settings 立即完成 → recommendQuery ×1
    await flushPromises()
    expect(rec.state.hits).toHaveLength(1)

    resolveSettings({ recommendations: { enabled: true } })   // op1 晚到，应被丢弃
    await flushPromises()
    expect(recommendQueryMock).toHaveBeenCalledTimes(1)       // 未因旧 settings 发起新查询
    w.unmount()
  })
})

describe('DATABASE_BUSY 最多自动重试一次（设计报告 §6.3）', () => {
  it('首次 BUSY → 3s 后自动重试成功 → hits 更新，busyRetryCount=1', async () => {
    vi.useFakeTimers()
    recommendQueryMock
      .mockResolvedValueOnce(failResult('DATABASE_BUSY'))
      .mockResolvedValueOnce(okResult([hit({ name: '重试成功' })]))

    const w = mountHost({ kind: 'home' })
    const rec = await getRec(w)
    rec.refresh()
    await flushPromises()
    expect(rec.state.errorCode).toBe('DATABASE_BUSY')
    expect(rec.state.busyRetryCount).toBe(1)
    expect(rec.state.hits).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(3000)
    expect(rec.state.hits.map((h: RecommendationHit) => h.name)).toEqual(['重试成功'])
    expect(rec.state.errorCode).toBeNull()
    expect(rec.state.busyRetryCount).toBe(1)      // 成功后保持 1，不再重置
    w.unmount()
  })

  it('重试仍 BUSY → 不安排第二个 timer（mock 调用仅 2 次）', async () => {
    vi.useFakeTimers()
    recommendQueryMock.mockResolvedValue(failResult('DATABASE_BUSY'))

    const w = mountHost({ kind: 'home' })
    const rec = await getRec(w)
    rec.refresh()
    await flushPromises()
    await vi.advanceTimersByTimeAsync(3000)        // 第一次重试 → 仍 BUSY
    expect(rec.state.busyRetryCount).toBe(1)
    expect(recommendQueryMock).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(6000)        // 不再有新 timer
    expect(recommendQueryMock).toHaveBeenCalledTimes(2)
    w.unmount()
  })

  it('手动 refresh 重置 busyRetryCount → 重新获得一次 BUSY 重试额度', async () => {
    vi.useFakeTimers()
    recommendQueryMock.mockResolvedValue(failResult('DATABASE_BUSY'))
    const w = mountHost({ kind: 'home' })
    const rec = await getRec(w)
    rec.refresh()
    await flushPromises()
    await vi.advanceTimersByTimeAsync(3000)        // 首次 cycle：2 次 BUSY，count=1
    expect(recommendQueryMock).toHaveBeenCalledTimes(2)

    recommendQueryMock.mockResolvedValueOnce(failResult('DATABASE_BUSY'))
    rec.refresh()                                  // 手动刷新 → count=0
    await flushPromises()
    expect(rec.state.busyRetryCount).toBe(1)
    await vi.advanceTimersByTimeAsync(3000)        // 重试成功
    expect(recommendQueryMock).toHaveBeenCalledTimes(4)
    w.unmount()
  })
})

describe('settings 读取晚到（设计报告 §6.2）', () => {
  it('晚到的 settings 结果被 operationId 丢弃', async () => {
    let resolveOldSettings: (v: any) => void = () => {}
    loadSettingsMock
      .mockImplementationOnce(() => new Promise(res => { resolveOldSettings = res }))
      .mockResolvedValue({ recommendations: { enabled: true } } as any)
    recommendQueryMock.mockResolvedValue(okResult([hit()]))

    const w = mountHost({ kind: 'home' })
    const rec = await getRec(w)
    rec.refresh()
    await flushPromises()
    rec.refresh()
    await flushPromises()
    expect(recommendQueryMock).toHaveBeenCalledTimes(1)

    resolveOldSettings({ recommendations: { enabled: true } })
    await flushPromises()
    expect(recommendQueryMock).toHaveBeenCalledTimes(1)
    w.unmount()
  })
})

describe('context 慢快切换（设计报告 §6.3）', () => {
  it('旧 context 慢查询晚到丢弃，新 context 结果生效', async () => {
    let resolveOldQuery: (r: RecommendationResult) => void = () => {}
    recommendQueryMock
      .mockImplementationOnce(() => new Promise<RecommendationResult>(res => { resolveOldQuery = res }))
      .mockResolvedValueOnce(okResult([hit({ name: 'folder 命中', pageId: 'p1' })]))

    const ctx = ref<RecommendationContext>({ kind: 'home' })
    const w = mountHost(ctx)
    const rec = await getRec(w)
    rec.refresh()                                  // op1：home 查询挂起
    await flushPromises()
    ctx.value = { kind: 'folder', folderId: 'f1', pageId: 'p1' }   // watch 触发 op2
    await flushPromises()
    expect(recommendQueryMock).toHaveBeenCalledTimes(2)
    expect(recommendQueryMock.mock.calls[1][0]).toMatchObject({ context: { kind: 'folder', folderId: 'f1', pageId: 'p1' } })
    expect(rec.state.hits.map((h: RecommendationHit) => h.name)).toEqual(['folder 命中'])
    expect(rec.state.busyRetryCount).toBe(0)

    resolveOldQuery(okResult([hit({ name: '旧 home 结果' })]))    // op1 晚到
    await flushPromises()
    expect(rec.state.hits.map((h: RecommendationHit) => h.name)).toEqual(['folder 命中'])
    w.unmount()
  })
})

describe('disable 在途（设计报告 §5）', () => {
  it('disable 清空 hits 并作废旧回调，晚到结果不恢复', async () => {
    let resolveQuery: (r: RecommendationResult) => void = () => {}
    recommendQueryMock.mockImplementationOnce(() => new Promise<RecommendationResult>(res => { resolveQuery = res }))

    const w = mountHost({ kind: 'home' })
    const rec = await getRec(w)
    rec.refresh()
    await flushPromises()
    rec.disable()
    expect(rec.state.disabled).toBe(true)
    expect(rec.state.hits).toHaveLength(0)

    resolveQuery(okResult([hit()]))
    await flushPromises()
    expect(rec.state.hits).toHaveLength(0)          // 晚到结果被丢弃
    expect(rec.state.disabled).toBe(true)
    w.unmount()
  })

  it('disable 清理 retry timer', async () => {
    vi.useFakeTimers()
    recommendQueryMock.mockResolvedValue(failResult('DATABASE_BUSY'))
    const w = mountHost({ kind: 'home' })
    const rec = await getRec(w)
    rec.refresh()
    await flushPromises()
    expect(rec.state.retryTimer).not.toBeNull()
    rec.disable()
    expect(rec.state.retryTimer).toBeNull()
    await vi.advanceTimersByTimeAsync(6000)
    expect(recommendQueryMock).toHaveBeenCalledTimes(1)   // 无重试
    w.unmount()
  })
})

describe('unmount 在途（设计报告 §6.5）', () => {
  it('unmount 后晚到结果不崩溃、无状态写入', async () => {
    let resolveQuery: (r: RecommendationResult) => void = () => {}
    let resolveSettings: (v: any) => void = () => {}
    loadSettingsMock
      .mockImplementationOnce(() => new Promise(res => { resolveSettings = res }))
      .mockResolvedValue({ recommendations: { enabled: true } } as any)
    recommendQueryMock.mockImplementationOnce(() => new Promise<RecommendationResult>(res => { resolveQuery = res }))

    const w = mountHost({ kind: 'home' })
    const rec = await getRec(w)
    rec.refresh()
    await flushPromises()
    w.unmount()                                     // settings 挂起时卸载
    resolveSettings({ recommendations: { enabled: true } })
    await flushPromises()
    expect(recommendQueryMock).not.toHaveBeenCalled() // unmount 后 settings 晚到不发起查询
  })

  it('unmount 后 recommendQuery 晚到返回不抛未处理异常', async () => {
    let resolveQuery: (r: RecommendationResult) => void = () => {}
    recommendQueryMock.mockImplementationOnce(() => new Promise<RecommendationResult>(res => { resolveQuery = res }))

    const w = mountHost({ kind: 'home' })
    const rec = await getRec(w)
    rec.refresh()
    await flushPromises()
    w.unmount()
    resolveQuery(okResult([hit()]))
    await flushPromises()                           // 不抛错即通过
    expect(true).toBe(true)
  })
})

describe('错误码脱敏（六码 × 四语言，设计报告 §15.4）', () => {
  for (const locale of ALL_LOCALES) {
    for (const code of ALL_CODES) {
      it(`[${locale}] ${code} → 四语言脱敏文案，不泄露 message/路径/SQL`, async () => {
        setLanguage(locale)
        recommendQueryMock.mockResolvedValueOnce(failResult(code))
        const w = mountHost({ kind: 'home' })
        const rec = await getRec(w)
        rec.refresh()
        await flushPromises()
        expect(rec.state.errorCode).toBe(code)
        expect(rec.state.error).toBe(EXPECTED_ERROR_TEXT[code][locale])
        expect(rec.state.error).not.toContain('秘密内部路径')
        expect(rec.state.error).not.toContain('C:/secret')
        expect(rec.state.error).not.toContain('.sql')
        w.unmount()
      })
    }
  }
})

describe('IPC 克隆边界（修复：禁止 Vue Proxy 泄漏到 Electron IPC structured clone）', () => {
  it('IPC-CLONE-01：recommendQuery mock 内部执行 structuredClone(input)，首页 context 不抛错', async () => {
    recommendQueryMock.mockImplementation(async (input: any) => {
      structuredClone(input)
      return okResult([hit()])
    })
    const w = mountHost({ kind: 'home' })
    const rec = await getRec(w)
    rec.refresh()
    await flushPromises()
    expect(rec.state.hits).toHaveLength(1)
    expect(rec.state.errorCode).toBeNull()
    w.unmount()
  })

  it('IPC-CLONE-02：input 与 input.context 均不是 Vue Proxy（无 __v 内部属性）', async () => {
    recommendQueryMock.mockImplementation(async (input: any) => {
      structuredClone(input)
      structuredClone(input.context)
      expect(typeof input.context.kind).toBe('string')
      const ownKeys = Object.keys(input.context)
      expect(ownKeys.filter(k => k.startsWith('__v'))).toHaveLength(0)
      return okResult([hit()])
    })
    const w = mountHost({ kind: 'home' })
    const rec = await getRec(w)
    rec.refresh()
    await flushPromises()
    expect(rec.state.errorCode).toBeNull()
    w.unmount()
  })

  it('IPC-CLONE-03：传入 reactive context 时，IPC 收到稳定 plain snapshot', async () => {
    const reactiveCtx = vueReactive({ kind: 'home' })
    let capturedInput: any = null
    recommendQueryMock.mockImplementation(async (input: any) => {
      capturedInput = input
      structuredClone(input)
      structuredClone(input.context)
      return okResult([hit()])
    })
    const w = mountHost(reactiveCtx)
    const rec = await getRec(w)
    rec.refresh()
    await flushPromises()
    expect(capturedInput).toBeDefined()
    expect(capturedInput.context).toEqual({ kind: 'home' })
    expect(typeof capturedInput.context.kind).toBe('string')
    expect(rec.state.errorCode).toBeNull()
    w.unmount()
  })

  it('IPC-CLONE-04：context 在 loadSettings 等待期间变化，旧 snapshot 不发送', async () => {
    let resolveSettings: (v: any) => void = () => {}
    loadSettingsMock
      .mockImplementationOnce(() => new Promise(res => { resolveSettings = res }))
    const capturedContexts: any[] = []
    recommendQueryMock.mockImplementation(async (input: any) => {
      capturedContexts.push(JSON.parse(JSON.stringify(input.context)))
      return okResult([hit()])
    })

    const ctx = ref<RecommendationContext>({ kind: 'home' })
    const w = mountHost(ctx)
    const rec = await getRec(w)
    rec.refresh()
    await flushPromises()
    ctx.value = { kind: 'folder', folderId: 'f2', pageId: 'p2' }
    await flushPromises()
    resolveSettings({ recommendations: { enabled: true } } as any)
    await flushPromises()

    expect(capturedContexts).toHaveLength(1)
    expect(capturedContexts[0]).toMatchObject({ kind: 'folder', folderId: 'f2', pageId: 'p2' })
    expect(capturedContexts[0]).not.toMatchObject({ kind: 'home' })
    w.unmount()
  })

  it('IPC-CLONE-05：snapshot 构造异常时显示 DATABASE_ERROR，不调用 recommendQuery', async () => {
    const badCtx = { kind: 'resource', resourceType: 'games', resourceId: 'r1', pageId: 'g', big: BigInt(1) } as unknown as RecommendationContext
    const w = mountHost(badCtx)
    const rec = await getRec(w)
    rec.refresh()
    await flushPromises()
    expect(rec.state.errorCode).toBe('DATABASE_ERROR')
    expect(rec.state.loading).toBe(false)
    expect(recommendQueryMock).not.toHaveBeenCalled()
    w.unmount()
  })
})
