/**
 * useHomeSelection — 首页“当前选中实体”身份与请求代次（第23阶段 23A-10 / ACCEPT-069 返工）。
 *
 * 唯一所有权：
 *   - 首页当前选中实体由 HomeView 通过 useDetailPanelState 控制器唯一持有；
 *     本组合只负责选中身份的稳定键、实体种类与单调递增请求代次，不保存第二份 selectedItem。
 *
 * 实体身份模型（复用真实、权威工具）：
 *   - resource：复用 src/utils/resourceReference.ts 的 authoritative 规范化/校验，类型先规范化；
 *   - folder：固定规范 kind 'folder' + 真实 folderId；
 *   - mediaGroup：固定规范 kind 'mediaGroup' + 真实 groupId；
 *   pageId 只作为真实上下文保留，绝不作为实体 ID。
 *
 * 身份键：canonicalType 加英文冒号加 id。
 *   - resource → normalizeResourceType(resourceType) + ':' + resourceId
 *   - folder   → 'folder:' + folderId
 *   - mediaGroup → 'mediaGroup:' + groupId
 *   因此 resource / folder / mediaGroup 即使 ID 文本相同，也必然得到不同身份键；
 *   别名（如 game / Games -> games）与规范类型得到同一键。
 *
 * 请求代次契约：
 *   - select(reference)：切换不同实体时 generation 单调递增；同实体幂等不递增；
 *     非法身份（未知/非法 resourceType、容器 kind 当作文本类型、空 ID、空 pageId、非法 kind、运行时畸形输入）
 *     一律 fail-closed，返回 valid=false，不建立任何状态。
 *   - isCurrent(reference, generation)：身份与代次同时命中当前值才为 true；非法/非规范身份安全返回 false。
 *   - invalidate()：关闭右栏时递增代次并清空当前身份。
 *   - dispose()：卸载后失效；dispose 后 select 无副作用（不递增代次、不恢复 current、不重新打开右栏），
 *     且对运行时畸形输入不抛异常。
 *
 * 类型边界：本组合只依赖真实 ResourceReference / normalizeResourceType / createResourceReference；
 * 不编造虚假 interface。本阶段不新增异步详情请求；不写库、不记录活动、不启动/播放。
 */
import { ref, type Ref } from 'vue'
import type { ResourceReference } from '../types/resourceReference'
import { normalizeResourceType, createResourceReference } from '../utils/resourceReference'

/** 首页可选中身份的种类。 */
export type HomeSelectionKind = 'resource' | 'folder' | 'mediaGroup'

/** 资源实体选择身份（resourceType 须为规范化后的真实资源类型）。 */
export interface HomeResourceSelection {
  readonly kind: 'resource'
  readonly reference: ResourceReference
}

/** 文件夹实体选择身份（真实 folderId + pageId 上下文）。 */
export interface HomeFolderSelection {
  readonly kind: 'folder'
  readonly folderId: string
  readonly pageId: string
}

/** 媒体组（资源包）实体选择身份（真实 groupId + pageId 上下文）。 */
export interface HomeMediaGroupSelection {
  readonly kind: 'mediaGroup'
  readonly groupId: string
  readonly pageId: string
}

/** 首页选中身份联合。 */
export type HomeSelectionReference =
  | HomeResourceSelection
  | HomeFolderSelection
  | HomeMediaGroupSelection

/** 非空有效字符串（空白视为缺失）。 */
function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

/**
 * 窄边界解析：把任意运行时输入安全解析为规范化后的 HomeSelectionReference。
 * - URL 任意畸形输入（null / 非对象 / 未知 kind / 缺失字段 / 非法 resourceType / 空 ID / 空 pageId）一律返回 null；
 * - resource 类型经权威 createResourceReference 规范化（别名折叠、未知/容器 kind 拒绝）；
 * - 本函数不抛异常，供 select / isCurrent / 测试对未知输入做 fail-closed 判定。
 */
export function parseHomeSelectionReference(value: unknown): HomeSelectionReference | null {
  if (value === null || value === undefined || typeof value !== 'object') return null
  const rec = value as Record<string, unknown>
  const kind = rec.kind
  if (kind === 'resource') {
    const source = rec.reference
    let resourceId = ''
    let resourceType = ''
    let pageId = ''
    if (source !== null && source !== undefined && typeof source === 'object') {
      const s = source as Record<string, unknown>
      // 空白字符串按缺失处理：trim 后为空即视为缺失（fail-closed）。
      resourceId = typeof s.resourceId === 'string' ? s.resourceId.trim() : ''
      resourceType = typeof s.resourceType === 'string' ? s.resourceType.trim() : ''
      pageId = typeof s.pageId === 'string' ? s.pageId.trim() : ''
    } else {
      resourceId = typeof rec.resourceId === 'string' ? rec.resourceId.trim() : ''
      resourceType = typeof rec.resourceType === 'string' ? rec.resourceType.trim() : ''
      pageId = typeof rec.pageId === 'string' ? rec.pageId.trim() : ''
    }
    const normalized = createResourceReference(resourceId, resourceType, pageId)
    if (normalized === null) return null
    return { kind: 'resource', reference: normalized }
  }
  if (kind === 'folder') {
    const folderId = typeof rec.folderId === 'string' ? rec.folderId : ''
    const pageId = typeof rec.pageId === 'string' ? rec.pageId : ''
    if (!nonEmpty(folderId) || !nonEmpty(pageId)) return null
    return { kind: 'folder', folderId: folderId.trim(), pageId: pageId.trim() }
  }
  if (kind === 'mediaGroup') {
    const groupId = typeof rec.groupId === 'string' ? rec.groupId : ''
    const pageId = typeof rec.pageId === 'string' ? rec.pageId : ''
    if (!nonEmpty(groupId) || !nonEmpty(pageId)) return null
    return { kind: 'mediaGroup', groupId: groupId.trim(), pageId: pageId.trim() }
  }
  return null
}

