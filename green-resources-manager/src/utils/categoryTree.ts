/**
 * Round 23C 批 4｜分类父路径计算（最小纯函数集）
 *
 * 职责边界（v4 设计 §15 批 4）：
 * - 只服务“分类中心名称搜索命中项的父路径展示”这一件事。
 * - 不是中央分类树：不做完整树构建、展开交互、面包屑导航、父级选择器或拖拽。
 * - 输入只来自 renderer 已加载的分类列表（useCategories.categories），不发起新 IPC，
 *   不修改任何数据；全部为纯函数。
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
