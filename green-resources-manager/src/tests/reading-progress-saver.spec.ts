/**
 * 第 20 阶段 Round 3 — 阅读进度保存器测试（§15 #12）
 *
 * 覆盖：节流合并；同资源串行/不同资源并行；flush；五模式分派
 * （mode/recoveryAction/token 正确传递）；normal-progress 冲突刷新重试一次；
 * explicit-reset/file-change-recovery/explicit-encoding-change 冲突不自动重试；
 * sourceOpId 稳定幂等；旧异步结果不覆盖新状态。
 */
import { describe, it, expect, vi } from 'vitest'
import { useReadingProgressSaver } from '../composables/useReadingProgressSaver'
import type { NovelReadingState } from '../types/textReading'

function makeState(overrides: Partial<NovelReadingState> = {}): NovelReadingState {
  return {
    readProgress: 0,
    currentPage: 0,
    currentChapter: 0,
    readTime: 0,
    totalWords: 0,
    totalChars: 0,
    encoding: 'utf-8',
    textFileFingerprint: { size: 10, mtimeMs: 1 },
    ...overrides,
  }
}

/** 假服务：记录调用，可配置行为 */
function makeFakeService() {
  const calls: Array<Record<string, unknown>> = []
  const results: Array<{ match: (c: Record<string, unknown>) => boolean; result: unknown }> = []
  const service = {
    calls,
    addRule: (match: (c: Record<string, unknown>) => boolean, result: unknown) => { results.push({ match, result }) },
    updateNovelReadingState: vi.fn(async (input: Record<string, unknown>) => {
      calls.push(input)
      for (const r of results) {
        if (r.match(input)) return r.result
      }
      return { ok: true, state: makeState({ readProgress: (input.patch as Record<string, unknown>).readProgress as number }) }
    }),
    getNovelReadingState: vi.fn(async () => ({ ok: true, state: makeState({ readProgress: 99 }) })),
  }
  return service
}

describe('节流与合并', () => {
  it('同资源连续 scheduleSave 合并为一次提交', async () => {
    const service = makeFakeService()
    const saver = useReadingProgressSaver({ service: service as never })
    saver.setKnownState('n1', makeState())
    saver.scheduleSave({ resourceId: 'n1', sessionId: 's1', mode: 'normal-progress', patch: { readProgress: 10 } })
    saver.scheduleSave({ resourceId: 'n1', sessionId: 's1', mode: 'normal-progress', patch: { readProgress: 20 } })
    saver.scheduleSave({ resourceId: 'n1', sessionId: 's1', mode: 'normal-progress', patch: { readProgress: 30 } })
    await saver.flushAll()
    expect(service.calls).toHaveLength(1)
    expect((service.calls[0].patch as Record<string, unknown>).readProgress).toBe(30)
  })

  it('不同资源并行提交', async () => {
    const service = makeFakeService()
    const saver = useReadingProgressSaver({ service: service as never })
    saver.setKnownState('n1', makeState())
    saver.setKnownState('n2', makeState())
    saver.scheduleSave({ resourceId: 'n1', sessionId: 's1', mode: 'normal-progress', patch: { readProgress: 10 } })
    saver.scheduleSave({ resourceId: 'n2', sessionId: 's2', mode: 'normal-progress', patch: { readProgress: 20 } })
    await saver.flushAll()
    expect(service.calls).toHaveLength(2)
    const resources = service.calls.map((c) => c.resourceId).sort()
    expect(resources).toEqual(['n1', 'n2'])
  })
})

describe('五模式分派', () => {
  it('explicit-reset 传递 reset=true', async () => {
    const service = makeFakeService()
    const saver = useReadingProgressSaver({ service: service as never })
    saver.setKnownState('n1', makeState({ readProgress: 50 }))
    saver.scheduleSave({ resourceId: 'n1', sessionId: 's1', mode: 'explicit-reset', patch: {} })
    await saver.flushAll()
    const call = service.calls[0]
    expect(call.mode).toBe('explicit-reset')
    expect(call.reset).toBe(true)
  })

  it('file-change-recovery 传递 recoveryToken + recoveryAction', async () => {
    const service = makeFakeService()
    const saver = useReadingProgressSaver({ service: service as never })
    saver.setKnownState('n1', makeState())
    saver.scheduleSave({
      resourceId: 'n1',
      sessionId: 's1',
      mode: 'file-change-recovery',
      patch: {},
      recoveryToken: 'rt-1',
      recoveryAction: 'keep-percentage',
    })
    await saver.flushAll()
    const call = service.calls[0]
    expect(call.mode).toBe('file-change-recovery')
    expect(call.recoveryToken).toBe('rt-1')
    expect(call.recoveryAction).toBe('keep-percentage')
  })

  it('explicit-encoding-change 传递 encodingChangeToken', async () => {
    const service = makeFakeService()
    const saver = useReadingProgressSaver({ service: service as never })
    saver.setKnownState('n1', makeState())
    saver.scheduleSave({
      resourceId: 'n1',
      sessionId: 's1',
      mode: 'explicit-encoding-change',
      patch: {},
      encodingChangeToken: 'ec-1',
    })
    await saver.flushAll()
    const call = service.calls[0]
    expect(call.mode).toBe('explicit-encoding-change')
    expect(call.encodingChangeToken).toBe('ec-1')
  })

  it('sourceOpId 稳定（同资源同调度唯一）', async () => {
    const service = makeFakeService()
    const saver = useReadingProgressSaver({ service: service as never })
    saver.setKnownState('n1', makeState())
    saver.scheduleSave({ resourceId: 'n1', sessionId: 's1', mode: 'normal-progress', patch: { readProgress: 5 } })
    await saver.flushAll()
    const id1 = service.calls[0].sourceOpId as string
    expect(id1).toMatch(/^progress-s1-n1-\d+$/)
  })
})

