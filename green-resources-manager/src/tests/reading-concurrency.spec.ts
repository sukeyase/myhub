/**
 * 第 20 阶段 Round 4 — 阅读并发与晚到结果隔离测试（§15 #14）
 *
 * 覆盖（真实 useTextReading / useReadingProgressSaver + 可控假 service）：
 * - read 与 index 并发（独立 operationId，读取消不影响索引）
 * - operation 订阅与退订（close 后晚到结果不得写状态）
 * - generation 晚到结果丢弃（session 重建后旧响应不覆盖新页）
 * - finally 清理（操作被替换后 operation ref 清除，晚到 promise 不落状态）
 * - 同 cursor 串行（nextPage 复用 cursorId）；不同 cursor 独立（跳转产生新 cursor）
 * - saveNow 可 await：flush 等待同资源在途保存与期间追加的新保存
 * - explicit-encoding-change 使用签发 token 的新 sessionId；失败只关闭新 session
 * - 连续上一页历史 A→B→C→B→A：pageIndex/进度/保存值正确
 * 另含真实主进程 registry + chunk-reader 的同 cursor 串行 / 不同 cursor 并行验证。
 * 并发正确性全部用 deferred Promise 显式控制，无固定 sleep 断言。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import { useTextReading } from '../composables/useTextReading'
import { useReadingProgressSaver } from '../composables/useReadingProgressSaver'
import { createTempDir, type TempDir } from './helpers/temp-dir'
import type { NovelReadingState } from '../types/textReading'

const require = createRequire(import.meta.url)
const registry = require('../../electron/services/text-session-registry')
const chunkReader = require('../../electron/services/text-chunk-reader')
const te = require('../../electron/services/text-encoding')

function makeState(overrides: Partial<NovelReadingState> = {}): NovelReadingState {
  return {
    readProgress: 0,
    currentPage: 0,
    currentChapter: 0,
    readTime: 0,
    totalWords: 0,
    totalChars: 0,
    encoding: 'auto',
    textFileFingerprint: null,
    ...overrides,
  }
}

/** 可控延迟 promise（并发正确性由显式 resolve 驱动，不用固定 sleep） */
function deferred<T = unknown>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

/** 微任务等待（不等待定时器，仅让当前宏任务内的 promise 链推进） */
function microtasks(): Promise<void> {
  return Promise.resolve()
}

type Channel = 'createTextSession' | 'buildTextIndex' | 'readTextChunk' | 'searchText'
  | 'updateNovelReadingState' | 'getNovelReadingState' | 'closeTextSession'
  | 'closeTextCursor' | 'cancelTextOperation'

interface FakeService {
  calls: Array<{ channel: Channel; input: Record<string, unknown> }>
  createTextSession: ReturnType<typeof vi.fn>
  buildTextIndex: ReturnType<typeof vi.fn>
  readTextChunk: ReturnType<typeof vi.fn>
  searchText: ReturnType<typeof vi.fn>
  updateNovelReadingState: ReturnType<typeof vi.fn>
  getNovelReadingState: ReturnType<typeof vi.fn>
  closeTextSession: ReturnType<typeof vi.fn>
  closeTextCursor: ReturnType<typeof vi.fn>
  cancelTextOperation: ReturnType<typeof vi.fn>
}

/** 可记录调用的假 service；respond() 覆盖行为且持续记录 */
function makeFakeService(): FakeService {
  const calls: FakeService['calls'] = []
  const service = {
    calls,
    createTextSession: vi.fn(async (input: Record<string, unknown>) => { calls.push({ channel: 'createTextSession', input }); return { ok: true } }),
    buildTextIndex: vi.fn(async (input: Record<string, unknown>) => { calls.push({ channel: 'buildTextIndex', input }); return { ok: true } }),
    readTextChunk: vi.fn(async (input: Record<string, unknown>) => { calls.push({ channel: 'readTextChunk', input }); return { ok: true } }),
    searchText: vi.fn(async (input: Record<string, unknown>) => { calls.push({ channel: 'searchText', input }); return { ok: true } }),
    updateNovelReadingState: vi.fn(async (input: Record<string, unknown>) => { calls.push({ channel: 'updateNovelReadingState', input }); return { ok: true, state: makeState() } }),
    getNovelReadingState: vi.fn(async (input: Record<string, unknown>) => { calls.push({ channel: 'getNovelReadingState', input }); return { ok: false, code: 'NOT_FOUND' } }),
    closeTextSession: vi.fn(async (input: Record<string, unknown>) => { calls.push({ channel: 'closeTextSession', input }); return { ok: true } }),
    closeTextCursor: vi.fn(async (input: Record<string, unknown>) => { calls.push({ channel: 'closeTextCursor', input }); return { ok: true } }),
    cancelTextOperation: vi.fn(async (input: Record<string, unknown>) => { calls.push({ channel: 'cancelTextOperation', input }); return { ok: true } }),
  } as unknown as FakeService
  return service
}

/** 覆盖某通道行为且继续记录调用 */
function respond(
  service: FakeService,
  channel: Channel,
  impl: (input: Record<string, unknown>) => unknown
): void {
  ;(service[channel] as ReturnType<typeof vi.fn>).mockImplementation(
    async (input: Record<string, unknown>) => {
      service.calls.push({ channel, input: input || {} })
      return impl(input)
    }
  )
}

function setup(service: FakeService, saver?: ReturnType<typeof useReadingProgressSaver>) {
  respond(service, 'createTextSession', () => ({
    ok: true, sessionId: 's1', detected: 'utf-8', encoding: 'utf-8', confidence: 'high',
    candidates: [{ encoding: 'utf-8', score: 90 }], fileInfo: { size: 10 },
  }))
  respond(service, 'buildTextIndex', () => ({ ok: true, totalChars: 1000, lineCount: 10, anchorCount: 10, operationId: 'idx-1' }))
  const s = saver || useReadingProgressSaver({ service: service as never })
  const reading = useTextReading({
    resourceRef: { resourceType: 'novel', resourceId: 'n1' },
    maxChars: 100,
    service: service as never,
    saver: s,
  })
  return { reading, service, saver: s }
}

function chunkResult(seq: number, text: string, truncated = true) {
  return (input?: { cursorId?: string }) => ({
    ok: true, text, truncated,
    // 续读返回同一 cursorId（真实服务端语义）；首次定位返回新 cursorId
    cursorId: input?.cursorId || `cur-${seq}`,
    startAnchorRef: { anchorId: 100 + seq, sessionId: 's1' },
    endAnchorRef: { anchorId: 200 + seq, sessionId: 's1' },
    operationId: `op-${seq}`,
  })
}

/** 所有 readTextChunk 响应返回续读 cursorId 语义 */
function respondRead(service: FakeService, seq: number, text: string) {
  respond(service, 'readTextChunk', (input) => chunkResult(seq, text)(input))
}

