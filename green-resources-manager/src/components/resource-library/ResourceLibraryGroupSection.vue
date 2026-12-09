<!--
  第23阶段｜资源组主视图投影与成员选择接入（Round 23D 阶段三·第三个内部步骤）

  契约（本组件是“资源页 groups 模式”表现层投影，不是状态所有者）：
  - 只经 props 读取、经 events / slots 回传，绝不调用媒体组 composable、不注册 IPC
    listener、不复制媒体组业务状态（groups 数组 / 分页 / 对话框 / version / mutation 噪声）。
  - 每个媒体组复用既有 ResourcePackageCardShell（横向可折叠行），绝不复制其模板或另建卡片壳。
  - 展开/收起是局部纯表现状态（expanded ref），不复制 group 数据 / version / 对话框 / mutation。
  - 成员与未分组资源在“当前页真实资源集合（resources prop）”上做规范身份水合：
    - 水合成功（id 命中 + 规范 resourceType 一致）→ 点击上抛真实资源实例（member-select /
      ungrouped-select），最后由 GRV 统一详情选择链（showDetailAndRecordActivity）消费。
    - 水合失败 / 找不到真实资源 / 非法身份 → 诚实占位，不可点击，绝不伪造 BaseResources。
  - 相同规范身份（resourceType::resourceId）不重复渲染。
  - select-group 只回传真实 MediaGroupData（GRV 设置同一 selectedGroup 并打开 MediaGroupDetailPanel）。
  - group-contextmenu 保留真实 MouseEvent + MediaGroupData（GRV 既有 handleGroupContextMenu）。
  - contextmenu 不额外触发 select-group。
  - 原生键盘 Enter/Space 展开由 ResourcePackageCardShell 自身完成（本组件只传入 expanded 状态）。
  - 不使用 Emoji；图标一律经 AppIcon。
  - 空态诚实：groups 与 ungrouped 都为空且非 loading / 非 error 时显示空态。
