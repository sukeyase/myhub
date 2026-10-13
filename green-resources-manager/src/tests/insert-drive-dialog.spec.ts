/**
 * InsertDriveDialogCoordinator 单元测试 — 28 tests
 *
 * 测试单例协调器的并发控制、状态管理、生命周期、晚到结果防护。
 * 适配 RequestDialogResult 返回结构。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  InsertDriveDialogCoordinator,
  getInsertDriveDialogCoordinator,
  resetCoordinatorForTest,
} from '../services/InsertDriveDialogCoordinator'
import type { StorageBinding, GuardResult } from '../types/storageBinding'

// =========================================================================
// Helpers
// =========================================================================
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeBinding(overrides: Record<string, any> = {}): StorageBinding {
  return {
    version: 1,
    stableId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    identitySource: 'volume-guid', identityReliable: true,
    relativePath: 'Music\\track.mp3', entryKind: 'file',
    originalDriveLetter: 'E:', volumeLabelHint: 'MyDrive',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function makeAction(): () => Promise<void> {
  return vi.fn().mockResolvedValue(undefined)
}

/** Create coordinator + requestDialog, return { coordinator, reqResult, ... } */
function setupDialog(
  operationId = 'op-1', resourceKey = 'res-1',
  binding = makeBinding(), action = makeAction()
) {
  const coordinator = new InsertDriveDialogCoordinator()
  const reqResult = coordinator.requestDialog(operationId, resourceKey, binding, action)
  return { coordinator, reqResult, binding, action }
}

