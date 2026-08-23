<template>
  <!--
    第23阶段 23A-11 基础详情 + 23A-12 所在文件夹/资源包成员（薄组装组件）

    契约：
    - 本组件只呈现“首页当前选中普通资源”的只读基础详情；不复用既有模态详情面板根组件
      （全屏模态 + 写库回调 + 硬编码文案），也不复制资源页的详情动作处理器。
    - 输入 detail 由 HomeView 从当前选中的真实 resource 数据经权威 ResourceReference 归一化而来；
      本组件严格按真实字段渲染，缺失字段显示稳定占位或不渲染，绝不猜造评分/Tag/封面/平台。
    - 只读详情：不提供评分、评论、Tag、元数据编辑入口；不写数据库；不记录活动；
      不启动/不播放/不终止/不打开真实文件/不删除记录；不保存探测解析路径；不调用截图等危险动作。
    - 收藏切换只经既有 favoriteService.toggleFavorite（幂等 + commit-after-success + 广播）；
      本组件不复制收藏状态系统。
    - Tag 点击经既有 Tag 搜索路由契约（父级 buildTagSearchLocation）；本组件只上抛已净化的 tag。
    - “更多”只是安全入口外壳：上抛 more 事件，父级不接任何危险 handler。
    - 布局遵循 D 文本基准 §24：关闭留白 → 大封面(3:2) → 标题/类型·平台 → 评分 → Tag →
      所在文件夹 → 资源包成员。本阶段不出现相似推荐。
  -->
  <div class="home-resource-context" data-testid="home-resource-context">
    <div class="home-resource-context__cover">
      <img
        v-if="coverSrc"
        :src="coverSrc"
        :alt="detail.name"
        class="home-resource-context__cover-img"
        @error="markCoverBroken"
      />
      <AppIcon
        v-else
        :name="detail.iconKey"
        decorative
        size="48"
        class="home-resource-context__cover-fallback"
      />
    </div>

    <div class="home-resource-context__title-row">
      <h3 class="home-resource-context__title" :title="detail.name">{{ detail.name }}</h3>
      <div class="home-resource-context__actions">
        <button
          v-if="detail.favoritable && detail.resource"
          type="button"
          class="home-resource-context__action home-resource-context__favorite"
          :class="{ 'home-resource-context__favorite--on': favState }"
          :disabled="pending"
          :aria-busy="pending ? 'true' : 'false'"
          :aria-pressed="favState ? 'true' : 'false'"
          :aria-label="favoriteLabel"
          :title="favoriteLabel"
          data-testid="home-context-favorite"
          @click="handleFavorite"
        >
          <AppIcon :name="favoriteIcon" :decorative="pending" size="18" class="home-resource-context__action-icon" />
        </button>
        <button
          type="button"
          class="home-resource-context__action home-resource-context__more"
          :aria-label="$t('home.contextMore')"
          :title="$t('home.contextMore')"
          data-testid="home-context-more"
          @click="$emit('more')"
        >
          <AppIcon name="chevron-down" decorative size="18" class="home-resource-context__action-icon" />
        </button>
      </div>
    </div>

    <p class="home-resource-context__meta">{{ metaLabel }}</p>

    <!-- 第23阶段 23A-14：当前选中资源可用性/缺盘状态（统一徽标；纯展示，不写回解析路径） -->
    <div
      class="home-resource-context__availability"
      :aria-label="$t('home.contextAvailability')"
      data-testid="home-context-availability"
    >
      <HomeAvailabilityBadge
        :status="currentAvailabilityStatus"
        :probing="currentAvailabilityProbing"
        :drive-hint="currentDriveHint"
      />
      <button
        v-if="availabilityCanRedetect"
        type="button"
        class="home-resource-context__availability-redetect"
        data-testid="home-context-availability-redetect"
        @click="handleAvailabilityRedetect"
      >{{ $t('home.availabilityRedetect') }}</button>
    </div>

    <div class="home-resource-context__rating" :aria-label="$t('home.contextRating')">
      <span class="home-resource-context__rating-label">{{ $t('home.contextRating') }}</span>
      <span v-if="displayRating !== null" class="home-resource-context__rating-value">
        <AppIcon name="star-filled" decorative size="16" class="home-resource-context__star" />
        <span class="home-resource-context__rating-number">{{ displayRating }}</span>
      </span>
      <span v-else class="home-resource-context__rating-empty">{{ $t('home.contextNoRating') }}</span>
    </div>

    <div
      v-if="displayTags.length > 0"
      class="home-resource-context__tags"
      :aria-label="$t('home.contextTags')"
    >
      <AppChip
        v-for="tag in displayTags"
        :key="tag"
        as="button"
        class="home-resource-context__tag"
        :aria-label="tagAriaLabel(tag)"
        @click="handleTagClick(tag)"
      >
        {{ tag }}
      </AppChip>
    </div>

    <!-- 第23阶段 23A-12：所在文件夹（只读路径条；来自真实 folderGet + folderAncestors） -->
    <div
      v-if="folderVisible"
      class="home-resource-context__section home-resource-context__folder"
      data-testid="home-context-folder"
    >
      <h4 class="home-resource-context__section-title">{{ $t('home.contextFolder') }}</h4>
      <p v-if="folderStatus === 'loading'" class="home-resource-context__section-note">{{ $t('home.contextFolderLoading') }}</p>
      <div v-else-if="folderStatus === 'error'" class="home-resource-context__section-error" role="alert">
        <span class="home-resource-context__section-error-text">{{ $t('home.contextFolderLoadFailed') }}</span>
        <button
          type="button"
          class="home-resource-context__section-retry"
          data-testid="home-context-folder-retry"
          @click="folderRetry"
        >{{ $t('home.retry') }}</button>
      </div>
      <nav
        v-else
        class="home-resource-context__folder-path"
        :aria-label="$t('home.contextFolder')"
        data-testid="home-context-folder-path"
      >
        <template v-for="(crumb, idx) in displayFolderPath" :key="crumb.id">
          <span v-if="idx > 0" class="home-resource-context__folder-sep" aria-hidden="true">›</span>
          <button
            type="button"
            class="home-resource-context__folder-crumb"
            :class="{ 'home-resource-context__folder-crumb--current': idx === displayFolderPath.length - 1 }"
            :title="crumb.name"
            :aria-label="folderCrumbAria(crumb)"
            @click="$emit('folder-open', crumb)"
          >{{ crumb.name }}</button>
        </template>
      </nav>
    </div>

    <!-- 第23阶段 23A-12：资源包成员（只读概览；来自真实 mediaGroupGetByResource + 水合） -->
    <div
      v-if="groupVisible"
      class="home-resource-context__section home-resource-context__group"
      data-testid="home-context-group"
    >
      <div class="home-resource-context__section-header">
        <h4 class="home-resource-context__section-title">{{ $t('home.contextGroup') }}</h4>
        <span
          v-if="groupStatus === 'ready' && groupCountLabel"
          class="home-resource-context__group-count"
          data-testid="home-context-group-count"
        >{{ groupCountLabel }}</span>
      </div>
      <p v-if="groupStatus === 'loading'" class="home-resource-context__section-note">{{ $t('home.contextGroupLoading') }}</p>
      <div v-else-if="groupStatus === 'error'" class="home-resource-context__section-error" role="alert">
        <span class="home-resource-context__section-error-text">{{ $t('home.contextGroupLoadFailed') }}</span>
        <button
          type="button"
          class="home-resource-context__section-retry"
          data-testid="home-context-group-retry"
          @click="groupRetry"
        >{{ $t('home.retry') }}</button>
      </div>
      <div
        v-else-if="groupStatus === 'ready' && groupMembers.length > 0"
        class="home-resource-context__group-members"
        role="list"
        data-testid="home-context-group-members"
      >
        <button
          v-for="m in groupMembers"
          :key="m.key"
          type="button"
          class="home-resource-context__group-member"
          :class="{
            'home-resource-context__group-member--current': m.isCurrent,
            'home-resource-context__group-member--disabled': !m.clickable,
          }"
          :disabled="!m.clickable"
          :title="groupMemberTitle(m)"
          :aria-label="groupMemberAria(m)"
          data-testid="home-context-group-member"
          @click="handleGroupMemberSelect(m)"
        >
          <span class="home-resource-context__group-member-thumb">
            <img
              v-if="m.cover && !brokenGroupCovers.has(m.key)"
              :src="m.cover"
              :alt="m.name"
              class="home-resource-context__group-member-img"
              @error="markGroupCoverBroken(m.key)"
            />
            <AppIcon v-else :name="m.iconKey" decorative size="20" class="home-resource-context__group-member-fallback" />
          </span>
          <span class="home-resource-context__group-member-label">{{ groupMemberLabel(m) }}</span>
        </button>
      </div>
    </div>

    <!-- 第23阶段 23A-13：相似推荐（右栏内最弱层级；最多 3 项；只读，不启动/不播放/不解析路径；不写库） -->
    <div
      class="home-resource-context__section home-resource-context__recommendation"
      data-testid="home-context-recommendation"
    >
      <div class="home-resource-context__section-header">
        <h4 class="home-resource-context__section-title">{{ $t('home.contextRecommendation') }}</h4>
      </div>

      <!-- 推荐功能被设置禁用 -->
      <p
        v-if="recommendations.state.disabled"
        class="home-resource-context__section-note"
        data-testid="home-context-recommendation-disabled"
      >{{ $t('home.contextRecommendationDisabled') }}</p>

      <!-- 加载中（首次请求未返回） -->
      <p
        v-else-if="recommendations.state.loading && recommendations.state.hits.length === 0"
        class="home-resource-context__section-note"
        data-testid="home-context-recommendation-loading"
      >{{ $t('home.contextRecommendationLoading') }}</p>

      <!-- 一般错误 / DATABASE_BUSY：脱敏文案（error 已是四语言脱敏）+ 真实重试 -->
      <div
        v-else-if="recommendations.state.errorCode"
        class="home-resource-context__section-error"
        role="alert"
        data-testid="home-context-recommendation-error"
      >
        <span class="home-resource-context__section-error-text">{{ recommendations.state.error }}</span>
        <button
          type="button"
          class="home-resource-context__section-retry"
          data-testid="home-context-recommendation-retry"
          @click="recommendationRetry"
        >{{ $t('home.retry') }}</button>
      </div>

      <!-- 有结果（最多 3 项；小方封面 + 名称 + 类型·平台 + 评分/收藏 + 可用性） -->
      <div
        v-else-if="recommendationDisplayHits.length > 0"
        class="home-resource-context__recommendation-list"
        role="list"
        data-testid="home-context-recommendation-list"
      >
        <button
          v-for="hit in recommendationDisplayHits"
          :key="hit.entityKey"
          type="button"
          class="home-resource-context__recommendation-item"
          :class="{ 'home-resource-context__recommendation-item--unavailable': !isRecommendationAvailable(hit) }"
          :aria-disabled="!isRecommendationAvailable(hit) ? 'true' : 'false'"
          :title="recommendationItemTitle(hit)"
          :aria-label="recommendationItemAria(hit)"
          data-testid="home-context-recommendation-item"
          @click="handleRecommendationItemClick(hit)"
        >
          <span class="home-resource-context__recommendation-thumb">
            <img
              v-if="recommendationCover(hit) && !brokenRecommendationCovers.has(hit.entityKey)"
              :src="recommendationCover(hit)"
              :alt="recommendationName(hit)"
              class="home-resource-context__recommendation-img"
              @error="markRecommendationCoverBroken(hit.entityKey)"
            />
            <AppIcon
              v-else
              :name="recommendationIconKey(hit)"
              decorative
              size="20"
              class="home-resource-context__recommendation-fallback"
            />
            <HomeAvailabilityBadge
              v-if="!isRecommendationAvailable(hit)"
              :status="recommendationBadgeStatus(hit)"
              compact
              class="home-resource-context__recommendation-offline"
            />
          </span>
          <span class="home-resource-context__recommendation-info">
            <span class="home-resource-context__recommendation-name">{{ recommendationName(hit) }}</span>
            <span class="home-resource-context__recommendation-meta">{{ recommendationMeta(hit) }}</span>
            <span
              v-if="recommendationRating(hit) !== null"
              class="home-resource-context__recommendation-rating"
            >
              <AppIcon name="star-filled" decorative size="12" />
              <span class="home-resource-context__recommendation-rating-value">{{ recommendationRating(hit) }}</span>
            </span>
            <span
              v-if="recommendationFavorited(hit) && recommendationFavorited(hit) === true"
              class="home-resource-context__recommendation-favorite"
            >
              <AppIcon name="star-filled" decorative size="12" />
            </span>
          </span>
        </button>
      </div>

      <!-- 空结果 -->
      <p
        v-else
        class="home-resource-context__section-note"
        data-testid="home-context-recommendation-empty"
      >{{ $t('home.contextRecommendationEmpty') }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * HomeResourceContextContent — 首页右栏只读基础资源详情薄组装组件（第23阶段 23A-11）。
 *
 * 类型边界：仅依赖真实类型（ResourceReference / IconKey / 归一化 detail 接口），
 * 不使用宽泛类型断言或显式类型抑制指令，不依赖宽泛索引签名逃逸。
 */
import { ref, computed, reactive, watch, onBeforeUnmount, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '../common/AppIcon.vue'
import AppChip from '../common/AppChip.vue'
import type { ResourceReference } from '../../types/resourceReference'
import type { IconKey } from '../../utils/iconRegistry'
import { normalizeResourceType } from '../../utils/resourceReference'
import { isResourceFavorited } from '../../utils/favoriteStatus'
import { toggleFavorite, onFavoriteChanged } from '../../services/favoriteService'
import type { FavoriteChangedPayload } from '../../services/favoriteService'
import { useHomeContextFolder } from '../../composables/useHomeContextFolder'
import type { HomeContextFolderCrumb, HomeContextFolderSource } from '../../composables/useHomeContextFolder'
import { useHomeContextGroup } from '../../composables/useHomeContextGroup'
import type { HomeGroupMemberEntry, HomeGroupMemberSelection, HomeContextGroupSource } from '../../composables/useHomeContextGroup'
import { useRecommendations } from '../../composables/useRecommendations'
import type { RecommendationContext, RecommendationHit } from '../../types/recommendation'
import { BaseResources } from '../../configs/resources/base/ResourcesDataBase'
import { HOME_TYPE_CHIPS } from '../../config/homeTypeChips'
import HomeAvailabilityBadge from './HomeAvailabilityBadge.vue'
import type { HomeAvailabilityStatus } from './HomeAvailabilityBadge.vue'
import type { StorageBinding, ResolveResult } from '../../types/storageBinding'
import { resolveResourceAvailability } from '../../services/ResourceAvailabilityService'

/** 真实资源可收藏展示面（与 favoriteService / favoriteStatus 最小字段面一致；不做类型逃逸）。 */
export interface ContextResourceLike {
  readonly id?: unknown
  readonly resourceType?: unknown
  readonly isFavorite?: unknown
}

/**
 * 首页右栏当前选中资源的可用性探测输入（诚实来源：只携带真实字段）。
 *
 * 契约：
 * - known：已有权威可用性。仅当选中项是推荐命中（RecommendationHit.availability）时非空；
 *   此时直接显示该字段，0 次 resolveResourceAvailability。
 * - resourcePath / storageBinding：来自真实选中资源、真实 resourcePayload 或现有资源类实例；
 *   绝不根据名称/位置猜路径、根据 pageId 猜硬盘、创建虚假 StorageBinding。
 * - isWebsite：按规范身份（reference.resourceType === 'website'）诚实派生，供服务契约使用。
 * - 绝不包含探测解析路径（探测结果只用于显示，不写回模型/资源对象/数据库）。
 */
export interface HomeAvailabilityProbeInput {
  /** 已有权威可用性（RecommendationHit.availability 映射；null=无）。 */
  readonly known: HomeAvailabilityStatus | null
  /** canonical/original resourcePath（真实字段；无 → null）。 */
  readonly resourcePath: string | null
  /** 真实 StorageBinding（无 → null）。 */
  readonly storageBinding: StorageBinding | null
  /** 是否网站（按规范身份判断）。 */
  readonly isWebsite: boolean
}

/** 首页右栏基础资源详情归一化输入（由 HomeView 从真实选中资源组装；只读）。 */
export interface HomeResourceContextDetail {
  /** 规范 ResourceReference（权威身份）。 */
  readonly reference: ResourceReference
  /** 真实资源名称。 */
  readonly name: string
  /** 真实封面（可能为空 → 组件用类型占位；禁止伪造图片）。 */
  readonly cover: string
  /** 类型显示 i18n 键（经 homeTypeChips 唯一映射事实来源派生）。 */
  readonly typeLabelKey: string
  /** 类型占位图标（受信注册表键）。 */
  readonly iconKey: IconKey
  /** 真实格式（从 resourcePath 扩展名派生；可能为空）。 */
  readonly format: string
  /** 真实评分（有限正数为有评分；0/缺失/非法为 null）。 */
  readonly rating: number | null
  /** 真实 Tag 列表（可能为空；空白 Tag 已在此处净化）。 */
  readonly tags: readonly string[]
  /** 是否可收藏（叶子类型）。 */
  readonly favoritable: boolean
  /** 真实收藏资源对象（仅供 favoriteService 切换；不可收藏/未携带时为 null）。 */
  readonly resource: ContextResourceLike | null
  /** 真实资源对象 parentFolderId（null/空白/非法 → 不请求文件夹；仅部分入口携带真实对象）。 */
  readonly parentFolderId?: string | null
  /** 当前选中资源可用性探测输入（诚实来源；见 HomeAvailabilityProbeInput）。可选：历史/测试夹具可省略，组件按无输入处理。 */
  readonly availability?: HomeAvailabilityProbeInput
}

const props = defineProps<{
  detail: HomeResourceContextDetail
}>()

const emit = defineEmits<{
  tag: [tag: string]
  more: []
  'group-member-select': [selection: HomeGroupMemberSelection]
  'folder-open': [crumb: HomeContextFolderCrumb]
  'recommendation-select': [hit: RecommendationHit]
}>()

const { t } = useI18n()

// ==========================================================================
// 第23阶段 23A-12：所在文件夹 + 资源包成员（只读组合；均带独立代次/卸载门禁）
// ==========================================================================

/** 所在文件夹只读组合：权威输入为当前实体规范身份 + 真实 parentFolderId。 */
const folderSource = (): HomeContextFolderSource => ({
  reference: props.detail.reference,
  parentFolderId: props.detail.parentFolderId ?? null,
})
const folderCtx = useHomeContextFolder({ getSource: folderSource })

/** 资源包成员只读组合：权威输入为当前实体规范身份（resourceType + resourceId）。 */
const groupSource = (): HomeContextGroupSource => ({
  reference: props.detail.reference,
})
const groupCtx = useHomeContextGroup({ getSource: groupSource })

/** 成员封面加载失败专态：切换为类型占位图标（按真实 memberId 记录；reactive Set）。 */
const brokenGroupCovers = reactive(new Set<string>())
function markGroupCoverBroken(key: string): void {
  brokenGroupCovers.add(key)
}
function clearBrokenGroupCovers(): void {
  brokenGroupCovers.clear()
}

/** 所在文件夹分区是否渲染（idle=无合法 parentFolderId → 不渲染；loading/ready/error 渲染）。 */
const folderVisible = computed<boolean>(() =>
  folderCtx.status.value === 'loading' ||
  folderCtx.status.value === 'ready' ||
  folderCtx.status.value === 'error',
)
const folderStatus = computed(() => folderCtx.status.value)
const folderPath = computed(() => folderCtx.path.value)

/** 长路径截断显示（root→leaf）：至多显示最近的 FOLDER_PATH_MAX 个层级；每个层级保留可访问 title。 */
const FOLDER_PATH_MAX = 5
const displayFolderPath = computed<readonly HomeContextFolderCrumb[]>(() => {
  const p = folderPath.value
  if (p.length <= FOLDER_PATH_MAX) return p
  return Object.freeze(p.slice(p.length - FOLDER_PATH_MAX))
})

function folderCrumbAria(crumb: HomeContextFolderCrumb): string {
  return t('home.contextFolderOpen') + ' · ' + crumb.name
}

/** 重试必须真实重新发起请求（新代次），不能只切换 UI。 */
function folderRetry(): void {
  void folderCtx.retry()
}

/** 资源包成员分区是否渲染（empty/idle=当前资源不属于任何组或不可查询 → 不渲染）。 */
const groupVisible = computed<boolean>(() =>
  groupCtx.status.value === 'loading' ||
  groupCtx.status.value === 'ready' ||
  groupCtx.status.value === 'error',
)
const groupStatus = computed(() => groupCtx.status.value)
const groupMembers = computed(() => groupCtx.members.value)
const groupCurrentIndex = computed(() => groupCtx.currentIndex.value)

/** “当前成员序号 / 总成员数”（当前成员非本组时以 “- / N” 稳定展示）。 */
const groupCountLabel = computed<string>(() => {
  const total = groupMembers.value.length
  if (total === 0) return ''
  const current = groupCurrentIndex.value
  return t('home.contextGroupCount', { current: current === null ? '-' : current, total })
})

function groupMemberTitle(m: HomeGroupMemberEntry): string {
  return m.name || m.canonicalType
}

function groupMemberAria(m: HomeGroupMemberEntry): string {
  const name = m.name || m.canonicalType
  const prefix = m.isCurrent ? t('home.contextGroupCurrent') : t('home.contextGroupMemberClick')
  const suffix = m.clickable ? '' : ' · ' + t('home.contextGroupMemberUnavailable')
  return prefix + ' · ' + name + suffix
}

function groupMemberLabel(m: HomeGroupMemberEntry): string {
  if (m.name) return m.name
  return m.typeLabelKey ? t(m.typeLabelKey) : m.canonicalType
}

/** 重试必须真实重新发起请求（新代次），不能只切换 UI。 */
function groupRetry(): void {
  void groupCtx.retry()
}

/**
 * 资源包成员点击：只对 clickable 且携带真实选择载荷的成员上抛 group-member-select。
 * 载荷为真实水合资源选择 payload（reference + 真实实例 + 展示字段），
 * HomeView 不再根据展示 DTO 猜测资源字段。不可点击成员按钮已 disabled，不会触发。
 */
function handleGroupMemberSelect(m: HomeGroupMemberEntry): void {
  if (!m.clickable || !m.selection) return
  emit('group-member-select', m.selection)
}

// ==========================================================================
// 第23阶段 23A-13：相似推荐（只读，右栏内最弱层级）。
//   独立 useRecommendations 实例（与首页主区 { kind: 'home' } 实例完全隔离，
//   loading/error/hits/retry/operationId 均互不污染）。context = 当前普通资源
//   规范身份 { kind:'resource', resourceType, resourceId, pageId }；组件仅在资源
//   选中时挂载，故此处恒为资源身份。不存在 kind:'detail' 或未经契约支持的字段。
// ==========================================================================

/** 右栏推荐 context（computed：选中实体变化 → useRecommendations 自动刷新 + 新 operationId 作废旧结果）。 */
const recommendationContext = computed<RecommendationContext | null>(() => {
  const ref = props.detail.reference
  return { kind: 'resource', resourceType: ref.resourceType, resourceId: ref.resourceId, pageId: ref.pageId }
})

/** 独立右栏推荐实例（limit=3）。useRecommendations 内部 operationId 守卫：A→B / null / 卸载后旧结果零写入。 */
const recommendations = useRecommendations({
  context: recommendationContext,
  limit: 3,
})

/** 挂载（资源被选中）后发起首轮请求：useRecommendations 的 context watch 非 immediate，需显式 refresh；
  同时启动当前选中资源的可用性探测（watch 非 immediate，首轮需显式触发）。 */
onMounted(() => {
  recommendations.refresh()
  startProbeForCurrentIdentity()
})

/** 展示上限：最多 3 项（层级低于当前详情；列数由外层样式控制）。 */
const RECOMMENDATION_DISPLAY_LIMIT = 3
const recommendationDisplayHits = computed<readonly RecommendationHit[]>(() =>
  recommendations.state.hits.slice(0, RECOMMENDATION_DISPLAY_LIMIT),
)

/** 推荐封面加载失败专态（按 entityKey 记录；切换实体时清除，避免旧实体错误状态泄漏）。 */
const brokenRecommendationCovers = reactive(new Set<string>())
function markRecommendationCoverBroken(key: string): void {
  brokenRecommendationCovers.add(key)
}
function clearBrokenRecommendationCovers(): void {
  brokenRecommendationCovers.clear()
}

/** 从推荐命中 resourcePayload 读取真实字段（Record 结构读取，不越权；缺失 → ''）。 */
function recommendationPayload(hit: RecommendationHit): Record<string, unknown> {
  const p = hit.resourcePayload
  return p !== undefined && p !== null ? p : {}
}

function recommendationField(hit: RecommendationHit, key: string): unknown {
  return BaseResources.extractPrimitiveValue(recommendationPayload(hit)[key])
}

function recommendationName(hit: RecommendationHit): string {
  return hit.name || hit.groupId || ''
}

function recommendationCover(hit: RecommendationHit): string {
  const payload = recommendationPayload(hit)
  for (const key of ['coverPath', 'cover', 'thumbnail'] as const) {
    const raw = BaseResources.extractPrimitiveValue(payload[key])
    if (typeof raw === 'string' && raw) return raw
  }
  return ''
}

/** 从真实 resourcePath 派生格式（双分隔符 + 转义点号口径；无扩展名 → ''）。 */
function recommendationFormat(hit: RecommendationHit): string {
  const raw = recommendationField(hit, 'resourcePath')
  if (typeof raw !== 'string' || !raw) return ''
  const last = raw.split(/[\\/]/).pop() ?? ''
  const m = /\.([A-Za-z0-9]+)$/.exec(last)
  return m ? m[1].toUpperCase() : ''
}

/** 规范身份 → 类型标签键 + 图标（唯一事实来源 homeTypeChips.ts；防御回退 other）。 */
function recommendationChipMeta(canonicalType: string): { labelKey: string; iconKey: IconKey } {
  for (const chip of HOME_TYPE_CHIPS) {
    if (chip.resourceTypes.includes(canonicalType)) return { labelKey: chip.labelKey, iconKey: chip.iconKey }
  }
  return { labelKey: '', iconKey: 'other' }
}

function recommendationCanonicalType(hit: RecommendationHit): string {
  return normalizeResourceType(hit.resourceType || hit.pageId || '')
}

function recommendationIconKey(hit: RecommendationHit): IconKey {
  if (hit.kind === 'folder' || hit.kind === 'mediaGroup') return 'folder'
  return recommendationChipMeta(recommendationCanonicalType(hit)).iconKey
}

/** 类型/平台展示行：类型 · 格式（两者均可缺失，缺失自然降级）。 */
function recommendationTypeLabel(hit: RecommendationHit): string {
  if (hit.kind === 'folder') return t('search.kinds.folder')
  if (hit.kind === 'mediaGroup') return t('search.kinds.mediaGroup')
  const meta = recommendationChipMeta(recommendationCanonicalType(hit))
  if (meta.labelKey) return t(meta.labelKey)
  return recommendationCanonicalType(hit) || t('search.kinds.resource')
}

function recommendationMeta(hit: RecommendationHit): string {
  const type = recommendationTypeLabel(hit)
  const format = recommendationFormat(hit)
  return format ? type + ' · ' + format : type
}

/** 评分：真实 resourcePayload.rating 为有限正数才显示；否则 null（不伪造）。 */
function recommendationRating(hit: RecommendationHit): number | null {
  if (hit.kind !== 'resource') return null
  const raw = recommendationField(hit, 'rating')
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null
}

/** 收藏状态：真实 resourcePayload.isFavorite 为 boolean 才返回；非布尔/非资源 → null（不伪造）。 */
function recommendationFavorited(hit: RecommendationHit): boolean | null {
  if (hit.kind !== 'resource') return null
  const raw = recommendationField(hit, 'isFavorite')
  return typeof raw === 'boolean' ? raw : null
}

/** availability 语义（RecommendationHit 四态 → 统一显示状态；available 表示可直接打开）。 */
function isRecommendationAvailable(hit: RecommendationHit): boolean {
  return hit.availability === 'available'
}

/** 推荐命中 availability → 统一徽标显示状态（直接消费引擎结果；不扩展成虚假 StorageBinding 结果）。 */
function recommendationBadgeStatus(hit: RecommendationHit): HomeAvailabilityStatus {
  if (hit.availability === 'available') return 'available'
  if (hit.availability === 'drive-offline') return 'drive-offline'
  if (hit.availability === 'missing') return 'missing'
  return 'unknown'
}

/** 推荐命中 availability 的统一显示文案（使用统一徽标键；缺失/畸形一律「状态未知」）。 */
function recommendationAvailabilityLabel(hit: RecommendationHit): string {
  const status = recommendationBadgeStatus(hit)
  if (status === 'available') return t('home.availabilityAvailable')
  if (status === 'drive-offline') return t('home.availabilityDriveOffline')
  if (status === 'missing') return t('home.availabilityMissing')
  return t('home.availabilityUnknown')
}

function recommendationItemTitle(hit: RecommendationHit): string {
  const name = recommendationName(hit)
  if (isRecommendationAvailable(hit)) return name
  return name + ' · ' + recommendationAvailabilityLabel(hit)
}

function recommendationItemAria(hit: RecommendationHit): string {
  return t('home.contextRecommendation') + '：' + recommendationItemTitle(hit)
}

/** 推荐点击：任何命中都上抛 recommend-select（进入首页已有统一选链；身份校验/选链边界由 HomeView 的 recommendationHitReference 保证）。 */
function handleRecommendationItemClick(hit: RecommendationHit): void {
  emit('recommendation-select', hit)
}

/** 重试必须真实重新发起当前上下文请求（新 operationId）；context 已改变则 operationId 门禁作废旧结果。 */
function recommendationRetry(): void {
  recommendations.refresh()
}

// ==========================================================================
// 第23阶段 23A-14：当前选中资源可用性/缺盘探测（只读，不写回解析路径）。
//   只对当前选中资源探测（每个身份最多一个在途探测；切换身份后才开始新探测）；
//   优先复用 resolveResourceAvailability；推荐命中已携带权威 availability → 直接显示，0 次探测。
//   所有异步结果按「当前资源身份代次 + 探测请求代次 + 存活标记」门禁隔离，避免 A→B、A→B→A、卸载污染。
// ==========================================================================

/** 九态 StorageResolutionStatus → 五类显示状态（成功态；运行时应答可含 WEBSITE_SKIP 等非枚举值）。 */
function mapAvailableStatus(status: string): HomeAvailabilityStatus {
  switch (status) {
    case 'AVAILABLE': return 'available'
    case 'DRIVE_NOT_CONNECTED': return 'drive-offline'
    case 'RESOURCE_NOT_FOUND': return 'missing'
    case 'BINDING_UNRELIABLE': return 'binding-required'
    case 'WEBSITE_SKIP': return 'available'
    default: return 'unknown' // UNSUPPORTED / INVALID_ARGUMENT / STORAGE_ENUMERATION_FAILED / 畸形返回
  }
}

/** 从真实 StorageBinding 提取只读硬盘提示（volumeLabelHint 优先；其次 originalDriveLetter；无 → null）。 */
function driveHintOf(binding: StorageBinding): string | null {
  const label = binding.volumeLabelHint
  if (typeof label === 'string' && label.trim() !== '') return label.trim()
  const letter = binding.originalDriveLetter
  if (typeof letter === 'string' && letter.trim() !== '') return letter.trim()
  return null
}

/** resolve-resource-path 结果 → 统一显示状态 + 只读硬盘提示（成功态只读；失败态不带 binding）。 */
function mapResolveResult(result: ResolveResult): { status: HomeAvailabilityStatus; driveHint: string | null } {
  if (result.success === true) {
    // 运行时应答可能包含类型之外的 WEBSITE_SKIP；此处把它视为网站无需本地检查（可读为可用）。
    const status: string = result.status
    const mapped = mapAvailableStatus(status)
    let driveHint: string | null = null
    if ((mapped === 'drive-offline' || mapped === 'binding-required') && 'binding' in result && result.binding) {
      driveHint = driveHintOf(result.binding)
    }
    return { status: mapped, driveHint }
  }
  const code = result.error.code
  let mapped: HomeAvailabilityStatus
  if (code === 'BINDING_REQUIRED' || code === 'BINDING_UNRELIABLE' || code === 'INVALID_BINDING') {
    mapped = 'binding-required'
  } else if (code === 'DRIVE_NOT_CONNECTED') {
    mapped = 'drive-offline'
  } else if (code === 'RESOURCE_NOT_FOUND') {
    mapped = 'missing'
  } else {
    mapped = 'unknown' // UNSUPPORTED / INVALID_ARGUMENT / STORAGE_ENUMERATION_FAILED / 抛错 / 畸形
  }
  return { status: mapped, driveHint: null }
}

/**
 * 探测输入是否具备真实可探测依据。
 *
 * 规则（与既有服务契约一致）：
 * - known 非 null（推荐命中已携带权威 availability）→ 直接显示已知状态，0 次探测。
 * - known 为 null 且满足以下任一真实输入 → 允许探测当前选中资源：
 *     - storageBinding 非 null；
 *     - resourcePath 是真实非空白字符串（裸路径，binding 为 null 也走旧资源兼容分支）；
 *     - isWebsite === true。
 * - 三者都没有 → unknown，0 次探测。
 * 裸路径调用传真实 originalPath + null binding，绝不创建虚假 StorageBinding。
 * 列表渲染阶段仍保持 0 次批量探测；推荐项继续直接消费 RecommendationHit.availability。
 */
function hasProbeInput(input: HomeAvailabilityProbeInput): boolean {
  if (input.known !== null) return false
  if (input.storageBinding !== null) return true
  if (typeof input.resourcePath === 'string' && input.resourcePath.trim() !== '') return true
  if (input.isWebsite === true) return true
  return false
}

/** 无可用性输入时的默认值（诚实：无权威 availability，也无真实探测依据 → 状态未知、0 次探测）。 */
const EMPTY_AVAILABILITY: HomeAvailabilityProbeInput = {
  known: null,
  resourcePath: null,
  storageBinding: null,
  isWebsite: false,
}

/** 当前选中资源的可用性探测输入（detail 未携带时回退空输入，避免读写 undefined）。 */
function probeInputOf(): HomeAvailabilityProbeInput {
  return props.detail.availability ?? EMPTY_AVAILABILITY
}

const availabilityState = reactive({
  status: 'unknown' as HomeAvailabilityStatus,
  probing: false,
  driveHint: null as string | null,
})

/** 当前选中身份可用性代次（身份切换递增；作废旧身份在途探测）。 */
let availabilityGeneration = 0
/** 探测请求代次（每次探测递增；作废旧请求结果）。 */
let probeRequestId = 0

const currentAvailabilityStatus = computed<HomeAvailabilityStatus>(() => availabilityState.status)
const currentAvailabilityProbing = computed<boolean>(() => availabilityState.probing)
const currentDriveHint = computed<string | null>(() => availabilityState.driveHint)

/** 无法直接打开（非 available）时可提供只读「重新检测」；推荐命中（known 非空）一律不提供（不额外探测）。 */
const availabilityCanRedetect = computed<boolean>(() => {
  const input = probeInputOf()
  if (input.known !== null) return false
  if (availabilityState.probing) return false
  if (availabilityState.status === 'available') return false
  return hasProbeInput(input)
})

async function runAvailabilityProbe(): Promise<void> {
  const gen = availabilityGeneration
  const input = probeInputOf()
  if (input.known !== null) {
    availabilityState.status = input.known
    availabilityState.probing = false
    availabilityState.driveHint = null
    return
  }
  if (!hasProbeInput(input)) {
    availabilityState.status = 'unknown'
    availabilityState.probing = false
    availabilityState.driveHint = null
    return
  }
  availabilityState.probing = true
  const req = ++probeRequestId
  try {
    const result = await resolveResourceAvailability(input.storageBinding, input.resourcePath ?? undefined, input.isWebsite)
    if (!alive || gen !== availabilityGeneration || req !== probeRequestId) return
    const mapped = mapResolveResult(result)
    availabilityState.status = mapped.status
    availabilityState.driveHint = mapped.driveHint
    availabilityState.probing = false
  } catch {
    if (!alive || gen !== availabilityGeneration || req !== probeRequestId) return
    availabilityState.status = 'unknown'
    availabilityState.driveHint = null
    availabilityState.probing = false
  }
}

/** 身份切换/首次挂载时重置并探测当前资源。 */
function startProbeForCurrentIdentity(): void {
  availabilityGeneration += 1
  availabilityState.probing = false
  availabilityState.driveHint = null
  void runAvailabilityProbe()
}

/** 只读「重新检测」：只重新探测当前资源；推荐命中（known 非空）不探测。 */
function handleAvailabilityRedetect(): void {
  if (!alive) return
  if (probeInputOf().known !== null) return
  void runAvailabilityProbe()
}

/** 封面加载失败专态：切换为受信类型占位图标。 */
const coverBroken = ref(false)

function markCoverBroken(): void {
  coverBroken.value = true
}

/** 当前收藏显示状态（只读真实资源值；服务确认后更新，不提前伪造）。 */
const favState = ref(false)
/** 收藏切换在途：禁用按钮 + aria-busy；只在发起请求真正 settle 后结束。 */
const pending = ref(false)
/** 在途请求令牌（防御性门禁）：每次发起本地请求自增，用于隔离本地请求的 settle。 */
let requestToken = 0
/** 当前选中实体身份代次：每次 detail 身份变化（A→B 切换）自增，用于作废旧实体的在途请求与旧广播。 */
let identityGeneration = 0
/** 匹配广播状态修订号：每次把“匹配当前实体身份”的广播写入 favState 后自增，防止旧本地请求 outcome 覆盖较新广播。 */
let broadcastRevision = 0
/** 组件存活标记：卸载后清 false，阻止卸载后晚到广播/请求写状态。 */
let alive = true
/** 广播订阅 disposer（卸载时恰好调用一次）。 */
let disposeFavoriteChanged: (() => void) | null = null

function readCommittedFavorite(): boolean {
  return isResourceFavorited(props.detail.resource)
}

function resyncFavorite(): void {
  favState.value = readCommittedFavorite()
}

/**
 * 广播身份匹配：广播的规范 resourceType + resourceId 必须精确命中当前 detail.reference
 * 的权威身份。使用 normalizeResourceType 规范化广播类型（与全应用同源），
 * resourceId 直接比较；不依赖名称、pageId、数组位置或非权威 key。
 */
function matchesCurrentIdentity(payload: FavoriteChangedPayload): boolean {
  const ref = props.detail.reference
  const canonicalType = normalizeResourceType(payload.resourceType)
  return canonicalType === ref.resourceType && payload.resourceId === ref.resourceId
}

/**
 * 跨窗口收藏广播回调（复用 favoriteService.onFavoriteChanged，不另建第二套服务入口）。
 * 只处理：组件存活、payload 身份匹配当前实体、isFavorite 为严格 boolean。
 * 匹配且合法时写 favState 并递增 broadcastRevision，作为“比本地在途请求更新”的修订标记；
 * 不匹配（同 ID 异类型 / 异 ID / 空白 / 畸形）或 isFavorite 非布尔一律完全忽略：
 * 不写 favState、不递增 broadcastRevision、不改 pending、无通知无异常。
 */
function handleFavoriteChanged(payload: FavoriteChangedPayload): void {
  if (!alive) return
  if (!matchesCurrentIdentity(payload)) return
  if (typeof payload.isFavorite !== 'boolean') return
  broadcastRevision += 1
  favState.value = payload.isFavorite
}

// 建立且仅建立一次广播订阅（复用 favoriteService.onFavoriteChanged；环境不支持返回 no-op disposer）。
disposeFavoriteChanged = onFavoriteChanged(handleFavoriteChanged)

// 卸载：恰好调用一次 disposer，并置 alive=false，阻止卸载后晚到广播/请求写状态。
onBeforeUnmount(() => {
  alive = false
  if (disposeFavoriteChanged) {
    disposeFavoriteChanged()
    disposeFavoriteChanged = null
  }
})

// detail 变化（新选中资源）时：递增实体代次（作废旧身份的在途请求与旧广播）、
// 重置封面失败态、清空在途收藏请求标记，并同步到新实体的已提交收藏状态。
watch(
  () => props.detail,
  () => {
    identityGeneration += 1
    coverBroken.value = false
    clearBrokenGroupCovers()
    clearBrokenRecommendationCovers()
    requestToken += 1
    pending.value = false
    resyncFavorite()
    // 23A-14：身份切换 → 启动新身份可用性探测（作废旧身份在途探测）。
    startProbeForCurrentIdentity()
  },
)

const favoriteIcon = computed<'star-filled' | 'star-outline'>(() =>
  favState.value ? 'star-filled' : 'star-outline',
)

const favoriteLabel = computed<string>(() =>
  favState.value ? t('home.favoriteToggleOn') : t('home.favoriteToggleOff'),
)

/** 封面：已失败或无封面 → 类型占位。 */
const coverSrc = computed<string>(() => {
  if (coverBroken.value) return ''
  return props.detail.cover.trim()
})

/** meta 行：类型 · 平台。平台 = 真实格式（扩展名派生），为空时只显示类型（不伪造平台）。 */
const metaLabel = computed<string>(() => {
  const type = props.detail.typeLabelKey
    ? t(props.detail.typeLabelKey)
    : props.detail.reference.resourceType
  return props.detail.format ? type + ' · ' + props.detail.format : type
})

/** 展示评分：只接受有限正数（0/缺失/NaN/Infinity/负数统一按无评分占位，不伪造数字）。 */
const displayRating = computed<number | null>(() => {
  const raw = props.detail.rating
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null
})

/** 展示 Tag：净化空白、去重；非字符串剔除；无有效 Tag 则不渲染 Tag 行。 */
const displayTags = computed<readonly string[]>(() => {
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of props.detail.tags) {
    const value = typeof item === 'string' ? item.trim() : ''
    if (!value) continue
    if (seen.has(value)) continue
    seen.add(value)
    result.push(value)
  }
  return result
})

function tagAriaLabel(tag: string): string {
  return t('home.contextTagClick', { tag })
}

function handleTagClick(tag: string): void {
  const value = typeof tag === 'string' ? tag.trim() : ''
  if (!value) return
  emit('tag', value)
}

/**
 * 收藏切换：只经 favoriteService（幂等 + commit-after-success + 广播）。
 * 失败保持原已提交状态（toast 由服务统一发出），不伪造成功；pending 只由本请求 settle 结束。
 *
 * 本地请求与广播竞态处理：
 * - 请求开始时捕获当前实体代次（identityGeneration）、请求 token 与广播修订号（broadcastRevision）。
 * - 本地发起的 favorite-set 会先广播再返回；因此 settle 时若 broadcastRevision 已变化
 *   （期间有匹配广播更新了 favState），则以广播为准，不得用旧 outcome 覆盖较新状态。
 * - settle 时若实体代次已变化（A→B 切换）或请求 token 已过期（更晚的请求已发起），
 *   一律不写 favState、不回滚、不结束 pending，避免旧实体/旧请求污染新实体。
 * - 卸载后（alive=false）晚到请求 settle 零状态写入。
 */
async function handleFavorite(): Promise<void> {
  if (!alive || pending.value) return
  const resource = props.detail.resource
  if (!resource) return
  const gen = identityGeneration
  const rev = broadcastRevision
  pending.value = true
  const token = ++requestToken
  try {
    const outcome = await toggleFavorite(resource)
    if (!alive || token !== requestToken || gen !== identityGeneration) return
    if (broadcastRevision === rev) {
      favState.value = outcome.isFavorite
    }
  } catch {
    if (!alive || token !== requestToken || gen !== identityGeneration) return
    if (broadcastRevision === rev) {
      favState.value = isResourceFavorited(props.detail.resource)
    }
  } finally {
    if (alive && token === requestToken && gen === identityGeneration) {
      pending.value = false
    }
  }
}

resyncFavorite()
</script>

<style scoped>
.home-resource-context {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  min-width: 0;
  padding: var(--spacing-lg) var(--spacing-md);
}

/* 右栏主封面：最宽详情图，约 3:2；圆角由容器裁切；失败回退类型占位。 */
.home-resource-context__cover {
  position: relative;
  width: 100%;
  aspect-ratio: 3 / 2;
  border-radius: var(--radius-md);
  overflow: hidden;
  background: var(--bg-card);
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border-color);
}

