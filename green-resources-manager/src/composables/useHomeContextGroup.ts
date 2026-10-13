/**
 * useHomeContextGroup — 首页右栏“资源包成员”只读组合（第23阶段 23A-12）。
 *
 * 数据契约（全部为实测入口，禁止凭空假设 / 新增虚假 interface）：
 * - 资源引用模式的权威入口：electronAPI.mediaGroupGetByResource({ resourceType, resourceId })，
 *   输入为当前选中资源的规范 resourceType + resourceId（来自 ResourceReference）。
 * - 可选直接组模式只接受通过相同私有解析器校验的组数据，再调用公开成员读取；null 明确表示 idle。
 * - 当前资源不属于任何组（返回 data=null）→ 状态 empty（分区不渲染）；不构造假资源包。
 * - 属于资源组时：
 *   - 显示“当前成员序号 / 总成员数”；
 *   - 每个有效组版本只读取一次 mediaGroupReadMembers；ready 成员名称/格式只来自公开 DTO；
 *   - 只有 ready DTO 与本页真实水合对象身份一致时，才提供真实封面和选择载荷。
 *     missing/invalid 成员不能借用旧页行；跨页成员只展示公开名称/格式，不伪造页身份或资源。
 *   - 当前成员具有明确选中态；成员顺序来自真实组数据（group.members 数组顺序），不按名称重排。
 * - 成员身份白名单（数据层）：video / singleImage / manga / audio / other / games / novel；未纳入的身份仍 fail-closed。
 * - 成员点击：只进入首页统一选择链（组件 emit group-member-select → HomeView commitSelection）。
 *   公开读取先成功且版本/成员身份一致后，才可尝试既有只读入口 sqliteGetPageData(group.pageId)；
 *   该页只用于构造本页真实选择对象，绝不作为跨页成员的 metadata fallback。
 * - 异步身份与生命周期门禁：generation 单调递增；A→B 切换后 A 晚到零写入；A→B→A 旧 A 不覆盖新 A；
 *   卸载后晚到零写入、零通知、零异常；旧请求失败不覆盖新实体成功状态。
 *
 * 类型边界：零类型逃逸、零 any、零 ts-ignore 指令；preload 运行时输入以 unknown 接收并显式守卫。
 */
import { ref, watch, getCurrentScope, onScopeDispose } from 'vue'
import type { ResourceReference } from '../types/resourceReference'
import type { MediaGroupData } from '../types/MediaGroup'
import type { IconKey } from '../utils/iconRegistry'
import { normalizeResourceType } from '../utils/resourceReference'
import { createResourceReference } from '../utils/resourceReference'
import { createResourceClassByTypeMap } from '../utils/resourceTypeRegistry'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { HOME_TYPE_CHIPS } from '../config/homeTypeChips'

