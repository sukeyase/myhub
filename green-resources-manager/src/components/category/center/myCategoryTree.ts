/**
 * Round 23C 批 6｜中央「我的分类」树纯函数集（唯一渲染树实现）
 *
 * 职责边界（设计 v4 §7 行 6 / §10.1 / §15 批 6）：
 * - 只服务分类中心「我的分类」纵向父分类行树：从已加载的 CategoryRecord 列表
 *   （parentId + sortOrder + id）派生渲染树，不新增第二套分类模型、不持有全局状态、
 *   不发起任何 IPC。repository 与 categoryReorder 全集契约仍是最终权威。
 * - 只允许 custom 分类进入本树；system 分类继续留在系统分类区域。
 *
 * 排序契约（§7 行 6）：
 * - 兄弟集合（根集合或同一 parentId 的子集合）内按全局 sortOrder 升序，
 *   sortOrder 相同以 id 升序稳定决胜；渲染树与 moveCategory 的 DFS 先序共用此比较器口径。
 *
 * 深度与安全降级契约（任务书一.5/一.6；CATEGORY_MAX_DEPTH=3）：
 * - 支持最多三级结构；合法宽树（任意多同级叶子）绝不误判为损坏；
 * - 孤儿 parentId / 自指 / 环：有限时间返回并安全降级——无法挂到真实父级的节点
 *   以「降级根」身份出现在根集合，绝不无限递归、卡死或伪造不存在的父分类；
 * - 重复 id：首个出现者生效（与 buildCategoryNodeIndex 同一口径），后续重复忽略；
 * - visited 集合 + 唯一节点数上界（去重后的输入总数）双保险，损坏数据不会挂起。
 */

import type { CategoryRecord } from '../../../types/category'

/** 渲染树节点（页面 UI 派生结构，不是第二套持久化模型）。 */
export interface MyCategoryNode {
  readonly record: CategoryRecord
  /** 真实直接子分类（已排序）；孤儿/环降级节点没有子集合语义时为空数组。 */
  readonly children: MyCategoryNode[]
  /** 根=第 1 层；降级根同样按第 1 层呈现。 */
  readonly depth: number
}

/** 兄弟集合内的位置信息（上移/下移禁用判定用）。 */
export interface SiblingPosition {
  /** 0 起的下标；节点不存在时为 -1。 */
  readonly index: number
  /** 兄弟集合大小（含自身）。 */
  readonly size: number
}

/** 兄弟排序比较器：sortOrder 升序，相同以 id 升序稳定决胜（§7 行 6 唯一口径）。 */
export function compareBySortOrderThenId(a: CategoryRecord, b: CategoryRecord): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder
  if (a.id < b.id) return -1
  if (a.id > b.id) return 1
  return 0
}

/**
 * 构建「我的分类」渲染森林（仅 custom）。
 *
 * - 自然根：parentId === null 的 custom 分类；
 * - 可解析子节点：parentId 指向列表中存在的 custom 分类 → 挂到该父节点下；
 * - 降级根：parentId 指向缺失分类（孤儿）、自指、环成员，以及防御性超过
 *   三层深度的节点 → 以根身份出现在根集合尾部（保持可见可达，不伪造父级）；
 * - 输出顺序确定：根与子集合均按 compareBySortOrderThenId 排序；
 *   降级根按输入顺序追加在自然根之后（最终仍按比较器统一排序）。
 */
