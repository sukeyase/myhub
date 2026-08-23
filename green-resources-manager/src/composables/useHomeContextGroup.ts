/**
 * useHomeContextGroup — 首页右栏“资源包成员”只读组合（第23阶段 23A-12）。
 *
 * 数据契约（全部为实测入口，禁止凭空假设 / 新增虚假 interface）：
 * - 权威入口：electronAPI.mediaGroupGetByResource({ resourceType, resourceId })，
 *   输入为当前选中资源的规范 resourceType + resourceId（来自 ResourceReference）。
 * - 当前资源不属于任何组（返回 data=null）→ 状态 empty（分区不渲染）；不构造假资源包。
 * - 属于资源组时：
 *   - 显示“当前成员序号 / 总成员数”；
 *   - 成员缩略图来自真实资源行 cover 候选；无封面用类型占位图标（稳定回退图）；
 *   - 当前成员具有明确选中态；成员顺序来自真实组数据（group.members 数组顺序），不按名称重排。
 * - 成员身份白名单（数据层）：video / singleImage / manga / audio / other；不虚构 games/novel/software。
 * - 成员点击：只进入首页统一选择链（组件 emit group-member-select → HomeView commitSelection）。
 *   若成员信息不足以安全构造选择对象，使用既有只读水合入口 sqliteGetPageData(group.pageId)，
 *   并按真实 id/resourceType 映射确认；水合失败或类型不匹配的成员 clickable=false（不可点击 + 稳定回退），
 *   禁止拼造字段不真实的资源对象。
 * - 异步身份与生命周期门禁：generation 单调递增；A→B 切换后 A 晚到零写入；A→B→A 旧 A 不覆盖新 A；
 *   卸载后晚到零写入、零通知、零异常；旧请求失败不覆盖新实体成功状态。
 *
 * 类型边界：零类型逃逸、零 any、零 ts-ignore 指令；preload 运行时输入以 unknown 接收并显式守卫。
 */
import { ref, watch, getCurrentScope, onScopeDispose } from 'vue'
import type { ResourceReference } from '../types/resourceReference'
import type { MediaGroupData, MediaGroupMemberData } from '../types/MediaGroup'
import type { IconKey } from '../utils/iconRegistry'
import { normalizeResourceType } from '../utils/resourceReference'
import { createResourceReference } from '../utils/resourceReference'
import { createResourceClassByTypeMap } from '../utils/resourceTypeRegistry'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { HOME_TYPE_CHIPS } from '../config/homeTypeChips'

/** 资源包成员展示条目（只读；来自真实组数据 + 真实水合行；clickable 表明可安全进入统一选链）。 */
export interface HomeGroupMemberEntry {
  /** 稳定 key（真实 memberId）。 */
  readonly key: string
  readonly groupId: string
  readonly memberId: string
  readonly resourceId: string
  readonly canonicalType: string
  /** 资源所在页面（= 水合所用 group.pageId；仅对可水合成员可靠）。 */
  readonly pageId: string
  readonly name: string
  readonly cover: string
  readonly format: string
  readonly typeLabelKey: string
  readonly iconKey: IconKey
  readonly role: string
  /** 是否可安全进入统一选链（真实水合成功 + 身份校验一致）。 */
  readonly clickable: boolean
  /** 是否为当前选中资源。 */
  readonly isCurrent: boolean
  /** 真实选择载荷（仅 clickable 成员非 null；展示 DTO 与选择载荷明确分离）。 */
  readonly selection: HomeGroupMemberSelection | null
}

/**
 * 真实水合资源实例的最小只读结构面（供 23A-11 基础详情与 favoriteService 消费）。
 * 运行时是现有 ResourceClass.fromJSON 产出的真实资源类实例，字段为 ResourceField {value} 或裸值；
 * 这里仅做只读结构视图，非虚假数据，不做类型逃逸。
 */
export interface HydratedMemberResource {
  readonly id?: unknown
  readonly resourceType?: unknown
  readonly name?: unknown
  readonly resourcePath?: unknown
  readonly coverPath?: unknown
  readonly cover?: unknown
  readonly thumbnail?: unknown
  readonly coverImage?: unknown
  readonly image?: unknown
  readonly favicon?: unknown
  readonly icon?: unknown
  readonly isFavorite?: unknown
  readonly rating?: unknown
  readonly tags?: unknown
  readonly parentFolderId?: unknown
}

