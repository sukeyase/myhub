import systemCategoryOrder from '../../../../shared/system-category-order.json'
/**
 * Round 23C 批 8｜排序/移动会话的纯函数集（唯一会话算法，不另造第二套）
 *
 * 职责边界（设计 v4 §7 行 6/7/8、§15 批 8；任务书二.1/二.2/二.3）：
 * - 只服务分类中心的「移动到其他父级」「指针拖拽排序」「Alt+方向键同级排序」。
 * - 不发起 IPC、不修改任何输入数组；输入只来自 renderer 已加载的分类列表。
 * - categoryReorder 载荷始终是「全集 DFS 先序 orderedIds + expectedVersions」，
 *   绝不携带 parentId；跨父级移动只经 categoryUpdate parentId，再以权威结果排序。
 * - repository 是最终安全门禁；本层纯函数与 UI 候选过滤只做提示，不能代替主进程校验。
 *
 * 深度与宽度安全（v4 §7-B；任务书一.5）：
 * - CATEGORY_MAX_DEPTH=3 是路径深度限制；唯一公式 newParentDepth + subtreeHeight <= 3。
 * - subtreeHeight 是当前节点到最深后代的节点数量（叶=1；33/100 个直接叶子的父分类=2），
 *   绝不把后代数量当作高度。合法宽树（任意多同级叶子）不会被任何固定步数上限误拒。
 * - 遍历始终以「去重节点总数」为唯一终止安全上界，配合 visited 判环，损坏数据有限时间返回。
 */

import { buildCategoryNodeIndex, measureSubtreeHeight, CATEGORY_MAX_DEPTH } from '../../../utils/categoryTree'
import { compareBySortOrderThenId } from './myCategoryTree'
import type { CategoryRecord } from '../../../types/category'

/** 单条会话写（队列元素；每个写请求是一个原子提交）。 */
export type CategoryMoveWrite =
  | { kind: 'moveParent'; categoryId: string; targetParentId: string | null }
  | { kind: 'reorder'; orderedIds: string[] }

/** 放置语义：before/after = 相对参照兄弟前/后；into = 成为该参照分类的子分类（追加到其子集合末尾）。 */
export type DropPlacement = 'before' | 'after' | 'into'

/** 一次拖拽的放置意图（由拖拽目标行解析得到；position 用参照兄弟 + 相对位置表达，状态间可重放）。 */
export interface CategoryDropIntent {
  /** 被拖拽分类 id。 */
  categoryId: string
  /** 目标父级 id；null = 根级。before/after 时为其参照兄弟的 parentId；into 时为其父分类 id。 */
  targetParentId: string | null
  /** 参照兄弟 id；into 时为 null。 */
  refId: string | null
  placement: DropPlacement
}

/**
 * 生成全集 expectedVersions（每个 id 的当前 version）。
 * 版本号来自调用方提供的权威列表，绝不从乐观展示态读取。
 */
export function computeExpectedVersions(categories: readonly CategoryRecord[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const c of categories) out[c.id] = c.version
  return out
}

/**
 * 从全集生成 DFS 先序 id 序列（reorder orderedIds 提交形态）。
 * - 根集合（parentId===null，含 system 与 custom）按兄弟口径排序后逐棵先序遍历；
 * - 子集合相同；visited 断开损坏回边；未达节点按输入顺序兜底收尾；
 * - 结果是全部输入 id 的一个无重复排列（重复 id 首个生效）。
 */