.home-resource-context__cover-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.home-resource-context__cover-fallback {
  color: var(--text-tertiary);
  flex-shrink: 0;
}

.home-resource-context__title-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--spacing-sm);
  min-width: 0;
}

.home-resource-context__title {
  margin: 0;
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-semibold);
  color: var(--text-primary);
  line-height: var(--line-height-tight);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  flex: 1 1 auto;
}

.home-resource-context__actions {
  display: flex;
  gap: var(--spacing-xs);
  flex: 0 0 auto;
}

.home-resource-context__action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
  background: var(--bg-card);
  color: var(--text-secondary);
  cursor: pointer;
  transition:
    color var(--duration-fast) var(--ease-out),
    border-color var(--duration-fast) var(--ease-out),
    background-color var(--duration-fast) var(--ease-out);
}

.home-resource-context__action:hover {
  color: var(--color-primary);
  border-color: var(--color-primary);
}

.home-resource-context__action:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.home-resource-context__action:disabled {
  opacity: 0.55;
  cursor: default;
}

.home-resource-context__favorite--on {
  color: var(--color-primary);
}

.home-resource-context__action-icon {
  flex-shrink: 0;
}

.home-resource-context__meta {
  margin: 0;
  font-size: var(--font-size-sm);
  line-height: var(--line-height-tight);
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

/* 第23阶段 23A-14：当前资源可用性/缺盘状态行（统一徽标 + 只读重检按钮；稳定高度避免跳动）。 */
.home-resource-context__availability {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
  min-height: 28px;
}

.home-resource-context__availability-redetect {
  flex: 0 0 auto;
  padding: 2px var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  cursor: pointer;
}

.home-resource-context__availability-redetect:hover {
  color: var(--color-primary);
  border-color: var(--color-primary);
}

.home-resource-context__availability-redetect:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.home-resource-context__rating {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
}

.home-resource-context__rating-label {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
  flex: 0 0 auto;
}

.home-resource-context__rating-value {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--color-primary);
}

