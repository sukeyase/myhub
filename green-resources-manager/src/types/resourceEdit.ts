export interface ResourceFieldEditGuard {
  kind: 'resource-fields'
  before: Record<string, unknown>
}

export type ResourceSaveGuard = string | ResourceFieldEditGuard

export interface ResourceSaveResult {
  ok: boolean
  message?: string
  persisted?: Record<string, unknown>
}