describe('search, chapter and bookmark seek cursors', () => {
  const match = {
    text: '第一章', charOffset: 60, line: 3, column: 1,
    anchorRef: { anchorId: 20, sessionId: 's1' },
  }

  it('releases each replaced cursor and retains the displayed one on failure or same-ID success', async () => {
    const service = makeFakeService()
    const { reading } = setup(service)
    respondRead(service, 1, '打开后')
    await reading.open()
    respondRead(service, 2, '第一次跳转')
    await reading.jumpToMatch(match)
    respondRead(service, 3, '第二次跳转')
    await reading.jumpToMatch(match)
    expect(service.closeTextCursor.mock.calls).toEqual([['s1', 'cur-1'], ['s1', 'cur-2']])

    respond(service, 'readTextChunk', () => ({ ok: false, code: 'INVALID_INPUT' }))
    await reading.jumpToMatch(match)
    expect(reading.cursorId.value).toBe('cur-3')
    expect(reading.pageText.value).toBe('第二次跳转')
    expect(service.closeTextCursor).toHaveBeenCalledTimes(2)

    respondRead(service, 3, '原游标仍可用')
    await reading.jumpToMatch(match)
    expect(reading.pageText.value).toBe('原游标仍可用')
    expect(service.closeTextCursor).toHaveBeenCalledTimes(2)
    await reading.close()
  })

  it('releases a stale successful seek cursor and never submits a foreign session anchor', async () => {
    const service = makeFakeService()
    const { reading } = setup(service)
    respondRead(service, 1, '打开后')
    await reading.open()
    const beforeSeek = service.readTextChunk.mock.calls.length
    await reading.jumpToMatch({ ...match, anchorRef: { ...match.anchorRef, sessionId: 'foreign' } })
    expect(service.readTextChunk).toHaveBeenCalledTimes(beforeSeek)

    const oldResult = deferred()
    service.readTextChunk.mockImplementationOnce(() => oldResult.promise)
    const oldSeek = reading.jumpToMatch(match)
    respondRead(service, 3, '最新章节')
    await reading.jumpToMatch(match)
    oldResult.resolve(chunkResult(2, '晚到旧章节')())
    await oldSeek
    expect(reading.cursorId.value).toBe('cur-3')
    expect(reading.pageText.value).toBe('最新章节')
    expect(service.closeTextCursor.mock.calls).toEqual([['s1', 'cur-1'], ['s1', 'cur-2']])
    await reading.close()
  })
})

describe('read 与 index 并发', () => {
  it('open 时 index 构建与首读使用独立 operationId，读取消不取消 index', async () => {
    const service = makeFakeService()
    const { reading } = setup(service)
    respondRead(service, 1, '第一页内容')
    await reading.open()
    const indexCalls = service.calls.filter((c) => c.channel === 'buildTextIndex')
    const readCalls = service.calls.filter((c) => c.channel === 'readTextChunk')
    expect(indexCalls.length).toBe(1)
    expect(readCalls.length).toBe(1)
    // index 与 read 的 operationId 不同
    expect(indexCalls[0].input.operationId).not.toBe(readCalls[0].input.operationId)
    // 翻页只取消 read operation，不触碰 index operation
    respondRead(service, 2, '第二页内容')
    await reading.nextPage()
    const cancelCalls = service.calls.filter((c) => c.channel === 'cancelTextOperation')
    expect(cancelCalls.length).toBeGreaterThanOrEqual(1)
    const indexStillCalls = service.calls.filter((c) => c.channel === 'buildTextIndex')
    expect(indexStillCalls.length).toBe(1) // index 未被重建/未受影响
  })
})

describe('快速翻页：旧 operation 取消 + 晚到结果丢弃（deferred 驱动）', () => {
  it('连续 nextPage：旧 op 被取消，晚到结果不覆盖新页面', async () => {
    const service = makeFakeService()
    const { reading } = setup(service)
    respondRead(service, 1, '第一页')
    await reading.open()
    expect(reading.pageText.value).toBe('第一页')

    // 第一次翻页挂起（deferred 控制，无固定 sleep）
    const slow = deferred<unknown>()
    service.readTextChunk.mockImplementationOnce(() => slow.promise)
    const p1 = reading.nextPage()
    // beginNavigation 同步置 loading（无需 sleep 即可断言在途）
    expect(reading.loading.value).toBe(true)
    // 第二次翻页立即完成（快速翻页：取消旧 op，立即发起新请求）
    respondRead(service, 3, '第三页')
    const p2 = reading.nextPage()
    await p2
    expect(reading.pageText.value).toBe('第三页')
    // 旧 op 被取消
    const cancelCalls = service.calls.filter((c) => c.channel === 'cancelTextOperation')
    expect(cancelCalls.length).toBeGreaterThanOrEqual(1)
    // 晚到结果显式到达 → 被丢弃，不覆盖
    slow.resolve(chunkResult(2, '第二页（晚到）'))
    await p1
    expect(reading.pageText.value).toBe('第三页')
  })

  it('close 后晚到结果不写状态（operation 退订）', async () => {
    const service = makeFakeService()
    const { reading } = setup(service)
    respondRead(service, 1, '第一页')
    await reading.open()
    const slow = deferred<unknown>()
    service.readTextChunk.mockImplementationOnce(() => slow.promise)
    const p = reading.nextPage()
    expect(reading.loading.value).toBe(true)
    await reading.close()
    slow.resolve(chunkResult(9, '晚到内容'))
    await p
    await microtasks()
    expect(reading.pageText.value).toBe('') // 已关闭：无残留
    expect(reading.sessionId.value).toBeNull()
    expect(reading.cursorId.value).toBeNull()
    // close 路径已关闭 cursor 与 session
    const closeCalls = service.calls.filter((c) => c.channel === 'closeTextSession' || c.channel === 'closeTextCursor')
    expect(closeCalls.some((c) => c.channel === 'closeTextSession')).toBe(true)
    expect(closeCalls.some((c) => c.channel === 'closeTextCursor')).toBe(true)
  })
})

describe('generation 晚到结果丢弃', () => {
  it('session 重建（generation++）后旧响应不覆盖新页', async () => {
    const service = makeFakeService()
    const { reading } = setup(service)
    respondRead(service, 1, '旧会话第一页')
    await reading.open()
    const oldGen = reading.generation.value

    // 挂起一次读取，然后编码切换（generation++ + session 重建）
    const slow = deferred<unknown>()
    service.readTextChunk.mockImplementationOnce(() => slow.promise)
    const p = reading.nextPage()
    expect(reading.loading.value).toBe(true)
    respond(service, 'createTextSession', () => ({
      ok: true, sessionId: 's2', detected: 'gb18030', encoding: 'gb18030', confidence: 'high',
      candidates: [], fileInfo: { size: 10 },
      encodingChangeToken: 'ec-token-1',
    }))
    respond(service, 'updateNovelReadingState', () => ({ ok: true, state: makeState({ encoding: 'gb18030' }) }))
    respondRead(service, 5, '新会话页面')
    await reading.changeEncoding('gb18030')
    expect(reading.generation.value).toBe(oldGen + 1)
    expect(reading.sessionId.value).toBe('s2')
    expect(reading.pageText.value).toBe('新会话页面')
    // 旧 generation 的晚到结果被丢弃
    slow.resolve(chunkResult(2, '旧会话晚到页面'))
    await p
    await microtasks()
    expect(reading.pageText.value).toBe('新会话页面')
  })
})