/**
 * 资源包成员真实选择载荷（进入统一选链）。
 * - reference 来自规范 resourceType / resourceId / pageId；
 * - resource 是现有生产水合契约（ResourceClass.fromJSON）产出的真实资源实例；
 * - reference 与 resource 的 ID、规范类型一致；不一致时该成员不可点击，不发选择事件。
 */
export interface HomeGroupMemberSelection {
  readonly reference: ResourceReference
  readonly resource: HydratedMemberResource
  readonly resourceId: string
  readonly canonicalType: string
  readonly pageId: string
  readonly key: string
  readonly name: string
  readonly cover: string
  readonly format: string
}

/** 资源包成员组合状态。 */
export type HomeContextGroupStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'error'

/** 组合的响应式输入：当前选中规范身份。 */
export interface HomeContextGroupSource {
  readonly reference: ResourceReference | null
}

/** 稳定错误码（对外脱敏）。 */
export type HomeContextGroupErrorCode =
  | 'GROUP_API_UNAVAILABLE'
  | 'GROUP_QUERY_FAILED'
  | 'GROUP_HYDRATION_UNAVAILABLE'

/** 规范身份键（只使用 resourceType + resourceId）。 */
function groupIdentityKey(src: HomeContextGroupSource): string {
  if (src.reference === null) return ''
  return src.reference.resourceType + ':' + src.reference.resourceId
}

/** 读取解包后的字符串字段（兼容 ResourceField {value} 与裸值；BaseResources.extractPrimitiveValue 处理）。 */
function readString(value: unknown): string {
  return typeof BaseResources.extractPrimitiveValue(value) === 'string'
    ? (BaseResources.extractPrimitiveValue(value) as string)
    : ''
}

/** 封面候选字段（按序取第一个非空真实值；单图资源文件本身即封面）。 */
const MEMBER_COVER_FIELDS: readonly string[] = [
  'coverPath', 'cover', 'thumbnail', 'coverImage', 'image', 'favicon', 'icon',
]

function deriveMemberCover(row: Record<string, unknown>, canonicalType: string): string {
  for (const field of MEMBER_COVER_FIELDS) {
    const value = readString(row[field])
    if (value) return value
  }
  if (canonicalType === 'singleImage') {
    return readString(row.resourcePath)
  }
  return ''
}

/** 从真实 resourcePath 派生格式（双分隔符 + 转义点号口径）。 */
function deriveMemberFormat(row: Record<string, unknown>): string {
  const resourcePath = readString(row.resourcePath)
  if (!resourcePath) return ''
  const lastSegment = resourcePath.split(/[\\/]/).pop() ?? ''
  const match = /\.([A-Za-z0-9]+)$/.exec(lastSegment)
  return match ? match[1].toUpperCase() : ''
}

/** 规范身份 → 类型标签键 + 图标（唯一事实来源 homeTypeChips.ts；防御回退用 other 图标）。 */
function memberChipMeta(canonicalType: string): { labelKey: string; iconKey: IconKey } {
  for (const chip of HOME_TYPE_CHIPS) {
    if (chip.resourceTypes.includes(canonicalType)) {
      return { labelKey: chip.labelKey, iconKey: chip.iconKey }
    }
  }
  return { labelKey: '', iconKey: 'other' }
}

/** 成员行是否为真实可水合成员：id 命中 + 规范化 resourceType 与成员一致 + 数据层白名单。 */
const GROUP_MEMBER_IDENTITIES: ReadonlySet<string> = new Set<string>([
  'video', 'singleImage', 'manga', 'audio', 'other',
])

function isGroupMemberIdentity(value: string): boolean {
  return GROUP_MEMBER_IDENTITIES.has(value)
}

/** 读取解包后的字符串字段（resource 实例的 ResourceField {value} 或裸值）。 */
function resourceString(value: unknown): string {
  const raw = BaseResources.extractPrimitiveValue(value)
  return typeof raw === 'string' ? raw : ''
}