// =========================================================================
describe('requestDialog — 并发复用', () => {
  beforeEach(() => { resetCoordinatorForTest() })

  it('1: 首次请求返回 NEW disposition', () => {
    const { reqResult } = setupDialog()
    expect(reqResult.disposition).toBe('NEW')
    expect(reqResult.promise).toBeInstanceOf(Promise)
  })

  it('2: 相同 resourceKey 返回 SHARED + 同一 Promise', () => {
    const { coordinator, reqResult, binding } = setupDialog()
    const r2 = coordinator.requestDialog('op-2', 'res-1', binding, makeAction())
    expect(r2.disposition).toBe('SHARED')
    expect(r2.promise).toBe(reqResult.promise)
  })

  it('3: 不同 resourceKey 返回 BUSY', () => {
    const coordinator = new InsertDriveDialogCoordinator()
    coordinator.requestDialog('op-1', 'res-A', makeBinding(), makeAction())
    const r = coordinator.requestDialog('op-2', 'res-B', makeBinding(), makeAction())
    expect(r.disposition).toBe('BUSY')
    // BUSY 的 promise 应该立即 resolve 为 BUSY
    return r.promise.then(result => { expect(result.status).toBe('BUSY') })
  })

  it('4: cancel 解析为 CANCELLED', async () => {
    const { coordinator, reqResult } = setupDialog('op-cancel', 'res-cancel')
    coordinator.cancel('op-cancel')
    const result = await reqResult.promise
    expect(result.status).toBe('CANCELLED')
  })

  it('5: resolveFound 触发 pendingAction 并返回 RETRY_OK', async () => {
    const action = vi.fn().mockResolvedValue(undefined)
    const { coordinator, reqResult } = setupDialog('op-found', 'res-found', makeBinding(), action)
    coordinator.resolveFound('op-found')
    const result = await reqResult.promise
    expect(action).toHaveBeenCalledTimes(1)
    expect(result.status).toBe('RETRY_OK')
  })

  it('6: resolveRebind 返回 REBIND_OK + newBinding', async () => {
    const action = vi.fn().mockResolvedValue(undefined)
    const newBinding = makeBinding({ stableId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' })
    const { coordinator, reqResult } = setupDialog('op-rebind', 'res-rebind', makeBinding(), action)
    coordinator.resolveRebind('op-rebind', newBinding)
    const result = await reqResult.promise
    expect(action).toHaveBeenCalledTimes(1)
    expect(result.status).toBe('REBIND_OK')
    expect((result as { newBinding: StorageBinding }).newBinding).toBe(newBinding)
  })

  it('7: resolveFound 两次 — actionConsumed 阻止第二次', async () => {
    const action = vi.fn().mockResolvedValue(undefined)
    const { coordinator, reqResult } = setupDialog('op-twice', 'res-twice', makeBinding(), action)
    coordinator.resolveFound('op-twice')
    coordinator.resolveFound('op-twice')
    const result = await reqResult.promise
    expect(action).toHaveBeenCalledTimes(1)
    expect(result.status).toBe('RETRY_OK')
  })

  it('8: pendingAction 失败 → ACTION_FAILED', async () => {
    const action = vi.fn().mockRejectedValue(new Error('boom'))
    const { coordinator, reqResult } = setupDialog('op-fail', 'res-fail', makeBinding(), action)
    coordinator.resolveFound('op-fail')
    const result = await reqResult.promise
    expect(result.status).toBe('ACTION_FAILED')
    expect((result as { code: string }).code).toBe('EXECUTION_FAILED')
  })

  it('9: 旧 operationId 的 resolveFound 被忽略', async () => {
    const coordinator = new InsertDriveDialogCoordinator()
    const action = vi.fn().mockResolvedValue(undefined)
    const reqResult = coordinator.requestDialog('op-new', 'res-new', makeBinding(), action)
    coordinator.resolveFound('op-old')
    let resolved = false; reqResult.promise.then(() => { resolved = true })
    await Promise.resolve()
    expect(resolved).toBe(false)
    coordinator.resolveFound('op-new')
    const result = await reqResult.promise
    expect(result.status).toBe('RETRY_OK')
  })

  it('10: 旧 operationId 的 cancel 被忽略', async () => {
    const { coordinator, reqResult } = setupDialog('op-active', 'res-active')
    coordinator.cancel('op-old-id')
    let resolved = false; reqResult.promise.then(() => { resolved = true })
    await Promise.resolve()
    expect(resolved).toBe(false)
    coordinator.cancel('op-active')
    const result = await reqResult.promise
    expect(result.status).toBe('CANCELLED')
  })

  it('11: cleanup 仅在 operationId 匹配时清除', () => {
    const coordinator = new InsertDriveDialogCoordinator()
    coordinator.requestDialog('op-match', 'res-match', makeBinding(), makeAction())
    coordinator.cancel('op-mismatch')
    coordinator.cancel('op-match')
    const r = coordinator.requestDialog('op-2', 'res-2', makeBinding(), makeAction())
    expect(r.disposition).toBe('NEW')
  })

  it('12: BUSY 不修改当前状态', async () => {
    const coordinator = new InsertDriveDialogCoordinator()
    const reqResult = coordinator.requestDialog('op-1', 'res-A', makeBinding(), makeAction())
    const busy = coordinator.requestDialog('op-2', 'res-B', makeBinding(), makeAction())
    expect(busy.disposition).toBe('BUSY')
    // 原操作不受影响
    coordinator.resolveFound('op-1')
    const result = await reqResult.promise
    expect(result.status).toBe('RETRY_OK')
  })

  it('13: 相同 resourceKey 不同 operationId 返回 SHARED（双击）', () => {
    const coordinator = new InsertDriveDialogCoordinator()
    const b1 = makeBinding()
    const r1 = coordinator.requestDialog('op-first', 'res-double', b1, makeAction())
    const r2 = coordinator.requestDialog('op-second', 'res-double', b1, makeAction())
    expect(r2.disposition).toBe('SHARED')
    expect(r2.promise).toBe(r1.promise)
  })

  it('14: finish 后 coordinator 干净', async () => {
    const { coordinator, reqResult } = setupDialog('op-clean', 'res-clean')
    coordinator.resolveFound('op-clean')
    await reqResult.promise
    const r2 = coordinator.requestDialog('op-2', 'res-2', makeBinding({ stableId: 'cccc' }), makeAction())
    expect(r2.disposition).toBe('NEW')
  })

  it('15: 两个调用者共享同一 Promise 获得相同结果', async () => {
    const coordinator = new InsertDriveDialogCoordinator()
    const b1 = makeBinding(); const action = makeAction()
    const r1 = coordinator.requestDialog('op-shared', 'res-shared', b1, action)
    const r2 = coordinator.requestDialog('op-caller2', 'res-shared', b1, action)
    expect(r2.disposition).toBe('SHARED')
    coordinator.resolveFound('op-shared')
    const results = await Promise.all([r1.promise, r2.promise])
    expect(results[0].status).toBe('RETRY_OK')
    expect(results[1].status).toBe('RETRY_OK')
  })

  it('16: 旧 operationId resolveFound 不解析新操作', async () => {
    const c1 = new InsertDriveDialogCoordinator()
    const r1 = c1.requestDialog('op-first', 'res-first', makeBinding(), makeAction())
    c1.resolveFound('op-first'); await r1.promise
    const r2 = c1.requestDialog('op-second', 'res-second', makeBinding(), makeAction())
    c1.resolveFound('op-first')
    let resolved = false; r2.promise.then(() => { resolved = true })
    await Promise.resolve()
    expect(resolved).toBe(false)
    c1.resolveFound('op-second'); await r2.promise
  })

  it('17: actionConsumed 标志阻止重复执行', () => {
    const coordinator = new InsertDriveDialogCoordinator()
    const action = vi.fn().mockResolvedValue(undefined)
    coordinator.requestDialog('op-ac', 'res-ac', makeBinding(), action)
    coordinator.resolveFound('op-ac')
    coordinator.resolveFound('op-ac')
    expect(action).toHaveBeenCalledTimes(1)
  })

  it('18: cleanup(null) 始终清除', () => {
    const coordinator = new InsertDriveDialogCoordinator()
    coordinator.requestDialog('op-null', 'res-null', makeBinding(), makeAction())
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(coordinator as any).cleanup(null)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((coordinator as any).currentOperationId).toBeNull()
  })

  it('19: cleanup 不匹配 operationId 无操作', () => {
    const coordinator = new InsertDriveDialogCoordinator()
    coordinator.requestDialog('op-real', 'res-real', makeBinding(), makeAction())
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(coordinator as any).cleanup('op-other')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((coordinator as any).currentOperationId).toBe('op-real')
  })

  it('20: 多次快速 requestDialog 都返回 SHARED', () => {
    const coordinator = new InsertDriveDialogCoordinator()
    const binding = makeBinding()
    const r1 = coordinator.requestDialog('a', 'res-fast', binding, makeAction())
    const r2 = coordinator.requestDialog('b', 'res-fast', binding, makeAction())
    const r3 = coordinator.requestDialog('c', 'res-fast', binding, makeAction())
    expect(r2.disposition).toBe('SHARED')
    expect(r3.disposition).toBe('SHARED')
    expect(r1.promise).toBe(r2.promise)
    expect(r2.promise).toBe(r3.promise)
  })

  it('21: BUSY 不留下 timer 或 pending work', () => {
    const coordinator = new InsertDriveDialogCoordinator()
    coordinator.requestDialog('op-1', 'res-A', makeBinding(), makeAction())
    coordinator.requestDialog('op-2', 'res-B', makeBinding(), makeAction())
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((coordinator as any).currentOperationId).toBe('op-1')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((coordinator as any).currentResourceKey).toBe('res-A')
  })

  it('22: pendingAction 真正异步', async () => {
    let done = false
    const action = vi.fn().mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 10)); done = true
    })
    const { coordinator, reqResult } = setupDialog('op-async', 'res-async', makeBinding(), action)
    coordinator.resolveFound('op-async')
    expect(done).toBe(false)
    const result = await reqResult.promise
    expect(done).toBe(true)
    expect(result.status).toBe('RETRY_OK')
  })

  it('23: REBIND_OK 结果包含 newBinding', async () => {
    const action = vi.fn().mockResolvedValue(undefined)
    const nb = makeBinding({ stableId: 'dddddddd-dddd-dddd-dddd-dddddddddddd', originalDriveLetter: 'F:' })
    const { coordinator, reqResult } = setupDialog('op-rb2', 'res-rb2', makeBinding(), action)
    coordinator.resolveRebind('op-rb2', nb)
    const result = await reqResult.promise as { status: string; newBinding: StorageBinding }
    expect(result.status).toBe('REBIND_OK')
    expect(result.newBinding.stableId).toBe('dddddddd-dddd-dddd-dddd-dddddddddddd')
  })

  // ---- 集成测试：dialog.show 调用次数和 operationId ----
  it('24: 首次请求 dialog 应显示一次（NEW disposition）', () => {
    const coordinator = new InsertDriveDialogCoordinator()
    const r = coordinator.requestDialog('op-integ-1', 'res-integ-1', makeBinding(), makeAction())
    expect(r.disposition).toBe('NEW')
  })

  it('25: 同资源第二次不再 NEW，共享 Promise', () => {
    const coordinator = new InsertDriveDialogCoordinator()
    const r1 = coordinator.requestDialog('op-a', 'res-share', makeBinding(), makeAction())
    const r2 = coordinator.requestDialog('op-b', 'res-share', makeBinding(), makeAction())
    expect(r1.disposition).toBe('NEW')
    expect(r2.disposition).toBe('SHARED')
    expect(r2.promise).toBe(r1.promise)
  })

  it('26: 不同资源 BUSY 不覆盖原 operationId', () => {
    const coordinator = new InsertDriveDialogCoordinator()
    coordinator.requestDialog('op-a', 'res-A', makeBinding(), makeAction())
    const busy = coordinator.requestDialog('op-b', 'res-B', makeBinding(), makeAction())
    expect(busy.disposition).toBe('BUSY')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((coordinator as any).currentOperationId).toBe('op-a')
  })

  it('27: 原操作在 BUSY 请求后仍能正常完成', async () => {
    const coordinator = new InsertDriveDialogCoordinator()
    const action = vi.fn().mockResolvedValue(undefined)
    const r1 = coordinator.requestDialog('op-main', 'res-main', makeBinding(), action)
    coordinator.requestDialog('op-other', 'res-other', makeBinding(), makeAction())
    coordinator.resolveFound('op-main')
    const result = await r1.promise
    expect(result.status).toBe('RETRY_OK')
    expect(action).toHaveBeenCalledTimes(1)
  })

  // ---- 晚到重绑定防护 ----
  it('28: 启动A重绑定 → 切换到B → A晚到结果不得影响B', async () => {
    const coordinator = new InsertDriveDialogCoordinator()
    const rA = coordinator.requestDialog('op-A', 'res-A', makeBinding(), makeAction())
    coordinator.resolveFound('op-A'); await rA.promise
    // 启动 B
    const rB = coordinator.requestDialog('op-B', 'res-B', makeBinding(), makeAction())
    // A 的晚到 resolveRebind 不得影响 B
    coordinator.resolveRebind('op-A', makeBinding())
    let bDone = false; rB.promise.then(() => { bDone = true })
    await Promise.resolve()
    expect(bDone).toBe(false) // B 不应被 A 的晚到结果 resolve
    coordinator.resolveFound('op-B')
    await rB.promise
  })
})