export function dfsPreorderIds(categories: readonly CategoryRecord[]): string[] {
  const index = buildCategoryNodeIndex(categories)
  const childIds = new Map<string, string[]>()
  const rootIds: string[] = []
  for (const c of index.values()) {
    if (c.parentId !== null && c.parentId !== c.id && index.has(c.parentId)) {
      const list = childIds.get(c.parentId)
      if (list) list.push(c.id)
      else childIds.set(c.parentId, [c.id])
    } else {
      rootIds.push(c.id)
    }
  }
  const order = (list: readonly string[]): string[] => {
    return [...list].sort((a, b) => compareBySortOrderThenId(index.get(a)!, index.get(b)!))
  }
  const orderedRoots = order(rootIds)
  const orderedChildMap = new Map<string, string[]>()
  for (const [pid, list] of childIds) orderedChildMap.set(pid, order(list))
  const ordered: string[] = []
  const visited = new Set<string>()
  const guard = index.size
  const visit = (id: string): void => {
    if (visited.has(id)) return
    if (ordered.length >= guard) return
    visited.add(id)
    ordered.push(id)
    for (const childId of orderedChildMap.get(id) ?? []) visit(childId)
  }
  for (const id of orderedRoots) visit(id)
  for (const id of index.keys()) visit(id)
  return ordered
}

/**
 * 同级上移/下移（方向 -1 上移 / +1 下移）的目标 DFS 先序全集。
 * - 只在当前节点的同级兄弟集合中移动一位；parentId 不参与、不被修改；
 * - 首项上移 / 末项下移 / 目标缺失 → 返回 null（边界拒绝，调用方零 IPC）。
 * 菜单上移/下移与 Alt+方向键共用本函数（唯一排序算法）。
 */
export function computeSiblingMoveOrderedIds(
  categories: readonly CategoryRecord[],
  categoryId: string,
  direction: -1 | 1,
): string[] | null {
  const index = buildCategoryNodeIndex(categories)
  const target = index.get(categoryId)
  if (!target) return null
  const siblings = categories.filter((c) => c.parentId === target.parentId).sort(compareBySortOrderThenId)
  const position = siblings.findIndex((c) => c.id === categoryId)
  const neighbor = position + direction
  if (position < 0 || neighbor < 0 || neighbor >= siblings.length) return null
  const swapped = [...siblings]
  ;[swapped[position], swapped[neighbor]] = [swapped[neighbor], swapped[position]]
  return dfsPreorderIdsWithOverride(categories, target.parentId, swapped.map((c) => c.id))
}

/**
 * DFS 先序全集，但受影响的兄弟组（overrideParentId 组）使用传入的 overrideOrder，
 * 其余兄弟组仍按兄弟口径排序。用于同级移动（交换两位）后精确生成目标顺序。
 */
export function dfsPreorderIdsWithOverride(
  categories: readonly CategoryRecord[],
  overrideParentId: string | null,
  overrideOrder: readonly string[],
): string[] {
  const index = buildCategoryNodeIndex(categories)
  const childIds = new Map<string, string[]>()
  const rootIds: string[] = []
  for (const c of index.values()) {
    if (c.parentId !== null && c.parentId !== c.id && index.has(c.parentId)) {
      const list = childIds.get(c.parentId)
      if (list) list.push(c.id)
      else childIds.set(c.parentId, [c.id])
    } else {
      rootIds.push(c.id)
    }
  }
  const resolveOrder = (parentKey: string | null, list: readonly string[]): string[] => {
    if (parentKey === overrideParentId) return [...overrideOrder]
    return [...list].sort((a, b) => compareBySortOrderThenId(index.get(a)!, index.get(b)!))
  }
  const orderedRoots = resolveOrder(null, rootIds)
  const orderedChildMap = new Map<string, string[]>()
  for (const [pid, list] of childIds) orderedChildMap.set(pid, resolveOrder(pid, list))
  const ordered: string[] = []
  const visited = new Set<string>()
  const guard = index.size
  const visit = (id: string): void => {
    if (visited.has(id)) return
    if (ordered.length >= guard) return
    visited.add(id)
    ordered.push(id)
    for (const childId of orderedChildMap.get(id) ?? []) visit(childId)
  }
  for (const id of orderedRoots) visit(id)
  for (const id of index.keys()) visit(id)
  return ordered
}