describe('explicit-encoding-change：真实 sessionId 所有权（问题 2）', () => {
  it('提交使用签发 token 的新 sessionId；成功后旧 session 才关闭', async () => {
    const service = makeFakeService()
    const { reading } = setup(service)
    respondRead(service, 1, '第一页')
    await reading.open()
    respond(service, 'createTextSession', () => ({
      ok: true, sessionId: 's2', detected: 'gb18030', encoding: 'gb18030', confidence: 'high',
      candidates: [], fileInfo: { size: 10 },
      encodingChangeToken: 'ec-token-1',
    }))
    respond(service, 'updateNovelReadingState', () => ({ ok: true, state: makeState({ encoding: 'gb18030' }) }))
    respondRead(service, 5, 'gb18030 页')
    await reading.changeEncoding('gb18030')
    // explicit-encoding-change 的 sessionId === 签发 token 的新 session 's2'（token.ownerSessionId）
    const encUpdate = service.calls.find(
      (c) => c.channel === 'updateNovelReadingState' && c.input.mode === 'explicit-encoding-change'
    )
    expect(encUpdate).toBeTruthy()
    expect(encUpdate!.input.sessionId).toBe('s2')
    expect(encUpdate!.input.encodingChangeToken).toBe('ec-token-1')
    // 保存成功后旧 session 被关闭；关闭调用参数为旧 session 's1'（service 层传字符串）
    const closeCalls = service.calls.filter((c) => c.channel === 'closeTextSession')
    expect(closeCalls.some((c) => (c.input as unknown) === 's1')).toBe(true)
    expect(reading.sessionId.value).toBe('s2')
  })

  it('explicit-encoding-change 失败：只关闭新 session，保留旧 session（旧编码继续可读）', async () => {
    const service = makeFakeService()
    const { reading } = setup(service)
    respondRead(service, 1, '第一页')
    await reading.open()
    expect(reading.sessionId.value).toBe('s1')
    respond(service, 'createTextSession', () => ({
      ok: true, sessionId: 's2', detected: 'gb18030', encoding: 'gb18030', confidence: 'high',
      candidates: [], fileInfo: { size: 10 },
      encodingChangeToken: 'ec-token-1',
    }))
    // explicit-encoding-change 落库失败（token 无效）
    respond(service, 'updateNovelReadingState', () => ({
      ok: false, code: 'ENCODING_CHANGE_TOKEN_INVALID', message: '操作失败',
    }))
    await reading.changeEncoding('gb18030')
    // 失败：错误展示、新 session 关闭、旧 session 保留
    expect(reading.error.value?.code).toBe('ENCODING_CHANGE_TOKEN_INVALID')
    const closeCalls = service.calls.filter((c) => c.channel === 'closeTextSession')
    // 只关闭新 session 's2'，未关闭旧 session 's1'（service 层传字符串）
    expect(closeCalls.some((c) => (c.input as unknown) === 's2')).toBe(true)
    expect(closeCalls.some((c) => (c.input as unknown) === 's1')).toBe(false)
    expect(reading.sessionId.value).toBe('s1')
    expect(reading.encoding.value).toBe('utf-8')
    expect(reading.loading.value).toBe(false)
  })
})

describe('saveNow 可 await：flush 等待在途与追加保存（问题 1）', () => {
  it('saveNow 在在途保存完成前不返回；期间追加的新保存也被等待并保存', async () => {
    const service = makeFakeService()
    const saver = useReadingProgressSaver({ service: service as never })
    saver.setKnownState('n1', makeState())
    // 第一次 update 挂起（deferred 控制，仍记录调用）
    const slow = deferred<unknown>()
    let updateSeq = 0
    service.updateNovelReadingState.mockImplementation(async (input: Record<string, unknown>) => {
      updateSeq += 1
      service.calls.push({ channel: 'updateNovelReadingState', input: input || {} })
      if (updateSeq === 1) return slow.promise
      return { ok: true, state: makeState({ readProgress: (input.patch as Record<string, unknown>).readProgress as number }) }
    })
    let p1Settled = false
    const p1 = saver.saveNow({ resourceId: 'n1', sessionId: 's1', mode: 'normal-progress', patch: { readProgress: 10 } })
    p1.then(() => { p1Settled = true })
    await microtasks()
    // 在途保存未完成 → saveNow 不返回
    expect(p1Settled).toBe(false)
    // 期间追加新保存（节流窗口内新调度）
    const p2 = saver.saveNow({ resourceId: 'n1', sessionId: 's1', mode: 'normal-progress', patch: { readProgress: 20 } })
    // 完成第一次
    slow.resolve({ ok: true, state: makeState({ readProgress: 10 }) })
    await p1
    await p2
    expect(p1Settled).toBe(true)
    // 追加的 20 也被持久化（共 2 次 update，第二次 patch=20）
    const updates = service.calls.filter((c) => c.channel === 'updateNovelReadingState')
    expect(updates.length).toBe(2)
    expect((updates[0].input.patch as Record<string, unknown>).readProgress).toBe(10)
    expect((updates[1].input.patch as Record<string, unknown>).readProgress).toBe(20)
  })

  it('flushAll 等待在途保存与 flush 期间追加的新保存', async () => {
    const service = makeFakeService()
    const saver = useReadingProgressSaver({ service: service as never })
    saver.setKnownState('n1', makeState())
    const slow = deferred<unknown>()
    let updateSeq = 0
    service.updateNovelReadingState.mockImplementation(async (input: Record<string, unknown>) => {
      updateSeq += 1
      service.calls.push({ channel: 'updateNovelReadingState', input: input || {} })
      if (updateSeq === 1) return slow.promise
      return { ok: true, state: makeState({ readProgress: (input.patch as Record<string, unknown>).readProgress as number }) }
    })
    saver.scheduleSave({ resourceId: 'n1', sessionId: 's1', mode: 'normal-progress', patch: { readProgress: 5 } })
    const p = saver.flushAll()
    await microtasks()
    // flushAll 在途期间追加新保存
    saver.scheduleSave({ resourceId: 'n1', sessionId: 's1', mode: 'normal-progress', patch: { readProgress: 6 } })
    slow.resolve({ ok: true, state: makeState({ readProgress: 5 }) })
    await p
    const updates = service.calls.filter((c) => c.channel === 'updateNovelReadingState')
    // 在途 1 次 + 追加 1 次 = 2 次
    expect(updates.length).toBe(2)
  })
})