-->
<template>
  <div class="resource-library-group-section" data-testid="resource-library-group-section">
    <!-- groups 加载中（且尚无任何组/未分组内容） -->
    <div v-if="showLoading" class="rlg-state rlg-state--loading" data-testid="rlg-loading" role="status">
      <AppIcon name="spinner" decorative size="20" class="rlg-state__spinner" />
      <span class="rlg-state__text">{{ t('common.mediaGroups.scanning') }}</span>
    </div>

    <!-- groups 加载失败（诚实错误，不吞掉） -->
    <div v-else-if="showError" class="rlg-state rlg-state--error" data-testid="rlg-error" role="alert">
      <AppIcon name="warning" decorative size="18" />
      <span class="rlg-state__text">{{ loadError }}</span>
    </div>

    <!-- groups 与 ungrouped 都为空：诚实空态 -->
    <div v-else-if="showEmpty" class="rlg-state rlg-state--empty" data-testid="rlg-empty">
      <AppIcon name="clipboard" decorative size="28" />
      <span class="rlg-state__text">{{ t('common.mediaGroups.noCandidates') }}</span>
    </div>

    <!-- 内容：媒体组列表 + 未分组资源区域 -->
    <template v-else>
      <div class="rlg-groups" role="list" data-testid="rlg-groups">
        <div
          v-for="group in groups"
          :key="group.id"
          class="rlg-group"
          role="listitem"
          data-testid="rlg-group"
          @contextmenu.prevent="onGroupContextmenu($event, group)"
        >
          <ResourcePackageCardShell
            :title="groupTitle(group)"
            :aria-label="groupAriaLabel(group)"
            :expanded="isExpanded(group.id)"
            @toggle="onGroupToggle(group.id, $event)"
          >
            <template #cover>
              <MediaCardCover
                v-if="groupCover(group)"
                :default-cover="disguiseMode || (!groupCover(group)?.source && !groupCover(group)?.resourcePath)"
                :cover-key="groupCover(group)?.key || group.id"
                :source="disguiseMode ? '' : (groupCover(group)?.source || '')"
                :alt="groupCover(group)?.name || groupTitle(group)"
                :resource-path="disguiseMode ? '' : (groupCover(group)?.resourcePath || '')"
                :resource-type="groupCover(group)?.resourceType || ''"
                :storage-binding="disguiseMode ? null : (groupCover(group)?.storageBinding || null)"
                :manual-cover="!disguiseMode && Boolean(groupCover(group)?.source)"
                :auto-preview-enabled="!disguiseMode && Boolean(groupCover(group)?.resourcePath)"
                :fallback-enabled="false"
                :cover-icon="groupCover(group)?.iconKey || memberIconForGroup(group)"
                class="rlg-group__cover-image"
              >
                <template #default="{ coverKey, coverImageAttributes, handleCoverError }">
                  <img
                    v-if="!disguiseMode && groupCover(group)?.source"
                    :key="coverKey"
                    v-bind="coverImageAttributes"
                    class="rlg-group__cover-img"
                    @error="event => handleCoverError(event, coverKey)"
                  />
                  <AppIcon v-else :name="memberIconForGroup(group)" decorative size="20" class="rlg-group__cover-icon" />
                </template>
              </MediaCardCover>
              <AppIcon v-else :name="memberIconForGroup(group)" decorative size="20" class="rlg-group__cover-icon" />
            </template>
            <template #summary>
              <div class="rlg-group__summary">
                <span class="rlg-group__title" data-testid="rlg-group-title" :title="groupTitle(group)">
                  {{ groupTitle(group) }}
                </span>
                <span class="rlg-group__meta">
                  <span class="rlg-group__member-count" data-testid="rlg-group-member-count">
                    {{ memberCountLabel(group) }}
                  </span>
                  <span
                    v-if="!group.hasMain"
                    class="rlg-group__main-missing"
                    data-testid="rlg-group-main-missing"
                  >
                    <AppIcon name="warning" decorative size="12" />
                    <span class="rlg-group__main-missing-text">{{ t('common.mediaGroups.mainMissing') }}</span>
                  </span>
                </span>
                <span v-if="roleSummaryFor(group).length" class="rlg-group__roles" data-testid="rlg-group-roles">
                  <span v-for="r in roleSummaryFor(group)" :key="r" class="rlg-group__role-tag">{{ r }}</span>
                </span>
              </div>
            </template>
            <template #actions>
              <button
                type="button"
                class="rlg-group__open-detail"
                data-testid="rlg-group-open-detail"
                :title="t('common.mediaGroups.openDetail')"
                :aria-label="t('common.mediaGroups.openDetail')"
                @click.stop="onGroupOpenDetail(group)"
              >
                <AppIcon name="eye" decorative size="16" />
                <span class="rlg-group__open-detail-text">{{ t('common.mediaGroups.openDetail') }}</span>
              </button>
            </template>
            <template #details>
              <div class="rlg-group__members" role="list" data-testid="rlg-group-members">
                <button
                  v-for="member in memberRowsFor(group)"
                  :key="member.key"
                  type="button"
                  class="rlg-group__member"
                  :class="{ 'rlg-group__member--unavailable': !member.clickable }"
                  :disabled="!member.clickable"
                  :title="memberTitle(member)"
                  :aria-label="memberAria(member)"
                  data-testid="rlg-group-member"
                  @click="onMemberSelect(member)"
                >
                  <AppIcon :name="memberIcon(member)" decorative size="16" class="rlg-group__member-icon" />
                  <span class="rlg-group__member-name">{{ memberName(member) }}</span>
                  <span class="rlg-group__member-role">{{ roleLabel(member.role) }}</span>
                </button>
              </div>
            </template>
          </ResourcePackageCardShell>
        </div>
      </div>

      <!-- 未分组资源区域（真实水合项；水合失败诚实占位不可点击） -->
      <div
        v-if="ungroupedRows.length > 0 || ungroupedLoading"
        class="rlg-ungrouped"
        role="region"
        :aria-label="t('common.mediaGroups.modeGroups')"
        data-testid="rlg-ungrouped"
      >
        <p
          v-if="ungroupedTotal > 0"
          class="rlg-ungrouped__count"
          data-testid="rlg-ungrouped-count"
          role="status"
        >{{ t('common.mediaGroups.ungroupedCount', { count: ungroupedTotal }) }}</p>
        <p
          v-if="ungroupedLoading && ungroupedRows.length === 0"
          class="rlg-ungrouped__loading"
          data-testid="rlg-ungrouped-loading"
          role="status"
        >{{ t('common.mediaGroups.scanning') }}</p>
        <div v-else class="rlg-ungrouped__items" role="list">
          <button
            v-for="item in ungroupedRows"
            :key="item.key"
            type="button"
            class="rlg-ungrouped__item"
            :class="{ 'rlg-ungrouped__item--unavailable': !item.clickable }"
            :disabled="!item.clickable"
            :title="memberTitle(item)"
            :aria-label="memberAria(item)"
            data-testid="rlg-ungrouped-item"
            @click="onUngroupedSelect(item)"
          >
            <AppIcon :name="memberIcon(item)" decorative size="16" class="rlg-ungrouped__item-icon" />
            <span class="rlg-ungrouped__item-name">{{ memberName(item) }}</span>
          </button>
          <div v-if="ungroupedHasMore" class="rlg-ungrouped__pagination">
            <button
              type="button"
              class="rlg-load-more"
              data-testid="rlg-load-more"
              :disabled="ungroupedLoading"
              @click="onLoadMore"
            >{{ t('common.mediaGroups.loadMore') }}</button>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '../common/AppIcon.vue'