/**
 * 身份键合法性校验：基于权威规范化逻辑。未知/非法 resourceType、
 * 容器 kind（folder / mediaGroup）作为 resourceType、空 ID、空 pageId、非法 kind 一律不合法。
 */
export function isValidHomeSelection(reference: HomeSelectionReference): boolean {
  return parseHomeSelectionReference(reference) !== null
}

/**
 * 选中身份键（canonicalType: id）。resource 使用规范化后的真实资源类型；
 * 因此别名与规范类型得到同一键，container kind 文本不会产出合法 resource 键。
 */
export function buildHomeSelectionKey(reference: HomeSelectionReference): string {
  switch (reference.kind) {
    case 'resource':
      return normalizeResourceType(reference.reference.resourceType) + ':' + reference.reference.resourceId
    case 'folder':
      return 'folder:' + reference.folderId
    case 'mediaGroup':
      return 'mediaGroup:' + reference.groupId
  }
}

/** 当前选中身份快照（identity + key + generation）。 */
export interface HomeSelectionEntry {
  readonly reference: HomeSelectionReference
  readonly key: string
  readonly generation: number
}

/**
 * select() 的返回。
 * - valid=true：身份合法；changed 表示是否发生了真实选择改变（不同实体 / 失效后重选）。
 * - valid=false：fail-closed（非法/未知/畸形输入），调用方不得打开右栏、不得记录。
 */
export interface HomeSelectionSelectOutcome {
  /** false = fail-closed（非法/未知/畸形输入）。 */
  readonly valid: boolean
  /** 是否发生了真实选择改变（不同实体 / 失效后重选）。 */
  readonly changed: boolean
  /** 身份键（valid=false 或 disposed 无状态时可能为空串）。 */
  readonly key: string
  /** 当前请求代次。 */
  readonly generation: number
}

export interface HomeSelectionApi {
  /** 当前选中身份（null = 未选中 / 已失效 / 已卸载）。 */
  readonly current: Ref<HomeSelectionEntry | null>
  /** 记录一次选择；不同实体递增代次，同一实体幂等；非法/畸形输入 fail-closed 且不抛异常。 */
  select: (reference: HomeSelectionReference) => HomeSelectionSelectOutcome
  /** 消费方 await 后校验：identity 与 generation 是否同时命中当前值。 */
  isCurrent: (reference: HomeSelectionReference, generation: number) => boolean
  /** 关闭右栏时的选择失效入口：递增代次并清空当前身份（不置 disposed，仍可重新选择）。 */
  invalidate: () => void
  /** 组件卸载时置 disposed：之后 select 无副作用、isCurrent 恒 false、invalidate 幂等。 */
  dispose: () => void
}

export function useHomeSelection(): HomeSelectionApi {
  let generation = 0
  let disposed = false
  let currentKey = ''
  let currentGeneration = 0
  let currentRef: HomeSelectionReference | null = null
  const current = ref<HomeSelectionEntry | null>(null)

  function select(reference: HomeSelectionReference): HomeSelectionSelectOutcome {
    // 先做窄边界解析（不抛异常）：任何运行时畸形输入解析为 null。
    const parsed = parseHomeSelectionReference(reference)
    // 卸载后选择无副作用：不递增代次、不改变当前身份、不恢复 current、不重新打开右栏；
    // 且无论输入是否畸形都不抛异常。
    if (disposed) {
      return {
        valid: parsed !== null,
        changed: false,
        key: parsed !== null ? buildHomeSelectionKey(parsed) : '',
        generation: currentGeneration,
      }
    }
    // fail-closed：非法/未知/畸形身份一律不建立状态。
    if (parsed === null) {
      return { valid: false, changed: false, key: '', generation: currentGeneration }
    }
    const key = buildHomeSelectionKey(parsed)
    // 幂等：同一身份不重复递增代次、不改变当前身份。
    if (currentRef !== null && currentKey === key) {
      return { valid: true, changed: false, key, generation: currentGeneration }
    }
    generation += 1
    currentGeneration = generation
    currentKey = key
    currentRef = parsed
    current.value = { reference: currentRef, key, generation }
    return { valid: true, changed: true, key, generation }
  }

  function isCurrent(reference: HomeSelectionReference, gen: number): boolean {
    if (disposed || currentRef === null) return false
    const parsed = parseHomeSelectionReference(reference)
    if (parsed === null) return false
    return buildHomeSelectionKey(parsed) === currentKey && gen === currentGeneration
  }

  function invalidate(): void {
    if (disposed) return
    generation += 1
    currentGeneration = generation
    currentKey = ''
    currentRef = null
    current.value = null
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    generation += 1
    currentGeneration = generation
    currentKey = ''
    currentRef = null
    current.value = null
  }

  return { current, select, isCurrent, invalidate, dispose }
}