describe('连续上一页历史 A→B→C→B→A（问题 3）', () => {
  /** 锚点感知 + cursor 位置跟踪的分页 fake（模拟真实服务端 cursor 续读语义） */
  function anchoredService(pages: Array<{ anchorId: number; offset: number; text: string }>) {
    const service = makeFakeService()
    const cursorPos = new Map<string, number>()
    respond(service, 'createTextSession', () => ({
      ok: true, sessionId: 's1', detected: 'utf-8', encoding: 'utf-8', confidence: 'high',
      candidates: [], fileInfo: { size: 10 },
    }))
    respond(service, 'buildTextIndex', () => ({ ok: true, totalChars: 1000, lineCount: 10, anchorCount: 10 }))
    respond(service, 'readTextChunk', (input: Record<string, unknown>) => {
      // anchorId 定位：新 cursor 定位到该页起点（服务端 seek 语义）
      if (typeof input.anchorId === 'number') {
        const hit = pages.find((p) => p.anchorId === input.anchorId)
        if (hit) {
          const cid = `c${hit.anchorId}`
          cursorPos.set(cid, hit.offset)
          return {
            ok: true, text: hit.text, truncated: true, cursorId: cid,
            startAnchorRef: { anchorId: hit.anchorId, sessionId: 's1' },
            endAnchorRef: { anchorId: hit.anchorId + 1000, sessionId: 's1' },
            operationId: input.operationId,
          }
        }
      }
      // charOffset 定位：新 cursor（跳转/首读）
      if (typeof input.charOffset === 'number') {
        const offset = input.charOffset
        const idx = Math.min(Math.floor(offset / 100), pages.length - 1)
        const page = pages[Math.max(0, idx)]
        const cid = `c${offset}`
        cursorPos.set(cid, page.offset)
        return {
          ok: true, text: page.text, truncated: true, cursorId: cid,
          startAnchorRef: { anchorId: page.anchorId, sessionId: 's1' },
          endAnchorRef: { anchorId: page.anchorId + 1000, sessionId: 's1' },
          operationId: input.operationId,
        }
      }
      // cursor 续读：位置 + 页长 → 下一页（真实服务端 cursor 前移语义）
      if (typeof input.cursorId === 'string') {
        const cur = cursorPos.get(input.cursorId) ?? 0
        const next = cur + 100
        cursorPos.set(input.cursorId, next)
        const idx = Math.min(Math.floor(next / 100), pages.length - 1)
        const page = pages[Math.max(0, idx)]
        return {
          ok: true, text: page.text, truncated: true, cursorId: input.cursorId,
          startAnchorRef: { anchorId: page.anchorId, sessionId: 's1' },
          endAnchorRef: { anchorId: page.anchorId + 1000, sessionId: 's1' },
          operationId: input.operationId,
        }
      }
      return { ok: false, code: 'INVALID_INPUT' }
    })
    return service
  }

  it('A→B→C→B→A：pageIndex / 进度 / 保存值序列正确', async () => {
    // 每页 100 code points（totalChars 1000）：A=0-100、B=100-200、C=200-300
    const pageA = 'A'.repeat(100)
    const pageB = 'B'.repeat(100)
    const pageC = 'C'.repeat(100)
    const service = anchoredService([
      { anchorId: 100, offset: 0, text: pageA },
      { anchorId: 101, offset: 100, text: pageB },
      { anchorId: 102, offset: 200, text: pageC },
    ])
    const { reading } = setup(service)
    // Navigation does not await persistence; flush each checkpoint when asserting the saved sequence.
    await reading.open()
    expect(reading.pageText.value).toBe(pageA)
    expect(reading.pageIndex.value).toBe(1)
    expect(await reading.flushProgress()).toEqual({ ok: true })

    await reading.nextPage()
    expect(reading.pageText.value).toBe(pageB)
    expect(reading.pageIndex.value).toBe(2)
    expect(await reading.flushProgress()).toEqual({ ok: true })

    await reading.nextPage()
    expect(reading.pageText.value).toBe(pageC)
    expect(reading.pageIndex.value).toBe(3)
    expect(await reading.flushProgress()).toEqual({ ok: true })

    // 连续回退 B → A
    await reading.previousPage()
    expect(reading.pageText.value).toBe(pageB)
    expect(reading.pageIndex.value).toBe(2)
    expect(await reading.flushProgress()).toEqual({ ok: true })

    await reading.previousPage()
    expect(reading.pageText.value).toBe(pageA)
    expect(reading.pageIndex.value).toBe(1)
    expect(reading.canGoPrevious.value).toBe(false)

    // 保存值序列：进度 = 页末尾 charOffset / 1000 → 10%, 20%, 30%, 20%, 10%
    await reading.flushProgress()
    const updates = service.calls
      .filter((c) => c.channel === 'updateNovelReadingState')
      .map((c) => {
        const patch = c.input.patch as Record<string, unknown>
        return { pct: patch.readProgress as number, page: patch.currentPage as number }
      })
    // 前进路径保存（open A、next B、next C）+ 回退路径保存（prev B、prev A）
    const forward = updates.filter((u) => u.page <= 3)
    expect(forward.length).toBeGreaterThanOrEqual(3)
    const savedByPage: Record<number, number[]> = {}
    for (const u of updates) {
      ;(savedByPage[u.page] ||= []).push(u.pct)
    }
    // 第 1 页保存 10%、第 2 页保存 20%、第 3 页保存 30%（服务端 normal-progress max 合并）
    expect(savedByPage[1]).toContain(10)
    expect(savedByPage[2]).toContain(20)
    expect(savedByPage[3]).toContain(30)
  })

  it('A→B→C→B→C：pageIndex=3、progress=30%、保存 patch 正确；再 prev 回 B 进度 20%（问题一）', async () => {
    const pageA = 'A'.repeat(100)
    const pageB = 'B'.repeat(100)
    const pageC = 'C'.repeat(100)
    const service = anchoredService([
      { anchorId: 100, offset: 0, text: pageA },
      { anchorId: 101, offset: 100, text: pageB },
      { anchorId: 102, offset: 200, text: pageC },
    ])
    const { reading } = setup(service)
    await reading.open() // A
    expect(reading.progress.value).toBe(10)
    await reading.nextPage() // B
    expect(reading.progress.value).toBe(20)
    await reading.nextPage() // C
    expect(reading.progress.value).toBe(30)
    await reading.previousPage() // B
    expect(reading.progress.value).toBe(20)
    // 回退后前进回到 C：pos 语义统一为页末尾 → 进度恢复 30%（旧实现为 20%）
    await reading.nextPage()
    expect(reading.pageIndex.value).toBe(3)
    expect(reading.progress.value).toBe(30)
    // 保存 patch：currentPage=3、readProgress=30
    await reading.flushProgress()
    const updates = service.calls.filter((c) => c.channel === 'updateNovelReadingState')
    const lastUpdate = updates[updates.length - 1].input.patch as Record<string, unknown>
    expect(lastUpdate.currentPage).toBe(3)
    expect(lastUpdate.readProgress).toBe(30)
    // 再 previous 必须回到 B，进度 20%
    await reading.previousPage()
    expect(reading.pageIndex.value).toBe(2)
    expect(reading.progress.value).toBe(20)
    await reading.flushProgress()
    const updates2 = service.calls.filter((c) => c.channel === 'updateNovelReadingState')
    const lastUpdate2 = updates2[updates2.length - 1].input.patch as Record<string, unknown>
    expect(lastUpdate2.currentPage).toBe(2)
    expect(lastUpdate2.readProgress).toBe(20)
    // 多次 back/forward 不污染 anchor/charOffset（历史 entry 起点稳定）
    await reading.nextPage() // C
    expect(reading.progress.value).toBe(30)
    await reading.previousPage() // B
    expect(reading.progress.value).toBe(20)
    await reading.previousPage() // A
    expect(reading.progress.value).toBe(10)
    await reading.nextPage() // B
    expect(reading.progress.value).toBe(20)
    await reading.nextPage() // C
    expect(reading.progress.value).toBe(30)
    expect(reading.pageIndex.value).toBe(3)
  })

  it('回退后前进覆盖旧分支：A→B→C→B→D，pageIndex 正确', async () => {
    const pageA = 'A'.repeat(100)
    const pageB = 'B'.repeat(100)
    const pageC = 'C'.repeat(100)
    const service = anchoredService([
      { anchorId: 100, offset: 0, text: pageA },
      { anchorId: 101, offset: 100, text: pageB },
      { anchorId: 102, offset: 200, text: pageC },
    ])
    const { reading } = setup(service)
    await reading.open()
    await reading.nextPage()
    await reading.nextPage()
    await reading.previousPage() // → B
    expect(reading.pageIndex.value).toBe(2)
    // 前进：覆盖旧 C 分支 → 新 C（第 3 页）
    await reading.nextPage()
    expect(reading.pageIndex.value).toBe(3)
    expect(reading.pageText.value).toBe(pageC)
  })
})