import ResourcePackageCardShell from '../library-shell/ResourcePackageCardShell.vue'
import MediaCardCover from '../media-card/MediaCardCover.vue'
import type { MediaGroupData } from '../../types/MediaGroup'
import { normalizeMediaResourceIdentity } from '../../utils/mediaResourceIdentity'
import type { IconKey } from '../../utils/iconRegistry'
import { localCoverUrl } from '../../utils/localCoverUrl'
import { isDisguiseModeEnabled } from '../../utils/disguiseMode'

/** 未分组引用结构（与 useMediaGroups.ungrouped 项一致）。 */
interface UngroupedRef {
  resourceType: string
  resourceId: string
}

/** 水合后的组成员展示行（只读；resource 为真实资源实例，未水合为 null）。 */
interface GroupMemberRow {
  readonly key: string
  readonly memberId: string
  readonly groupId: string
  readonly resourceType: string
  readonly resourceId: string
  readonly canonicalType: string
  readonly role: string
  readonly clickable: boolean
  readonly resource: unknown
  readonly name: string
}

/** 水合后的未分组资源展示行（只读；resource 为真实资源实例，未水合为 null）。 */
interface UngroupedRow {
  readonly key: string
  readonly resourceType: string
  readonly resourceId: string
  readonly canonicalType: string
  readonly clickable: boolean
  readonly resource: unknown
  readonly name: string
}

const props = withDefaults(defineProps<{
  /** 当前页媒体组列表（媒体组 composable 唯一真相，非副本）。 */
  groups: MediaGroupData[]
  /** 当前页未分组引用（媒体组 composable 唯一真相）。 */
  ungrouped: readonly UngroupedRef[]
  /** 符合当前页面范围的未分组资源总数。 */
  ungroupedTotal?: number
  /** 当前页真实资源集合（用于规范身份水合成员/未分组；非法项安全跳过）。 */
  resources: readonly unknown[]
  /** 媒体组列表加载中。 */
  loading?: boolean
  /** 媒体组加载错误（诚实展示，不吞掉）。 */
  loadError?: string
  /** 未分组是否还有更多（分页）。 */
  ungroupedHasMore?: boolean
  /** 未分组加载中。 */
  ungroupedLoading?: boolean
  /** 当前资源页的共享伪装模式状态。 */
  disguiseMode?: boolean
}>(), {
  groups: () => [],
  ungrouped: () => [],
  ungroupedTotal: 0,
  resources: () => [],
  loading: false,
  loadError: '',
  ungroupedHasMore: false,
  ungroupedLoading: false,
  disguiseMode: isDisguiseModeEnabled,
})

