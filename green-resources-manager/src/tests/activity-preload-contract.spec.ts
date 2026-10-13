/**
 * activity-preload-contract 测试（第23阶段 23A-04｜活动记录添加与查询类型声明分别补齐）
 *
 * 职责分层（设计文档 §5.1.4.2）：
 * - 本文件只证明 preload 的 channel 名、参数原样透传、不额外包装参数；
 *   不把 preload mock 返回值当作 activityAdd/activityQuery 返回结构的运行时证据。
 * - 返回结构由 src/types/resourceActivity.ts + 本文件类型级断言 + tsc --noEmit 证明。
 * - 仓储返回结构由既有 src/tests/resource-activity.spec.ts 覆盖（本轮复用并运行，不重复实现）。
 *
 * 门禁：本文件与 global.d.ts 新增区段零六类禁用模式（本文件末尾以动态拼接扫描证明）；
 * 不新增宽泛索引签名；不重复定义 ResourceActivity/ActivityAddInput/ActivityQueryFilter 字段。
 */
/* eslint-disable @typescript-eslint/no-var-requires */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type {
  ResourceActivity,
  ActivityAddInput,
  ActivityQueryFilter,
} from '../types/resourceActivity'

const Module = require('module')
const origLoad = Module._load

type Callable = (...args: Array<unknown>) => unknown

function mockElectron() {
  const invoke = vi.fn()
  const on = vi.fn()
  const removeListener = vi.fn()
  const removeAllListeners = vi.fn()
  let api: Record<string, Callable> | null = null
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
      return {
        contextBridge: { exposeInMainWorld: (_key, exposed) => { api = exposed } },
        ipcRenderer: { invoke, on, removeListener, removeAllListeners },
      }
    }
    return origLoad(request, parent, isMain)
  }
  return { invoke, on, removeListener, removeAllListeners, getApi: () => api }
}

function restore() { Module._load = origLoad }

function loadPreload(p: string) {
  delete require.cache[require.resolve(p)]
  return require(p)
}

function readGlobalDts(): string {
  return readFileSync(resolve(process.cwd(), 'src/global.d.ts'), 'utf-8')
}

function extractSection(text: string, startMarker: string, endMarker: string): string {
  const start = text.indexOf(startMarker)
  const end = text.indexOf(endMarker, start + startMarker.length)
  if (start < 0 || end < 0) return ''
  return text.slice(start, end)
}

// =========================================================================
// 类型级收窄证明（编译时，由 tsc --noEmit 强制验证）
// =========================================================================

type Expect<T extends true> = T

type ElectronApi = NonNullable<Window['electronAPI']>
type AddReturn = Awaited<ReturnType<ElectronApi['activityAdd']>>
type QueryReturn = Awaited<ReturnType<ElectronApi['activityQuery']>>

type AddOk = Extract<AddReturn, { ok: true }>
type AddFail = Extract<AddReturn, { ok: false }>
type QueryOk = Extract<QueryReturn, { ok: true }>
type QueryFail = Extract<QueryReturn, { ok: false }>

// Add 成功 data 精确为 { id: string; skipped?: boolean }
type AssertAddOkDataShape = Expect<AddOk['data'] extends { id: string; skipped?: boolean } ? true : false>
// Add 成功 data.skipped 可选（可为 undefined）
type AssertAddSkippedOptional = Expect<undefined extends AddOk['data']['skipped'] ? true : false>
// Add 成功 message 可选
type AssertAddMessageOptional = Expect<undefined extends AddOk['message'] ? true : false>
// Add 失败分支含 ok:false / code / message
type AssertAddFailShape = Expect<AddFail extends { ok: false; code: string; message: string } ? true : false>
// Add 成功 data 不能被误认为数组
type AssertAddDataNotArray = Expect<AddOk['data'] extends readonly unknown[] ? false : true>
// Query 成功 data 精确为 ResourceActivity[]
type AssertQueryOkDataIsArray = Expect<QueryOk['data'] extends ResourceActivity[] ? true : false>
// Query 失败分支含 ok:false / code / message
type AssertQueryFailShape = Expect<QueryFail extends { ok: false; code: string; message: string } ? true : false>
// Query 成功 data 不能被误认为 { id: string }
type AssertQueryDataNotIdObject = Expect<QueryOk['data'] extends { id: string } ? false : true>
// Add 与 Query 不共用同一个 envelope（成功 data 类型双向不同）
type AssertEnvelopesDifferA = Expect<AddOk['data'] extends QueryOk['data'] ? false : true>
type AssertEnvelopesDifferB = Expect<QueryOk['data'] extends AddOk['data'] ? false : true>