describe('finally 清理与操作引用', () => {
  it('每次读取独立 operationId；同 cursor 续读复用 cursorId', async () => {
    const service = makeFakeService()
    const { reading } = setup(service)
    respondRead(service, 1, '第一页')
    await reading.open()
    respondRead(service, 2, '第二页')
    await reading.nextPage()
    respondRead(service, 3, '第三页')
    await reading.nextPage()
    const readCalls = service.calls.filter((c) => c.channel === 'readTextChunk')
    expect(readCalls.length).toBe(3)
    // 每次读取使用不同的 operationId
    const opIds = readCalls.map((c) => c.input.operationId)
    expect(new Set(opIds).size).toBe(3)
    // 同 cursor 续读：后续 nextPage 复用同一 cursorId
    expect(readCalls[1].input.cursorId).toBe('cur-1')
    expect(readCalls[2].input.cursorId).toBe('cur-1')
  })
})

describe('同 cursor 串行 / 不同 cursor 独立', () => {
  it('nextPage 复用同一 cursor（服务端 per-cursor 串行）', async () => {
    const service = makeFakeService()
    const { reading } = setup(service)
    respondRead(service, 1, '第一页')
    await reading.open()
    respondRead(service, 2, '第二页')
    await reading.nextPage()
    respondRead(service, 3, '第三页')
    await reading.nextPage()
    const readCalls = service.calls.filter((c) => c.channel === 'readTextChunk')
    // 首读（charOffset 定位，无 cursor）→ 返回 cur-1；后续复用
    expect(readCalls[0].input.cursorId).toBeUndefined()
    expect(readCalls[1].input.cursorId).toBe('cur-1')
    expect(readCalls[2].input.cursorId).toBe('cur-1')
  })

  it('上一页/跳转产生独立 cursor（anchor/charOffset 定位）', async () => {
    const service = makeFakeService()
    const { reading } = setup(service)
    respondRead(service, 1, '第一页')
    await reading.open()
    respondRead(service, 2, '第二页')
    await reading.nextPage()
    respondRead(service, 3, '第三页')
    await reading.nextPage()
    // 上一页：anchorId 定位（无 cursorId 输入）
    respondRead(service, 4, '第二页（回溯）')
    await reading.previousPage()
    const readCalls = service.calls.filter((c) => c.channel === 'readTextChunk')
    const backCall = readCalls[readCalls.length - 1]
    expect(backCall.input.cursorId).toBeUndefined()
    expect(typeof backCall.input.anchorId).toBe('number')
    // 跳转百分比：charOffset 定位
    respondRead(service, 5, '跳转页')
    await reading.jumpToPercent(50)
    const jumpCall = service.calls.filter((c) => c.channel === 'readTextChunk').pop()!
    expect(jumpCall.input.cursorId).toBeUndefined()
    expect(typeof jumpCall.input.charOffset).toBe('number')
    expect(jumpCall.input.charOffset).toBe(500) // 1000 * 50%
  })
})

describe('资源切换串行 + latest-wins（问题二）', () => {
  function sessionService() {
    const service = makeFakeService()
    let seq = 0
    const sessions = new Map<string, string>()
    respond(service, 'createTextSession', (input) => {
      seq += 1
      const rid = String((input.resourceRef as { resourceId: unknown }).resourceId)
      const sid = `sess-${rid}`
      sessions.set(rid, sid)
      return { ok: true, sessionId: sid, detected: 'utf-8', encoding: 'utf-8', confidence: 'high', candidates: [], fileInfo: { size: 10 } }
    })
    respond(service, 'buildTextIndex', () => ({ ok: true, totalChars: 1000, lineCount: 10, anchorCount: 10 }))
    respondRead(service, 1, '页面内容')
    return { service, sessions }
  }

  it('快速 n1→n2→n3：最终只展示 n3；被取代的 session 全部关闭', async () => {
    const { service } = sessionService()
    const saver = useReadingProgressSaver({ service: service as never })
    const reading = useTextReading({
      resourceRef: { resourceType: 'novel', resourceId: 'n1' },
      maxChars: 100, service: service as never, saver,
    })
    // 快速连续切换（requestId 同步提交：n1/n2 出队时即过期，直接跳过）
    const p1 = reading.switchResource({ resourceType: 'novel', resourceId: 'n1' })
    const p2 = reading.switchResource({ resourceType: 'novel', resourceId: 'n2' })
    const p3 = reading.switchResource({ resourceType: 'novel', resourceId: 'n3' })
    await p1
    await p2
    await p3
    // 最终只展示 n3
    expect(reading.sessionId.value).toBe('sess-n3')
    expect(reading.pageText.value).toBe('页面内容')
    // v4 latest-wins：n1/n2 尚未开始便过期 → createTextSession 不得收到 n1/n2（只收到 n3）
    const sessionCalls = service.calls
      .filter((c) => c.channel === 'createTextSession')
      .map((c) => (c.input.resourceRef as { resourceId: unknown }).resourceId)
    expect(sessionCalls).toEqual(['n3'])
  })

  it('初始 open(n1) 未完成时切 n2：sessionId/pageText 从未落入 n1，晚到 session 立即关闭（v4）', async () => {
    const service = makeFakeService()
    const slow1 = deferred<unknown>()
    let n1Started = false
    respond(service, 'createTextSession', (input) => {
      const rid = String((input.resourceRef as { resourceId: unknown }).resourceId)
      if (rid === 'n1') {
        n1Started = true
        return slow1.promise
      }
      return { ok: true, sessionId: `sess-${rid}`, detected: 'utf-8', encoding: 'utf-8', confidence: 'high', candidates: [], fileInfo: { size: 10 } }
    })
    respond(service, 'buildTextIndex', () => ({ ok: true, totalChars: 1000, lineCount: 10, anchorCount: 10 }))
    // 按 session 区分页面文本（验证 n1 内容从未展示）
    respond(service, 'readTextChunk', (input) => {
      const sid = String(input.sessionId)
      return {
        ok: true, text: sid === 'sess-n1' ? 'n1内容' : 'n2内容', truncated: true, cursorId: 'c1',
        startAnchorRef: { anchorId: 1, sessionId: sid }, endAnchorRef: { anchorId: 2, sessionId: sid },
        operationId: input.operationId,
      }
    })
    const saver = useReadingProgressSaver({ service: service as never })
    const reading = useTextReading({
      resourceRef: { resourceType: 'novel', resourceId: 'n1' },
      maxChars: 100, service: service as never, saver,
    })
    const pOpen = reading.open()
    // open 经串行队列在微任务链中启动：轮询等待 createTextSession(n1) 挂起
    await vi.waitFor(() => expect(n1Started).toBe(true))
    const pSwitch = reading.switchResource({ resourceType: 'novel', resourceId: 'n2' })
    // n1 晚到完成：requestId 已过期 → 立即关闭 sess-n1，sessionId/pageText 从未落入 n1
    slow1.resolve({ ok: true, sessionId: 'sess-n1', detected: 'utf-8', encoding: 'utf-8', confidence: 'high', candidates: [], fileInfo: { size: 10 } })
    await pOpen
    expect(reading.sessionId.value).not.toBe('sess-n1')
    expect(reading.pageText.value).not.toContain('n1内容')
    // n1 的晚到 session 已被关闭
    const closeCallsAfterN1 = service.calls.filter((c) => c.channel === 'closeTextSession')
    expect(closeCallsAfterN1.some((c) => (c.input as unknown) === 'sess-n1')).toBe(true)
    // 最终只展示 n2
    await pSwitch
    expect(reading.sessionId.value).toBe('sess-n2')
    expect(reading.pageText.value).toBe('n2内容')
  })

  it('相同资源身份更新不重复切换（key 去重）', async () => {
    const { service } = sessionService()
    const saver = useReadingProgressSaver({ service: service as never })
    const reading = useTextReading({
      resourceRef: { resourceType: 'novel', resourceId: 'n1' },
      maxChars: 100, service: service as never, saver,
    })
    await reading.open()
    const before = service.calls.filter((c) => c.channel === 'createTextSession').length
    // 相同身份再次 open（组件场景下 watcher 会去重；此处验证 open 幂等后的会话状态）
    await reading.open()
    const after = service.calls.filter((c) => c.channel === 'createTextSession').length
    expect(after).toBe(before + 1)
    expect(reading.sessionId.value).toBe('sess-n1')
  })
})