const emit = defineEmits<{
  /** 选择媒体组 → GRV 设置 selectedGroup 并打开 MediaGroupDetailPanel（载荷为真实 MediaGroupData）。 */
  'select-group': [group: MediaGroupData]
  /** 媒体组右键 → GRV 既有 handleGroupContextMenu（保留真实 MouseEvent + MediaGroupData）。 */
  'group-contextmenu': [event: MouseEvent, group: MediaGroupData]
  /** 组成员选择 → GRV 统一详情选择链（载荷为真实水合资源实例）。 */
  'member-select': [resource: unknown]
  /** 未分组资源选择 → GRV 统一详情选择链（载荷为真实水合资源实例）。 */
  'ungrouped-select': [resource: unknown]
  /** 未分组加载更多 → GRV mg.loadMorePageUngrouped(currentPageId)。 */
  'load-more': []
}>()

const { t } = useI18n()
const disguiseMode = computed(() => props.disguiseMode)

// ==========================================================================
// 运行时只读守卫（零类型断言 / 零逃逸）
// ==========================================================================
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

/** 解包 ResourceField / ref 风格的 { value }，否则原样返回。 */
function rawValue(v: unknown): unknown {
  if (isRecord(v) && 'value' in v) return rawValue(v.value)
  return v
}

function rawString(v: unknown): string {
  const r = rawValue(v)
  return typeof r === 'string' ? r : ''
}

function resourceIdOf(resource: unknown): string {
  return isRecord(resource) ? rawString(resource.id) : ''
}

function resourceTypeOf(resource: unknown): string {
  return isRecord(resource) ? rawString(resource.resourceType) : ''
}

function resourceNameOf(resource: unknown): string {
  return isRecord(resource) ? rawString(resource.name) : ''
}

/** 规范化 resourceType；非法/未知类型返回 ''（fail-closed：绝不回退原始字符串，避免错误水合）。 */
function canonicalOf(rawType: string): string {
  return normalizeMediaResourceIdentity(rawType) ?? ''
}

// ==========================================================================
// 规范身份水合
// ==========================================================================
function findResource(refType: string, refId: string, resources: readonly unknown[]): unknown {
  const targetCanonical = canonicalOf(refType)
  if (targetCanonical === '') return undefined
  for (const r of resources) {
    const rCanonical = canonicalOf(resourceTypeOf(r))
    if (rCanonical === '') continue
    if (resourceIdOf(r) === refId && rCanonical === targetCanonical) return r
  }
  return undefined
}

const EMPTY: readonly GroupMemberRow[] = Object.freeze([])

/** 每个组的成员水合行（保持 group.members 数组顺序；重复规范身份只渲染一次）。 */
const memberRowsByGroup = computed<ReadonlyMap<string, readonly GroupMemberRow[]>>(() => {
  const map = new Map<string, readonly GroupMemberRow[]>()
  for (const group of props.groups) {
    const seen = new Set<string>()
    const rows: GroupMemberRow[] = []
    for (const member of group.members) {
      const canonicalType = canonicalOf(member.resourceType)
      const key = canonicalType + '::' + member.resourceId
      if (seen.has(key)) continue
      seen.add(key)
      const resource = findResource(member.resourceType, member.resourceId, props.resources)
      rows.push({
        key: member.id,
        memberId: member.id,
        groupId: group.id,
        resourceType: member.resourceType,
        resourceId: member.resourceId,
        canonicalType,
        role: member.role,
        clickable: resource !== undefined,
        resource: resource,
        name: resource === undefined ? '' : resourceNameOf(resource),
      })
    }
    map.set(group.id, rows)
  }
  return map
})

function memberRowsFor(group: MediaGroupData): readonly GroupMemberRow[] {
  return memberRowsByGroup.value.get(group.id) ?? EMPTY
}

interface GroupCover {
  readonly key: string
  readonly name: string
  readonly resourceType: string
  readonly resourcePath: string
  readonly storageBinding: Record<string, unknown> | null
  readonly source: string
  readonly iconKey: IconKey
}

