import { describe, expect, it, vi } from 'vitest'

type CdpClient = {
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>
  evaluate: (expression: string) => Promise<unknown>
}

type EntryPhase = {
  info: (key: string, value: unknown) => void
  check: (id: string, detail: string, pass: boolean, evidence: unknown) => void
}

type RunnerApi = {
  initialDesktopViewportReadExpression: string
  runResourceLibraryAcceptance: (cdp: CdpClient, debugPort: number, electron: unknown, fixture: unknown, outputDir: unknown, recorder: { phase: (name: string) => EntryPhase }, connectionOwner: unknown, options?: Record<string, unknown>) => Promise<void>
  setInitialDesktopViewport: (cdp: CdpClient, entry: EntryPhase, options?: Record<string, unknown>) => Promise<{ width: number; height: number }>
}

const runner = require('../../scripts/round23-resource-accept.cjs') as RunnerApi

function createEntry() {
  const infos: Array<{ key: string; value: unknown }> = []
  const checks: Array<{ id: string; pass: boolean; evidence: unknown }> = []
  const entry: EntryPhase = {
    info: (key, value) => infos.push({ key, value }),
    check: (id, _detail, pass, evidence) => checks.push({ id, pass, evidence }),
  }
  return { entry, infos, checks }
}

async function captureError(action: () => Promise<unknown>) {
  try {
    await action()
    return null
  } catch (error) {
    return error
  }
}

