/**
 * 推荐动作守卫测试（Phase 19 Round 3 v3）
 *
 * 一、真实反馈所有者 helper（HomeView / GenericResourceView 共用）：
 *     - 保存成功 refresh 恰一次
 *     - 保存失败 refresh 零次 + 公开错误
 *     - 当前 hits 不被清空
 * 二、Storage Guard + Coordinator：
 *     - pendingAction 恰一次
 *     - RETRY_OK / REBIND_OK 外层不重复执行
 *     - CANCELLED / ACTION_FAILED 区分
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { handleFeedbackDismiss, handleFeedbackReduceTag, handleFeedbackClear } from '../../composables/recommendationFeedbackOwner'
import { getInsertDriveDialogCoordinator, resetCoordinatorForTest } from '../../services/InsertDriveDialogCoordinator'
import { executeGuardedResourceAction } from '../../services/executeGuardedResourceAction'
import { registerInsertDriveDialog, unregisterInsertDriveDialog } from '../../services/dialogRegistry'
import { handleRebindRequested } from '../../utils/rebindStorageHandler'
import type { StorageBinding } from '../../types/storageBinding'
import notify from '../../utils/NotificationService'
import { setLanguage } from '../../locales'

vi.mock('../../utils/NotificationService', () => ({
  default: { toast: vi.fn(), native: vi.fn(), autoSaveSettings: vi.fn() },
}))

const KEY = 'grm-recommendation-feedback'
let mem: Map<string, string>

beforeEach(() => {
  mem = new Map()
  vi.spyOn(window.localStorage, 'getItem').mockImplementation((k: string) => mem.get(k) ?? null)
  vi.spyOn(window.localStorage, 'setItem').mockImplementation((k: string, v: string) => { mem.set(k, v) })
  vi.spyOn(window.localStorage, 'removeItem').mockImplementation((k: string) => { mem.delete(k) })
  setLanguage('zh-CN')
  resetCoordinatorForTest()
  vi.mocked(notify.toast).mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
  mem = new Map()
  resetCoordinatorForTest()
})

describe('反馈所有者 helper（生产实现）', () => {
  it('dismiss 成功 → refresh 恰一次', () => {
    const refresh = vi.fn()
    handleFeedbackDismiss('resource::games::r1', refresh)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('dismiss 失败 → refresh 零次 + 公开错误', () => {
    ;(window.localStorage.setItem as any).mockImplementation(() => { throw new Error('quota') })
    const refresh = vi.fn()
    handleFeedbackDismiss('resource::games::r1', refresh)
    expect(refresh).not.toHaveBeenCalled()
    expect(vi.mocked(notify.toast)).toHaveBeenCalled()
    // 不显示原始异常
    const args = JSON.stringify(vi.mocked(notify.toast).mock.calls)
    expect(args).not.toContain('quota')
  })

  it('reduceTag 成功 → refresh 一次；失败 → 零次', () => {
    const refresh = vi.fn()
    handleFeedbackReduceTag('rpg', refresh)
    expect(refresh).toHaveBeenCalledTimes(1)
    ;(window.localStorage.setItem as any).mockImplementation(() => { throw new Error('quota') })
    const refreshFail = vi.fn()
    handleFeedbackReduceTag('rpg', refreshFail)
    expect(refreshFail).not.toHaveBeenCalled()
  })

  it('clearFeedback 成功 → refresh 一次；失败 → 零次', () => {
    const refresh = vi.fn()
    handleFeedbackClear(refresh)
    expect(refresh).toHaveBeenCalledTimes(1)
    ;(window.localStorage.setItem as any).mockImplementation(() => { throw new Error('quota') })
    const refreshFail = vi.fn()
    handleFeedbackClear(refreshFail)
    expect(refreshFail).not.toHaveBeenCalled()
  })
})

describe('Storage Guard + Coordinator（真实 executeGuardedResourceAction 链）', () => {
  // 通用 fixture：带 storageBinding 的本地资源
  function makeBinding(overrides: Partial<StorageBinding> = {}): StorageBinding {
    return {
      version: 1,
      stableId: 'volser:AAAA-BBBB',
      identitySource: 'volume-serial',
      identityReliable: true,
      relativePath: 'games/r1.exe',
      entryKind: 'file',
      originalDriveLetter: 'C',
      volumeLabelHint: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      ...overrides,
    }
  }
  function makeResource() {
    return {
      id: { value: 'r1' },
      resourceType: { value: 'games' },
      name: { value: 'game1' },
      resourcePath: { value: 'C:/games/r1.exe' },
      storageBinding: { value: makeBinding() },
    }
  }

  // fake dialog：捕获 operationId 供测试驱动 Coordinator
  let capturedOpId: string | null
  let fakeDialog: any
  beforeEach(() => {
    capturedOpId = null
    fakeDialog = { show: vi.fn((opts: any) => { capturedOpId = opts.operationId }) }
    registerInsertDriveDialog(fakeDialog)
  })
  afterEach(() => { unregisterInsertDriveDialog() })

  function mockResolve(result: any) {
    ;(window as any).electronAPI = { resolveResourcePath: vi.fn().mockResolvedValue(result) }
  }

  it('READY: AVAILABLE → action 一次，无对话框', async () => {
    mockResolve({ success: true, status: 'AVAILABLE', resolvedPath: 'C:/games/r1.exe' })
    const action = vi.fn(async () => {})
    await executeGuardedResourceAction(makeResource(), 'games', action)
    expect(action).toHaveBeenCalledTimes(1)
    expect(action).toHaveBeenCalledWith('C:/games/r1.exe')
    expect(fakeDialog.show).not.toHaveBeenCalled()
  })

  it('NEEDS_DRIVE → RETRY_OK: Coordinator 执行一次，外层不重复', async () => {
    // 首次 resolve → DRIVE_NOT_CONNECTED；retry 内层 resolve → AVAILABLE
    const resolveMock = vi.fn()
      .mockResolvedValueOnce({ success: true, status: 'DRIVE_NOT_CONNECTED', binding: makeResource().storageBinding.value })
      .mockResolvedValueOnce({ success: true, status: 'AVAILABLE', resolvedPath: 'C:/games/r1.exe' })
    ;(window as any).electronAPI = { resolveResourcePath: resolveMock }
    const action = vi.fn(async () => {})
    const p = executeGuardedResourceAction(makeResource(), 'games', action)
    // 等待对话框出现（async 展开）
    await new Promise(r => setTimeout(r, 20))
    expect(fakeDialog.show).toHaveBeenCalledTimes(1)
    expect(capturedOpId).not.toBeNull()
    const coord = getInsertDriveDialogCoordinator()
    coord.resolveFound(capturedOpId!) // dialog 确认 → retry 内层执行
    await p
    expect(action).toHaveBeenCalledTimes(1)
    expect(action).toHaveBeenCalledWith('C:/games/r1.exe')
  })

  it('REBIND_OK 持久化链: handleRebindRequested 成功后才 resolveRebind', async () => {
    // BINDING_UNRELIABLE → 进入对话框；rebind 持久化 → AVAILABLE
    const resolveMock = vi.fn()
      .mockResolvedValueOnce({ success: true, status: 'BINDING_UNRELIABLE', binding: makeResource().storageBinding.value })
      .mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'C:/new/r1.exe' })
    ;(window as any).electronAPI = { resolveResourcePath: resolveMock }

    const oldBinding = makeBinding()
    const newBinding = makeBinding({ stableId: 'volser:CCCC-DDDD', relativePath: 'games/r1.exe' })
    const rebindStorage = vi.fn().mockResolvedValue({ success: true, data: { binding: newBinding } })
    const selectPath = vi.fn().mockResolvedValue('D:/new/r1.exe')

    const action = vi.fn(async () => {})
    const p = executeGuardedResourceAction(makeResource(), 'games', action)
    await new Promise(r => setTimeout(r, 20))
    expect(capturedOpId).not.toBeNull()

    // 模拟 InsertDriveDialog.onRebind → emit rebind-requested（含 expectedOldBinding）→ App.vue handler
    await handleRebindRequested(
      {
        operationId: capturedOpId!,
        resourceId: 'r1',
        resourceType: 'games',
        entryKind: 'file',
        expectedOldBinding: oldBinding,
      },
      {
        selectPath,
        rebindStorage,
        onRebindComplete: (opId, binding) => {
          // 与 InsertDriveDialog.onRebindComplete 相同：仅校验 opId 后 resolveRebind
          getInsertDriveDialogCoordinator().resolveRebind(opId, binding)
        },
      },
    )

    // rebindStorage 收到真实 expectedOldBinding
    expect(rebindStorage).toHaveBeenCalledWith(
      { resourceId: 'r1', resourceType: 'games' },
      'D:/new/r1.exe',
      oldBinding,
    )
    // 持久化成功后 action 恰一次
    await p
    expect(action).toHaveBeenCalledTimes(1)
    expect(action).toHaveBeenCalledWith('C:/new/r1.exe')
  })

  it('REBIND_OK 持久化失败（rebindStorage success=false）→ action 零次', async () => {
    const resolveMock = vi.fn()
      .mockResolvedValueOnce({ success: true, status: 'BINDING_UNRELIABLE', binding: makeResource().storageBinding.value })
    ;(window as any).electronAPI = { resolveResourcePath: resolveMock }
    const rebindStorage = vi.fn().mockResolvedValue({ success: false })
    const selectPath = vi.fn().mockResolvedValue('D:/new/r1.exe')
    const action = vi.fn(async () => {})
    const p = executeGuardedResourceAction(makeResource(), 'games', action)
    await new Promise(r => setTimeout(r, 20))
    await handleRebindRequested(
      { operationId: capturedOpId!, resourceId: 'r1', resourceType: 'games', entryKind: 'file', expectedOldBinding: makeBinding() },
      { selectPath, rebindStorage, onRebindComplete: (opId, b) => getInsertDriveDialogCoordinator().resolveRebind(opId, b) },
    )
    await expect(p).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(action).not.toHaveBeenCalled()
  })

  it('REBIND_OK 冲突（rebindStorage reject）→ action 零次', async () => {
    const resolveMock = vi.fn()
      .mockResolvedValueOnce({ success: true, status: 'BINDING_UNRELIABLE', binding: makeResource().storageBinding.value })
    ;(window as any).electronAPI = { resolveResourcePath: resolveMock }
    const rebindStorage = vi.fn().mockRejectedValue(new Error('conflict'))
    const selectPath = vi.fn().mockResolvedValue('D:/new/r1.exe')
    const action = vi.fn(async () => {})
    const p = executeGuardedResourceAction(makeResource(), 'games', action)
    await new Promise(r => setTimeout(r, 20))
    await handleRebindRequested(
      { operationId: capturedOpId!, resourceId: 'r1', resourceType: 'games', entryKind: 'file', expectedOldBinding: makeBinding() },
      { selectPath, rebindStorage, onRebindComplete: (opId, b) => getInsertDriveDialogCoordinator().resolveRebind(opId, b) },
    )
    await expect(p).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(action).not.toHaveBeenCalled()
  })

  it('CANCELLED: action 零次，错误码 CANCELLED', async () => {
    mockResolve({ success: true, status: 'DRIVE_NOT_CONNECTED', binding: makeResource().storageBinding.value })
    const action = vi.fn(async () => {})
    const p = executeGuardedResourceAction(makeResource(), 'games', action)
    await new Promise(r => setTimeout(r, 20))
    const coord = getInsertDriveDialogCoordinator()
    coord.cancel(capturedOpId!)
    await expect(p).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(action).not.toHaveBeenCalled()
  })

  it('ACTION_FAILED: 解析成功但 executeWithResolvedPath 真实抛错 → action 恰一次、不被当作 RETRY_OK', async () => {
    const resolveMock = vi.fn()
      .mockResolvedValueOnce({ success: true, status: 'DRIVE_NOT_CONNECTED', binding: makeResource().storageBinding.value })
      .mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'C:/games/r1.exe' })
    ;(window as any).electronAPI = { resolveResourcePath: resolveMock }
    const action = vi.fn(async () => { throw new Error('launch failed') })
    const p = executeGuardedResourceAction(makeResource(), 'games', action)
    await new Promise(r => setTimeout(r, 20))
    const coord = getInsertDriveDialogCoordinator()
    coord.resolveFound(capturedOpId!)
    await expect(p).rejects.toMatchObject({ code: 'ACTION_FAILED' })
    expect(action).toHaveBeenCalledTimes(1) // retry 内层真实执行 action，但失败
  })

  it('ACTION_FAILED: 解析失败（RESOLVE_FAILED）→ action 零次（保留路径解析失败语义）', async () => {
    const resolveMock = vi.fn()
      .mockResolvedValueOnce({ success: true, status: 'DRIVE_NOT_CONNECTED', binding: makeResource().storageBinding.value })
      .mockResolvedValueOnce({ success: false, error: { code: 'RESOLVE_FAILED', message: 'x' } })
    ;(window as any).electronAPI = { resolveResourcePath: resolveMock }
    const action = vi.fn(async () => {})
    const p = executeGuardedResourceAction(makeResource(), 'games', action)
    await new Promise(r => setTimeout(r, 20))
    const coord = getInsertDriveDialogCoordinator()
    coord.resolveFound(capturedOpId!)
    await expect(p).rejects.toMatchObject({ code: 'ACTION_FAILED' })
    expect(action).not.toHaveBeenCalled()
  })

  it('retry 内层 allowDialog:false 直接抛错（无对话框）', async () => {
    mockResolve({ success: true, status: 'DRIVE_NOT_CONNECTED', binding: makeResource().storageBinding.value })
    const action = vi.fn(async () => {})
    await expect(executeGuardedResourceAction(makeResource(), 'games', action, { allowDialog: false }))
      .rejects.toMatchObject({ code: 'DRIVE_NOT_CONNECTED' })
    expect(action).not.toHaveBeenCalled()
    expect(fakeDialog.show).not.toHaveBeenCalled()
  })

  it('同 resourceKey 共享 Promise；不同 resourceKey 返回 BUSY', async () => {
    // p1 initial / p2 initial / other initial → 均 DRIVE；p1 retry（resolveFound 后）→ AVAILABLE
    const resolveMock = vi.fn()
      .mockResolvedValueOnce({ success: true, status: 'DRIVE_NOT_CONNECTED', binding: makeResource().storageBinding.value })
      .mockResolvedValueOnce({ success: true, status: 'DRIVE_NOT_CONNECTED', binding: makeResource().storageBinding.value })
      .mockResolvedValueOnce({ success: true, status: 'DRIVE_NOT_CONNECTED', binding: makeResource().storageBinding.value })
      .mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'C:/games/r1.exe' })
    ;(window as any).electronAPI = { resolveResourcePath: resolveMock }
    const a1 = vi.fn(async () => {})
    const a2 = vi.fn(async () => {})
    const p1 = executeGuardedResourceAction(makeResource(), 'games', a1)
    await new Promise(r => setTimeout(r, 20))
    // 同 resourceKey → SHARED（第二次请求复用同一 Promise，不弹第二次对话框）
    const p2 = executeGuardedResourceAction(makeResource(), 'games', a2)
    await new Promise(r => setTimeout(r, 20))
    expect(fakeDialog.show).toHaveBeenCalledTimes(1)
    // 不同 resourceKey → BUSY
    const other = makeResource(); other.id = { value: 'r2' }
    await expect(executeGuardedResourceAction(other, 'games', vi.fn(async () => {})))
      .rejects.toMatchObject({ code: 'BUSY' })
    const coord = getInsertDriveDialogCoordinator()
    coord.resolveFound(capturedOpId!)
    await Promise.all([p1, p2])
    expect(a1).toHaveBeenCalledTimes(1)
    expect(a2).not.toHaveBeenCalled() // SHARED 不执行第二个 action
  })

  it.each([
    ['resolve', (d: { resolve: () => void; reject: (e: Error) => void }) => d.resolve()],
    ['reject', (d: { resolve: () => void; reject: (e: Error) => void }) => d.reject(new Error('late'))],
  ])('op1 deferred 晚到（%s 分支）不影响 op2', async (_label, settle) => {
    // mock 序列：op1 initial DRIVE / op1 retry AVAILABLE / op2 initial DRIVE / op2 retry AVAILABLE
    const resolveMock = vi.fn()
      .mockResolvedValueOnce({ success: true, status: 'DRIVE_NOT_CONNECTED', binding: makeResource().storageBinding.value })
      .mockResolvedValueOnce({ success: true, status: 'AVAILABLE', resolvedPath: 'C:/games/r1.exe' })
      .mockResolvedValueOnce({ success: true, status: 'DRIVE_NOT_CONNECTED', binding: makeResource().storageBinding.value })
      .mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: 'C:/games/r1.exe' })
    ;(window as any).electronAPI = { resolveResourcePath: resolveMock }
    const coord = getInsertDriveDialogCoordinator()

    // op1：action 返回 deferred Promise 保持 pending
    let dResolve!: () => void
    let dReject!: (e: Error) => void
    const deferred = new Promise<void>((res, rej) => { dResolve = res; dReject = rej })
    const a1 = vi.fn(() => deferred)
    const p1 = executeGuardedResourceAction(makeResource(), 'games', a1)
    await new Promise(r => setTimeout(r, 20))
    const op1Id = capturedOpId!

    // resolveFound → 闭包内 await resolve 后 a1 调用一次，deferred 保持 pending
    coord.resolveFound(op1Id)
    await vi.waitFor(() => { expect(a1).toHaveBeenCalledTimes(1) }, { timeout: 3000 })

    // cancel op1 释放占用（p1 以 CANCELLED 结束，但 action 的 deferred 仍在跑）
    coord.cancel(op1Id)
    await expect(p1).rejects.toMatchObject({ code: 'CANCELLED' })

    // op2 正式启动
    const a2 = vi.fn(async () => {})
    const p2 = executeGuardedResourceAction(makeResource(), 'games', a2)
    await new Promise(r => setTimeout(r, 20))
    const op2Id = capturedOpId!
    expect(op2Id).not.toBe(op1Id)

    // op1 的旧 then/catch 真正晚到：settle deferred
    settle({ resolve: dResolve, reject: dReject })
    await new Promise(r => setTimeout(r, 20))
    // op2 未被 finish / cleanup / reject
    let op2Settled = false
    p2.then(() => { op2Settled = true }, () => { op2Settled = true })
    expect(op2Settled).toBe(false)
    expect(a2).not.toHaveBeenCalled()

    // 正常完成 op2
    coord.resolveFound(op2Id)
    await p2
    expect(a2).toHaveBeenCalledTimes(1)
    expect(a1).toHaveBeenCalledTimes(1)
  })

  it('同 resourceKey 第二次 requestDialog → SHARED 且 second.promise 同一身份', async () => {
    const coord = getInsertDriveDialogCoordinator()
    const b = makeBinding()
    const a1 = vi.fn(async () => {})
    const first = coord.requestDialog('op1', 'games:r1', b, a1)
    expect(first.disposition).toBe('NEW')
    const second = coord.requestDialog('op2', 'games:r1', b, vi.fn(async () => {}))
    expect(second.disposition).toBe('SHARED')
    expect(second.promise).toBe(first.promise) // 同一 Promise 身份
    coord.cancel('op1')
    await expect(first.promise).resolves.toMatchObject({ status: 'CANCELLED' })
  })

  it('不同 resourceKey → BUSY 且不替换 current operation', async () => {
    const coord = getInsertDriveDialogCoordinator()
    const b = makeBinding()
    const first = coord.requestDialog('op1', 'games:r1', b, vi.fn(async () => {}))
    expect(first.disposition).toBe('NEW')
    const busy = coord.requestDialog('op2', 'games:r2', b, vi.fn(async () => {}))
    expect(busy.disposition).toBe('BUSY')
    await expect(busy.promise).resolves.toMatchObject({ status: 'BUSY' })
    // current operation 仍是 op1
    coord.resolveFound('op1')
    await expect(first.promise).resolves.toMatchObject({ status: 'RETRY_OK' })
  })
})