const coverByGroup = computed<ReadonlyMap<string, GroupCover>>(() => {
  const result = new Map<string, GroupCover>()
  for (const group of props.groups) {
    const preferred = [...group.members].sort((a, b) => {
      const rank = (role: string) => role === 'cover' ? 0 : role === 'main' ? 1 : role === 'gallery' ? 2 : 3
      return rank(a.role) - rank(b.role) || a.sortOrder - b.sortOrder
    })
    for (const member of preferred) {
      const resource = findResource(member.resourceType, member.resourceId, props.resources)
      if (!resource || !isRecord(resource)) continue
      const resourceType = resourceTypeOf(resource)
      const resourcePath = rawString(resource.resourcePath)
      const candidate = rawString(resource.coverPath)
      const source = candidate && candidate !== resourcePath ? localCoverUrl(candidate) : ''
      const rawBinding = rawValue(resource.storageBinding)
      const storageBinding = isRecord(rawBinding) ? rawBinding : null
      const canonicalType = canonicalOf(resourceType)
      result.set(group.id, {
        key: group.id + ':' + resourceIdOf(resource),
        name: resourceNameOf(resource),
        resourceType,
        resourcePath,
        storageBinding,
        source,
        iconKey: RESOURCE_ICON_MAP[canonicalType] ?? 'other',
      })
      break
    }
  }
  return result
})

function groupCover(group: MediaGroupData): GroupCover | null {
  return coverByGroup.value.get(group.id) ?? null
}

/** 未分组水合行（保持 ungrouped 顺序；重复规范身份只渲染一次）。 */
const ungroupedRows = computed<readonly UngroupedRow[]>(() => {
  const seen = new Set<string>()
  const rows: UngroupedRow[] = []
  for (const u of props.ungrouped) {
    const canonicalType = canonicalOf(u.resourceType)
    const key = canonicalType + '::' + u.resourceId
    if (seen.has(key)) continue
    seen.add(key)
    const resource = findResource(u.resourceType, u.resourceId, props.resources)
    rows.push({
      key,
      resourceType: u.resourceType,
      resourceId: u.resourceId,
      canonicalType,
      clickable: resource !== undefined,
      resource,
      name: resource === undefined ? '' : resourceNameOf(resource),
    })
  }
  return rows
})

// ==========================================================================
// 展示状态（only 纯表现 + props 只读投影；不复制任何业务状态）
// ==========================================================================
const showLoading = computed<boolean>(() =>
  props.loading && props.groups.length === 0 && props.ungrouped.length === 0,
)
const showError = computed<boolean>(() => props.loadError.length > 0)
const showEmpty = computed<boolean>(() =>
  !props.loading &&
  props.loadError.length === 0 &&
  !props.ungroupedLoading &&
  props.groups.length === 0 &&
  props.ungrouped.length === 0,
)

// 展开/收起：局部纯表现状态（仅 group.id → boolean）。
const expanded = ref<Record<string, boolean>>({})

function isExpanded(groupId: string): boolean {
  return expanded.value[groupId] === true
}

function onGroupToggle(groupId: string, value: boolean): void {
  expanded.value = { ...expanded.value, [groupId]: value }
}

// ==========================================================================
// 组标题 / 计数 / 角色摘要 / 图标
// ==========================================================================
function groupTitle(group: MediaGroupData): string {
  const displayName = group.displayName?.trim()
  if (displayName) return displayName
  const main = memberRowsFor(group).find(member => member.role === 'main' && member.clickable && member.name.trim())
  return main?.name.trim() || t('common.mediaGroups.modeGroups')
}

function groupAriaLabel(group: MediaGroupData): string {
  return groupTitle(group) + ' · ' + memberCountLabel(group)
}

function memberCountLabel(group: MediaGroupData): string {
  return t('common.mediaGroups.memberCount', { count: group.members.length })
}

