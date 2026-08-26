/**
 * Round 23C 分类树纯函数集（唯一实现，不另造第二套算法）
 *
 * 批 4｜分类父路径计算（v4 设计 §15 批 4）：
 * - 服务“分类中心名称搜索命中项的父路径展示”。
 * - 输入只来自 renderer 已加载的分类列表（useCategories.categories），不发起新 IPC，
 *   不修改任何数据；全部为纯函数。
 *
 * 批 5｜父级候选资格（见下方分隔线后的契约）：服务“新建/编辑对话框父级选择器”。
 * - 仍不是中央分类树：不做完整树构建、展开交互、面包屑导航、移动菜单或拖拽。
 *
 * 安全降级契约：
 * - 根分类（parentId 为 null）→ 空路径（不显示父路径，也不伪造）。
 * - 直接父缺失 / 孤儿 parentId / 链中任一祖先缺失 → 返回空数组（宁可不显示，
 *   也不展示一条不是从根开始的截断路径误导用户）；命中分类本身保持可见。
 * - parentId 指向自身或祖先链成环 → 返回空数组；visited 集合 + 步数上界双保险，
 *   绝不无限循环、崩溃或挂起。
 * - 重复 id 节点：索引构建时首个出现的记录生效（确定性），后续重复忽略。
 */

/** 参与父路径计算的最小分类形状（结构子集，调用方直接传 CategoryRecord 即可）。 */
export interface CategoryNodeLike {
  readonly id: string
  readonly parentId: string | null
  readonly displayName: string
}

/**
 * 以分类列表构建 id → 节点 的唯一索引。
 * 重复 id 时保留首个出现者（与列表顺序一致，结果确定）。
 */
export function buildCategoryNodeIndex<T extends CategoryNodeLike>(categories: readonly T[]): Map<string, T> {
  const index = new Map<string, T>()
  for (const node of categories) {
    if (!index.has(node.id)) index.set(node.id, node)
  }
  return index
}

/**
 * 计算命中分类的父路径名称序列（根 → 直接父，不含命中分类自身）。
 *
 * 返回值语义：
 * - []：根分类，或链路损坏（缺失/环/自指/异常深度）时的安全降级——调用方据空值隐藏父路径。
 * - [根名, ..., 直接父名]：每一步都是索引中真实存在的祖先，顺序从根到直接父。
 */
export function categoryParentPath(
  targetId: string,
  index: ReadonlyMap<string, CategoryNodeLike>,
): string[] {
  const target = index.get(targetId)
  if (!target) return []
  if (target.parentId === null) return []

  // 自指视为环损坏。
  if (target.parentId === target.id) return []

  const chain: string[] = []
  const visited = new Set<string>([target.id])
  // 步数上界 = 唯一节点总数：合法链每步恰消耗一个未访问节点，超出即意味着损坏数据。
  const maxSteps = index.size

  let currentParentId: string | null = target.parentId
  for (let step = 0; step < maxSteps; step += 1) {
    if (currentParentId === null) {
      // 到达根：整条链完整且自根验证而来。
      chain.reverse()
      return chain
    }
    if (visited.has(currentParentId)) {
      // 祖先链成环：放弃整条路径（不显示），保证有限时间返回。
      return []
    }
    const parent = index.get(currentParentId)
    if (!parent) {
      // 孤儿 parentId / 中途缺失：无法给出自根开始的完整路径，安全降级为不显示。
      return []
    }
    visited.add(parent.id)
    chain.push(parent.displayName)
    currentParentId = parent.parentId
  }

  // 步数耗尽仍未到根：数据异常（理论上 visited 已兜底），同样降级为不显示。
  return []
}

