/**
 * dialogRegistry — 全局对话框引用注册表
 *
 * 使 Coordinator 可以触发 App.vue 中的 InsertDriveDialog 显示。
 */
import type { StorageBinding } from '../types/storageBinding'

interface DialogRef {
  dismissOperation?: (operationId: string) => void
  show: (options: {
    operationId: string
    resourceName: string
    binding: StorageBinding
    resourceId?: string
    resourceType?: string
    entryKind?: string
  }) => void
}

let dialogRef: DialogRef | null = null

export function registerInsertDriveDialog(ref: DialogRef): void {
  dialogRef = ref
}

export function unregisterInsertDriveDialog(): void {
  dialogRef = null
}

export function getInsertDriveDialog(): DialogRef | null {
  return dialogRef
}