function roleLabel(role: string): string {
  switch (role) {
    case 'main': return t('common.mediaGroups.mainResource')
    case 'cover': return t('common.mediaGroups.cover')
    case 'alternateVideo': return t('common.mediaGroups.alternateVideo')
    case 'gallery': return t('common.mediaGroups.gallery')
    case 'subtitle': return t('common.mediaGroups.subtitle')
    case 'audioTrack': return t('common.mediaGroups.audioTrack')
    case 'attachment': return t('common.mediaGroups.attachment')
    default: return role
  }
}

function roleSummaryFor(group: MediaGroupData): readonly string[] {
  const roles = new Set<string>()
  for (const m of group.members) {
    if (m.role === 'main') roles.add(t('common.mediaGroups.mainResource'))
    else if (m.role === 'cover') roles.add(t('common.mediaGroups.cover'))
    else if (m.role === 'alternateVideo') roles.add(t('common.mediaGroups.alternateVideo'))
    else if (m.role === 'gallery') roles.add(t('common.mediaGroups.gallery'))
    else if (m.role === 'subtitle') roles.add(t('common.mediaGroups.subtitle'))
    else if (m.role === 'audioTrack') roles.add(t('common.mediaGroups.audioTrack'))
    else if (m.role === 'attachment') roles.add(t('common.mediaGroups.attachment'))
  }
  const arr = [...roles]
  if (arr.length <= 4) return arr
  return arr.slice(0, 3).concat('+' + (arr.length - 3))
}

function memberIconForGroup(group: MediaGroupData): IconKey {
  if (!group.hasMain) return 'warning'
  const cover = groupCover(group)
  if (cover) return cover.iconKey
  return 'clipboard'
}

function memberIcon(member: GroupMemberRow | UngroupedRow): IconKey {
  if (!member.clickable) return 'warning'
  const icon = RESOURCE_ICON_MAP[member.canonicalType]
  return icon ?? 'other'
}

const RESOURCE_ICON_MAP: Readonly<Record<string, IconKey>> = Object.freeze({
  video: 'video',
  videoFolder: 'anime',
  games: 'game',
  software: 'software',
  manga: 'manga',
  singleImage: 'single-image',
  novel: 'novel',
  website: 'website',
  audio: 'audio',
  audioFolder: 'audio',
  other: 'other',
})

function memberName(member: GroupMemberRow | UngroupedRow): string {
  if (member.name) return member.name
  return member.resourceId || member.canonicalType
}

function memberTitle(member: GroupMemberRow | UngroupedRow): string {
  if (member.clickable) return memberName(member)
  return memberName(member) + ' · ' + t('home.contextGroupMemberUnavailable')
}

function memberAria(member: GroupMemberRow | UngroupedRow): string {
  const base = memberName(member)
  return member.clickable ? base : base + ' · ' + t('home.contextGroupMemberUnavailable')
}

// ==========================================================================
// 事件上抛（真实载荷，绝不构造假资源实例）
// ==========================================================================
function onGroupOpenDetail(group: MediaGroupData): void {
  emit('select-group', group)
}

function onGroupContextmenu(event: MouseEvent, group: MediaGroupData): void {
  emit('group-contextmenu', event, group)
}

function onMemberSelect(member: GroupMemberRow): void {
  if (!member.clickable) return
  emit('member-select', member.resource)
}

function onUngroupedSelect(item: UngroupedRow): void {
  if (!item.clickable) return
  emit('ungrouped-select', item.resource)
}

function onLoadMore(): void {
  if (props.ungroupedLoading) return
  emit('load-more')
}
</script>

<style scoped lang="scss">
.resource-library-group-section {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 10px 20px;
  min-height: 0;
}

.rlg-state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 200px;
  color: var(--text-secondary, rgba(255, 255, 255, 0.72));
  font-size: var(--font-size-sm, 13px);
}