/**
 * 解析一次拖拽放置为「目标分类的全集 DFS 先序 orderedIds + 目标父级」。
 * - before/after：以 refId 为参照，在 targetParentId（=refId 的 parentId）组内前/后一位；
 * - into：成为 targetParentId 的子分类，追加到其子集合末尾；
 * - 目标父级、参照兄弟、被移动分类任一不存在或引用自身/后代 → 返回 null（非法目标，调用方零 IPC）；
 * - 不修改输入数组；深度/环等最终校验仍由 repository 权威门禁把关，本函数仅提示。
 */
export function resolveDropPlan(
  categories: readonly CategoryRecord[],
  intent: CategoryDropIntent,
): { orderedIds: string[]; targetParentId: string | null } | null {
  const index = buildCategoryNodeIndex(categories)
  const item = index.get(intent.categoryId)
  if (!item) return null

  // 目标父级解析：into 时 refId 是父分类；否则 targetParentId 即为参照兄弟所在组。
  let targetParent: string | null = intent.targetParentId
  let refId: string | null = intent.refId
  if (intent.placement === 'into') {
    if (refId === null) return null
    targetParent = refId
    refId = null
  } else {
    if (refId === null) return null
    const ref = index.get(refId)
    if (!ref) return null
    targetParent = ref.parentId ?? null
  }

  // 非法目标：把分类移动到自身或后代之下（环），或目标父级非 custom。
  if (targetParent !== null) {
    if (targetParent === intent.categoryId) return null
    const parent = index.get(targetParent)
    if (!parent || parent.kind !== 'custom') return null
    // 后代检测：沿整棵子树判断 targetParent 是否位于被移动分类子树内。
    if (isDescendantOf(index, targetParent, intent.categoryId)) return null
  }

  // 深度门禁（renderer 提前提示；repository 仍是最终权威）：
  // newParentDepth + subtreeHeight <= CATEGORY_MAX_DEPTH。subtreeHeight 按最大路径计算，
  // 合法宽树（33/100 个直接叶子）高度恒为 2，绝不把后代数量当成高度。
  const subtreeHeight = measureSubtreeHeight(index, intent.categoryId) ?? 1
  const newParentDepth = targetParent === null ? 0 : categoryDepthOf(index, targetParent)
  if (newParentDepth + subtreeHeight > CATEGORY_MAX_DEPTH) return null

  // 构建「提议树」：被移动分类移出旧组，插入目标组指定位置，再 DFS 先序。
  const children = new Map<string, string[]>()
  const roots: string[] = []
  for (const c of index.values()) {
    if (c.id === intent.categoryId) continue
    const pid = c.parentId === null || c.parentId === c.id || !index.has(c.parentId) ? null : c.parentId
    if (pid === null) roots.push(c.id)
    else {
      const list = children.get(pid)
      if (list) list.push(c.id)
      else children.set(pid, [c.id])
    }
  }
  const orderList = (pid: string | null): string[] =>
    (pid === null ? roots : (children.get(pid) ?? [])).slice().sort((a, b) =>
      compareBySortOrderThenId(index.get(a)!, index.get(b)!),
    )

  const targetGroup = orderList(targetParent)
  let insertIndex: number
  if (intent.placement === 'into') {
    insertIndex = targetGroup.length
  } else {
    const refIdx = targetGroup.indexOf(refId)
    insertIndex = refIdx < 0 ? targetGroup.length : refIdx + (intent.placement === 'before' ? 0 : 1)
  }
  targetGroup.splice(insertIndex, 0, intent.categoryId)
  if (targetParent === null) {
    roots.length = 0
    roots.push(...targetGroup)
  } else {
    children.set(targetParent, targetGroup)
  }

  // 非目标组仍按兄弟口径排序（DFS 时直接使用，不再二次排序）。
  const ordered = dfsWithPreorderedGroups(roots, children, index.size)
  return { orderedIds: ordered, targetParentId: targetParent }
}

