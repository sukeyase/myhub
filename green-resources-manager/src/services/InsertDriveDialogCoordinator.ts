/**
 * InsertDriveDialogCoordinator
 *
 * 单例协调器，管理 InsertDriveDialog 的状态和并发控制。
 * - 同一 resourceKey 并发请求返回同一 Promise（SHARED）
 * - 不同 resourceKey 在占用期间返回 BUSY
 * - pendingAction 仅执行一次，Coordinator 拥有独占执行权
 * - 晚到旧 operationId 结果被忽略
 *
 * requestDialog 返回带 disposition 的结构化结果：
 * - NEW：新操作创建，调用方应显示 dialog
 * - SHARED：返回同一 Promise，不改变 dialog
 * - BUSY：立即返回，不显示或替换 dialog
 */
import type { StorageBinding, GuardResult } from '../types/storageBinding'

let instance: InsertDriveDialogCoordinator | null = null

export function getInsertDriveDialogCoordinator(): InsertDriveDialogCoordinator {
  if (!instance) {
    instance = new InsertDriveDialogCoordinator()
  }
  return instance
}

/** 仅供测试使用 */
export function resetCoordinatorForTest(): void {
  instance = null
}

export interface RequestDialogResult {
  disposition: 'NEW' | 'SHARED' | 'BUSY'
  promise: Promise<GuardResult>
}

export class InsertDriveDialogCoordinator {
  private currentOperationId: string | null = null
  private currentPromise: Promise<GuardResult> | null = null
  private currentResolve: ((r: GuardResult) => void) | null = null
  private currentResourceKey: string | null = null
  private pendingAction: ((bindingOverride?: StorageBinding) => Promise<void>) | null = null
  private actionConsumed = false

  requestDialog(
    operationId: string,
    resourceKey: string,
    binding: StorageBinding,
    action: (bindingOverride?: StorageBinding) => Promise<void>
  ): RequestDialogResult {
    // 同一 resourceKey → 复用已有 Promise，不改变 UI
    if (this.currentResourceKey === resourceKey && this.currentPromise !== null) {
      return { disposition: 'SHARED', promise: this.currentPromise }
    }
    // 不同资源占用中 → BUSY，不替换 dialog
    if (this.currentOperationId !== null) {
      return {
        disposition: 'BUSY',
        promise: Promise.resolve({ status: 'BUSY' }),
      }
    }

    // 新操作
    this.cleanup(this.currentOperationId)

    this.currentOperationId = operationId
    this.currentResourceKey = resourceKey
    this.pendingAction = action
    this.actionConsumed = false

    this.currentPromise = new Promise<GuardResult>((resolve) => {
      this.currentResolve = resolve
    })

    return { disposition: 'NEW', promise: this.currentPromise }
  }

  resolveFound(callerOperationId: string): void {
    if (callerOperationId !== this.currentOperationId) return
    if (this.actionConsumed) return
    this.actionConsumed = true
    const action = this.pendingAction!
    const opId = this.currentOperationId
    action()
      .then(() => { if (opId === this.currentOperationId) this.finish({ status: 'RETRY_OK' }) })
      .catch(() => { if (opId === this.currentOperationId) this.finish({ status: 'ACTION_FAILED', code: 'EXECUTION_FAILED' }) })
  }

  resolveRebind(callerOperationId: string, newBinding: StorageBinding): void {
    if (callerOperationId !== this.currentOperationId) return
    if (this.actionConsumed) return
    this.actionConsumed = true
    const opId = this.currentOperationId
    const action = this.pendingAction!
    action(newBinding)
      .then(() => { if (opId === this.currentOperationId) this.finish({ status: 'REBIND_OK', newBinding }) })
      .catch(() => { if (opId === this.currentOperationId) this.finish({ status: 'ACTION_FAILED', code: 'EXECUTION_FAILED' }) })
  }

  cancel(callerOperationId: string): void {
    if (callerOperationId !== this.currentOperationId) return
    this.finish({ status: 'CANCELLED' })
  }

  private finish(result: GuardResult): void {
    const resolve = this.currentResolve
    const opId = this.currentOperationId
    this.cleanup(opId)
    if (resolve) resolve(result)
  }

  private cleanup(expectedOperationId: string | null): void {
    if (expectedOperationId !== null && expectedOperationId !== this.currentOperationId) return
    this.currentOperationId = null
    this.currentPromise = null
    this.currentResolve = null
    this.currentResourceKey = null
    this.pendingAction = null
    this.actionConsumed = false
  }
}