.rlg-state--error {
  color: var(--danger-500, #e5484d);
}

.rlg-state__spinner {
  animation: rlg-spin 1s linear infinite;
}

@keyframes rlg-spin {
  to { transform: rotate(360deg); }
}

.rlg-groups {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.rlg-group {
  border-radius: 12px;
}

.rlg-group__summary {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.rlg-group__title {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.rlg-group__meta {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-secondary, rgba(255, 255, 255, 0.72));
}

.rlg-group__main-missing {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--danger-500, #e5484d);
}

.rlg-group__roles {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 2px;
}

.rlg-group__role-tag {
  font-size: 10px;
  padding: 1px 8px;
  border-radius: 8px;
  background: rgba(128, 128, 128, 0.15);
  color: var(--text-secondary, rgba(255, 255, 255, 0.72));
}

.rlg-group__open-detail {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-radius: 8px;
  border: 1px solid var(--border-color, rgba(255, 255, 255, 0.12));
  background: transparent;
  color: var(--accent-500, #6e9ef8);
  cursor: pointer;
  font-size: 12px;
}

.rlg-group__members {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
}

.rlg-group__member {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--border-color, rgba(255, 255, 255, 0.12));
  background: transparent;
  color: var(--text-primary, rgba(255, 255, 255, 0.9));
  cursor: pointer;
  font-size: 12px;
  text-align: left;
  width: 100%;
}

.rlg-group__member--unavailable {
  cursor: not-allowed;
  opacity: 0.55;
}

.rlg-group__member-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rlg-group__member-role {
  flex: 0 0 auto;
  color: var(--text-secondary, rgba(255, 255, 255, 0.72));
}

.rlg-ungrouped {
  border-top: 1px solid var(--border-color, rgba(255, 255, 255, 0.12));
  padding-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rlg-ungrouped__loading {
  margin: 0;
  font-size: 12px;
  color: var(--text-secondary, rgba(255, 255, 255, 0.6));
}

.rlg-ungrouped__count {
  margin: 0;
  color: var(--text-secondary, rgba(255, 255, 255, 0.6));
  font-size: 12px;
}

.rlg-ungrouped__items {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 8px;
}

.rlg-ungrouped__item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--border-color, rgba(255, 255, 255, 0.12));
  background: transparent;
  color: var(--text-primary, rgba(255, 255, 255, 0.9));
  cursor: pointer;
  font-size: 12px;
  text-align: left;
  min-width: 0;
}

.rlg-ungrouped__item--unavailable {
  cursor: not-allowed;
  opacity: 0.55;
}

.rlg-ungrouped__item-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rlg-ungrouped__pagination {
  grid-column: 1 / -1;
  margin-top: 4px;
}

.rlg-load-more {
  padding: 4px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-color, rgba(255, 255, 255, 0.12));
  background: transparent;
  color: var(--accent-500, #6e9ef8);
  cursor: pointer;
  font-size: 12px;
}

.rlg-load-more:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* Resource-library package presentation: one clear group row, then a scannable
 * member list. The projection and identity guards above remain unchanged. */
.resource-library-group-section {
  min-width: 0;
  max-width: 100%;
  gap: var(--spacing-lg, 1rem);
  padding: var(--spacing-md, 0.75rem) var(--spacing-xl, 1.25rem);
}

.resource-library-group-section .rlg-groups {
  gap: var(--spacing-md, 0.75rem);
  min-width: 0;
}

.resource-library-group-section .rlg-group {
  min-width: 0;
}

.resource-library-group-section .rlg-group :deep(.resource-package-card) {
  border-color: var(--border-color);
  border-radius: var(--radius-lg, 0.75rem);
  background: var(--surface-reading-background, var(--bg-card));
  backdrop-filter: var(--surface-reading-filter, none);
  -webkit-backdrop-filter: var(--surface-reading-filter, none);
  box-shadow: var(--shadow-xs);
}

.resource-library-group-section .rlg-group :deep(.resource-package-card__row) {
  min-width: 0;
}

.resource-library-group-section .rlg-group :deep(.resource-package-card__toggle) {
  min-width: 0;
  min-height: 4rem;
  padding: var(--spacing-md, 0.75rem);
}

.resource-library-group-section .rlg-group :deep(.resource-package-card__toggle:hover) {
  background: var(--color-primary-soft);
}

.resource-library-group-section .rlg-group :deep(.resource-package-card__details) {
  padding: var(--spacing-md, 0.75rem);
  background: color-mix(in srgb, var(--bg-page) 52%, var(--bg-card));
}

.resource-library-group-section .rlg-group__cover-icon {
  color: var(--color-primary);
}

.resource-library-group-section .rlg-group__cover-image {
  width: 44px;
  height: 44px;
  overflow: hidden;
  border-radius: var(--radius-sm, 0.375rem);
  background: var(--bg-secondary, var(--bg-page));
}

.resource-library-group-section .rlg-group__cover-image :deep(.media-image) {
  width: 100%;
  height: 100%;
}

.resource-library-group-section .rlg-group__cover-img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.resource-library-group-section .rlg-group__summary {
  gap: var(--spacing-xs, 0.35rem);
}

.resource-library-group-section .rlg-group__title {
  display: -webkit-box;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: normal;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
}

.resource-library-group-section .rlg-group__meta {
  flex-wrap: wrap;
  gap: var(--spacing-sm, 0.5rem);
  color: var(--text-secondary);
}

.resource-library-group-section .rlg-group__main-missing {
  color: var(--danger-color);
}

.resource-library-group-section .rlg-group__roles {
  gap: var(--spacing-xs, 0.35rem);
  margin-top: 0;
}

.resource-library-group-section .rlg-group__role-tag {
  padding: 2px var(--spacing-sm, 0.5rem);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm, 0.375rem);
  background: var(--bg-input);
  color: var(--text-secondary);
  font-size: var(--font-size-xs, 0.75rem);
}

.resource-library-group-section .rlg-group__open-detail,
.resource-library-group-section .rlg-load-more {
  min-width: 2.75rem;
  min-height: 2.75rem;
  padding: var(--spacing-sm, 0.5rem) var(--spacing-md, 0.75rem);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md, 0.5rem);
  background: var(--bg-card);
  color: var(--color-primary);
  font: inherit;
}

