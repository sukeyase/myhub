/**
 * storage-guard-coordinator-integration.spec.ts — 3 tests
 *
 * 真实 InsertDriveDialogCoordinator 单例 + resetCoordinatorForTest()。
 * 只 mock ResourceAvailabilityService / dialogRegistry / shell API。
 *
 * 使用 waitForCondition 替代固定 setTimeout 消除时序不稳定。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { mockResolveResourceAvailability, mockGetInsertDriveDialog } = vi.hoisted(() => ({
  mockResolveResourceAvailability: vi.fn(),
  mockGetInsertDriveDialog: vi.fn(() => ({ show: vi.fn() })),
}))

vi.mock('../services/ResourceAvailabilityService', () => ({
  resolveResourceAvailability: mockResolveResourceAvailability,
}))
vi.mock('../services/dialogRegistry', () => ({
  getInsertDriveDialog: mockGetInsertDriveDialog,
  registerInsertDriveDialog: vi.fn(),
  unregisterInsertDriveDialog: vi.fn(),
}))

import { getInsertDriveDialogCoordinator, resetCoordinatorForTest } from '../services/InsertDriveDialogCoordinator'
import { executeGuardedResourceAction } from '../services/executeGuardedResourceAction'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function buildResource(path: string, type = 'audio', overrides: Record<string, any> = {}) {
  return {
    resourcePath: { value: path }, resourceType: { value: type },
    storageBinding: { value: null }, name: { value: 'Test' },
    id: { value: `id-${Math.random().toString(36).slice(2, 6)}` }, ...overrides,
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeBinding(overrides: Record<string, any> = {}) {
  return {
    version: 1, stableId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    identitySource: 'volume-guid' as const, identityReliable: true,
    relativePath: 'path', entryKind: 'file' as const,
    originalDriveLetter: 'D:', volumeLabelHint: 'Drive',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...overrides,
  }
}

/**
 * 轮询等待条件满足。
 * @param condition 返回 true 时停止
 * @param timeoutMs 最大等待毫秒数
 * @param pollMs 轮询间隔
 */
async function waitForCondition(
  condition: () => boolean | null | undefined,
  description: string,
  timeoutMs = 2000,
  pollMs = 5,
): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (condition()) return
    await new Promise(r => setTimeout(r, pollMs))
  }
  throw new Error(`等待超时: ${description} (${timeoutMs}ms)`)
}

/**
 * 刷新所有已排队的 microtasks。
 */
async function flushMicrotasks(): Promise<void> {
  // Schedule multiple microtask checkpoints
  for (let i = 0; i < 5; i++) {
    await Promise.resolve()
  }
  await new Promise(r => setTimeout(r, 0))
}