/** 资源包成员展示条目（只读；公开 DTO 提供 metadata，clickable 表明已有真实本页选择载荷）。 */
export interface HomeGroupMemberEntry {
  /** 稳定 key（真实 memberId）。 */
  readonly key: string
  readonly groupId: string
  readonly memberId: string
  readonly resourceId: string
  readonly canonicalType: string
  /** 仅真实本页水合并形成 selection 时才提供；metadata-only 成员为空。 */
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

/** Direct group mode watches only the authoritative group identity and version. */
function directGroupIdentityKey(value: unknown): string {
  if (value === null) return ''
  if (!isRecord(value)) return 'invalid-direct-group'
  return String(value.id) + ':' + String(value.version)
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

/** 规范身份 → 类型标签键 + 图标（唯一事实来源 homeTypeChips.ts；防御回退用 other 图标）。 */
function memberChipMeta(canonicalType: string): { labelKey: string; iconKey: IconKey } {
  for (const chip of HOME_TYPE_CHIPS) {
    if (chip.resourceTypes.includes(canonicalType)) {
      return { labelKey: chip.labelKey, iconKey: chip.iconKey }
    }
  }
  return { labelKey: '', iconKey: 'other' }
}

/** 允许尝试本页真实 class 水合的规范身份；未知身份保留 disabled 展示回退。 */
const GROUP_MEMBER_IDENTITIES: ReadonlySet<string> = new Set<string>([
  'video', 'singleImage', 'manga', 'audio', 'other', 'games', 'novel',
])

function isGroupMemberIdentity(value: string): boolean {
  return GROUP_MEMBER_IDENTITIES.has(value)
}

interface ValidatedGroupMember {
  readonly id: string
  readonly groupId: string
  readonly resourceType: string
  readonly canonicalType: string
  readonly resourceId: string
  readonly role: string
  readonly sortOrder: number
}

interface ValidatedGroup {
  readonly id: string
  readonly pageId: string
  readonly displayName: string
  readonly version: number
  readonly members: readonly ValidatedGroupMember[]
}

type ValidatedPublicMember =
  | {
      readonly memberId: string
      readonly resourceType: string
      readonly resourceId: string
      readonly role: string
      readonly sortOrder: number
      readonly status: 'ready'
      readonly name: string
      readonly format: string
    }
  | {
      readonly memberId: string
      readonly resourceType: string
      readonly resourceId: string
      readonly role: string
      readonly sortOrder: number
      readonly status: 'missing' | 'invalid'
      readonly code: string
    }

const GROUP_MEMBER_ROLES: ReadonlySet<string> = new Set([
  'main', 'cover', 'alternateVideo', 'gallery', 'subtitle', 'audioTrack', 'attachment',
])

const PUBLIC_MEMBER_CODES: ReadonlySet<string> = new Set([
  'INVALID_RESOURCE_TYPE',
  'RESOURCE_NOT_FOUND',
  'INVALID_RESOURCE_PAYLOAD',
  'RESOURCE_TYPE_MISMATCH',
  'RESOURCE_ID_MISMATCH',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function parseGroup(value: unknown): ValidatedGroup | null {
  if (!isRecord(value)) return null
  const id = value.id
  const version = value.version
  const pageId = value.pageId
  const displayName = value.displayName
  if (!isNonEmptyString(id) || !isNonNegativeSafeInteger(version) || !Array.isArray(value.members)) {
    return null
  }

  const rawMembers: readonly unknown[] = value.members
  if (rawMembers.length === 0) return null
  const members: ValidatedGroupMember[] = []
  const memberIds = new Set<string>()
  for (const rawMember of rawMembers) {
    if (!isRecord(rawMember)) return null
    const memberId = rawMember.id
    const groupId = rawMember.groupId
    const resourceType = rawMember.resourceType
    const resourceId = rawMember.resourceId
    const role = rawMember.role
    const sortOrder = rawMember.sortOrder
    if (
      !isNonEmptyString(memberId) ||
      !isNonEmptyString(groupId) ||
      groupId !== id ||
      !isNonEmptyString(resourceType) ||
      !isNonEmptyString(resourceId) ||
      typeof role !== 'string' ||
      !GROUP_MEMBER_ROLES.has(role) ||
      !isNonNegativeSafeInteger(sortOrder) ||
      memberIds.has(memberId)
    ) {
      return null
    }
    memberIds.add(memberId)
    members.push({
      id: memberId,
      groupId,
      resourceType,
      canonicalType: normalizeResourceType(resourceType),
      resourceId,
      role,
      sortOrder,
    })
  }

  return {
    id,
    pageId: isNonEmptyString(pageId) ? pageId : '',
    displayName: typeof displayName === 'string' ? displayName : '',
    version,
    members,
  }
}

function resourceTypesMatch(expected: string, actual: string): boolean {
  const expectedCanonical = normalizeResourceType(expected)
  const actualCanonical = normalizeResourceType(actual)
  if (expectedCanonical === '' || actualCanonical === '') {
    return expectedCanonical === '' && actualCanonical === '' && expected === actual
  }
  return expectedCanonical === actualCanonical
}

function parsePublicMembers(
  value: unknown,
  group: ValidatedGroup,
): ReadonlyMap<string, ValidatedPublicMember> | null {
  if (!isRecord(value) || value.ok !== true || !isRecord(value.data)) return null
  const snapshot = value.data
  if (
    snapshot.groupId !== group.id ||
    !isNonNegativeSafeInteger(snapshot.version) ||
    snapshot.version !== group.version ||
    !Array.isArray(snapshot.members)
  ) {
    return null
  }

  const rawMembers: readonly unknown[] = snapshot.members
  if (rawMembers.length !== group.members.length) return null
  const groupMembersById = new Map<string, ValidatedGroupMember>()
  for (const groupMember of group.members) {
    groupMembersById.set(groupMember.id, groupMember)
  }
  const members = new Map<string, ValidatedPublicMember>()

  for (const rawMember of rawMembers) {
    if (!isRecord(rawMember)) return null
    const memberId = rawMember.memberId
    const resourceType = rawMember.resourceType
    const resourceId = rawMember.resourceId
    const role = rawMember.role
    const sortOrder = rawMember.sortOrder
    const status = rawMember.status
    if (
      !isNonEmptyString(memberId) ||
      !isNonEmptyString(resourceType) ||
      !isNonEmptyString(resourceId) ||
      typeof role !== 'string' ||
      !GROUP_MEMBER_ROLES.has(role) ||
      !isNonNegativeSafeInteger(sortOrder) ||
      members.has(memberId)
    ) {
      return null
    }

    const groupMember = groupMembersById.get(memberId)
    if (
      !groupMember ||
      !resourceTypesMatch(groupMember.resourceType, resourceType) ||
      groupMember.resourceId !== resourceId ||
      groupMember.role !== role ||
      groupMember.sortOrder !== sortOrder
    ) {
      return null
    }

    if (status === 'ready') {
      const name = rawMember.name
      const format = rawMember.format
      if (typeof name !== 'string' || typeof format !== 'string') return null
      members.set(memberId, {
        memberId,
        resourceType,
        resourceId,
        role,
        sortOrder,
        status: 'ready',
        name,
        format,
      })
      continue
    }

    const code = rawMember.code
    if (
      (status !== 'missing' && status !== 'invalid') ||
      typeof code !== 'string' ||
      !PUBLIC_MEMBER_CODES.has(code)
    ) {
      return null
    }
    members.set(memberId, {
      memberId,
      resourceType,
      resourceId,
      role,
      sortOrder,
      status,
      code,
    })
  }

  if (members.size !== groupMembersById.size) return null
  return members
}

function indexPageRows(value: unknown): Map<string, Record<string, unknown>> {
  const index = new Map<string, Record<string, unknown>>()
  if (!isRecord(value) || value.ok !== true || !Array.isArray(value.data)) return index

  const rows: readonly unknown[] = value.data
  const ambiguousKeys = new Set<string>()
  for (const rawRow of rows) {
    if (!isRecord(rawRow)) continue
    const id = readString(rawRow.id)
    const canonicalType = normalizeResourceType(readString(rawRow.resourceType))
    if (!id || !canonicalType) continue
    const key = canonicalType + ':' + id
    if (ambiguousKeys.has(key)) continue
    if (index.has(key)) {
      index.delete(key)
      ambiguousKeys.add(key)
      continue
    }
    index.set(key, rawRow)
  }
  return index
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
  member: { readonly resourceId: string },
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

export function useHomeContextGroup(options: {
  getSource: () => HomeContextGroupSource
  getDirectGroup?: () => MediaGroupData | null
}) {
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
   * 已校验公开 DTO 是成员名称/格式的唯一来源；本页数据只为 ready 成员提供真实选择载荷。
   * - 顺序、角色与当前序号沿用 group.members；public snapshot 按 memberId 对应。
   * - missing/invalid 和未知类型均不可选，不能从本页旧行恢复展示字段。
   * - 本页缺行或水合失败只影响封面/选择，不清掉已验证的公开 metadata。
   */
  async function buildMembers(
    group: ValidatedGroup,
    publicMembers: ReadonlyMap<string, ValidatedPublicMember>,
    ref: ResourceReference | null,
    gen: number,
  ): Promise<void> {
    let index = new Map<string, Record<string, unknown>>()
    const api = window.electronAPI
    if (group.pageId && api && typeof api.sqliteGetPageData === 'function') {
      try {
        const result: unknown = await api.sqliteGetPageData(group.pageId)
        if (!commit(gen)) return
        index = indexPageRows(result)
      } catch {
        if (!commit(gen)) return
        // 本页水合失败不否定已验证的公开名称/格式。
        index = new Map()
      }
    }

    if (!commit(gen)) return

    const memberEntries: HomeGroupMemberEntry[] = []
    let cur: number | null = null
    for (const member of group.members) {
      const publicMember = publicMembers.get(member.id)
      if (!publicMember) {
        commitError(gen, 'GROUP_HYDRATION_UNAVAILABLE')
        return
      }

      const canonicalType = member.canonicalType || 'other'
      const isKnownIdentity = isGroupMemberIdentity(member.canonicalType)
      const isCurrent =
        ref !== null &&
        member.canonicalType !== '' &&
        member.canonicalType === ref.resourceType &&
        member.resourceId === ref.resourceId
      const meta = memberChipMeta(canonicalType)
      const isReady = publicMember.status === 'ready'
      const name = isReady ? publicMember.name : ''
      const format = isReady ? publicMember.format : ''
      let cover = ''
      let selection: HomeGroupMemberSelection | null = null

      if (isReady && isKnownIdentity && group.pageId) {
        const row = index.get(member.canonicalType + ':' + member.resourceId)
        if (row !== undefined) {
          const hydratedResource = hydrateMemberInstance(row, member, member.canonicalType, classMap)
          if (hydratedResource) {
            const reference = createResourceReference(member.resourceId, member.canonicalType, group.pageId)
            if (reference) {
              cover = deriveMemberCover(row, member.canonicalType)
              selection = {
                reference,
                resource: hydratedResource,
                resourceId: member.resourceId,
                canonicalType: member.canonicalType,
                pageId: group.pageId,
                key: member.id,
                name,
                cover,
                format,
              }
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
        pageId: selection ? group.pageId : '',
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
    groupName.value = group.displayName
    status.value = 'ready'
    errorCode.value = null
  }

  async function load(): Promise<void> {
    if (disposed) return
    const gen = ++generation
    const directMode = options.getDirectGroup !== undefined
    const directGroup: unknown = directMode ? options.getDirectGroup?.() : null
    let ref: ResourceReference | null = null
    if (directMode && directGroup === null) {
      setIdle(gen)
      return
    }
    if (!directMode) {
      ref = options.getSource().reference
      if (ref === null) {
        setIdle(gen)
        return
      }
    }

    status.value = 'loading'
    errorCode.value = null

    const api = window.electronAPI

    let group: ValidatedGroup
    if (directMode) {
      const parsedGroup = parseGroup(directGroup)
      if (!parsedGroup) {
        commitError(gen, 'GROUP_HYDRATION_UNAVAILABLE')
        return
      }
      group = parsedGroup
    } else {
      const sourceReference = ref
      if (sourceReference === null) {
        setIdle(gen)
        return
      }
      if (!api || typeof api.mediaGroupGetByResource !== 'function') {
        commitError(gen, 'GROUP_API_UNAVAILABLE')
        return
      }

      let queryResult: unknown
      try {
        queryResult = await api.mediaGroupGetByResource({
          resourceType: sourceReference.resourceType,
          resourceId: sourceReference.resourceId,
        })
      } catch {
        if (!commit(gen)) return
        commitError(gen, 'GROUP_QUERY_FAILED')
        return
      }

      if (!commit(gen)) return
      if (!isRecord(queryResult) || queryResult.ok !== true) {
        commitError(gen, 'GROUP_QUERY_FAILED')
        return
      }
      const rawGroup = queryResult.data
      if (rawGroup === null || rawGroup === undefined) {
        commitEmpty(gen)
        return
      }
      const parsedGroup = parseGroup(rawGroup)
      if (!parsedGroup) {
        commitError(gen, 'GROUP_HYDRATION_UNAVAILABLE')
        return
      }
      group = parsedGroup
    }

    if (!api || typeof api.mediaGroupReadMembers !== 'function') {
      commitError(gen, 'GROUP_HYDRATION_UNAVAILABLE')
      return
    }
    let publicRead: unknown
    try {
      publicRead = await api.mediaGroupReadMembers({ groupId: group.id, expectedVersion: group.version })
    } catch {
      if (!commit(gen)) return
      commitError(gen, 'GROUP_HYDRATION_UNAVAILABLE')
      return
    }
    if (!commit(gen)) return
    const publicMembers = parsePublicMembers(publicRead, group)
    if (!publicMembers) {
      commitError(gen, 'GROUP_HYDRATION_UNAVAILABLE')
      return
    }
    await buildMembers(group, publicMembers, ref, gen)
  }

  watch(
    () => options.getDirectGroup === undefined
      ? groupIdentityKey(options.getSource())
      : directGroupIdentityKey(options.getDirectGroup()),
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