.resource-library-group-section .rlg-group__open-detail {
  gap: var(--spacing-xs, 0.35rem);
}

.resource-library-group-section .rlg-group__open-detail:hover,
.resource-library-group-section .rlg-load-more:hover:not(:disabled) {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.resource-library-group-section .rlg-group__open-detail:focus-visible,
.resource-library-group-section .rlg-group__member:focus-visible,
.resource-library-group-section .rlg-ungrouped__item:focus-visible,
.resource-library-group-section .rlg-load-more:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.resource-library-group-section .rlg-group__members {
  gap: var(--spacing-sm, 0.5rem);
}

.resource-library-group-section .rlg-group__member,
.resource-library-group-section .rlg-ungrouped__item {
  min-width: 0;
  min-height: 2.75rem;
  padding: var(--spacing-sm, 0.5rem) var(--spacing-md, 0.75rem);
  border-color: var(--border-color);
  border-radius: var(--radius-md, 0.5rem);
  background: var(--bg-card);
  color: var(--text-primary);
  font: inherit;
}

.resource-library-group-section .rlg-group__member:hover:not(:disabled),
.resource-library-group-section .rlg-ungrouped__item:hover:not(:disabled) {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}

.resource-library-group-section .rlg-group__member--unavailable,
.resource-library-group-section .rlg-ungrouped__item--unavailable {
  background: var(--bg-input);
  color: var(--text-tertiary);
}

.resource-library-group-section .rlg-group__member-role {
  color: var(--text-tertiary);
}

.resource-library-group-section .rlg-ungrouped {
  gap: var(--spacing-sm, 0.5rem);
  border-block-start-color: var(--border-color);
  padding-block-start: var(--spacing-md, 0.75rem);
}

.resource-library-group-section .rlg-ungrouped__items {
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), min(100%, 300px)));
  gap: var(--spacing-sm, 0.5rem);
}

@media (max-width: 50rem) {
  .resource-library-group-section {
    padding-inline: var(--spacing-sm, 0.5rem);
  }

  .resource-library-group-section .rlg-group__open-detail-text {
    display: none;
  }
}
</style>