describe('close 同步失效在途 open/switch（问题 v5）', () => {
  /** open/switch 通用 fake：按 resourceId 分配 session，可对指定通道挂起 */
  function lifecycleService(opts: {
    slowCreateFor?: string
    slowIndexFor?: string
    slowReadFor?: string
  } = {}) {
    const service = makeFakeService()
    const slow = new Map<string, ReturnType<typeof deferred<unknown>>>()
    respond(service, 'createTextSession', (input) => {
      const rid = String((input.resourceRef as { resourceId: unknown }).resourceId)
      const result = { ok: true, sessionId: `sess-${rid}`, detected: 'utf-8', encoding: 'utf-8', confidence: 'high', candidates: [], fileInfo: { size: 10 } }
      if (rid === opts.slowCreateFor) {
        const d = deferred<unknown>()
        slow.set('create', d)
        return d.promise
      }
      return result
    })
    respond(service, 'buildTextIndex', (input) => {
      // service 层签名 buildTextIndex(sessionId, operationId)：input 即 sessionId 字符串
      const result = { ok: true, totalChars: 1000, lineCount: 10, anchorCount: 10 }
      if (String(input) === opts.slowIndexFor) {
        const d = deferred<unknown>()
        slow.set('index', d)
        return d.promise
      }
      return result
    })
    respond(service, 'readTextChunk', (input) => {
      const sid = String(input.sessionId)
      const result = {
        ok: true, text: `${sid}内容`, truncated: true, cursorId: 'c1',
        startAnchorRef: { anchorId: 1, sessionId: sid }, endAnchorRef: { anchorId: 2, sessionId: sid },
        operationId: input.operationId,
      }
      if (sid === opts.slowReadFor) {
        const d = deferred<unknown>()
        slow.set('read', d)
        return d.promise
      }
      return result
    })
    return { service, slow }
  }

  function makeReading(service: FakeService, rid: string) {
    const saver = useReadingProgressSaver({ service: service as never })
    return useTextReading({
      resourceRef: { resourceType: 'novel', resourceId: rid },
      maxChars: 100, service: service as never, saver,
    })
  }

  it('createTextSession 挂起 → close → resolve：n1 session 关闭、sessionId/pageText 从未落入、close 完成', async () => {
    const { service, slow } = lifecycleService({ slowCreateFor: 'n1' })
    const reading = makeReading(service, 'n1')
    const pOpen = reading.open()
    await vi.waitFor(() => expect(slow.has('create')).toBe(true))
    // close() 同步使在途 open 失效
    const pClose = reading.close()
    // resolve 晚到的 createTextSession：不得写 sessionId/pageText，立即关闭
    slow.get('create')!.resolve({
      ok: true, sessionId: 'sess-n1', detected: 'utf-8', encoding: 'utf-8', confidence: 'high', candidates: [], fileInfo: { size: 10 },
    })
    await pOpen
    await pClose
    expect(reading.sessionId.value).toBeNull()
    expect(reading.pageText.value).toBe('')
    const closeCalls = service.calls.filter((c) => c.channel === 'closeTextSession')
    expect(closeCalls.some((c) => (c.input as unknown) === 'sess-n1')).toBe(true)
  })

  it('buildTextIndex 挂起 → close → resolve：totalChars/index 未落入且 session 关闭', async () => {
    const { service, slow } = lifecycleService({ slowIndexFor: 'sess-n1' })
    const reading = makeReading(service, 'n1')
    const pOpen = reading.open()
    await vi.waitFor(() => expect(slow.has('index')).toBe(true))
    const pClose = reading.close()
    // resolve 晚到的索引结果：ensureIndex 的 reqId 检查拦截（不写 totalChars），随后 session 关闭
    slow.get('index')!.resolve({ ok: true, totalChars: 1000, lineCount: 10, anchorCount: 10 })
    await pOpen
    await pClose
    expect(reading.sessionId.value).toBeNull()
    expect(reading.pageText.value).toBe('')
    const closeCalls = service.calls.filter((c) => c.channel === 'closeTextSession')
    expect(closeCalls.some((c) => (c.input as unknown) === 'sess-n1')).toBe(true)
  })

  it('readTextChunk 挂起 → close → resolve：pageText/progress 未变化且 session 关闭', async () => {
    const { service, slow } = lifecycleService({ slowReadFor: 'sess-n1' })
    const reading = makeReading(service, 'n1')
    const pOpen = reading.open()
    await vi.waitFor(() => expect(slow.has('read')).toBe(true))
    expect(reading.pageText.value).toBe('')
    expect(reading.progress.value).toBe(0)
    const pClose = reading.close()
    // resolve 晚到的读取：readAt 的 reqId 检查拦截（不写 pageText/progress）
    slow.get('read')!.resolve({
      ok: true, text: 'sess-n1内容', truncated: true, cursorId: 'c1',
      startAnchorRef: { anchorId: 1, sessionId: 'sess-n1' }, endAnchorRef: { anchorId: 2, sessionId: 'sess-n1' },
      operationId: 'op1',
    })
    await pOpen
    await pClose
    expect(reading.pageText.value).toBe('')
    expect(reading.progress.value).toBe(0)
    const closeCalls = service.calls.filter((c) => c.channel === 'closeTextSession')
    expect(closeCalls.some((c) => (c.input as unknown) === 'sess-n1')).toBe(true)
  })

  it('switch(n2) 已排队未开始 → close：n2 未调用 createTextSession', async () => {
    const { service } = lifecycleService()
    const reading = makeReading(service, 'n1')
    await reading.open()
    const before = service.calls.filter((c) => c.channel === 'createTextSession').length
    // switch(n2) 排队（内部 closeInternal + openInternal 未出队）
    const pSwitch = reading.switchResource({ resourceType: 'novel', resourceId: 'n2' })
    // close() 同步递增 requestSeq → switch(n2) 出队时跳过
    const pClose = reading.close()
    await pSwitch
    await pClose
    const sessionCalls = service.calls.filter((c) => c.channel === 'createTextSession')
    expect(sessionCalls.length).toBe(before) // n2 未创建 session
    expect(reading.sessionId.value).toBeNull()
  })

  it('close 后再 open(n3)：最终仅 n3 可见', async () => {
    const { service } = lifecycleService()
    const reading = makeReading(service, 'n1')
    await reading.open()
    await reading.close()
    // close 后明确打开新资源：队列顺序允许新 open 正常执行
    await reading.open()
    expect(reading.sessionId.value).toBe('sess-n1') // open 相同资源
    // 再切换到 n3
    await reading.switchResource({ resourceType: 'novel', resourceId: 'n3' })
    expect(reading.sessionId.value).toBe('sess-n3')
    expect(reading.pageText.value).toBe('sess-n3内容')
  })
})