// ---------------------------------------------------------------------------
// Round 23C 批 5｜父级候选资格与子树高度（最小纯函数集）
//
// 职责边界（v4 设计 §15 批 5 / §7-B）：
// - 只服务「新建/编辑分类对话框的父级选择器」这一件事：提前过滤与提示。
// - repository 是最终安全门禁：即使伪造 renderer 请求绕过本过滤，
//   主进程仍会在 IMMEDIATE 事务内用权威数据库状态重新校验并拒绝。
// - 不做完整中央树、不做移动父级菜单、不做拖拽（批 6/批 8 范围）。
//
// 唯一深度公式（v4 §7-B，ACCEPT-105/106/107 定稿）：
//   newParentDepth + subtreeHeight <= CATEGORY_MAX_DEPTH (=3)
// - 根深度为 1；移到根级时 newParentDepth 按 0 计；
// - 叶节点 subtreeHeight = 1；非叶节点 = 当前节点到最深后代的节点数量；
// - 高度按最大路径计算，不按后代数量计算——拥有任意多个直接叶子的合法宽树
//   高度恒为 2，绝不会被步数类上限误拒（不设固定步数上限）。
//
// 安全降级契约（损坏数据有限时间返回，绝不挂起）：
// - visited 判环：任一节点二次出现即视为损坏；
// - 唯一节点数安全上界 = 输入去重后的节点总数（仅终止保护，非产品数量上限）；
// - 孤儿 parentId / 中途缺失 / 自指 → 该目标被排除（危险目标不进入候选）；
// - 当前分类自身子树高度不可测时整体 fail-closed（ok=false、候选为空），
//   宁可不让选也不声称无效候选可用。
//

/** 分类最大层级（根=第 1 层）。与主进程 category-repository 的 CATEGORY_MAX_DEPTH 同一口径。 */
export const CATEGORY_MAX_DEPTH = 3

/** 参与父级候选计算的节点形状：在父路径最小形状上要求 kind 身份明确。 */
export interface ParentCandidateNode extends CategoryNodeLike {
  readonly kind: string
}

/** 一个合法父级候选（渲染层提示用途）。 */
export interface EligibleParentCandidate {
  readonly id: string
  readonly displayName: string
  /** 根 → 直接父 的名称路径（不含该候选自身），用于区分同名分类。 */
  readonly parentPath: readonly string[]
  /** 选择该父级后，当前分类将位于的层级（根=第 1 层）。 */
  readonly levelAfterMove: number
  /** 移动后该分支剩余可嵌套级数；0 = 已达最大层级，不能再向下嵌套。 */
  readonly remainingDepth: number
}

/** eligibleParentsOf 结果。 */
export interface EligibleParentsResult {
  /**
   * false = 当前分类自身子树高度不可测（数据损坏），候选整体 fail-closed 为空。
   * 调用方必须据 ok=false 给出降级提示并禁用选择，不得展示部分候选冒充可用。
   */
  readonly ok: boolean
  /** 当前分类的子树高度（最大路径节点数；新建模式无自身 → 恒为 1）；不可测时为 null。 */
  readonly ownSubtreeHeight: number | null
  /** 合法候选（沿用输入数组即权威列表顺序，确定性输出）。 */
  readonly candidates: readonly EligibleParentCandidate[]
}

/**
 * 计算以 rootId 为根的子树高度（当前节点到最深后代的节点数量；叶=1）。
 *
 * - BFS 队列项含 nodeId + relativeDepth；每个唯一节点恰处理一次；
 * - 任一节点二次出现（环 / 自指 / 不可能的重复路径）→ 返回 null（损坏）;
 * - 访问唯一节点数超过去重后节点总数 → 返回 null（终止安全上界，非产品上限）；
 * - 无任何固定步数上限：33/100 个直接叶子的宽树高度恒为 2。
 */