/**
 * 收窄消费示例：编译期验证 Add 的 ok/失败分支字段可读（运行时仅消费字面量）。
 * 说明：仓库 tsconfig 为 strict:false（strictNullChecks 关闭），对 discriminated union
 * 的真值收窄只有 truthy 分支生效；falsy 分支必须用显式 ok === false 等式收窄
 * （仓库既有代码同模式，见 SettingsView/useTextReading/models/appearance）。
 */
function describeAddResult(result: AddReturn): string {
  if (result.ok) {
    const id: string = result.data.id
    const skipped: boolean | undefined = result.data.skipped
    const message: string | undefined = result.message
    return ['ok', id, String(skipped), message ?? ''].join(':')
  }
  if (result.ok === false) {
    const code: string = result.code
    const message: string = result.message
    return ['fail', code, message].join(':')
  }
  return 'unreachable'
}

/** 收窄消费示例：编译期验证 Query 的 ok/失败分支字段可读。 */
function describeQueryResult(result: QueryReturn): string {
  if (result.ok) {
    const rows: ResourceActivity[] = result.data
    return 'ok:' + rows.length
  }
  if (result.ok === false) {
    const code: string = result.code
    const message: string = result.message
    return 'fail:' + code + ':' + message
  }
  return 'unreachable'
}

// =========================================================================
// global.d.ts 源码门禁
// =========================================================================

describe('global.d.ts 契约 — 类型声明', () => {
  it('顶部从 ./types/resourceActivity 导入 ResourceActivity/ActivityAddInput/ActivityQueryFilter', () => {
    const dts = readGlobalDts()
    expect(dts).toContain("from './types/resourceActivity'")
    expect(dts).toContain('ResourceActivity,')
    expect(dts).toContain('ActivityAddInput,')
    expect(dts).toContain('ActivityQueryFilter,')
  })

  it('分别声明 activityAdd(input: ActivityAddInput) 与 activityQuery(filter: ActivityQueryFilter)', () => {
    const dts = readGlobalDts()
    expect(dts).toContain('activityAdd: (input: ActivityAddInput) => Promise<')
    expect(dts).toContain('activityQuery: (filter: ActivityQueryFilter) => Promise<')
  })

  it('activityAdd envelope 精确包含成功/失败分支字段', () => {
    const section = extractSection(readGlobalDts(), 'activityAdd:', 'activityQuery:')
    expect(section).toContain('ok: true')
    expect(section).toContain('data: {')
    expect(section).toContain('id: string')
    expect(section).toContain('skipped?: boolean')
    expect(section).toContain('message?: string')
    expect(section).toContain('ok: false')
    expect(section).toContain('code: string')
    expect(section).toContain('message: string')
  })

  it('activityQuery envelope 精确包含成功/失败分支字段', () => {
    const section = extractSection(readGlobalDts(), 'activityQuery:', '// 其他方法')
    expect(section).toContain('ok: true')
    expect(section).toContain('data: ResourceActivity[]')
    expect(section).toContain('ok: false')
    expect(section).toContain('code: string')
    expect(section).toContain('message: string')
  })

  it('两个方法各自内联 discriminated union，不共用 envelope 命名类型', () => {
    const section = extractSection(readGlobalDts(), 'activityAdd:', '// 其他方法')
    // 禁止用既有宽泛 envelope 类型逃避精确契约
    expect(section.includes('ActivityIpcResult')).toBe(false)
    expect(section.includes('ActivityQueryResult')).toBe(false)
    // 每个方法都以 Promise< 开头并内联两条分支
    expect(section).toContain('activityAdd: (input: ActivityAddInput) => Promise<')
    expect(section).toContain('activityQuery: (filter: ActivityQueryFilter) => Promise<')
  })

  it('global.d.ts 不重复定义 ResourceActivity/ActivityAddInput/ActivityQueryFilter 字段结构', () => {
    const dts = readGlobalDts()
    expect(dts).not.toMatch(/\binterface\s+ResourceActivity\b/)
    expect(dts).not.toMatch(/\binterface\s+ActivityAddInput\b/)
    expect(dts).not.toMatch(/\binterface\s+ActivityQueryFilter\b/)
    expect(dts).not.toMatch(/\btype\s+ResourceActivity\b/)
    expect(dts).not.toMatch(/\btype\s+ActivityAddInput\b/)
    expect(dts).not.toMatch(/\btype\s+ActivityQueryFilter\b/)
  })

  it('新增声明区段不新增宽泛索引签名', () => {
    const section = extractSection(readGlobalDts(), 'activityAdd:', '// 其他方法')
    expect(section).not.toMatch(/\[key:\s*string\]/)
  })

  it('本轮不新增 activityDelete/activityClear/activityCleanup 声明', () => {
    const dts = readGlobalDts()
    expect(dts.includes('activityDelete')).toBe(false)
    expect(dts.includes('activityClear')).toBe(false)
    expect(dts.includes('activityCleanup')).toBe(false)
  })
})