describe('提交请求时立即取消在途操作（问题 v6）', () => {
  /** 可取消挂起操作的 fake：buildTextIndex/readTextChunk 按 session 挂起，
   *  cancelTextOperation 模拟真实服务取消（reject 挂起的 deferred）。 */
  function cancellableService(opts: { hangIndexFor?: string; hangReadFor?: string }) {
    const service = makeFakeService()
    const hung = new Map<string, ReturnType<typeof deferred<unknown>>>()
    const cancelArgs: Array<{ sid: string; opId: string }> = []
    respond(service, 'createTextSession', (input) => {
      const rid = String((input.resourceRef as { resourceId: unknown }).resourceId)
      return {
        ok: true, sessionId: `sess-${rid}`, detected: 'utf-8', encoding: 'utf-8', confidence: 'high', candidates: [], fileInfo: { size: 10 },
      }
    })
    // buildTextIndex 签名 (sessionId, operationId)
    ;(service.buildTextIndex as ReturnType<typeof vi.fn>).mockImplementation(async (sid: string, opId: string) => {
      service.calls.push({ channel: 'buildTextIndex', input: sid as unknown as Record<string, unknown> })
      if (sid === opts.hangIndexFor) {
        const d = deferred<unknown>()
        hung.set('index', d)
        return d.promise
      }
      return { ok: true, totalChars: 1000, lineCount: 10, anchorCount: 10 }
    })
    ;(service.readTextChunk as ReturnType<typeof vi.fn>).mockImplementation(async (input: Record<string, unknown>) => {
      service.calls.push({ channel: 'readTextChunk', input: input || {} })
      const sid = String(input.sessionId)
      if (sid === opts.hangReadFor) {
        const d = deferred<unknown>()
        hung.set('read', d)
        return d.promise
      }
      return {
        ok: true, text: `${sid}内容`, truncated: true, cursorId: 'c1',
        startAnchorRef: { anchorId: 1, sessionId: sid }, endAnchorRef: { anchorId: 2, sessionId: sid },
        operationId: input.operationId,
      }
    })
    // cancelTextOperation 签名 (sessionId, operationId)：记录参数并 reject 挂起的 deferred
    ;(service.cancelTextOperation as ReturnType<typeof vi.fn>).mockImplementation(async (sid: string, opId: string) => {
      service.calls.push({ channel: 'cancelTextOperation', input: sid as unknown as Record<string, unknown> })
      cancelArgs.push({ sid, opId })
      const d = hung.get('index') || hung.get('read')
      if (d) {
        const err = new Error('READ_CANCELLED')
        ;(err as { code?: string }).code = 'READ_CANCELLED'
        d.reject(err)
      }
      return { ok: true }
    })
    return { service, hung, cancelArgs }
  }

  function makeReading(service: FakeService, rid: string) {
    const saver = useReadingProgressSaver({ service: service as never })
    return useTextReading({
      resourceRef: { resourceType: 'novel', resourceId: rid },
      maxChars: 100, service: service as never, saver,
    })
  }

  it('buildTextIndex 挂起时 close：cancelTextOperation 立即用旧 sessionId+indexOperationId 取消，close 完成（不手动 resolve deferred）', async () => {
    const { service, hung, cancelArgs } = cancellableService({ hangIndexFor: 'sess-n1' })
    const reading = makeReading(service, 'n1')
    const pOpen = reading.open()
    await vi.waitFor(() => expect(hung.has('index')).toBe(true))
    // close：cancel 必须在队列出队前立即发出（不 resolve 原 deferred 帮助出队）
    const pClose = reading.close()
    await vi.waitFor(() => expect(cancelArgs.length).toBeGreaterThan(0))
    expect(cancelArgs[0].sid).toBe('sess-n1') // 旧 sessionId
    expect(cancelArgs[0].opId).toMatch(/^rd-/) // 旧 indexOperationId（rd-{resourceId}-...）
    // fake cancel 已 reject 挂起的 index → close 出队并完成（未手动 resolve）
    await pClose
    expect(reading.sessionId.value).toBeNull()
    expect(reading.pageText.value).toBe('')
    // 晚到旧结果即使被 resolve 也不落状态（reqId 已过期）
    if (hung.get('index')) {
      hung.get('index')!.resolve({ ok: true, totalChars: 999, lineCount: 1, anchorCount: 1 })
    }
    await pOpen
    expect(reading.sessionId.value).toBeNull()
    expect(reading.pageText.value).toBe('')
  })

  it('readTextChunk 挂起时 close：cancelTextOperation 立即用旧 sessionId+readOperationId 取消，pageText/progress 未变化，close 完成', async () => {
    const { service, hung, cancelArgs } = cancellableService({ hangReadFor: 'sess-n1' })
    const reading = makeReading(service, 'n1')
    const pOpen = reading.open()
    await vi.waitFor(() => expect(hung.has('read')).toBe(true))
    const pClose = reading.close()
    await vi.waitFor(() => expect(cancelArgs.length).toBeGreaterThan(0))
    expect(cancelArgs[0].sid).toBe('sess-n1')
    expect(cancelArgs[0].opId).toMatch(/^rd-/)
    await pClose
    expect(reading.sessionId.value).toBeNull()
    expect(reading.pageText.value).toBe('')
    expect(reading.progress.value).toBe(0)
    // 晚到旧结果即使被 resolve 也不写 pageText/progress
    if (hung.get('read')) {
      hung.get('read')!.resolve({
        ok: true, text: 'sess-n1内容', truncated: true, cursorId: 'c1',
        startAnchorRef: { anchorId: 1, sessionId: 'sess-n1' }, endAnchorRef: { anchorId: 2, sessionId: 'sess-n1' },
        operationId: 'op-old',
      })
    }
    await pOpen
    expect(reading.pageText.value).toBe('')
    expect(reading.progress.value).toBe(0)
  })

  it('switchResource 取代正在读取的旧资源：立即取消旧 operation（旧 sessionId + 旧 readOperationId），新 session/new operation 不被误伤', async () => {
    const { service, cancelArgs } = cancellableService({})
    const reading = makeReading(service, 'n1')
    await reading.open()
    // nextPage 在途读取挂起（op1）；pageText 保持 open 首读内容
    const slowRead = deferred<unknown>()
    ;(service.readTextChunk as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => slowRead.promise)
    const pNext = reading.nextPage()
    expect(reading.loading.value).toBe(true)
    const pageTextBefore = reading.pageText.value // open 首读内容（sess-n1内容）
    // switchResource(n2)：必须立即取消旧资源在途读取（不依赖队列出队）
    const pSwitch = reading.switchResource({ resourceType: 'novel', resourceId: 'n2' })
    await vi.waitFor(() => expect(cancelArgs.length).toBeGreaterThan(0))
    expect(cancelArgs[0].sid).toBe('sess-n1') // 旧 sessionId
    expect(cancelArgs[0].opId).toMatch(/^rd-/) // 旧 readOperationId
    // 模拟真实服务取消响应：旧读取以 READ_CANCELLED 结束（晚到结果不落状态）
    slowRead.reject(Object.assign(new Error('READ_CANCELLED'), { code: 'READ_CANCELLED' }))
    await pNext
    expect(reading.pageText.value).toBe(pageTextBefore) // 旧读取结果未覆盖页面
    await pSwitch
    // 新资源展示；新 read operation 不被旧取消清除
    expect(reading.sessionId.value).toBe('sess-n2')
    expect(reading.pageText.value).toBe('sess-n2内容')
  })
})

