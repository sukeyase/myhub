/**
 * SaveManager settings FIFO 队列测试（Phase 19 Round 1，设计报告 v11 §13）
 *
 * 覆盖九项保证（FIFO-01 ~ FIFO-09）：
 * 1. 入队时深拷贝独立 snapshot；
 * 2. B 不得越过 A（A 的 IPC 完成前 B 不调用 sqliteSaveSettings）；
 * 3. A 失败不阻塞 B；
 * 4. 每个调用返回自己的 Promise<boolean> 结果；
 * 5. 只有对应 IPC 成功后才更新 committed settingsCache；
 * 6. 失败 snapshot 不得污染 loadSettings 返回值；
 * 7. settingsSaveTail 吸收链错误，后续任务继续（调用方仍获得自己的失败结果）；
 * 8. 入队克隆失败 → resolve false（不 reject、不调用 IPC、不修改 cache、不破坏 tail）；
 * 9. IPC 前二次克隆失败 → 当前 task 返回 false，其余同 8。
 * 另覆盖：既有 saveSettings 调用方与 enqueueSettingsSave 同队列、singleton 重置。
 *
 * 隔离：全部 mock window.electronAPI（sqliteSaveSettings / sqliteGetSettings），
 * 不访问真实 SaveData。测试前后重置 singleton 队列、cache 和 mock；
 * 每个测试先 await 自己的任务结束再重置，防止旧任务晚到污染下一测试。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import saveManager from '../utils/SaveManager'

let saveMock: ReturnType<typeof vi.fn>
let patchMock: ReturnType<typeof vi.fn>
let getSettingsMock: ReturnType<typeof vi.fn>
let persistedSettings: Record<string, any> | null

function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) }

function applyPatch(settings: Record<string, any>, operations: Array<{ op: string; path: string[]; value?: unknown }>) {
  const next = clone(settings)
  for (const operation of operations) {
    let cursor: any = next
    for (const segment of operation.path.slice(0, -1)) {
      if (!cursor[segment] || typeof cursor[segment] !== 'object' || Array.isArray(cursor[segment])) cursor[segment] = {}
      cursor = cursor[segment]
    }
    const key = operation.path[operation.path.length - 1]
    if (operation.op === 'delete') delete cursor[key]
    else cursor[key] = clone(operation.value)
  }
  return next
}

beforeEach(() => {
  saveManager.__resetSettingsSaveStateForTest()
  persistedSettings = null
  saveMock = vi.fn().mockImplementation(async (settings: Record<string, any>) => {
    persistedSettings = clone(settings)
    return { ok: true }
  })
  patchMock = vi.fn().mockImplementation(async (operations: Array<{ op: string; path: string[]; value?: unknown }>, initial?: Record<string, any>) => {
    if (persistedSettings === null) {
      if (!initial) return { ok: false, code: 'SETTINGS_NOT_FOUND' }
      persistedSettings = clone(initial)
    }
    persistedSettings = applyPatch(persistedSettings, operations)
    return { ok: true, settings: clone(persistedSettings) }
  })
  getSettingsMock = vi.fn().mockImplementation(async () => {
    if (persistedSettings === null) persistedSettings = { defaultTheme: 'auto' }
    return { ok: true, settings: clone(persistedSettings) }
  })
  ;(window as any).electronAPI = {
    sqliteSaveSettings: saveMock,
    sqlitePatchSettings: patchMock,
    sqliteGetSettings: getSettingsMock,
  }
})

afterEach(() => {
  // 重置 singleton 队列与 cache（设计报告 §13.3）
  saveManager.__resetSettingsSaveStateForTest()
  delete (window as any).electronAPI
  vi.restoreAllMocks()
})

describe('FIFO-01 入队时深拷贝独立 snapshot', () => {
  it('入队后修改原 settings 对象不影响已入队快照', async () => {
    const settings: Record<string, any> = { theme: 'dark', nested: { a: 1 } }
    const p = saveManager.saveSettings(settings)
    settings.theme = 'light'
    settings.nested.a = 999

    expect(await p).toBe(true)
    expect(saveMock).toHaveBeenCalledTimes(1)
    expect(saveMock.mock.calls[0][0]).toEqual({ theme: 'dark', nested: { a: 1 } })
  })
})

describe('FIFO-02 B 不得越过 A', () => {
  it('A 的 IPC 完成前 B 不调用 sqliteSaveSettings', async () => {
    let resolveA: (v: { ok: boolean }) => void = () => {}
    saveMock
      .mockImplementationOnce(() => new Promise(res => { resolveA = res }))
      .mockResolvedValueOnce({ ok: true })

    const pa = saveManager.saveSettings({ id: 'A' })
    const pb = saveManager.saveSettings({ id: 'B' })

    // 让 A 的 task 启动
    await new Promise(r => setTimeout(r, 0))
    expect(saveMock).toHaveBeenCalledTimes(1)          // 仅 A 调用 IPC
    expect(saveMock.mock.calls[0][0]).toEqual({ id: 'A' })

    resolveA({ ok: true })
    expect(await pa).toBe(true)
    expect(await pb).toBe(true)
    expect(saveMock).toHaveBeenCalledTimes(2)          // A 完成后 B 才调用
    expect(saveMock.mock.calls[1][0]).toEqual({ id: 'B' })
  })
})

describe('FIFO-03 / FIFO-04 A 失败不阻塞 B，各自返回自己的结果', () => {
  it('A 失败（IPC ok:false）→ A 返回 false，B 随后成功返回 true', async () => {
    saveMock
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true })

    const pa = saveManager.saveSettings({ id: 'A' })
    const pb = saveManager.saveSettings({ id: 'B' })
    expect(await pa).toBe(false)
    expect(await pb).toBe(true)
    expect(saveMock).toHaveBeenCalledTimes(2)
    expect(saveMock.mock.calls[0][0]).toEqual({ id: 'A' })
    expect(saveMock.mock.calls[1][0]).toEqual({ id: 'B' })
  })

  it('A 抛错（IPC reject）→ A 返回 false，B 继续成功，tail 吸收链错误', async () => {
    saveMock
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ ok: true })

    const pa = saveManager.saveSettings({ id: 'A' })
    const pb = saveManager.saveSettings({ id: 'B' })
    expect(await pa).toBe(false)                        // 不 reject，按失败处理
    expect(await pb).toBe(true)                         // 队列未被破坏
  })
})

describe('FIFO-05 只有对应 IPC ok 后才更新 committed settingsCache', () => {
  it('失败保存不更新 cache，成功保存更新 cache，loadSettings 返回最新 committed', async () => {
    saveMock
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true })

    expect(await saveManager.saveSettings({ id: 'A', v: 1 })).toBe(false)
    expect(await saveManager.saveSettings({ id: 'B', v: 2 })).toBe(true)

    // loadSettings 直接读 cache（不触发 sqliteGetSettings）
    const loaded = await saveManager.loadSettings()
    expect(getSettingsMock).not.toHaveBeenCalled()
    expect(loaded).toMatchObject({ id: 'B', v: 2 })
  })
})

describe('FIFO-06 失败 snapshot 不得污染 loadSettings 返回值', () => {
  it('全部失败时 cache 保持为空，loadSettings 走 sqliteGetSettings 返回基线数据', async () => {
    saveMock.mockResolvedValue({ ok: false })
    expect(await saveManager.saveSettings({ evil: 1 })).toBe(false)

    const loaded = await saveManager.loadSettings()
    expect(getSettingsMock).toHaveBeenCalledTimes(1)
    expect((loaded as any).evil).toBeUndefined()
    expect(loaded).toMatchObject({ defaultTheme: 'auto' })
  })
})

describe('settings cache hydration', () => {
  it('coalesces initial reads and returns detached settings with legacy and default fields', async () => {
    const settings = { theme: 'dark', custom: { title: 'saved' } }
    getSettingsMock.mockResolvedValue({ ok: true, settings })

    const [first, second] = await Promise.all([saveManager.loadSettings(), saveManager.loadSettings()])

    expect(getSettingsMock).toHaveBeenCalledOnce()
    expect(first).toMatchObject({ ...settings, videoPlayMode: 'internal' })
    first.custom.title = 'edited'
    settings.custom.title = 'edited SQLite response'
    expect(second.custom.title).toBe('saved')
    expect((await saveManager.loadSettings()).custom.title).toBe('saved')
  })

  it('preserves an acknowledged save when an older SQLite read completes later', async () => {
    let deliver!: (result: { ok: true; settings: { theme: string } }) => void
    getSettingsMock.mockReturnValue(new Promise(resolve => { deliver = resolve }))

    const first = saveManager.loadSettings()
    const second = saveManager.loadSettings()
    expect(getSettingsMock).toHaveBeenCalledOnce()
    expect(await saveManager.saveSettings({ theme: 'dark' })).toBe(true)
    deliver({ ok: true, settings: { theme: 'light' } })

    await expect(first).resolves.toMatchObject({ theme: 'dark' })
    await expect(second).resolves.toMatchObject({ theme: 'dark' })
    await expect(saveManager.loadSettings()).resolves.toEqual({ theme: 'dark' })
  })

  it('returns defaults on a read failure and retries on the next read', async () => {
    getSettingsMock
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true, settings: { theme: 'dark' } })

    const fallback = await saveManager.loadSettings()
    expect(fallback).toEqual(saveManager.defaultData.settings)
    expect(saveManager.settingsCache).toBeNull()
    await expect(saveManager.loadSettings()).resolves.toMatchObject({ theme: 'dark' })
    expect(getSettingsMock).toHaveBeenCalledTimes(2)
  })
})

describe('FIFO-07 settingsSaveTail 吸收链错误，后续任务继续', () => {
  it('A 的 task 抛错后 B 仍执行（tail catch 语义）', async () => {
    saveMock
      .mockImplementationOnce(() => { throw new Error('sync throw') })
      .mockResolvedValueOnce({ ok: true })

    const pa = saveManager.saveSettings({ id: 'A' })
    const pb = saveManager.saveSettings({ id: 'B' })
    expect(await pa).toBe(false)
    expect(await pb).toBe(true)
    expect(saveMock).toHaveBeenCalledTimes(2)
  })
})

describe('FIFO-08 入队克隆失败（BigInt / 循环引用等）', () => {
  it('resolve false、不 reject、不调用 IPC、不修改 cache、不破坏 tail', async () => {
    const cyclic: Record<string, any> = { a: 1 }
    cyclic.self = cyclic                       // 循环引用 → JSON.stringify 抛错
    const badInput = { evilBad: 1, cyclic }

    const p = saveManager.saveSettings(badInput as any)
    expect(await p).toBe(false)                // resolve false 而非 reject
    expect(saveMock).not.toHaveBeenCalled()    // 不调用 IPC
    expect(getSettingsMock).not.toHaveBeenCalled()

    // cache 未被污染
    const loaded = await saveManager.loadSettings()
    expect((loaded as any).evilBad).toBeUndefined()
    expect(loaded).toMatchObject({ defaultTheme: 'auto' })

    // tail 未破坏：后续合法保存继续
    expect(await saveManager.saveSettings({ theme: 'dark' })).toBe(true)
    expect(saveMock).toHaveBeenCalledTimes(1)
  })
})

describe('FIFO-09 IPC 前二次克隆失败', () => {
  it('当前 task 返回 false，不调用 IPC，tail 不破坏', async () => {
    const spy = vi.spyOn(JSON, 'stringify')
      .mockImplementationOnce((v: any) => JSON.stringify(v))   // 入队克隆成功
      .mockImplementationOnce(() => { throw new Error('boom') }) // IPC 前二次克隆失败

    const p = saveManager.saveSettings({ theme: 'dark' })
    expect(await p).toBe(false)
    expect(saveMock).not.toHaveBeenCalled()
    spy.mockRestore()

    // tail 未破坏
    expect(await saveManager.saveSettings({ theme: 'light' })).toBe(true)
    expect(saveMock).toHaveBeenCalledTimes(1)
  })
})

describe('既有调用方入队与 singleton 重置（设计报告 §13.3）', () => {
  it('saveSettings（兼容包装）与 enqueueSettingsSave 共用同一 FIFO 队列', async () => {
    let resolveA: (v: { ok: boolean }) => void = () => {}
    saveMock
      .mockImplementationOnce(() => new Promise(res => { resolveA = res }))
      .mockResolvedValueOnce({ ok: true })

    const pa = saveManager.saveSettings({ id: 'A' })            // 既有包装调用方
    const pb = saveManager.enqueueSettingsSave({ id: 'B' })     // 新接口
    await new Promise(r => setTimeout(r, 0))
    expect(saveMock).toHaveBeenCalledTimes(1)

    resolveA({ ok: true })
    expect(await pa).toBe(true)
    expect(await pb).toEqual({ ok: true })
    expect(saveMock).toHaveBeenCalledTimes(2)
    expect(saveMock.mock.calls[1][0]).toEqual({ id: 'B' })
  })

  it('__resetSettingsSaveStateForTest 重置队列与 cache，可继续保存', async () => {
    expect(await saveManager.saveSettings({ id: 'A' })).toBe(true)
    expect(saveMock).toHaveBeenCalledTimes(1)

    saveManager.__resetSettingsSaveStateForTest()
    getSettingsMock.mockClear()

    // cache 已清空 → loadSettings 重新走 sqliteGetSettings
    const loaded = await saveManager.loadSettings()
    expect(getSettingsMock).toHaveBeenCalledTimes(1)

    // 新队列可继续保存
    expect(await saveManager.saveSettings({ id: 'B' })).toBe(true)
    expect(saveMock).toHaveBeenCalledTimes(2)
  })
 })

describe('WLAYOUT-01 committed layout survives a stale full settings snapshot', () => {
  it('keeps the IPC payload, settings cache, and other surfaces aligned across later patches', async () => {
    const initialSettings = {
      defaultTheme: 'base',
      ordinaryPreference: { density: 'compact' },
      workspaceLayoutSettingsV1: {
        'search:results': { leftOpen: true, leftWidthRem: 16 },
      },
    }
    expect(await saveManager.saveSettings(initialSettings)).toBe(true)
    const staleSnapshot = await saveManager.loadSettings()
    saveMock.mockClear()
    patchMock.mockClear()

    expect(await saveManager.saveWorkspaceLayout('resource-library:aggregate', {
      rightOpen: false,
      leftWidthRem: 19.5,
    })).toBe(true)

    const afterFirstPatch = {
      ...staleSnapshot,
      workspaceLayoutSettingsV1: {
        'search:results': { leftOpen: true, leftWidthRem: 16 },
        'resource-library:aggregate': { rightOpen: false, leftWidthRem: 19.5 },
      },
    }
    expect(patchMock).toHaveBeenCalledOnce()
    expect(patchMock.mock.calls[0][0]).toEqual([
      { op: 'set', path: ['workspaceLayoutSettingsV1', 'resource-library:aggregate', 'rightOpen'], value: false },
      { op: 'set', path: ['workspaceLayoutSettingsV1', 'resource-library:aggregate', 'leftWidthRem'], value: 19.5 },
    ])
    expect(await saveManager.loadSettings()).toEqual(afterFirstPatch)

    expect(await saveManager.saveSettings(staleSnapshot)).toBe(true)
    expect(saveMock.mock.calls[0][0]).toEqual(afterFirstPatch)
    expect(await saveManager.loadSettings()).toEqual(afterFirstPatch)
    expect(await saveManager.getWorkspaceLayout('resource-library:aggregate')).toEqual({
      rightOpen: false,
      leftWidthRem: 19.5,
    })

    expect(await saveManager.saveWorkspaceLayout('resource-library:aggregate', {
      leftOpen: false,
      rightWidthRem: 22,
    })).toBe(true)
    expect(await saveManager.saveWorkspaceLayout('search:results', {
      rightOpen: false,
    })).toBe(true)

    const finalSettings = {
      ...staleSnapshot,
      workspaceLayoutSettingsV1: {
        'search:results': { leftOpen: true, leftWidthRem: 16, rightOpen: false },
        'resource-library:aggregate': {
          rightOpen: false,
          leftWidthRem: 19.5,
          leftOpen: false,
          rightWidthRem: 22,
        },
      },
    }
    expect(await saveManager.loadSettings()).toEqual(finalSettings)
    expect(await saveManager.getWorkspaceLayout('resource-library:aggregate')).toEqual({
      rightOpen: false,
      leftWidthRem: 19.5,
      leftOpen: false,
      rightWidthRem: 22,
    })
    expect(await saveManager.getWorkspaceLayout('search:results')).toEqual({
      leftOpen: true,
      leftWidthRem: 16,
      rightOpen: false,
    })
  })
})

describe('WLAYOUT-02 workspace patches and full settings saves share one FIFO', () => {
  it('does not start the next IPC early and returns each task result independently', async () => {
    expect(await saveManager.saveWorkspaceLayout('resource-library:aggregate', {
      leftOpen: true,
      rightOpen: false,
    })).toBe(true)
    saveMock.mockClear()
    patchMock.mockClear()

    let resolveFirst!: (value: { ok: boolean }) => void
    const firstIpc = new Promise<{ ok: boolean }>((resolve) => {
      resolveFirst = resolve
    })
    patchMock
      .mockImplementationOnce(() => firstIpc)
      .mockImplementationOnce(async (operations: Array<{ op: string; path: string[]; value?: unknown }>, initial?: Record<string, any>) => {
        if (persistedSettings === null) persistedSettings = clone(initial ?? {})
        persistedSettings = applyPatch(persistedSettings!, operations)
        return { ok: true, settings: clone(persistedSettings) }
      })

    let layoutTask: Promise<boolean> | undefined
    let fullSaveTask: Promise<boolean> | undefined
    try {
      layoutTask = saveManager.saveWorkspaceLayout('resource-library:aggregate', {
        leftOpen: false,
      })
      fullSaveTask = saveManager.saveSettings({
        defaultTheme: 'after',
        ordinaryPreference: 'snapshot',
      })

      await new Promise(resolve => setTimeout(resolve, 0))
      expect(patchMock).toHaveBeenCalledTimes(1)
      expect(saveMock).not.toHaveBeenCalled()

      resolveFirst({ ok: false })
      expect(await layoutTask).toBe(false)
      expect(await fullSaveTask).toBe(true)
      expect(saveMock).toHaveBeenCalledOnce()
      expect(saveMock.mock.calls[0][0]).toEqual({
        defaultTheme: 'after',
        ordinaryPreference: 'snapshot',
        workspaceLayoutSettingsV1: {
          'resource-library:aggregate': { leftOpen: true, rightOpen: false },
        },
      })
      expect(await saveManager.getWorkspaceLayout('resource-library:aggregate')).toEqual({
        leftOpen: true,
        rightOpen: false,
      })
    } finally {
      resolveFirst({ ok: false })
      const pending = [layoutTask, fullSaveTask].filter(
        (task): task is Promise<boolean> => task !== undefined,
      )
      await Promise.allSettled(pending)
    }
  })
})

describe('WLAYOUT-03 failed workspace patches do not replace committed cache', () => {
  it('keeps the prior layout after IPC rejection and clone failure, then accepts a later patch', async () => {
    const committedLayout = { leftOpen: true, leftWidthRem: 18 }
    expect(await saveManager.saveWorkspaceLayout('resource-library:aggregate', committedLayout)).toBe(true)
    saveMock.mockClear()
    patchMock.mockClear()

    patchMock.mockRejectedValueOnce(new Error('workspace layout save rejected'))
    expect(await saveManager.saveWorkspaceLayout('resource-library:aggregate', {
      rightOpen: false,
    })).toBe(false)
    expect(await saveManager.getWorkspaceLayout('resource-library:aggregate')).toEqual(committedLayout)

    const stringifySpy = vi.spyOn(JSON, 'stringify')
      .mockImplementationOnce(() => { throw new Error('workspace layout clone failed') })
    let cloneResult = false
    try {
      cloneResult = await saveManager.saveWorkspaceLayout('resource-library:aggregate', {
        rightOpen: true,
      })
    } finally {
      stringifySpy.mockRestore()
    }
    expect(cloneResult).toBe(false)
    expect(patchMock).toHaveBeenCalledTimes(1)
    expect(await saveManager.loadSettings()).toMatchObject({
      workspaceLayoutSettingsV1: { 'resource-library:aggregate': committedLayout },
    })

    expect(await saveManager.saveWorkspaceLayout('resource-library:aggregate', {
      rightWidthRem: 21,
    })).toBe(true)
    expect(patchMock).toHaveBeenCalledTimes(2)
    expect(await saveManager.getWorkspaceLayout('resource-library:aggregate')).toEqual({
      leftOpen: true,
      leftWidthRem: 18,
      rightWidthRem: 21,
    })
  })
})

describe('settings read trust and field-level commits', () => {
  it('does not turn a failed SQLite read into a complete-settings write', async () => {
    getSettingsMock.mockResolvedValue({ ok: false, code: 'DATABASE_ERROR' })
    const fallback = await saveManager.loadSettings()
    expect(fallback).toMatchObject({ theme: 'auto', sidebarWidth: 280 })
    expect(saveManager.settingsReadState).toBe('failed')

    expect(await saveManager.saveSettings({ theme: 'd', sortSettings: { videos: 'recent' } })).toBe(false)
    expect(await saveManager.saveSortSetting('videos', 'recent')).toBe(false)
    expect(saveMock).not.toHaveBeenCalled()
    expect(patchMock).not.toHaveBeenCalled()
  })

  it('creates default settings only after an explicit missing-row response', async () => {
    persistedSettings = null
    getSettingsMock.mockResolvedValue({ ok: false, code: 'SETTINGS_NOT_FOUND' })
    expect(await saveManager.saveSortSetting('videos', 'recent')).toBe(true)
    expect(patchMock).toHaveBeenCalledOnce()
    expect(patchMock.mock.calls[0][1]).toMatchObject({ theme: 'auto', sidebarWidth: 280 })
    expect(persistedSettings).toMatchObject({
      theme: 'auto', sidebarWidth: 280,
      sortSettings: { games: 'name', videos: 'recent' },
    })
  })

  it('diffs a settings-page draft against its own baseline and preserves concurrent unrelated values', async () => {
    const baseline = {
      theme: 'd',
      lastView: 'home',
      sortSettings: { games: 'playtime', videos: 'name' },
      appearance: { themeId: 'd', density: 'comfortable' },
    }
    expect(await saveManager.saveSettings(baseline)).toBe(true)
    expect(await saveManager.loadSettingsResult()).toMatchObject({ ok: true })
    const draft = clone(baseline)
    draft.lastView = 'favorites'
    draft.appearance.density = 'compact'
    // A different renderer commits these while this settings form remains open.
    persistedSettings!.theme = 'a'
    persistedSettings!.appearance.themeId = 'b'

    expect(await saveManager.saveSettingsDiff(draft, baseline)).toBe(true)
    expect(patchMock.mock.calls[0][0]).toEqual([
      { op: 'set', path: ['lastView'], value: 'favorites' },
      { op: 'set', path: ['appearance', 'density'], value: 'compact' },
    ])
    expect(persistedSettings).toMatchObject({
      theme: 'a',
      lastView: 'favorites',
      sortSettings: { games: 'playtime', videos: 'name' },
      appearance: { themeId: 'b', density: 'compact' },
    })
  })
})