.home-resource-context__star {
  flex-shrink: 0;
}

.home-resource-context__rating-number {
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  color: var(--text-primary);
}

.home-resource-context__rating-empty {
  font-size: var(--font-size-sm);
  color: var(--text-tertiary);
}

.home-resource-context__tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
  min-width: 0;
}

.home-resource-context__tag {
  max-width: 100%;
}

/* 第23阶段 23A-12：所在文件夹 + 资源包成员 */
.home-resource-context__section {
  min-width: 0;
}

.home-resource-context__section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-sm);
  min-width: 0;
}

.home-resource-context__section-title {
  margin: 0;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  color: var(--text-secondary);
  letter-spacing: 0.02em;
  flex: 0 0 auto;
}

.home-resource-context__section-note {
  margin: 0;
  font-size: var(--font-size-sm);
  color: var(--text-tertiary);
}

.home-resource-context__section-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-sm);
  min-width: 0;
}

.home-resource-context__section-error-text {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
  min-width: 0;
  overflow-wrap: anywhere;
}

.home-resource-context__section-retry {
  flex: 0 0 auto;
  padding: 2px var(--spacing-sm);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  cursor: pointer;
}

.home-resource-context__section-retry:hover {
  color: var(--color-primary);
  border-color: var(--color-primary);
}