export function buildMyCategoryForest(categories: readonly CategoryRecord[]): MyCategoryNode[] {
  // 仅 custom 参与本树；system 恒为根且留在系统区域。
  const customs = categories.filter((c) => c.kind === 'custom')
  const index = new Map<string, CategoryRecord>()
  for (const c of customs) {
    if (!index.has(c.id)) index.set(c.id, c)
  }

  // parentId → 直接子分类（保持输入顺序；排序在挂载后统一进行）。
  const childIds = new Map<string, string[]>()
  const naturalRoots: string[] = []
  for (const c of customs) {
    if (index.get(c.id) !== c) continue // 重复 id 首个生效
    if (c.parentId === null) {
      naturalRoots.push(c.id)
      continue
    }
    const parent = c.parentId === c.id ? undefined : index.get(c.parentId)
    if (!parent) continue // 孤儿/自指：进入降级阶段处理
    const list = childIds.get(parent.id)
    if (list) list.push(c.id)
    else childIds.set(parent.id, [c.id])
  }

  const visited = new Set<string>()
  const nodesById = new Map<string, MyCategoryNode>()
  const uniqueCount = index.size

  /** 自顶向下构建以 id 为根的子树；visited 保证每个唯一节点恰构建一次。 */
  function buildSubtree(id: string, depth: number): MyCategoryNode | null {
    if (visited.has(id)) return null // 环边/重复路径：断开（fail-safe）
    if (depth > 3) return null // 防御性深度上限：更深层转降级根处理
    visited.add(id)
    if (visited.size > uniqueCount) return null // 唯一节点数安全上界（终止保护）
    const record = index.get(id)
    if (!record) return null
    const children: MyCategoryNode[] = []
    for (const childId of childIds.get(id) ?? []) {
      const child = buildSubtree(childId, depth + 1)
      if (child) children.push(child)
    }
    children.sort((a, b) => compareBySortOrderThenId(a.record, b.record))
    const node: MyCategoryNode = { record, children, depth }
    nodesById.set(id, node)
    return node
  }

  const roots: MyCategoryNode[] = []
  for (const id of naturalRoots) {
    const node = buildSubtree(id, 1)
    if (node) roots.push(node)
  }

  // 降级阶段：未被任何自然根到达的 custom 节点（孤儿/自指/环成员/超深防御）
  // 以「降级根」身份保持可见；其可解析后代仍随自身子树呈现（visited 断开回边）。
  for (const c of customs) {
    if (index.get(c.id) !== c) continue
    if (visited.has(c.id)) continue
    const node = buildSubtree(c.id, 1)
    if (node) roots.push(node)
  }

  roots.sort((a, b) => compareBySortOrderThenId(a.record, b.record))
  return roots
}

/** 收起行胶囊投影：真实直接子分类至多 maxCount 枚；溢出数量单独返回（不伪造子分类）。 */
export function childCapsuleProjection(
  node: MyCategoryNode,
  maxCount: number,
): { capsules: MyCategoryNode[]; hiddenCount: number } {
  const capsules = node.children.slice(0, maxCount)
  return { capsules, hiddenCount: Math.max(0, node.children.length - capsules.length) }
}

/**
 * 在全集（system + custom）中定位某节点的兄弟集合位置。
 * - parentId === null（含 system 与 custom 根及降级根）：兄弟 = 全部根节点；
 * - 其余：兄弟 = 同一 parentId 的节点集合；
 * - 兄弟顺序按 compareBySortOrderThenId；节点不在任何兄弟集合时返回 index=-1。
 */
export function siblingPositionOf(
  categories: readonly CategoryRecord[],
  categoryId: string,
): SiblingPosition {
  const target = categories.find((c) => c.id === categoryId)
  if (!target) return { index: -1, size: 0 }
  const siblings = categories.filter((c) => c.parentId === target.parentId)
  const sorted = [...siblings].sort(compareBySortOrderThenId)
  return { index: sorted.findIndex((c) => c.id === categoryId), size: sorted.length }
}

/**
 * 右栏上下文「子分类紧凑列表」行：真实分类 + 相对当前分类的层级缩进深度。
 * （depth：0 = 当前分类的直接子分类；越深缩进越多。）
 */
export interface ContextChildRow {
  readonly record: CategoryRecord
  /** 相对当前上下文分类的层级深度；直接子分类 = 0。 */
  readonly depth: number
}

/**
 * Round 23C 批 7｜从已加载列表派生当前分类的真实后代子分类行（只读，零 IPC）。
 *
 * - 只允许 custom 分类拥有子级；system 分类恒为根且无子级 → 返回空数组。
 * - 按 DFS 先序平铺当前分类的全部后代，缩进深度表示相对层级；
 * - 深度上限契约（CATEGORY_MAX_DEPTH=3）：绝对深度 = 当前分类深度 + 相对深度 + 1，超过 3 的节点
 *   （即会制造第四层）一律不返回；绝不伪造不存在的父子关系。
 * - 顺序：兄弟集合按 compareBySortOrderThenId（sortOrder 升序、id 升序决胜）。
 * - 安全降级：孤儿 parentId / 自指 / 环 / 重复 id → visited 断开 + 唯一节点数上界，
 *   有限时间返回，绝不挂起或伪造父级。
 */