describe('Coordinator integration (real singleton)', () => {
  let realCoord: ReturnType<typeof getInsertDriveDialogCoordinator>
  let openFileFolder: ReturnType<typeof vi.fn>
  let activeGuardPromises: Promise<unknown>[]

  beforeEach(() => {
    vi.clearAllMocks()
    resetCoordinatorForTest()
    mockResolveResourceAvailability.mockReset()
    mockGetInsertDriveDialog.mockReturnValue({ show: vi.fn() })
    openFileFolder = vi.fn().mockRejectedValue(new Error('EPERM'))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(window as any).electronAPI = { openFileFolder }
    realCoord = getInsertDriveDialogCoordinator()
    activeGuardPromises = []
  })

  afterEach(async () => {
    // 等待所有活跃的 guard promise 完成（捕获而不抛出）
    for (const p of activeGuardPromises) {
      try { await p } catch { /* 预期会抛出 */ }
    }
    // 最终 reset
    resetCoordinatorForTest()
    vi.restoreAllMocks()
  })

  // ---- ACTION_FAILED ----
  it('1: DRIVE_NOT_CONNECTED → resolveFound → shell reject → ACTION_FAILED', async () => {
    const binding = makeBinding()
    const resolvedPath = 'D:\\shell.mp3'
    mockResolveResourceAvailability.mockResolvedValueOnce({
      success: true, status: 'DRIVE_NOT_CONNECTED', binding,
    })
    mockResolveResourceAvailability.mockResolvedValueOnce({
      success: true, status: 'AVAILABLE', resolvedPath,
    })

    let capturedOpId: string | null = null
    const dialogShow = vi.fn((opts: { operationId: string }) => { capturedOpId = opts.operationId })
    mockGetInsertDriveDialog.mockReturnValue({ show: dialogShow })

    const r = buildResource('D:\\shell.mp3', 'audio', { storageBinding: { value: binding } })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const shellAction = vi.fn(async (rp: string) => { await (window as any).electronAPI.openFileFolder(rp) })

    const guardPromise = executeGuardedResourceAction(r, 'audio', shellAction)
    guardPromise.catch(() => {})
    activeGuardPromises.push(guardPromise)

    // 等待 dialogShow 被调用且 capturedOpId 非空
    await waitForCondition(() => capturedOpId !== null, 'dialogShow called with opId')

    expect(dialogShow).toHaveBeenCalledTimes(1)

    realCoord.resolveFound(capturedOpId!)

    // 等待 shellAction 执行完成
    await waitForCondition(() => shellAction.mock.calls.length > 0, 'shellAction called', 2000, 5)

    expect(shellAction).toHaveBeenCalledTimes(1)
    expect(shellAction).toHaveBeenCalledWith(resolvedPath)
    expect(openFileFolder).toHaveBeenCalledTimes(1)
    expect(openFileFolder).toHaveBeenCalledWith(resolvedPath)
    expect(mockResolveResourceAvailability).toHaveBeenNthCalledWith(1, binding, 'D:\\shell.mp3', false, true)
    expect(mockResolveResourceAvailability).toHaveBeenNthCalledWith(2, binding, 'D:\\shell.mp3', false, true)

    let err: Error & { code?: string } | null = null
    try { await guardPromise } catch (e) { err = e as Error & { code?: string } }
    expect(err).not.toBeNull()
    expect(err!.message).toBe('操作执行失败')
    expect(err!.code).toBe('ACTION_FAILED')
  })

  // ---- CANCELLED ----
  it('2: DRIVE_NOT_CONNECTED → cancel → CANCELLED, action 0 calls', async () => {
    const binding = makeBinding()
    mockResolveResourceAvailability.mockResolvedValue({
      success: true, status: 'DRIVE_NOT_CONNECTED', binding,
    })

    let capturedOpId: string | null = null
    const dialogShow = vi.fn((opts: { operationId: string }) => { capturedOpId = opts.operationId })
    mockGetInsertDriveDialog.mockReturnValue({ show: dialogShow })

    const r = buildResource('D:\\cancel.mp3')
    const shellAction = vi.fn()

    const guardPromise = executeGuardedResourceAction(r, 'audio', shellAction)
    guardPromise.catch(() => {})
    activeGuardPromises.push(guardPromise)

    await waitForCondition(() => capturedOpId !== null, 'dialogShow called with opId')

    realCoord.cancel(capturedOpId!)

    let err: Error & { code?: string } | null = null
    try { await guardPromise } catch (e) { err = e as Error & { code?: string } }
    expect(err).not.toBeNull()
    expect(err!.message).toBe('用户取消了操作')
    expect(err!.code).toBe('CANCELLED')
    expect(shellAction).not.toHaveBeenCalled()
  })

  // ---- DIALOG_UNAVAILABLE ----
  it('3: null dialog → cancel called once with correct opId, action 0, fast fail', async () => {
    const binding = makeBinding()
    mockResolveResourceAvailability.mockResolvedValue({
      success: true, status: 'DRIVE_NOT_CONNECTED', binding,
    })

    mockGetInsertDriveDialog.mockReturnValue(null)

    const cancelSpy = vi.spyOn(realCoord, 'cancel')

    let capturedOpId: string | null = null
    const origRequestDialog = realCoord.requestDialog.bind(realCoord)
    vi.spyOn(realCoord, 'requestDialog').mockImplementation(
      (opId: string, rk: string, b: unknown, act: (bo?: unknown) => Promise<void>) => {
        capturedOpId = opId
        return origRequestDialog(opId, rk, b, act)
      }
    )

    const r = buildResource('D:\\dlg.mp3')
    const shellAction = vi.fn()

    const guardPromise = executeGuardedResourceAction(r, 'audio', shellAction)
    guardPromise.catch(() => {})
    activeGuardPromises.push(guardPromise)

    // DIALOG_UNAVAILABLE 在 2s 超时内触发；等待 capturedOpId 被赋值
    await waitForCondition(() => capturedOpId !== null, 'opId captured for DIALOG_UNAVAILABLE')

    let err: Error & { code?: string } | null = null
    try { await guardPromise } catch (e) { err = e as Error & { code?: string } }

    expect(err).not.toBeNull()
    expect(err!.message).toBe('对话框不可用')
    expect(err!.code).toBe('DIALOG_UNAVAILABLE')
    expect(cancelSpy).toHaveBeenCalledTimes(1)
    expect(cancelSpy).toHaveBeenCalledWith(capturedOpId)
    expect(capturedOpId).toBeTruthy()
    expect(shellAction).not.toHaveBeenCalled()

    cancelSpy.mockRestore()
  })
})