.home-resource-context__section-retry:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

/* 紧凑路径条：不撑破右栏；每个层级单行省略 + title 保留全名 */
.home-resource-context__folder-path {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  overflow: hidden;
  flex-wrap: nowrap;
}

.home-resource-context__folder-sep {
  color: var(--text-tertiary);
  flex: 0 0 auto;
  font-size: var(--font-size-sm);
}

.home-resource-context__folder-crumb {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  max-width: 110px;
  padding: 2px var(--spacing-xs);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-primary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-tight);
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.home-resource-context__folder-crumb:hover {
  background: var(--color-primary-soft);
}

.home-resource-context__folder-crumb:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 1px;
}

.home-resource-context__folder-crumb--current {
  color: var(--text-primary);
  font-weight: var(--font-weight-semibold);
  cursor: default;
}

.home-resource-context__group-count {
  flex: 0 0 auto;
  font-size: var(--font-size-sm);
  color: var(--text-tertiary);
  white-space: nowrap;
}

.home-resource-context__group-members {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-sm);
  min-width: 0;
}

.home-resource-context__group-member {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  width: 64px;
  padding: var(--spacing-xs);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
  color: var(--text-secondary);
  cursor: pointer;
  min-width: 0;
}

.home-resource-context__group-member:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.home-resource-context__group-member:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.home-resource-context__group-member--current {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 1px var(--color-primary);
}