export function contextDescendantRows(
  categoryId: string | null,
  categories: readonly CategoryRecord[],
): ContextChildRow[] {
  if (categoryId === null) return []
  const index = new Map<string, CategoryRecord>()
  for (const c of categories) {
    if (c.kind === 'custom' && !index.has(c.id)) index.set(c.id, c)
  }
  const context = index.get(categoryId)
  if (!context) return [] // 当前分类不存在或为 system：无自定义子级

  const childIds = new Map<string, string[]>()
  for (const c of index.values()) {
    if (c.parentId === null || c.parentId === c.id) continue
    if (!index.has(c.parentId)) continue // 孤儿父级在自定义集合中不存在：不挂载
    const list = childIds.get(c.parentId)
    if (list) list.push(c.id)
    else childIds.set(c.parentId, [c.id])
  }
  for (const list of childIds.values()) {
    list.sort((a, b) => compareBySortOrderThenId(index.get(a) as CategoryRecord, index.get(b) as CategoryRecord))
  }

  /** 当前分类的绝对深度（根=1），沿真实 parentId 上溯，环/断链安全返回。 */
  function depthOf(id: string): number {
    let depth = 1
    let cur = id
    const visited = new Set<string>()
    let guard = index.size + 1
    while (guard > 0) {
      guard -= 1
      if (visited.has(cur)) return depth
      visited.add(cur)
      const rec = index.get(cur)
      const parentId = rec !== undefined ? rec.parentId : null
      if (parentId === null || parentId === cur || !index.has(parentId)) return depth
      depth += 1
      cur = parentId
    }
    return depth
  }

  const contextDepth = depthOf(categoryId)
  const rows: ContextChildRow[] = []
  const visited = new Set<string>()
  const guard = index.size + 1

  function walk(parentId: string, relativeDepth: number): void {
    if (visited.size > guard) return // 唯一节点数安全上界
    const absDepth = contextDepth + relativeDepth + 1
    for (const childId of childIds.get(parentId) ?? []) {
      if (visited.has(childId)) continue // 环/重复：断开
      if (absDepth > 3) continue // 绝对深度超 3 = 会制造第四层：不返回
      visited.add(childId)
      rows.push({ record: index.get(childId) as CategoryRecord, depth: relativeDepth })
      walk(childId, relativeDepth + 1)
    }
  }
  walk(categoryId, 0)
  return rows
}

/**
 * 从全集生成唯一 DFS 先序 id 序列（reorder orderedIds 提交形态）。
 * - 根集合（parentId===null，含 system 与 custom）按比较器排序后逐棵先序遍历；
 * - 子集合按比较器排序；visited 断开损坏回边；未达节点按输入顺序兜底收尾；
 * - 结果是全部输入 id 的一个无重复排列（重复 id 首个生效）。
 */
export function buildDfsPreorderIds(categories: readonly CategoryRecord[]): string[] {
  const index = new Map<string, CategoryRecord>()
  for (const c of categories) {
    if (!index.has(c.id)) index.set(c.id, c)
  }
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
  rootIds.sort((a, b) => {
    const ra = index.get(a) as CategoryRecord
    const rb = index.get(b) as CategoryRecord
    return compareBySortOrderThenId(ra, rb)
  })
  for (const list of childIds.values()) {
    list.sort((a, b) => {
      const ra = index.get(a) as CategoryRecord
      const rb = index.get(b) as CategoryRecord
      return compareBySortOrderThenId(ra, rb)
    })
  }

  const ordered: string[] = []
  const visited = new Set<string>()
  const guard = index.size
  const visit = (id: string): void => {
    if (visited.has(id)) return
    if (ordered.length >= guard) return
    visited.add(id)
    ordered.push(id)
    for (const childId of childIds.get(id) ?? []) visit(childId)
  }
  for (const id of rootIds) visit(id)
  for (const id of index.keys()) visit(id) // 兜底：环/损坏残留按输入序收尾
  return ordered
}
