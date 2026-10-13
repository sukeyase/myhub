/**
 * recommendation-preload-contract 测试（Phase 18 Round 2，设计报告 v6 §14）
 *
 * 覆盖：electron/preload 与 public/preload 均暴露 recommendQuery；
 * 两者均 invoke 'recommend-query'；参数原样转交；Promise 结果原样返回；
 * 不新增广播通道。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'

const Module = require('module')
const origLoad = Module._load

function mockElectron() {
  const invoke = vi.fn()
  const on = vi.fn()
  const removeListener = vi.fn()
  const removeAllListeners = vi.fn()
  let api: Record<string, any> | null = null
  Module._load = function (request: string, parent: any, isMain: boolean) {
    if (request === 'electron') {
      return {
        contextBridge: { exposeInMainWorld: (_k: string, a: any) => { api = a } },
        ipcRenderer: { invoke, on, removeListener, removeAllListeners },
      }
    }
    return origLoad(request, parent, isMain)
  }
  return { invoke, on, removeListener, removeAllListeners, getApi: () => api! }
}

function restore() { Module._load = origLoad }

function loadPreload(p: string) {
  delete require.cache[require.resolve(p)]
  return require(p)
}

describe('recommendation preload contract', () => {
  afterEach(restore)

  for (const preloadPath of ['../../electron/preload', '../../public/preload']) {
    describe(preloadPath, () => {
      it('RP-01: 暴露 recommendQuery 函数', () => {
        const { getApi } = mockElectron()
        loadPreload(preloadPath)
        const api = getApi()
        expect(api).not.toBeNull()
        expect(typeof api.recommendQuery).toBe('function')
      })

      it('RP-02: invoke recommend-query 通道', () => {
        const { invoke, getApi } = mockElectron()
        loadPreload(preloadPath)
        const api = getApi()
        const input = { context: { kind: 'home' }, limit: 5 }
        api.recommendQuery(input)
        expect(invoke).toHaveBeenCalledWith('recommend-query', input)
      })

      it('RP-03: 参数原样转交（对象引用不变）', () => {
        const { invoke, getApi } = mockElectron()
        loadPreload(preloadPath)
        const api = getApi()
        const input = { context: { kind: 'resource', resourceType: 'game', resourceId: 'x' }, includeTags: ['a'], weights: { tag: 0.8 } }
        api.recommendQuery(input)
        const call = invoke.mock.calls.find((c: any[]) => c[0] === 'recommend-query')
        expect(call![1]).toBe(input) // 原样转交，同一引用
      })

      it('RP-04: Promise 结果原样返回', async () => {
        const { invoke, getApi } = mockElectron()
        invoke.mockResolvedValueOnce({ ok: true, data: { hits: [{ kind: 'resource' }], total: 1, disabled: false, warnings: [] } })
        loadPreload(preloadPath)
        const api = getApi()
        const p = api.recommendQuery({ context: { kind: 'home' } })
        await expect(p).resolves.toEqual({ ok: true, data: { hits: [{ kind: 'resource' }], total: 1, disabled: false, warnings: [] } })
      })

      it('RP-05: 不新增广播通道（无 send/on 订阅）', () => {
        const { on, getApi } = mockElectron()
        loadPreload(preloadPath)
        const api = getApi()
        expect(typeof api.recommendQuery).toBe('function')
        // 加载 preload 不应注册任何 on 监听（app-ready 之外无推荐相关订阅）
        expect(on).not.toHaveBeenCalledWith('recommend-query', expect.any(Function))
      })
    })
  }

  it('RP-06: 两份 preload 的 recommendQuery 行为完全一致（通道名相同）', () => {
    const collect = (p: string) => {
      const { invoke, getApi } = mockElectron()
      loadPreload(p)
      const api = getApi()
      api.recommendQuery({ context: { kind: 'home' } })
      const ch = invoke.mock.calls.find((c: any[]) => c[0] === 'recommend-query')
      return ch ? ch[0] : null
    }
    const a = collect('../../electron/preload')
    restore()
    const b = collect('../../public/preload')
    expect(a).toBe('recommend-query')
    expect(b).toBe('recommend-query')
  })
})