/**
 * 用现有生产水合契约把已校验的真实成员行转换为真实资源实例。
 * - rawType = 行 resourceType（真实模型原始值，如 'movie' / 'single-image' / 'manga'）；
 * - 一致性防线：normalizeResourceType(rawType) 必须等于成员规范身份；否则拒绝；
 * - 经 createResourceClassByTypeMap 的 descriptor.resourceClass.fromJSON 水合；
 * - 水合后校验实例 id 与成员 resourceId 一致、实例规范类型与成员一致；不一致拒绝；
 * - fromJSON 抛错 → 返回 null（该成员不可点击，但不得产生未处理 rejection / 影响其他成员）。
 */
function hydrateMemberInstance(
  row: Record<string, unknown>,
  member: MediaGroupMemberData,
  canonicalType: string,
  classMap: Record<string, { resourceClass: { fromJSON: (raw: Record<string, unknown>) => HydratedMemberResource } }>,
): HydratedMemberResource | null {
  const rawType = resourceString(row.resourceType)
  if (!rawType) return null
  if (normalizeResourceType(rawType) !== canonicalType) return null
  const descriptor = classMap[rawType]
  if (!descriptor || typeof descriptor.resourceClass?.fromJSON !== 'function') return null
  let resource: HydratedMemberResource | null = null
  try {
    resource = descriptor.resourceClass.fromJSON(row)
  } catch {
    return null
  }
  if (resource === null || typeof resource !== 'object') return null
  if (resourceString(resource.id) !== member.resourceId) return null
  const instType = normalizeResourceType(BaseResources.extractPrimitiveValue(resource.resourceType))
  if (instType !== canonicalType) return null
  return resource
}