export function measureSubtreeHeight(
  index: ReadonlyMap<string, CategoryNodeLike>,
  rootId: string,
): number | null {
  const root = index.get(rootId)
  if (!root) return null

  // 一次性建立 parentId → 子节点列表邻接表（保持索引顺序，确定性遍历）。
  const childrenOf = new Map<string, CategoryNodeLike[]>()
  for (const node of index.values()) {
    const pid = node.parentId
    if (pid === null) continue
    const list = childrenOf.get(pid)
    if (list) list.push(node)
    else childrenOf.set(pid, [node])
  }

  const visited = new Set<string>()
  let maxRelativeDepth = 0
  const queue: Array<{ id: string; relativeDepth: number }> = [{ id: rootId, relativeDepth: 1 }]
  while (queue.length > 0) {
    const item = queue.shift() as { id: string; relativeDepth: number }
    if (visited.has(item.id)) return null // 二次访问 = 环或重复路径，fail-closed
    visited.add(item.id)
    if (item.relativeDepth > maxRelativeDepth) maxRelativeDepth = item.relativeDepth
    if (visited.size > index.size) return null // 唯一节点安全上界（终止保护）
    const children = childrenOf.get(item.id)
    if (!children) continue
    for (const child of children) {
      queue.push({ id: child.id, relativeDepth: item.relativeDepth + 1 })
    }
  }
  return maxRelativeDepth
}

/**
 * 计算「编辑/新建 currentCategoryId 时」允许作为父级的 custom 候选集。
 *
 * 排除（renderer 提前过滤；服务端仍是最终权威）：
 * - 当前分类自身；currentCategoryId 的全部后代（挂到后代必然成环）；
 * - 非 custom 分类（system 恒为根且不可作父级）；
 * - 祖先链损坏的目标：孤儿 parentId、中途缺失、自指、祖先环；
 * - 按唯一公式会超深的目标：targetDepth + ownSubtreeHeight > CATEGORY_MAX_DEPTH。
 *
 * 顺序契约：结果沿用输入数组（权威列表）顺序，确定可复现；输入数组不被修改。
 */
export function eligibleParentsOf(
  currentCategoryId: string | null,
  categories: readonly ParentCandidateNode[],
): EligibleParentsResult {
  const index = buildCategoryNodeIndex(categories)

  // 新建模式：新节点尚无后代，数学上是叶节点 → subtreeHeight = 1。
  const ownHeight = currentCategoryId === null ? 1 : measureSubtreeHeight(index, currentCategoryId)
  if (ownHeight === null) {
    return { ok: false, ownSubtreeHeight: null, candidates: [] }
  }

  const candidates: EligibleParentCandidate[] = []
  for (const node of categories) {
    if (!node) continue
    if (index.get(node.id) !== node) continue // 重复 id：首个生效（与索引一致），后续忽略
    if (node.id === currentCategoryId) continue // 排除自身
    if (node.kind !== 'custom') continue // 仅自定义分类可作为父级

    // 沿父链上行：同时得到目标深度、同名消歧路径与三类危险目标判定。
    const path: string[] = []
    const visited = new Set<string>([node.id])
    let depth = 1 // 目标父级自身深度（根=第 1 层）
    let cursor = node.parentId
    let dangerous = false
    let insideOwnSubtree = false
    while (cursor !== null) {
      if (cursor === currentCategoryId) {
        // 目标位于当前分类子树内 → 移动必然成环。
        insideOwnSubtree = true
        break
      }
      if (visited.has(cursor)) {
        // 自指或祖先环：危险目标。
        dangerous = true
        break
      }
      const parent = index.get(cursor)
      if (!parent) {
        // 孤儿 parentId / 中途缺失：身份不明确，排除。
        dangerous = true
        break
      }
      visited.add(parent.id)
      path.unshift(parent.displayName)
      depth += 1
      if (visited.size > index.size) {
        dangerous = true
        break
      }
      cursor = parent.parentId
    }
    if (insideOwnSubtree || dangerous) continue

    // 唯一深度公式：newParentDepth + subtreeHeight <= CATEGORY_MAX_DEPTH。
    const totalAfterMove = depth + ownHeight
    if (totalAfterMove > CATEGORY_MAX_DEPTH) continue

    candidates.push({
      id: node.id,
      displayName: node.displayName,
      parentPath: path,
      levelAfterMove: depth + 1,
      remainingDepth: CATEGORY_MAX_DEPTH - totalAfterMove,
    })
  }

  return { ok: true, ownSubtreeHeight: ownHeight, candidates }
}