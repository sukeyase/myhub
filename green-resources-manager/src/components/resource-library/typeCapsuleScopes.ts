/**
 * Round 23D 阶段二内部第二个步骤：类型范围胶囊的纯类型化 scope 派生 helper。
 *
 * 要求：
 * - scopes 复用 ACCEPT-147 已确认的受信 pageId 安全白名单（经 useResourceLibraryAggregate 导出后
 *   重导出，不复制第二份 pageId 列表）；label/icon 一律来自真实 PageConfig。
 * - 纯函数、无可变状态、无类型断言、无 TS 抑制注释。
 * - “全部”范围使用稳定 id `__all__`，代表 /resource-library 聚合；label 为产品语义常量（非页面配置）。
 */

import { TRUSTED_AGGREGATE_PAGE_IDS } from '../../composables/useResourceLibraryAggregate'

/** “全部”范围的稳定 id。 */
export const TYPE_CAPSULE_ALL_ID = '__all__'
/** “全部”范围的产品 label（聚合语义，非页面配置，非第二个 pageId-label-icon 映射）。 */
export const TYPE_CAPSULE_ALL_LABEL = '全部'

/** 类型范围胶囊的单个范围项。 */
export interface TypeCapsuleScope {
  id: string
  label: string
  icon?: string
}

/** 受信类型范围 id 集合（来自 ACCEPT-147 安全白名单，以重导出复用，不复制第二份）。 */
export const TYPE_CAPSULE_TRUSTED_PAGE_IDS: readonly string[] = TRUSTED_AGGREGATE_PAGE_IDS

/** 运行时类型守卫：record（非数组、非 null 的对象）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 从单个真实 pageConfig 构建胶囊 scope；id/label 为空时返回 undefined（调用方安全跳过）。 */
function buildScope(config: unknown): TypeCapsuleScope | undefined {
  if (!isRecord(config)) return undefined
  const id = typeof config.id === 'string' ? config.id.trim() : ''
  if (id.length === 0) return undefined
  const label = typeof config.name === 'string' ? config.name.trim() : ''
  if (label.length === 0) return undefined
  const icon = typeof config.icon === 'string' && config.icon.trim().length > 0 ? config.icon.trim() : undefined
  return icon === undefined ? { id, label } : { id, label, icon }
}

/**
 * 从真实 pageConfig 列表 + 受信白名单派生胶囊范围。
 * - 始终以 `__all__`（全部）范围为第一项。
 * - 按受信白名单顺序（ACCEPT-147 受信顺序）迭代，仅保留配置中存在且校验通过、id/label 非空的 pageId。
 * - 重复 pageId 确定性去重；未受信 pageId（即使出现在配置中）忽略；配置缺失/非法跳过；
 *   绝不伪造默认 label/icon。
 */
export function buildTypeCapsuleScopes(
  configs: readonly unknown[],
  trustedPageIds: readonly string[] = TYPE_CAPSULE_TRUSTED_PAGE_IDS,
): TypeCapsuleScope[] {
  const configById = new Map<string, unknown>()
  for (const item of configs) {
    if (!isRecord(item)) continue
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    if (id.length === 0) continue
    if (!configById.has(id)) configById.set(id, item)
  }
  const scopes: TypeCapsuleScope[] = [{ id: TYPE_CAPSULE_ALL_ID, label: TYPE_CAPSULE_ALL_LABEL }]
  const seen = new Set<string>([TYPE_CAPSULE_ALL_ID])
  for (const pid of trustedPageIds) {
    if (typeof pid !== 'string' || pid.length === 0) continue
    if (seen.has(pid)) continue
    const config = configById.get(pid)
    if (config === undefined) continue
    const scope = buildScope(config)
    if (scope === undefined) continue
    seen.add(scope.id)
    scopes.push(scope)
  }
  return scopes
}

/**
 * 映射胶囊 scope → 目标具名路由。
 * - `__all__` → 'resource-library'。
 * - 受信类型 scope → 该 pageId（与既有具名路由名一致）。
 * - 其它（未受信 / 空白 / 非法）→ null，调用方必须 no-op。
 */
export function typeCapsuleRouteName(scopeId: string): string | null {
  if (scopeId === TYPE_CAPSULE_ALL_ID) return 'resource-library'
  if (TYPE_CAPSULE_TRUSTED_PAGE_IDS.includes(scopeId)) return scopeId
  return null
}