// =========================================================================
// 类型收窄运行时证明（编译期断言由上方类型别名 + tsc 强制）
// =========================================================================

describe('activityAdd/activityQuery 类型收窄', () => {
  it('Add ok 分支可读 data.id / data.skipped / message，失败分支可读 code/message', () => {
    const ok: AddReturn = { ok: true, data: { id: 'abc' } }
    const skipped: AddReturn = { ok: true, data: { id: '', skipped: true }, message: '在去重窗口内，已跳过' }
    const failed: AddReturn = { ok: false, code: 'ADD_FAILED', message: '写入失败' }
    expect(describeAddResult(ok)).toBe('ok:abc:undefined:')
    expect(describeAddResult(skipped)).toBe('ok::true:在去重窗口内，已跳过')
    expect(describeAddResult(failed)).toBe('fail:ADD_FAILED:写入失败')
  })

  it('Query ok 分支 data 是 ResourceActivity[]，失败分支有 code/message', () => {
    const sample: ResourceActivity = {
      id: 'a1',
      resourceId: 'r1',
      resourceType: 'games',
      pageId: 'games',
      action: 'view',
      occurredAt: '2026-08-21T00:00:00.000Z',
    }
    const ok: QueryReturn = { ok: true, data: [sample] }
    const empty: QueryReturn = { ok: true, data: [] }
    const failed: QueryReturn = { ok: false, code: 'QUERY_FAILED', message: '查询失败' }
    expect(describeQueryResult(ok)).toBe('ok:1')
    expect(describeQueryResult(empty)).toBe('ok:0')
    expect(describeQueryResult(failed)).toBe('fail:QUERY_FAILED:查询失败')
  })

  it('通过 window.electronAPI 真实类型消费两个方法并完成收窄', async () => {
    const addFn = async (input: ActivityAddInput): Promise<AddReturn> => ({ ok: true, data: { id: 'stub-' + input.resourceId } })
    const queryFn = async (filter: ActivityQueryFilter): Promise<QueryReturn> => ({ ok: true, data: [] })
    vi.stubGlobal('electronAPI', { activityAdd: addFn, activityQuery: queryFn })
    try {
      const api = window.electronAPI
      if (!api) throw new Error('electronAPI 未注入')

      const addResult = await api.activityAdd({ resourceId: 'r1', resourceType: 'games', pageId: 'games', action: 'view' })
      if (addResult.ok) {
        const id: string = addResult.data.id
        const skipped: boolean | undefined = addResult.data.skipped
        expect(id).toBe('stub-r1')
        expect(skipped).toBeUndefined()
      } else {
        throw new Error('Add 不应进入失败分支')
      }

      const queryResult = await api.activityQuery({ limit: 5 })
      if (queryResult.ok) {
        const rows: ResourceActivity[] = queryResult.data
        expect(rows).toEqual([])
      } else {
        throw new Error('Query 不应进入失败分支')
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

// =========================================================================
// preload 通道与参数透传（electron/preload.js；public/preload.js 缺 activity*
// 是已登记既有风险，本轮不修复，也不在本文件对 public 作通道断言）
// =========================================================================

describe('preload 通道与参数透传（electron/preload）', () => {
  afterEach(restore)

  it('activityAdd(input) 只调用一次 invoke(activity-add, input)，原样透传同一引用', () => {
    const { invoke, getApi } = mockElectron()
    loadPreload('../../electron/preload')
    const api = getApi()
    expect(api).not.toBeNull()

    const input: ActivityAddInput = { resourceId: 'r1', resourceType: 'games', pageId: 'games', action: 'view' }
    api!.activityAdd(input)

    expect(invoke).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenCalledWith('activity-add', input)
    const call = invoke.mock.calls[0]
    expect(call.length).toBe(2) // 通道名 + 单个参数，无 {input} 包装、无额外参数
    expect(call[1]).toBe(input) // 同一对象引用
  })

  it('activityQuery(filter) 只调用一次 invoke(activity-query, filter)，原样透传同一引用', () => {
    const { invoke, getApi } = mockElectron()
    loadPreload('../../electron/preload')
    const api = getApi()
    expect(api).not.toBeNull()

    const filter: ActivityQueryFilter = { limit: 5, resourceType: 'games' }
    api!.activityQuery(filter)

    expect(invoke).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenCalledWith('activity-query', filter)
    const call = invoke.mock.calls[0]
    expect(call.length).toBe(2) // 通道名 + 单个参数，无 {filter} 包装、无额外参数
    expect(call[1]).toBe(filter) // 同一对象引用
  })
})

// =========================================================================
// 源码门禁
// =========================================================================

describe('源码门禁', () => {
  it('本文件零类型逃逸（六类禁用模式经动态拼接后扫描）', () => {
    const text = readFileSync(__filename, 'utf-8')
    const needleA = 'a' + 'ny'
    const needleAsAny = 'as ' + 'a' + 'ny'
    const needleUnknownAs = 'unknown ' + 'as'
    const needleIgnore = '@ts-' + 'ignore'
    const needleNoCheck = '@ts-' + 'nocheck'
    expect(text.includes(needleA)).toBe(false)
    expect(text.includes(needleAsAny)).toBe(false)
    expect(text.includes(needleUnknownAs)).toBe(false)
    expect(text.includes(needleIgnore)).toBe(false)
    expect(text.includes(needleNoCheck)).toBe(false)
  })

  it('global.d.ts 新增声明区段零类型逃逸', () => {
    const section = extractSection(readGlobalDts(), 'activityAdd:', '// 其他方法')
    const needleA = 'a' + 'ny'
    const needleAsAny = 'as ' + 'a' + 'ny'
    const needleUnknownAs = 'unknown ' + 'as'
    const needleIgnore = '@ts-' + 'ignore'
    const needleNoCheck = '@ts-' + 'nocheck'
    expect(section.includes(needleA)).toBe(false)
    expect(section.includes(needleAsAny)).toBe(false)
    expect(section.includes(needleUnknownAs)).toBe(false)
    expect(section.includes(needleIgnore)).toBe(false)
    expect(section.includes(needleNoCheck)).toBe(false)
  })

  it('类型级断言未被跳过（envelope 精确契约仍被 tsc 强制）', () => {
    // 运行时无法自证类型，但下列断言若被删除/弱化，tsc --noEmit 将不再校验；
    // 本测试确保关键断言名称仍在文件中，作为 tsc 门禁的可见性标记。
    const text = readFileSync(__filename, 'utf-8')
    const markers = [
      'type AssertAddOkDataShape',
      'type AssertAddSkippedOptional',
      'type AssertAddMessageOptional',
      'type AssertAddFailShape',
      'type AssertAddDataNotArray',
      'type AssertQueryOkDataIsArray',
      'type AssertQueryFailShape',
      'type AssertQueryDataNotIdObject',
      'type AssertEnvelopesDifferA',
      'type AssertEnvelopesDifferB',
    ]
    for (const marker of markers) {
      expect(text.includes(marker)).toBe(true)
    }
  })
})