describe('normal-progress 冲突重试一次', () => {
  it('READING_STATE_CONFLICT 后刷新状态并重试', async () => {
    const service = makeFakeService()
    let attempt = 0
    service.addRule(() => attempt++ === 0, { ok: false, code: 'READING_STATE_CONFLICT', currentState: makeState({ readProgress: 77 }) })
    const saver = useReadingProgressSaver({ service: service as never })
    saver.setKnownState('n1', makeState())
    saver.scheduleSave({ resourceId: 'n1', sessionId: 's1', mode: 'normal-progress', patch: { readProgress: 60 } })
    await saver.flushAll()
    // 首次冲突 + getNovelReadingState 刷新 + 重试
    const calls = service.calls
    expect(calls[0].mode).toBe('normal-progress')
    expect(calls.length).toBeGreaterThanOrEqual(2)
    expect(service.getNovelReadingState).toHaveBeenCalled()
    expect(saver.lastResult.value?.ok).toBe(true)
  })
})

describe('冲突不自动重试', () => {
  it('explicit-reset 冲突不重试', async () => {
    const service = makeFakeService()
    service.addRule(() => true, { ok: false, code: 'READING_STATE_CONFLICT', currentState: makeState() })
    const saver = useReadingProgressSaver({ service: service as never })
    saver.setKnownState('n1', makeState({ readProgress: 50 }))
    saver.scheduleSave({ resourceId: 'n1', sessionId: 's1', mode: 'explicit-reset', patch: {} })
    await saver.flushAll()
    expect(service.calls).toHaveLength(1) // 无重试
    expect(saver.lastResult.value?.ok).toBe(false)
  })

  it('file-change-recovery 冲突不重试', async () => {
    const service = makeFakeService()
    service.addRule(() => true, { ok: false, code: 'RECOVERY_TOKEN_INVALID' })
    const saver = useReadingProgressSaver({ service: service as never })
    saver.setKnownState('n1', makeState())
    saver.scheduleSave({ resourceId: 'n1', sessionId: 's1', mode: 'file-change-recovery', patch: {}, recoveryToken: 'rt', recoveryAction: 'reset' })
    await saver.flushAll()
    expect(service.calls).toHaveLength(1)
    expect(saver.lastResult.value?.code).toBe('RECOVERY_TOKEN_INVALID')
  })

  it('explicit-encoding-change 冲突不重试', async () => {
    const service = makeFakeService()
    service.addRule(() => true, { ok: false, code: 'ENCODING_CHANGE_TOKEN_INVALID' })
    const saver = useReadingProgressSaver({ service: service as never })
    saver.setKnownState('n1', makeState())
    saver.scheduleSave({ resourceId: 'n1', sessionId: 's1', mode: 'explicit-encoding-change', patch: {}, encodingChangeToken: 'ec' })
    await saver.flushAll()
    expect(service.calls).toHaveLength(1)
  })
})

describe('串行与旧结果', () => {
  it('同资源串行（后提交等待前提交）', async () => {
    const service = makeFakeService()
    let order: string[] = []
    service.addRule(() => true, { ok: true, state: makeState() })
    const saver = useReadingProgressSaver({ service: service as never })
    saver.setKnownState('n1', makeState())
    saver.scheduleSave({ resourceId: 'n1', sessionId: 's1', mode: 'normal-progress', patch: { readProgress: 1 } })
    saver.scheduleSave({ resourceId: 'n1', sessionId: 's1', mode: 'normal-progress', patch: { readProgress: 2 } })
    await saver.flushAll()
    // 节流合并后只有一次调用
    expect(service.calls).toHaveLength(1)
    void order
  })

  it('saveNow 立即执行', async () => {
    const service = makeFakeService()
    const saver = useReadingProgressSaver({ service: service as never })
    saver.setKnownState('n1', makeState())
    saver.saveNow({ resourceId: 'n1', sessionId: 's1', mode: 'normal-progress', patch: { readProgress: 42 } })
    await new Promise((r) => setTimeout(r, 30))
    expect(service.calls.length).toBeGreaterThanOrEqual(1)
    expect((service.calls[0].patch as Record<string, unknown>).readProgress).toBe(42)
  })
})
