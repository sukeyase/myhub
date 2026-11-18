/**
 * StorageBinding 类型 — 第5阶段新增
 *
 * 将本地资源与稳定卷身份绑定，使移动硬盘更换盘符后仍能找到资源，
 * 同时防止错误硬盘占用原盘符时误打开。
 *
 * canonicalPath 永远保存原始资源路径，不应被盘符解析覆盖。
 * resolvedPath 仅作为一次操作中的临时路径，不得写入数据库、资源模型或播放列表。
 */

/** StorageBinding 持久化结构 */
export interface StorageBinding {
  /** 格式版本 */
  version: 1
  /** 卷稳定标识：Volume GUID（小写36位）或 "volser:XXXX-XXXX" */
  stableId: string
  /** 身份来源 */
  identitySource: 'volume-guid' | 'volume-serial'
  /** 身份是否可靠 */
  identityReliable: boolean
  /** 资源路径相对于卷根目录的相对路径 */
  relativePath: string
  /** 条目类型 */
  entryKind: 'file' | 'directory'
  /** 绑定创建时的原始盘符（仅用于用户提示） */
  originalDriveLetter: string | null
  /** 卷标签提示（仅用于用户提示，不作为身份判断） */
  volumeLabelHint: string | null
  /** 创建时间 ISO 8601 */
  createdAt: string
  /** 最后更新时间 ISO 8601 */
  updatedAt: string
}

/** resolve-resource-path 返回的解析状态 */
export type StorageResolutionStatus =
  | 'AVAILABLE'
  | 'DRIVE_NOT_CONNECTED'
  | 'RESOURCE_NOT_FOUND'
  | 'BINDING_REQUIRED'
  | 'BINDING_UNRELIABLE'
  | 'INVALID_BINDING'
  | 'UNSUPPORTED'
  | 'INVALID_ARGUMENT'
  | 'STORAGE_ENUMERATION_FAILED'

/** resolve-resource-path IPC 成功返回 */
export interface ResolveSuccess {
  success: true
  status: 'AVAILABLE'
  resolvedPath: string
}

/** resolve-resource-path IPC 需要用户交互 */
export interface ResolveUserAction {
  success: true
  status: 'DRIVE_NOT_CONNECTED' | 'RESOURCE_NOT_FOUND' | 'BINDING_UNRELIABLE'
  binding: StorageBinding | null
  bindingRecommended?: boolean
}

/** resolve-resource-path IPC 失败 */
export interface ResolveFailure {
  success: false
  error: {
    code: StorageResolutionStatus
    message: string
  }
}

export type ResolveResult = ResolveSuccess | ResolveUserAction | ResolveFailure

/** create-storage-binding 成功 */
export interface CreateBindingSuccess {
  success: true
  data: { binding: StorageBinding }
}

/** create-storage-binding 失败 */
export interface CreateBindingFailure {
  success: false
  error: { code: string; message: string }
}

export type CreateBindingResult = CreateBindingSuccess | CreateBindingFailure

/** rebind-storage 成功 */
export interface RebindSuccess {
  success: true
  data: { binding: StorageBinding }
}

/** rebind-storage 失败 */
export interface RebindFailure {
  success: false
  error: { code: string; message: string }
}

export type RebindResult = RebindSuccess | RebindFailure

/** bind-storage-to-resource 成功 */
export interface BindToResourceSuccess {
  success: true
  data: { binding: StorageBinding }
}

export type BindToResourceResult = BindToResourceSuccess | CreateBindingFailure

/** Guard 协调器结果 */
export type GuardResult =
  | { status: 'RETRY_OK' }
  | { status: 'REBIND_OK'; newBinding: StorageBinding }
  | { status: 'CANCELLED' }
  | { status: 'BUSY' }
  | { status: 'ACTION_FAILED'; code: string }
