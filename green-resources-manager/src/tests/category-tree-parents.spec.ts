/**
 * Round 23C 批 5｜categoryTree 父级候选与子树高度纯函数测试
 *
 * 覆盖唯一公式 newParentDepth + subtreeHeight ≤ CATEGORY_MAX_DEPTH(=3) 的 renderer 口径：
 * - 高度按最大路径计算（33/100 直接叶子高度恒为 2，宽树不因节点数量误拒）；
 * - visited 判环 + 唯一节点数安全上界（无固定步数上限），损坏数据有限时间降级；
 * - 候选排除自身/全部后代/system/损坏目标/超深目标；
 * - 输入数组不被修改；结果顺序确定且沿用权威列表顺序。
 */
import { describe, it, expect } from 'vitest'
import {
  CATEGORY_MAX_DEPTH,
  buildCategoryNodeIndex,
  measureSubtreeHeight,
  eligibleParentsOf,
  type ParentCandidateNode,
} from '../utils/categoryTree'

function node(id: string, displayName: string, parentId: string | null, kind = 'custom'): ParentCandidateNode {
  return { id, displayName, parentId, kind }
}

const X = 'custom-x'
const P1 = 'custom-p1'
const C1 = 'custom-c1'
const G1 = 'custom-g1'

function idsOf(result: ReturnType<typeof eligibleParentsOf>): string[] {
  return result.candidates.map((c) => c.id)
}

describe('CATEGORY_MAX_DEPTH 与 measureSubtreeHeight', () => {
  it('最大层级常量为 3（与主进程 repository 同一口径）', () => {
    expect(CATEGORY_MAX_DEPTH).toBe(3)
  })

  it('叶=1、直接子父=2、三层链=3；宽树按最大路径而非后代数量', () => {
    const leaf = node(P1, 'P1', null)
    const idx1 = buildCategoryNodeIndex([leaf])
    expect(measureSubtreeHeight(idx1, P1)).toBe(1)

    const child = node(C1, 'C1', P1)
    const idx2 = buildCategoryNodeIndex([leaf, child])
    expect(measureSubtreeHeight(idx2, P1)).toBe(2)
    expect(measureSubtreeHeight(idx2, C1)).toBe(1)

    const grand = node(G1, 'G1', C1)
    const idx3 = buildCategoryNodeIndex([leaf, child, grand])
    expect(measureSubtreeHeight(idx3, P1)).toBe(3)
    expect(measureSubtreeHeight(idx3, G1)).toBe(1)

    // 宽树：100 个直接叶子，高度仍为 2
    const leaves = Array.from({ length: 100 }, (_, i) =>
      node('custom-leaf-' + String(i).padStart(3, '0'), '叶' + i, P1))
    const idxWide = buildCategoryNodeIndex([leaf, ...leaves])
    expect(measureSubtreeHeight(idxWide, P1)).toBe(2)
  })

  it('根不存在或链路成环时返回 null（有限时间降级）', () => {
    expect(measureSubtreeHeight(buildCategoryNodeIndex([]), 'custom-missing')).toBeNull()
    // 自指：A.parentId=A
    const selfLoop = node('custom-a', 'A', 'custom-a')
    expect(measureSubtreeHeight(buildCategoryNodeIndex([selfLoop]), 'custom-a')).toBeNull()
    // 双向环：B.parentId=C、C.parentId=B
    const b = node('custom-b', 'B', 'custom-c')
    const c = node('custom-c', 'C', 'custom-b')
    expect(measureSubtreeHeight(buildCategoryNodeIndex([b, c]), 'custom-b')).toBeNull()
  })
})

