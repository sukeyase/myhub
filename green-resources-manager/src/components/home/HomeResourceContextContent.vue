<template>
  <!--
    第23阶段 23A-11｜首页右栏基础资源详情（薄组装组件）

    契约：
    - 本组件只呈现“首页当前选中普通资源”的只读基础详情；不复用既有模态详情面板根组件
      （全屏模态 + 写库回调 + 硬编码文案），也不复制资源页的详情动作处理器。
    - 输入 detail 由 HomeView 从当前选中的真实 resource 数据经权威 ResourceReference 归一化而来；
      本组件严格按真实字段渲染，缺失字段显示稳定占位或不渲染，绝不猜造评分/Tag/封面/平台。
    - 只读详情：不提供评分、评论、Tag、元数据编辑入口；不写数据库；不记录活动；
      不启动/不播放/不终止/不打开真实文件/不删除记录；不保存 resolvedPath；不调用截图等危险动作。
    - 收藏切换只经既有 favoriteService.toggleFavorite（幂等 + commit-after-success + 广播）；
      本组件不复制收藏状态系统。
    - Tag 点击经既有 Tag 搜索路由契约（父级 buildTagSearchLocation）；本组件只上抛已净化的 tag。
    - “更多”只是安全入口外壳：上抛 more 事件，父级不接任何危险 handler。
    - 布局遵循 D 文本基准 §24：关闭留白 → 大封面(3:2) → 标题/类型·平台 → 评分 → Tag。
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
  </div>
</template>

<script setup lang="ts">
/**
 * HomeResourceContextContent — 首页右栏只读基础资源详情薄组装组件（第23阶段 23A-11）。
 *
 * 类型边界：仅依赖真实类型（ResourceReference / IconKey / 归一化 detail 接口），
 * 不使用宽泛类型断言或显式类型抑制指令，不依赖宽泛索引签名逃逸。
 */
import { ref, computed, watch, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '../common/AppIcon.vue'
import AppChip from '../common/AppChip.vue'
import type { ResourceReference } from '../../types/resourceReference'
import type { IconKey } from '../../utils/iconRegistry'
import { normalizeResourceType } from '../../utils/resourceReference'
import { isResourceFavorited } from '../../utils/favoriteStatus'
import { toggleFavorite, onFavoriteChanged } from '../../services/favoriteService'
import type { FavoriteChangedPayload } from '../../services/favoriteService'

/** 真实资源可收藏展示面（与 favoriteService / favoriteStatus 最小字段面一致；不做类型逃逸）。 */
export interface ContextResourceLike {
  readonly id?: unknown
  readonly resourceType?: unknown
  readonly isFavorite?: unknown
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
}

const props = defineProps<{
  detail: HomeResourceContextDetail
}>()

const emit = defineEmits<{
  tag: [tag: string]
  more: []
}>()

const { t } = useI18n()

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
    requestToken += 1
    pending.value = false
    resyncFavorite()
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

@media (prefers-reduced-motion: reduce) {
  .home-resource-context__action {
    transition: none;
  }
}
</style>