export function useHomeContextGroup(options: { getSource: () => HomeContextGroupSource }) {
  const status = ref<HomeContextGroupStatus>('idle')
  const members = ref<readonly HomeGroupMemberEntry[]>([])
  const errorCode = ref<HomeContextGroupErrorCode | null>(null)
  /** 当前成员序号（1-based；当前资源并非成员时为 null）。 */
  const currentIndex = ref<number | null>(null)
  const groupName = ref('')

  /** 现有生产资源类映射（createResourceClassByTypeMap 复用真实 PRODUCTION_RESOURCE_CLASS_MAP）。 */
  const classMap = createResourceClassByTypeMap()

  let generation = 0
  let disposed = false

  function dispose(): void {
    if (disposed) return
    disposed = true
    generation += 1
  }
  if (getCurrentScope()) onScopeDispose(dispose)

  function commit(gen: number): boolean {
    return gen === generation && !disposed
  }

  function setIdle(gen: number): void {
    if (!commit(gen)) return
    status.value = 'idle'
    members.value = []
    errorCode.value = null
    currentIndex.value = null
    groupName.value = ''
  }

  function commitEmpty(gen: number): void {
    if (!commit(gen)) return
    status.value = 'empty'
    members.value = []
    errorCode.value = null
    currentIndex.value = null
    groupName.value = ''
  }

  function commitError(gen: number, code: HomeContextGroupErrorCode): void {
    if (!commit(gen)) return
    status.value = 'error'
    members.value = []
    errorCode.value = code
    currentIndex.value = null
    groupName.value = ''
  }

  /**
   * 用真实组数据构造成员展示条目。
   * - 顺序 = group.members 数组顺序（真实返回顺序，不重排）。
   * - 水合成功（sqliteGetPageData(group.pageId) 行 id 命中 + resourceType 一致）→ clickable=true。
   * - 水合失败 / 类型不一致 / 身份不在数据层白名单 → clickable=false + 稳定回退（类型占位图标）。
   * - 当前成员 = 与 source.reference 的 resourceType+resourceId 精确匹配的成员。
   */
  async function buildMembers(group: MediaGroupData, ref: ResourceReference, gen: number): Promise<void> {
    let index = new Map<string, Record<string, unknown>>()
    const api = window.electronAPI
    if (api && typeof api.sqliteGetPageData === 'function') {
      try {
        const r = await api.sqliteGetPageData(group.pageId)
        if (!commit(gen)) return
        if (r.ok === true && Array.isArray(r.data)) {
          for (const row of r.data) {
            if (row === null || typeof row !== 'object') continue
            const id = readString((row as Record<string, unknown>).id)
            if (id) index.set(id, row as Record<string, unknown>)
          }
        }
      } catch {
        // 水合失败：全部成员 clickable=false（稳定回退），不伪造
        index = new Map()
      }
    }

    if (!commit(gen)) return

    const memberEntries: HomeGroupMemberEntry[] = []
    let cur: number | null = null
    for (let i = 0; i < group.members.length; i++) {
      const member = group.members[i]
      const canonicalType = normalizeResourceType(member.resourceType)
      if (!canonicalType || !isGroupMemberIdentity(canonicalType)) {
        // 非法成员身份（数据层白名单之外）：fail-closed，不可点击
        const meta = memberChipMeta(canonicalType || 'other')
        memberEntries.push({
          key: member.id,
          groupId: group.id,
          memberId: member.id,
          resourceId: member.resourceId,
          canonicalType: canonicalType || 'other',
          pageId: group.pageId,
          name: '',
          cover: '',
          format: '',
          typeLabelKey: meta.labelKey,
          iconKey: meta.iconKey,
          role: member.role,
          clickable: false,
          isCurrent: false,
          selection: null,
        })
        continue
      }
      const isCurrent =
        canonicalType === ref.resourceType && member.resourceId === ref.resourceId
      const row = index.get(member.resourceId)
      const meta = memberChipMeta(canonicalType)
      const name = row ? readString(row.name) : ''
      const cover = row ? deriveMemberCover(row, canonicalType) : ''
      const format = row ? deriveMemberFormat(row) : ''

      // 真实水合：只对“行存在 + 行规范类型与成员一致 + fromJSON 成功 + 实例 ID/规范类型一致”
      // 的成员给出选择载荷；否则 selection=null 且 clickable=false（稳定回退，不发选择事件）。
      let selection: HomeGroupMemberSelection | null = null
      if (row !== undefined) {
        const hydratedResource = hydrateMemberInstance(row, member, canonicalType, classMap)
        if (hydratedResource) {
          const reference = createResourceReference(member.resourceId, canonicalType, group.pageId)
          if (reference) {
            selection = {
              reference,
              resource: hydratedResource,
              resourceId: member.resourceId,
              canonicalType,
              pageId: group.pageId,
              key: member.id,
              name,
              cover,
              format,
            }
          }
        }
      }

      if (isCurrent) cur = memberEntries.length
      memberEntries.push({
        key: member.id,
        groupId: group.id,
        memberId: member.id,
        resourceId: member.resourceId,
        canonicalType,
        pageId: group.pageId,
        name,
        cover,
        format,
        typeLabelKey: meta.labelKey,
        iconKey: meta.iconKey,
        role: member.role,
        clickable: selection !== null,
        isCurrent,
        selection,
      })
    }

    if (!commit(gen)) return
    members.value = Object.freeze(memberEntries)
    currentIndex.value = cur === null ? null : cur + 1
    groupName.value = typeof group.displayName === 'string' ? group.displayName : ''
    status.value = 'ready'
    errorCode.value = null
  }

  async function load(): Promise<void> {
    const gen = ++generation
    const source = options.getSource()
    const ref = source.reference
    if (ref === null) {
      setIdle(gen)
      return
    }

    status.value = 'loading'
    errorCode.value = null

    const api = window.electronAPI
    if (!api || typeof api.mediaGroupGetByResource !== 'function') {
      commitError(gen, 'GROUP_API_UNAVAILABLE')
      return
    }

    let group: MediaGroupData | null = null
    try {
      const r = await api.mediaGroupGetByResource({ resourceType: ref.resourceType, resourceId: ref.resourceId })
      if (!commit(gen)) return
      if (r.ok !== true) {
        commitError(gen, 'GROUP_QUERY_FAILED')
        return
      }
      group = r.data
    } catch {
      if (!commit(gen)) return
      commitError(gen, 'GROUP_QUERY_FAILED')
      return
    }

    if (!commit(gen)) return
    if (group === null || group === undefined) {
      commitEmpty(gen)
      return
    }
    if (!Array.isArray(group.members)) {
      commitError(gen, 'GROUP_HYDRATION_UNAVAILABLE')
      return
    }
    await buildMembers(group, ref, gen)
  }

  watch(
    () => groupIdentityKey(options.getSource()),
    () => {
      void load()
    },
    { immediate: true },
  )

  return {
    status,
    members,
    errorCode,
    currentIndex,
    groupName,
    load,
    retry: load,
    dispose,
  }
}