describe('eligibleParentsOf｜候选资格', () => {
  it('根级候选：平铺自定义分类互为合法候选，顺序沿用权威列表顺序', () => {
    const a = node('custom-a', '甲', null)
    const b = node('custom-b', '乙', null)
    const c = node('custom-c', '丙', null)
    const result = eligibleParentsOf('custom-a', [a, b, c])
    expect(result.ok).toBe(true)
    expect(result.ownSubtreeHeight).toBe(1)
    expect(idsOf(result)).toEqual(['custom-b', 'custom-c'])
    expect(result.candidates[0]).toMatchObject({ levelAfterMove: 2, remainingDepth: 1 })
  })

  it('新建模式（null）：自身子树高度按 1 计，system 分类不入候选', () => {
    const sys = node('games', '游戏', null, 'system')
    const a = node('custom-a', '甲', null)
    const result = eligibleParentsOf(null, [sys, a])
    expect(result.ok).toBe(true)
    expect(result.ownSubtreeHeight).toBe(1)
    expect(idsOf(result)).toEqual(['custom-a'])
  })

  it('排除自身与多层后代：孙级也不出现（不只排除直接子）', () => {
    // 编辑目标子树高为 3（P1→C1→G1）：任何非根目标都超深，合法非根候选为空——
    // 同时证明自身、直接子、孙级全部不在候选中（整棵子树排除）。
    const root = node(P1, '根', null)
    const child = node(C1, '子', P1)
    const grand = node(G1, '孙', C1)
    const result = eligibleParentsOf(P1, [root, child, grand])
    expect(result.ok).toBe(true)
    expect(result.ownSubtreeHeight).toBe(3)
    expect(idsOf(result)).toEqual([])
    // 对照编辑孙级（高 1）：祖先链上的父级仍是合法候选（祖先不是后代，不成环）
    const other = node(X, '独立', null)
    const reverse = eligibleParentsOf(G1, [root, child, grand, other])
    expect(idsOf(reverse)).toEqual([P1, C1, X])
  })

  it('三层深度公式：subtreeHeight=3 的子树挂任何非根目标都被拒绝，仅剩移到根级', () => {
    const a = node(P1, 'A', null)
    const b = node(C1, 'B', P1)
    const c = node(G1, 'C', C1)
    const x = node(X, 'X', null)
    const result = eligibleParentsOf(P1, [a, b, c, x])
    expect(result.ok).toBe(true)
    expect(result.ownSubtreeHeight).toBe(3)
    expect(idsOf(result)).toEqual([]) // 1+3=4>3：任何非根目标超深
    // 编辑 B（高 2）：A、X 深度 1 → 1+2=3 合法；后代 C 排除
    const mid = eligibleParentsOf(C1, [a, b, c, x])
    expect(idsOf(mid)).toEqual([P1, X])
  })

  it('两层子树按 subtreeHeight 计算：深度2目标被拒、深度1目标放行', () => {
    const q = node('custom-q', 'Q', null)
    const qc = node('custom-qc', 'QC', 'custom-q')
    const k1 = node('custom-k1', 'K1', P1)
    const target = node(P1, '移动我', null)
    const x = node(X, 'X', null)
    const result = eligibleParentsOf(P1, [target, k1, q, qc, x])
    expect(result.ownSubtreeHeight).toBe(2)
    expect(idsOf(result)).toEqual(['custom-q', X]) // 1+2=3 合法；qc 2+2=4 拒绝
  })

  it('33 个直接叶子的宽树：父分类仍是合法候选（高度按最大路径=2，不按数量误判）', () => {
    const wideParent = node(P1, '宽父', null)
    const leaves = Array.from({ length: 33 }, (_, i) =>
      node('custom-wl-' + String(i).padStart(2, '0'), '叶' + i, P1))
    const x = node(X, 'X', null)
    const result = eligibleParentsOf(P1, [wideParent, ...leaves, x])
    expect(result.ok).toBe(true)
    expect(result.ownSubtreeHeight).toBe(2)
    expect(idsOf(result)).toEqual([X]) // 1+2=3 合法；33 个叶子全部因“是后代”被排除
    const picked = result.candidates[0]
    expect(picked.levelAfterMove).toBe(2)
    expect(picked.remainingDepth).toBe(0) // 移动后叶子占满第 3 层
  })

  it('100 个直接叶子的宽树同样不误拒（高度恒为 2）', () => {
    const wideParent = node(P1, '百叶父', null)
    const leaves = Array.from({ length: 100 }, (_, i) =>
      node('custom-hl-' + String(i).padStart(3, '0'), '叶' + i, P1))
    const x = node(X, 'X', null)
    const result = eligibleParentsOf(P1, [wideParent, ...leaves, x])
    expect(result.ownSubtreeHeight).toBe(2)
    expect(idsOf(result)).toContain(X)
  })

  it('自指 / 祖先环 / 孤儿链目标被逐个排除（身份不明确的危险目标不进候选）', () => {
    // 编辑 'custom-edit'（必须在权威列表内，子树高度才可测）；healthy 为唯一正常候选
    const editMe = node('custom-edit', '编辑中', null)
    const healthy = node(X, '独立', null)
    // 自指目标
    const selfLoop = node('custom-self', '自指', 'custom-self')
    expect(idsOf(eligibleParentsOf('custom-edit', [editMe, healthy, selfLoop]))).toEqual([X])
    // 他环目标（两节点互指）
    const ringA = node('custom-ra', '环A', 'custom-rb')
    const ringB = node('custom-rb', '环B', 'custom-ra')
    expect(idsOf(eligibleParentsOf('custom-edit', [editMe, healthy, ringA, ringB]))).toEqual([X])
    // 孤儿链目标（父指向不存在的节点）
    const orphan = node('custom-orphan', '孤儿', 'custom-missing')
    expect(idsOf(eligibleParentsOf('custom-edit', [editMe, healthy, orphan]))).toEqual([X])
    // 以上全部同时存在时依然逐个排除、正常候选保留
    expect(idsOf(eligibleParentsOf('custom-edit', [editMe, healthy, selfLoop, ringA, ringB, orphan]))).toEqual([X])
  })

  it('当前分类自身处于环中 → 整体 fail-closed（ok=false、候选为空）', () => {
    const a = node(P1, '环A', C1)
    const b = node(C1, '环B', P1)
    const x = node(X, 'X', null)
    const result = eligibleParentsOf(P1, [a, b, x])
    expect(result.ok).toBe(false)
    expect(result.ownSubtreeHeight).toBeNull()
    expect(result.candidates).toEqual([])
  })

  it('输入数组不被修改（纯函数契约）', () => {
    const input = [
      node(P1, '根', null),
      node(C1, '子', P1),
      node(X, '独立', null, 'system'),
    ]
    const snapshot = JSON.stringify(input)
    eligibleParentsOf(P1, input)
    eligibleParentsOf(null, input)
    measureSubtreeHeight(buildCategoryNodeIndex(input), P1)
    expect(JSON.stringify(input)).toBe(snapshot)
  })

  it('结果顺序确定且沿用权威列表顺序（重复运行一致；重复 id 以首个生效且只出现一次）', () => {
    const a = node('custom-a', '甲', null)
    const b = node('custom-b', '乙', null)
    const c = node('custom-c', '丙', null)
    const dup = node('custom-a', '甲重复', null) // 重复 id：首个生效
    const input = [c, dup, a, b]
    const first = eligibleParentsOf('custom-c', input)
    const second = eligibleParentsOf('custom-c', input)
    expect(idsOf(first)).toEqual(['custom-a', 'custom-b']) // 权威列表顺序（跳过自身与后续重复）
    expect(JSON.stringify(first.candidates)).toBe(JSON.stringify(second.candidates))
    expect(first.candidates.filter((x) => x.id === 'custom-a')).toHaveLength(1)
  })

  it('同名父级通过 parentPath 区分', () => {
    const dupRoot = node('custom-dup-root', '合集', null)
    const dupChild = node('custom-dup-child', '合集', 'custom-dup-root')
    const leaf = node('custom-leaf', '叶子', null)
    const result = eligibleParentsOf('custom-leaf', [leaf, dupRoot, dupChild])
    expect(result.candidates.map((c) => c.parentPath.join(' / ') + '|' + c.id)).toEqual([
      '|custom-dup-root',
      '合集|custom-dup-child',
    ])
  })
})