.home-resource-context__group-member--disabled {
  opacity: 0.55;
  cursor: default;
  color: var(--text-tertiary);
}

.home-resource-context__group-member-thumb {
  width: 48px;
  height: 48px;
  border-radius: var(--radius-sm);
  overflow: hidden;
  background: var(--bg-card);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.home-resource-context__group-member-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.home-resource-context__group-member-fallback {
  color: var(--text-tertiary);
  flex-shrink: 0;
}

.home-resource-context__group-member-label {
  font-size: var(--font-size-xs);
  color: inherit;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 第23阶段 23A-13：相似推荐（右栏内最弱层级；小方封面 + 名称 + 类型·平台；列数由外层控制） */
.home-resource-context__recommendation {
  border-top: 1px solid var(--border-color);
  padding-top: var(--spacing-md);
}

.home-resource-context__recommendation-list {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  min-width: 0;
}

.home-resource-context__recommendation-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
  padding: var(--spacing-xs);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
  color: var(--text-secondary);
  cursor: pointer;
  text-align: left;
}

.home-resource-context__recommendation-item:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.home-resource-context__recommendation-item:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.home-resource-context__recommendation-item--unavailable {
  opacity: 0.6;
  color: var(--text-tertiary);
}

.home-resource-context__recommendation-item:disabled {
  cursor: default;
}

.home-resource-context__recommendation-item:disabled:hover {
  border-color: var(--border-color);
  color: var(--text-tertiary);
}

.home-resource-context__recommendation-thumb {
  position: relative;
  width: 40px;
  height: 40px;
  border-radius: var(--radius-sm);
  overflow: hidden;
  background: var(--bg-card);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.home-resource-context__recommendation-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.home-resource-context__recommendation-fallback {
  color: var(--text-tertiary);
  flex-shrink: 0;
}

.home-resource-context__recommendation-offline {
  position: absolute;
  inset: auto 2px 2px auto;
  max-width: calc(100% - 4px);
  padding: 0 4px;
  border-radius: 4px;
  background: var(--status-warning-soft, rgba(245, 158, 11, 0.16));
  color: var(--text-secondary);
  line-height: 1.4;
}

/* 推荐缩略图内的紧凑徽标：小号 pill，不撑破缩略图。 */
.home-resource-context__recommendation-offline .home-availability-badge--compact {
  padding: 1px 4px;
  background: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: 4px;
}

.home-resource-context__recommendation-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1 1 auto;
}

.home-resource-context__recommendation-name {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.home-resource-context__recommendation-meta {
  font-size: var(--font-size-xs);
  color: var(--text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.home-resource-context__recommendation-rating,
.home-resource-context__recommendation-favorite {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  color: var(--color-primary);
  font-size: var(--font-size-xs);
}

.home-resource-context__recommendation-rating-value {
  font-weight: var(--font-weight-semibold);
}

@media (prefers-reduced-motion: reduce) {
  .home-resource-context__action {
    transition: none;
  }
}
</style>