describe('Round 23 initial desktop viewport precondition', () => {
  it('fits the owned native content area before emulating a larger input viewport', async () => {
    let nativeWidth = 1186
    let nativeHeight = 763
    let maximized = 0
    const cdp: CdpClient = {
      async send(method) {
        if (method === 'Emulation.setDeviceMetricsOverride' && (nativeWidth < 1440 || nativeHeight < 900)) throw new Error('emulated viewport exceeds native input area')
        return {}
      },
      async evaluate(expression) {
        if (expression.includes('screen.availWidth')) return { width: nativeWidth, height: nativeHeight, availableWidth: 1707, availableHeight: 1019 }
        if (expression.includes('maximizeWindow')) { maximized++; nativeWidth = 1707; nativeHeight = 996; return true }
        if (expression === runner.initialDesktopViewportReadExpression) return { width: 1440, height: 900 }
        if (expression === 'innerWidth >= 1440 && innerHeight >= 900') return nativeWidth >= 1440 && nativeHeight >= 900
        throw new Error('unexpected native viewport observation')
      },
    }
    const { entry, infos } = createEntry()
    await expect(runner.setInitialDesktopViewport(cdp, entry, { tempRoot: 'owned-fixture' })).resolves.toEqual({ width: 1440, height: 900 })
    expect(maximized).toBe(1)
    expect(infos.find(item => item.key === 'nativeViewport')?.value).toMatchObject({ before: { width: 1186, height: 763 }, after: { width: 1707, height: 996 } })
  })

  it('实际验收消费者先设置并严格读回1440x900，再进入App入口', async () => {
    let width = 620
    let height = 900
    const sent: Array<{ method: string; params?: Record<string, unknown> }> = []
    const evaluated: string[] = []
    const appEntryError = new Error('controlled app-entry stop')
    const cdp: CdpClient = {
      async send(method, params) {
        sent.push({ method, params })
        if (method === 'Emulation.setDeviceMetricsOverride') {
          width = Number(params?.width)
          height = Number(params?.height)
        }
        return {}
      },
      async evaluate(expression) {
        evaluated.push(expression)
        if (expression === runner.initialDesktopViewportReadExpression) return { width, height }
        throw appEntryError
      },
    }
    const { entry, infos } = createEntry()
    const recorder = { phase: () => entry }

    const caught = await captureError(() => runner.runResourceLibraryAcceptance(cdp, 0, null, null, null, recorder, null))

    expect(caught).toBe(appEntryError)
    expect(sent[0]).toEqual({
      method: 'Emulation.setDeviceMetricsOverride',
      params: { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
    })
    expect(evaluated[0]).toBe(runner.initialDesktopViewportReadExpression)
    expect(infos.find(item => item.key === 'initialViewport')?.value).toEqual({
      stage: 'verified',
      requested: { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
      actual: { width: 1440, height: 900 },
      verified: true,
    })
    expect(sent.filter(item => item.method.startsWith('Input.'))).toHaveLength(0)
  })

  it('默认等待器中的第二次读取异常立即终止实际消费者，不进入App或写verified', async () => {
    vi.useFakeTimers()
    try {
      let viewportReads = 0
      let appReads = 0
      let physicalInputCalls = 0
      let verified = false
      const originalError = new Error('controlled second viewport read failure')
      const appStop = new Error('controlled app-entry stop')
      const cdp: CdpClient = {
        async send(method) {
          if (method.startsWith('Input.')) physicalInputCalls += 1
          return {}
        },
        async evaluate(expression) {
          if (expression === runner.initialDesktopViewportReadExpression) {
            viewportReads += 1
            if (viewportReads === 1) return { width: 620, height: 900 }
            if (viewportReads === 2) throw originalError
            return { width: 1440, height: 900 }
          }
          appReads += 1
          throw appStop
        },
      }
      const entry: EntryPhase = {
        info: (key) => { if (key === 'initialViewport') verified = true },
        check() {},
      }
      const pending = captureError(() => runner.runResourceLibraryAcceptance(cdp, 0, null, null, null, { phase: () => entry }, null))
      await Promise.resolve()
      await vi.advanceTimersByTimeAsync(100)
      const caught = await pending

      expect(caught).toBe(originalError)
      expect(viewportReads).toBe(2)
      expect(appReads).toBe(0)
      expect(verified).toBe(false)
      expect(physicalInputCalls).toBe(0)
    } finally {
      await vi.runOnlyPendingTimersAsync()
      vi.useRealTimers()
    }
  })

  it('默认等待器中的第二次畸形读回立即终止且不接受第三次迟到正确值', async () => {
    vi.useFakeTimers()
    try {
      let viewportReads = 0
      let appReads = 0
      const cdp: CdpClient = {
        async send() { return {} },
        async evaluate(expression) {
          if (expression === runner.initialDesktopViewportReadExpression) {
            viewportReads += 1
            if (viewportReads === 1) return { width: 620, height: 900 }
            if (viewportReads === 2) return { width: 1440 }
            return { width: 1440, height: 900 }
          }
          appReads += 1
          throw new Error('App entry must not be reached')
        },
      }
      const { entry, infos } = createEntry()
      const pending = captureError(() => runner.setInitialDesktopViewport(cdp, entry))
      await Promise.resolve()
      await vi.advanceTimersByTimeAsync(100)
      const caught = await pending

      expect(caught).toBeInstanceOf(Error)
      expect((caught as Error).message).toBe('initial desktop viewport readback malformed')
      expect(viewportReads).toBe(2)
      expect(appReads).toBe(0)
      expect(infos).toHaveLength(0)
    } finally {
      await vi.runOnlyPendingTimersAsync()
      vi.useRealTimers()
    }
  })

  it('持续尺寸不匹配时使用实际默认等待器在5000ms边界终止', async () => {
    vi.useFakeTimers()
    try {
      let viewportReads = 0
      const cdp: CdpClient = {
        async send() { return {} },
        async evaluate(expression) {
          expect(expression).toBe(runner.initialDesktopViewportReadExpression)
          viewportReads += 1
          return { width: 1440, height: 899 }
        },
      }
      const { entry, infos } = createEntry()
      const pending = captureError(() => runner.setInitialDesktopViewport(cdp, entry))
      await Promise.resolve()
      await vi.advanceTimersByTimeAsync(5000)
      const caught = await pending

      expect(caught).toBeInstanceOf(Error)
      expect((caught as Error).message).toContain('timeout waiting for initial desktop viewport')
      expect(viewportReads).toBe(51)
      expect(infos).toHaveLength(0)
    } finally {
      await vi.runOnlyPendingTimersAsync()
      vi.useRealTimers()
    }
  })

  it('合法尺寸迟到生效时实际默认等待器成功并记录1440x900证据', async () => {
    vi.useFakeTimers()
    try {
      let viewportReads = 0
      const cdp: CdpClient = {
        async send() { return {} },
        async evaluate(expression) {
          expect(expression).toBe(runner.initialDesktopViewportReadExpression)
          viewportReads += 1
          return viewportReads < 3 ? { width: 620, height: 900 } : { width: 1440, height: 900 }
        },
      }
      const { entry, infos } = createEntry()
      const pending = runner.setInitialDesktopViewport(cdp, entry)
      await Promise.resolve()
      await vi.advanceTimersByTimeAsync(100)
      await expect(pending).resolves.toEqual({ width: 1440, height: 900 })

      expect(viewportReads).toBe(3)
      expect(infos.find(item => item.key === 'initialViewport')?.value).toMatchObject({
        actual: { width: 1440, height: 900 },
        verified: true,
      })
    } finally {
      await vi.runOnlyPendingTimersAsync()
      vi.useRealTimers()
    }
  })

  it.each([
    ['send', new Error('controlled viewport send failure')],
    ['evaluate', new Error('controlled viewport evaluate failure')],
  ] as const)('%s失败保留原Error并零物理输入', async (failureStage, originalError) => {
    const sent: string[] = []
    const evaluated: string[] = []
    const cdp: CdpClient = {
      async send(method) {
        sent.push(method)
        if (failureStage === 'send') throw originalError
        return {}
      },
      async evaluate(expression) {
        evaluated.push(expression)
        throw originalError
      },
    }
    const { entry } = createEntry()

    const caught = await captureError(() => runner.setInitialDesktopViewport(cdp, entry))

    expect(caught).toBe(originalError)
    expect(sent).toEqual(['Emulation.setDeviceMetricsOverride'])
    expect(evaluated).toEqual(failureStage === 'send' ? [] : [runner.initialDesktopViewportReadExpression])
  })

})