/** 求某分类的绝对深度（根=第 1 层）；孤儿/自指/环安全降级返回 1（按根处理），绝不悬挂。 */
function categoryDepthOf(index: ReadonlyMap<string, CategoryRecord>, id: string): number {
  let depth = 1
  let cur = id
  const visited = new Set<string>()
  let guard = index.size + 1
  while (guard > 0) {
    guard -= 1
    if (visited.has(cur)) return depth
    visited.add(cur)
    const rec = index.get(cur)
    if (!rec) return depth
    const pid = rec.parentId
    if (pid === null || pid === cur || !index.has(pid)) return depth
    depth += 1
    cur = pid
  }
  return depth
}

/** 判断 cId 是否为 rootId 的后代（沿子树遍历；visited + 去重总数上界，安全有限时间）。 */
function isDescendantOf(
  index: ReadonlyMap<string, CategoryRecord>,
  cId: string,
  rootId: string,
): boolean {
  if (cId === rootId) return false
  const childIds = new Map<string, string[]>()
  for (const c of index.values()) {
    if (c.parentId === null || c.parentId === c.id || !index.has(c.parentId)) continue
    const list = childIds.get(c.parentId)
    if (list) list.push(c.id)
    else childIds.set(c.parentId, [c.id])
  }
  const visited = new Set<string>()
  const stack = [rootId]
  const guard = index.size + 1
  while (stack.length > 0 && visited.size <= guard) {
    const cur = stack.pop() as string
    if (visited.has(cur)) continue
    visited.add(cur)
    if (cur === cId) return true
    for (const child of childIds.get(cur) ?? []) {
      if (!visited.has(child)) stack.push(child)
    }
  }
  return false
}

/** 基于已分组的兄弟序列做 DF 先序（group 列表已含被移动分类的插入结果，不再排序）。 */
function dfsWithPreorderedGroups(
  roots: readonly string[],
  children: ReadonlyMap<string, readonly string[]>,
  total: number,
): string[] {
  const ordered: string[] = []
  const visited = new Set<string>()
  const visit = (id: string): void => {
    if (visited.has(id)) return
    if (ordered.length >= total) return
    visited.add(id)
    ordered.push(id)
    for (const childId of children.get(id) ?? []) visit(childId)
  }
  for (const id of roots) visit(id)
  return ordered
}

/**
 * 把一排会话写应用到权威基线，得到乐观展示列表（只在渲染期使用；绝不用于提交版本）。
 * - moveParent：改写该分类的 parentId；
 * - reorder：按 orderedIds 重新赋 sortOrder（全集覆盖；多枚 reorder 时以最后一枚为准）。
 * 返回新数组；不修改各 Record 实例之外的共享结构。
 */
export function applyWritesOptimistic(
  base: readonly CategoryRecord[],
  writes: readonly CategoryMoveWrite[],
): CategoryRecord[] {
  let working = base.map((c) => ({ ...c }))
  for (const w of writes) {
    if (w.kind === 'moveParent') {
      const item = working.find((c) => c.id === w.categoryId)
      if (item) item.parentId = w.targetParentId
    } else {
      const order = new Map<string, number>()
      w.orderedIds.forEach((id, i) => order.set(id, i + 1))
      for (const c of working) {
        const v = order.get(c.id)
        if (v !== undefined) c.sortOrder = v
      }
    }
  }
  return working
}

/** Restore only system slots in the root order; custom roots/subtrees retain their positions. */
export function computeDefaultSystemOrder(categories: readonly CategoryRecord[]): string[] {
  const roots = categories.filter(c => c.parentId === null).sort(compareBySortOrderThenId)
  const rank = new Map(systemCategoryOrder.map((id, index) => [id, index]))
  const systems = roots.filter(c => c.kind === 'system').sort((a, b) =>
    (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER))
  let index = 0
  return dfsPreorderIdsWithOverride(categories, null,
    roots.map(c => c.kind === 'system' ? systems[index++].id : c.id))
}