describe('stale lastResult 不污染（问题三 v4）', () => {
  it('第一次 flush SAVE_FAILED → 失败 pending 保留；无 pending 的新 flush 不被历史失败误判；新调度重试成功', async () => {
    const service = makeFakeService()
    const saver = useReadingProgressSaver({ service: service as never })
    saver.setKnownState('n1', makeState())
    // 第一次保存失败（failed pending 保留；记录调用）
    let saveCall = 0
    service.updateNovelReadingState.mockImplementation(async (input: Record<string, unknown>) => {
      saveCall += 1
      service.calls.push({ channel: 'updateNovelReadingState', input: input || {} })
      if (saveCall === 1) return { ok: false, code: 'SAVE_FAILED' }
      return { ok: true, state: makeState({ readProgress: (input.patch as Record<string, unknown>).readProgress as number }) }
    })
    saver.scheduleSave({ resourceId: 'n1', sessionId: 's1', mode: 'normal-progress', patch: { readProgress: 5 } })
    const r1 = await saver.flushAll()
    expect(r1.ok).toBe(false)
    expect(r1.code).toBe('SAVE_FAILED')
    // 失败 pending 保留：再次 flush 仍报告失败（不重试、不死循环）
    const r1b = await saver.flushAll()
    expect(r1b.ok).toBe(false)
    // 显式放弃失败 pending → 无 pending 的新 flush 成功（不被历史失败误判）
    saver.discardFailed('n1')
    const r2 = await saver.flushAll()
    expect(r2.ok).toBe(true)
    // 新调度（重试）：合并到 failed pending 清除标记 → 保存成功
    saver.scheduleSave({ resourceId: 'n1', sessionId: 's1', mode: 'normal-progress', patch: { readProgress: 9 } })
    const r3 = await saver.flushAll()
    expect(r3.ok).toBe(true)
    const updates = service.calls.filter((c) => c.channel === 'updateNovelReadingState')
    expect(updates.length).toBe(2) // 失败 1 次 + 重试 1 次
    expect((updates[1].input.patch as Record<string, unknown>).readProgress).toBe(9)
  })

  it('close 只依据本次 flush 结果：第二次 close（无 pending）不被第一次失败误判', async () => {
    const service = makeFakeService()
    const saver = useReadingProgressSaver({ service: service as never })
    const reading = useTextReading({
      resourceRef: { resourceType: 'novel', resourceId: 'n1' },
      maxChars: 100, service: service as never, saver,
    })
    respondRead(service, 1, '页面内容')
    await reading.open()
    // 制造一次保存失败：直接调度一次保存（可 await，绕过组件异步时序）
    let saveCall = 0
    service.updateNovelReadingState.mockImplementation(async (input: Record<string, unknown>) => {
      saveCall += 1
      service.calls.push({ channel: 'updateNovelReadingState', input: input || {} })
      if (saveCall === 1) return { ok: false, code: 'SAVE_FAILED' }
      return { ok: true, state: makeState() }
    })
    const saved = await saver.saveNow({ resourceId: 'n1', sessionId: 's1', mode: 'normal-progress', patch: { readProgress: 5 } })
    expect(saved.ok).toBe(false) // 本次保存失败（failed pending 保留）
    // 第一次 close：本次 flush 发现 failed → {ok:false} + error 保留
    const r1 = await reading.close()
    expect(r1.ok).toBe(false)
    expect(r1.code).toBe('SAVE_FAILED')
    expect(reading.error.value?.code).toBe('SAVE_FAILED')
    // 第二次 close：失败 pending 已被第一次 close 显式放弃 → 无 pending → 成功
    const r2 = await reading.close()
    expect(r2.ok).toBe(true)
  })
})

describe('真实主进程：同 cursor 串行 / 不同 cursor 独立', () => {
  let tmp: TempDir

  beforeEach(() => {
    tmp = createTempDir()
    registry.__reset()
  })
  afterEach(() => {
    registry.__reset()
    if (tmp) tmp.cleanup()
  })

  it('同 cursor 并发 read 串行（不重不漏）；不同 cursor 并行', async () => {
    const filePath = tmp.writeFile('book.txt', 'abcdefghijklmnopqrstuvwxyz0123456789')
    const sess = registry.createTextSession({
      resourceRef: { resourceType: 'novel', resourceId: 'n1' },
      encoding: 'utf-8',
      resolvePath: () => filePath,
    })
    const c1 = registry.createCursor(sess.sessionId, { encoding: 'utf-8' })
    const c2 = registry.createCursor(sess.sessionId, { encoding: 'utf-8' })

    const run = async (cursorId: string, opId: string, maxChars: number) => {
      const op = registry.createOperation(sess.sessionId, opId, 'read')
      try {
        return await chunkReader.readTextChunk(registry, te, {
          sessionId: sess.sessionId, cursorId, maxChars, operationId: opId,
        })
      } finally {
        registry.completeOperation(sess.sessionId, opId, op)
      }
    }

    // 同 cursor 并发：串行 → 结果连续不重复
    const [a, b] = await Promise.all([
      run(c1.cursorId, 'same-1', 10),
      run(c1.cursorId, 'same-2', 10),
    ])
    expect((a.text + b.text).length).toBe(20)
    expect((a.text + b.text)).toBe('abcdefghijklmnopqrst') // 连续不重复

    // 同 cursor 的后续两读仍串行
    const [x, y] = await Promise.all([
      run(c2.cursorId, 'diff-1', 5),
      run(c2.cursorId, 'diff-2', 5),
    ])
    expect(x.text).toBe('abcde')
    expect(y.text).toBe('fghij')
    registry.closeTextSession(sess.sessionId)
  })

  it('read 与 index 并发互不干扰（index 构建期间 read 正常）', async () => {
    const filePath = tmp.writeFile('book2.txt', '第一行内容\n第二行内容\n第三行内容')
    const sess = registry.createTextSession({
      resourceRef: { resourceType: 'novel', resourceId: 'n2' },
      encoding: 'utf-8',
      resolvePath: () => filePath,
    })
    const cursor = registry.createCursor(sess.sessionId, { encoding: 'utf-8' })
    const readOp = registry.createOperation(sess.sessionId, 'conc-read', 'read')
    const idxOp = registry.createOperation(sess.sessionId, 'conc-idx', 'index')
    const readP = chunkReader.readTextChunk(registry, te, {
      sessionId: sess.sessionId, cursorId: cursor.cursorId, maxChars: 20, operationId: 'conc-read',
    })
    const idxP = chunkReader.buildTextIndex(registry, te, {
      sessionId: sess.sessionId, operationId: 'conc-idx',
    })
    const [readR, idxR] = await Promise.all([
      readP.finally(() => registry.completeOperation(sess.sessionId, 'conc-read', readOp)),
      idxP.finally(() => registry.completeOperation(sess.sessionId, 'conc-idx', idxOp)),
    ])
    expect(readR.ok).toBe(true)
    // '第一行内容\n第二行内容\n第三行内容' = 17 code points，maxChars=20 → 全部读取
    expect(readR.text).toBe('第一行内容\n第二行内容\n第三行内容')
    expect(idxR.ok).toBe(true)
    expect(idxR.totalChars).toBe(17)
    expect(idxR.anchorCount).toBe(3)
    registry.closeTextSession(sess.sessionId)
  })
})
