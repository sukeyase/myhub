<template>
  <AggregateReadOnlyMediaCard
    v-if="aggregateReadOnly"
    ref="aggregateCardRenderer"
    v-bind="$attrs"
    :card="aggregateCardModel"
    @click="$emit('click', $event)"
    @contextmenu="handleCardContextMenu"
    @tag-click="handleVariantTagClick"
    @cover-error="handleImageError"
    @aspect-ratio-change="handleEditorialCoverRatio"
    @creator-click="$emit('creator-click', $event)"
    @favorite-toggle="$emit('favorite-toggle', $event)"
    @masonry-menu="$emit('masonry-menu', $event)"
  />
  <ResourceLibraryMediaCard
    v-else-if="resourceLibraryPresentation"
    ref="resourceLibraryCardRenderer"
    v-bind="$attrs"
    :card="resourceLibraryCardModel"
    @click="$emit('click', $event)"
    @contextmenu="handleCardContextMenu"
    @action="emitResourceAction"
    @toggle-select="$emit('toggle-select')"
    @tag-click="handleVariantTagClick"
    @group-badge-click="handleGroupBadgeClick"
    @cover-error="handleImageError"
    @aspect-ratio-change="handleEditorialCoverRatio"
    @creator-click="$emit('creator-click', $event)"
    @favorite-toggle="$emit('favorite-toggle', $event)"
    @masonry-menu="$emit('masonry-menu', $event)"
  />
  <fun-card
    ref="cardRoot"
    v-else
    v-bind="$attrs"
    class="media-card"
    data-myhub-media-card
    :class="[ratingBorderClass, { selected: isSelected }]"
    :data-type="type"
    :style="{ '--card-scale': scale / 100 }"
    :bordered="false"
    :shadow="false"
    :clickable="true"
    @click="handleCardClick"
    @contextmenu="handleCardContextMenu"
    @keydown="handleCardKeydown"
    @dragstart.prevent
  >
    <MediaCardCover
      :default-cover="resourceLibraryDefaultCover"
      :cover-key="mediaCoverKey()"
      :source="resolveImage(coverImagePath)"
      :alt="itemName"
      :resource-path="resourcePath"
      :resource-type="resourcePreviewResourceType"
      :resource-id="coverOverrideResourceId"
      :storage-binding="resourcePreviewStorageBinding"
      :preview-revision="resourcePreviewRevision"
      :manual-cover="resourcePreviewManualCover"
      :auto-preview-enabled="!disguiseModeState"
      :fallback-enabled="usesResourceLibraryCoverFallback"
      :fallback-visible="resourceLibraryCoverFallbackVisible"
      :fallback-key="resourceLibraryCoverFallbackKey"
      :fallback-label="resourceCoverFallbackLabel"
      :cover-icon="resolveIconKey(type)"
      @cover-error="handleLegacyCoverError"
    >
      <template #default="{ coverKey, coverImageAttributes, handleCoverError }">
        <img
          :key="coverKey"
          v-bind="coverImageAttributes"
          ref="resourceLibraryCoverImage"
          @error="event => handleCoverError(event, coverKey)"
        />
      </template>
      <template #overlay>
        <!-- 多选框 -->
        <div v-if="isMultiSelectMode" class="multi-select-checkbox">
          <input
            type="checkbox"
            :checked="isSelected"
            @click.stop
          >
        </div>
        <!-- 动态徽章 -->
        <MediaCardBadge v-if="badgeText && scale >= 30">
          {{ badgeText }}
        </MediaCardBadge>
        <!-- 左上角标识容器（文件丢失 + 压缩包） -->
        <div v-if="showFileError || showArchiveIcon" class="top-left-indicators">
          <!-- 文件不存在错误图标 -->
          <div v-if="showFileError" class="file-error-icon" title="本地文件不存在">
            <AppIcon name="warning" decorative size="16" />
          </div>
          <!-- 压缩包标识 -->
          <div v-if="showArchiveIcon" class="archive-icon" title="压缩包文件">
            <AppIcon name="other" decorative size="16" />
          </div>
        </div>
        <!-- 文件夹标识 -->
        <div v-if="type === 'folder'" class="folder-indicator" title="文件夹">
          <AppIcon name="folder" decorative size="16" />
        </div>
        <!-- Phase 16: 媒体组标识 -->
        <button
          v-if="groupBadge"
          type="button"
          class="group-badge"
          :title="groupBadge"
          :aria-label="i18n.global.t('collections.openGroupDetail', { name: groupBadge })"
          @click.stop="handleGroupBadgeClick"
        >
          <AppIcon name="link" decorative size="13" />
          <span class="group-badge__name">{{ groupBadge }}</span>
        </button>
        <!-- 收藏标识 -->
        <div v-if="itemIsFavorite && !isMultiSelectMode" class="favorite-indicator" title="已收藏">
          <AppIcon name="star-filled" decorative size="16" />
        </div>
        <div class="media-overlay" v-if="showActionButton && !isMultiSelectMode">
          <div class="action-button" @click.stop="$emit('action', item)">
            <span class="action-icon"><AppIcon :name="resolveIconKey(actionIcon)" decorative size="18" /></span>
          </div>
        </div>
      </template>
    </MediaCardCover>
    <div class="media-info">
      <h3 class="media-title" v-if="scale >= 30 || (cardDisplayConfig?.showExeIcon && exeIcon && scale >= 20)">
        <img 
          v-if="cardDisplayConfig?.showExeIcon && exeIcon && scale >= 20"
          :src="exeIcon" 
          class="exe-icon"
          alt=""
          loading="lazy"
          draggable="false"
        >
        <span
          v-if="scale >= 30"
          class="media-title-text"
        >{{ cardTitle || displayName }}</span>
      </h3>
      <template v-if="!resourceLibrarySummaryOnly">
        <!-- 配置驱动的通用信息显示 -->
        <!-- 副标题 -->
        <!-- 如果是数组，用标签显示 -->
        <div class="media-tags" v-if="Array.isArray(cardSubtitle) && cardSubtitle.length > 0 && scale >= 50">
          <fun-tag
            v-for="(item, index) in cardSubtitle"
            :key="index"
            :text="item"
          />
        </div>
        <!-- 如果是字符串，正常显示 -->
        <p class="media-subtitle" v-else-if="cardSubtitle && !Array.isArray(cardSubtitle) && scale >= 50">{{ cardSubtitle }}</p>

        <!-- 额外信息 -->
        <!-- 如果是数组，用标签显示 -->
        <div class="media-tags" v-if="Array.isArray(cardExtra) && cardExtra.length > 0 && scale >= 50">
          <fun-tag
            v-for="(item, index) in cardExtra"
            :key="index"
            :text="item"
          />
        </div>
        <!-- 如果是字符串，正常显示 -->
        <p class="media-tertiary" v-else-if="cardExtra && !Array.isArray(cardExtra) && scale >= 50">{{ cardExtra }}</p>

        <!-- 描述（如果 subtitle 和 extra 都不是 description，则显示 description） -->
        <p class="media-description" v-if="cardDescription && scale >= 50">{{ cardDescription }}</p>

        <!-- 标签（Phase 14 裁决 D6：tagsClickable 开启时可点击；stop/prevent 不触发卡片详情） -->
        <div class="media-tags" v-if="displayTags.length > 0 && scale >= 40">
          <template v-for="(tag, tagIndex) in displayTags.slice(0, maxDisplayTags)" :key="tagIndex + '::' + tag">
            <span
              v-if="tagsClickable"
              class="media-tag-clickable"
              role="button"
              tabindex="0"
              :aria-label="tagAriaLabel(originalTagAt(tagIndex))"
              @click.stop.prevent="emitTagClick(tagIndex, $event)"
              @keydown.enter.stop.prevent="emitTagClick(tagIndex, $event)"
              @keydown.space.stop.prevent="emitTagClick(tagIndex, $event)"
            >
              <fun-tag :text="tag" />
            </span>
            <fun-tag v-else :text="tag" />
          </template>
          <span v-if="displayTags.length > maxDisplayTags" class="media-tag-more">+{{ displayTags.length - maxDisplayTags }}</span>
        </div>

        <!-- 特殊项（如演员列表等） -->
        <template v-for="specialItem in cardSpecialItems" :key="specialItem.field">
          <div class="media-actors" v-if="scale >= 50">
            <span class="actors-label">{{ specialItem.label }}</span>
            <span class="actors-list">{{ specialItem.value }}</span>
          </div>
        </template>

        <!-- 进度条（如果有配置） -->
        <div class="media-stats" v-if="cardProgress && scale >= 40">
          <div class="progress-bar">
            <div class="progress-fill" :style="{ width: (cardProgressValue || 0) + '%' }"></div>
          </div>
          <div class="stats-row" v-if="cardProgressText">
            <span class="stat-item">{{ cardProgressText }}</span>
          </div>
        </div>

        <!-- 统计信息（根据配置动态渲染） -->
        <div class="media-stats" v-if="cardStats.length > 0 && scale >= 40">
          <template v-for="(stat, index) in cardStats" :key="index">
            <span
              v-if="stat.rendered || (stat.showRunningStatus && isRunning)"
              class="stat-item"
              :class="{ 'running-status': stat.showRunningStatus && isRunning }"
            >
              <span v-if="stat.label" class="stat-label">{{ stat.label }}</span>
              <span v-if="stat.showRunningStatus && isRunning" class="running-info">
                <span class="running-indicator">
                  <span class="running-icon"><AppIcon name="play" decorative size="12" /></span>
                  <span class="running-text">运行中</span>
                </span>
                <span class="session-time" v-if="sessionDuration > 0">
                  本次: {{ formatPlayTime(sessionDuration) }}
                </span>
              </span>
              <span v-else>{{ stat.rendered }}</span>
            </span>
          </template>
        </div>
      </template>
    </div>
  </fun-card>
</template>

<script>
import { cloneScalarStorageBinding } from './media-card/mediaCardSourceGuards'
import { getEditorialCredit } from './media-card/editorialCredit'
import {
  formatPlayTime,
  projectMediaCard,
  readField,
  resolveCardConfig as getCardDisplayConfig,
  unwrapField as getFieldValue,
  formatDuration,
  isExeIconEligible,
} from '../utils/mediaCardPresentation'
import AppIcon from './common/AppIcon.vue'
import { resolveIconKey } from '../utils/iconRegistry'
import i18n from '../locales'
import { useGameRunningStore } from '../stores/game-running'
import disguiseManager from '../utils/DisguiseManager'
import { isDisguiseModeEnabled } from '../utils/disguiseMode'
import { getGameScreenshotFolderPath } from '../composables/game/useGameScreenshot'
import { localCoverUrl } from '../utils/localCoverUrl'
import coverManager from '../utils/CoverManager.ts'
import { resolveCover } from '../utils/themeRuntime'
import { applyCoverFallback } from '../utils/coverFallback'
import { acquireThemeAssets, getThemePack, getThemePackRef } from '../composables/themeAssets/useThemeAssets'
import MediaCardCover from './media-card/MediaCardCover.vue'
import MediaCardBadge from './media-card/MediaCardBadge.vue'
import ResourceLibraryMediaCard from './media-card/ResourceLibraryMediaCard.vue'
import AggregateReadOnlyMediaCard from './media-card/AggregateReadOnlyMediaCard.vue'
import '../styles/components/media-card.scss'

function isResolvedCoverSource(value) {
  return /^(?:https?:\/\/|data:|file:|archive:\/\/)/.test(value)
}

function getGameSessionResourceRef(item) {
  const rawType = getFieldValue(item?.resourceType) ?? item?.constructor?.name
  const type = String(rawType ?? '').trim().toLowerCase()
  const resourceType = type === 'game' || type === 'games'
    ? 'games'
    : type === 'software' || type === 'soft'
      ? 'software'
      : null
  const rawId = getFieldValue(item?.id)
  if (!resourceType || (typeof rawId !== 'string' && typeof rawId !== 'number')) return null
  const resourceId = String(rawId).trim()
  return resourceId ? { resourceType, resourceId } : null
}

/**
 * 获取游戏的可执行路径（使用 resourcePath）
 */
function getExecutablePath(item) {
  return getFieldValue(item?.resourcePath)
}

const mediaCardItemIdentities = new WeakMap()
let nextMediaCardItemIdentity = 1

function getCanonicalResourceType(item, fallbackType = '') {
  const rawType = getFieldValue(item?.resourceType)
  if (typeof rawType === 'string' && rawType.trim()) return rawType.trim().toLowerCase()

  const constructorName = item?.constructor?.name
  if (typeof constructorName === 'string' && constructorName.trim() && constructorName !== 'Object') {
    return constructorName.trim().toLowerCase()
  }
  return String(fallbackType || '').trim().toLowerCase()
}

function getMediaCardItemRevision(item) {
  if (!item || typeof item !== 'object') return String(item ?? '')
  let identity = mediaCardItemIdentities.get(item)
  if (!identity) {
    identity = nextMediaCardItemIdentity++
    mediaCardItemIdentities.set(item, identity)
  }
  const revisionFields = getMediaCardItemRevisionFields(item)
  return JSON.stringify([identity, revisionFields])
}
function getMediaCardItemRevisionFields(item) {
  return ['revision', 'updatedAt', 'modifiedAt', 'lastModifiedAt']
    .map(field => getFieldValue(item?.[field]) ?? null)
}
function getMediaCardDeclaredRevision(item) {
  if (!item || typeof item !== 'object') return String(item ?? '')
  return JSON.stringify(getMediaCardItemRevisionFields(item))
}
function readCachedExeIcon(cache, cacheKey) {
  if (!cache || !Object.prototype.hasOwnProperty.call(cache, cacheKey)) return null
  const icon = cache[cacheKey]
  return typeof icon === 'string' && icon ? icon : null
}

function readExeIconResult(result) {
  if (!result || result.success !== true) return null
  return typeof result.icon === 'string' && result.icon ? result.icon : null
}

export default {
  name: 'MediaCard',
  components: {
    AppIcon,
    MediaCardCover,
    MediaCardBadge,
    ResourceLibraryMediaCard,
    AggregateReadOnlyMediaCard,
  },
  inheritAttrs: false,
  props: {
    masonry: Boolean,
    coverIdentity: String,
    masonryCoverFit: String,
    masonryMenuLabel: String,
    favoritePending: Boolean,
    masonryFavorite: { type: Boolean, default: true },
    item: {
      type: Object,
      required: true
    },
    type: {
      type: String,
      required: true,
      validator: value => ['game', 'image', 'singleimage', 'novel', 'video', 'audio', 'folder', 'anime', 'website', 'other'].includes(value)
    },
    isRunning: {
      type: Boolean,
      default: false
    },
    isElectronEnvironment: {
      type: Boolean,
      default: false
    },
    fileExists: {
      type: Boolean,
      default: true
    },
    scale: {
      type: Number,
      default: 100
    },
    isMultiSelectMode: {
      type: Boolean,
      default: false
    },
    isSelected: {
      type: Boolean,
      default: false
    },
    /** Round 23D：资源库主集合的 D 主题表现开关，默认关闭以保持旧消费方不变。 */
    resourceLibraryPresentation: {
      type: Boolean,
      default: false
    },
    /** 资源库摘要卡：只保留封面、标题、必要状态和选择态。 */
    showResourceMenu: {
      type: Boolean,
      default: false
    },
    resourceLibrarySummaryOnly: {
      type: Boolean,
      default: false
    },
    /** Round 23D：由 GRV 传入的只读详情选择态，与多选态分开表达。 */
    isDetailSelected: {
      type: Boolean,
      default: false
    },
    /** Round 23D：来自真实资源字段的可选格式/元信息，不在卡片内推断路径。 */
    resourceLibraryMeta: {
      type: String,
      default: null
    },
    /** Phase 14: 标签是否可点击（默认 false，未启用的旧消费方行为零变化） */
    tagsClickable: {
      type: Boolean,
      default: false
    },
    /** Phase 16: 媒体组标记——资源属于媒体组时传入组ID，显示组徽章 */
    groupBadge: {
      type: String,
      default: null
    },
    /** Stable owning group id, passed separately from the user-facing badge name. */
    groupBadgeId: {
      type: String,
      default: null
    },
    /** 聚合资源页的默认关闭只读显示与键盘入口。 */
    aggregateReadOnly: {
      type: Boolean,
      default: false
    },
    /** 聚合调用方基于可信 canonical resourceType 提供的本地化类型文本。 */
    aggregateTypeLabel: {
      type: String,
      default: ''
    }
  },
  emits: ['click', 'contextmenu', 'action', 'toggle-select', 'tag-click', 'group-badge-click', 'aspect-ratio-change', 'creator-click', 'favorite-toggle', 'masonry-menu'],
  data() {
    return {
      imageCache: Object.create(null),
      pendingCoverSources: new Set(),
      disguiseImageCache: {}, // 伪装图片缓存
      disguiseTextCache: {}, // 伪装文字缓存
      disguiseTagCache: {}, // 伪装标签缓存
      disguiseModeState: false, // 伪装模式状态，用于触发响应式更新
      disguiseCacheGeneration: 0,
      pendingDisguiseRequests: new Map(),
      exeIconCache: {}, // exe 图标缓存
      exeIconLoaded: false, // 图标加载状态，用于触发响应式更新
      exeIconLoading: false, // 图标加载中标志，避免重复加载
      exeIconOperationId: 0,
      exeIconQueueWaitTimer: null,
      exeIconQueueWaitResolver: null,
      gameRunningStore: null, // 游戏运行状态 store
      sessionUpdateTimer: null, // 会话时长更新定时器
      updateTrigger: 0, // 用于触发响应式更新的时间戳
      screenshotCoverPath: null, // 从截图文件夹读取的第一张图片路径（仅用于游戏类型）
      screenshotCoverOperationId: 0,
      screenshotCoverTimer: null,
      resourceLibraryCoverFallbackVisible: false,
      resourceLibraryCoverFallbackKey: null,
      resourceLibraryCoverFallbackImage: null,
      resourceLibraryCoverRenderEpoch: 0,
      themePack: getThemePackRef(),
      _releaseThemeLease: null, // 主题资产租约 disposer（created acquire / beforeUnmount release）
      legacySideEffectTimers: new Set(),
      legacySideEffectGeneration: 0,
      legacySideEffectsDisposed: false,
      focusedCardRootBeforeUpdate: null,
      editorialCoverMeasurement: null,
    }
  },
  computed: {
    editorialCoverRevision() {
      if (!this.masonry || !this.coverIdentity || this.disguiseModeState) return ''
      return JSON.stringify([
        this.coverIdentity,
        this.coverImagePath,
        this.resourcePath,
        this.resourcePreviewResourceType,
        this.resourcePreviewManualCover,
        cloneScalarStorageBinding(this.resourcePreviewStorageBinding),
        getMediaCardDeclaredRevision(this.item),
      ])
    },
    editorialCoverRatio() {
      const measurement = this.editorialCoverMeasurement
      if (this.editorialCoverRevision && measurement?.revision === this.editorialCoverRevision) return measurement.ratio
      if (['image', 'singleimage', 'novel'].includes(this.type)) return 0.75
      if (this.type === 'audio') return 1
      return 1.33
    },
    coverOverrideResourceId() { return this.disguiseModeState ? '' : getFieldValue(this.item.id) },
    editorialCardModel() {
      if (!this.masonry) return null
      const concealed = this.disguiseModeState
      const itemId = getFieldValue(this.item.id)
      const itemCategory = concealed ? undefined : getFieldValue(this.item.category)
      const category = (typeof itemCategory === 'string' && itemCategory.trim()) || this.aggregateTypeCaption || this.resourceLibraryTypeLabel
      const pages = Number(getFieldValue(this.item.pagesCount))
      const duration = Number(getFieldValue(this.item.duration))
      return {
        coverIdentity: concealed ? undefined : this.coverIdentity,
        coverRatioRevision: this.editorialCoverRevision,
        animatedGifResourceId: !concealed && typeof itemId === 'string' ? itemId : undefined,
        coverRatio: this.editorialCoverRatio,
        foregroundReady: !concealed && this.resolveImage(this.coverImagePath) !== this.getDefaultImage(),
        coverFit: this.masonryCoverFit,
        credit: getEditorialCredit(concealed ? {} : this.item, category),
        favoriteEnabled: this.masonryFavorite,
        favoritePending: this.favoritePending,
        menuLabel: this.masonryMenuLabel || (this.hasResourceMenu ? this.resourceMenuLabel : ''),
        editorialPages: !concealed && this.type === 'image' && Number.isSafeInteger(pages) && pages > 0 ? pages : 0,
        editorialDuration: !concealed && this.type === 'video' && Number.isFinite(duration) && duration > 0 ? formatDuration(duration) : '',
        isFavorite: this.itemIsFavorite === true || this.itemIsFavorite === 1,
      }
    },
    aggregateCardModel() {
      const tags = this.displayTags.slice(0, this.maxDisplayTags)
      const coverKey = this.mediaCoverKey()
      const typeCaption = this.aggregateTypeCaption
      return {
        item: this.item,
        editorial: this.editorialCardModel,
        type: this.type,
        scale: this.scale,
        title: this.aggregateCardTitle,
        accessibleLabel: this.aggregateCardAccessibleLabel,
        typeCaption,
        showFileError: this.showFileError,
        showArchiveIcon: this.showArchiveIcon,
        unavailableLabel: this.resourceUnavailableLabel,
        resourceLibraryPresentation: this.resourceLibraryPresentation,
        isDetailSelected: this.isDetailSelected,
        defaultCover: this.resourceLibraryDefaultCover,
        coverKey,
        coverSource: this.resolveImage(this.coverImagePath),
        coverAlt: this.itemName,
        resourcePath: this.resourcePath,
        resourceType: this.resourcePreviewResourceType,
        resourceId: this.coverOverrideResourceId,
        storageBinding: this.resourcePreviewStorageBinding,
        previewRevision: this.resourcePreviewRevision,
        manualCover: this.resourcePreviewManualCover,
        autoPreviewEnabled: !this.disguiseModeState,
        coverFallbackVisible: this.resourceLibraryCoverFallbackVisible,
        coverFallbackKey: this.resourceLibraryCoverFallbackKey,
        coverFallbackLabel: this.resourceCoverFallbackLabel,
        coverIcon: resolveIconKey(this.type),
        tags,
        originalTags: this.cardPresentation.tags,
        tagOverflow: Math.max(0, this.displayTags.length - tags.length),
        tagAriaLabels: tags.map((_, index) => this.tagAriaLabel(this.originalTagAt(index))),
      }
    },
    resourceLibraryCardModel() {
      const title = this.cardTitle || this.displayName
      const canRenderTags = !this.resourceLibrarySummaryOnly && this.scale >= 40
      const tags = canRenderTags ? this.displayTags : []
      const coverKey = this.mediaCoverKey()
      return {
        item: this.item,
        editorial: this.editorialCardModel,
        type: this.type,
        scale: this.scale,
        title,
        accessibleLabel: title,
        ratingBorderClass: this.ratingBorderClass,
        isSelected: this.isSelected,
        isDetailSelected: this.isDetailSelected,
        isMultiSelectMode: this.isMultiSelectMode,
        summaryOnly: this.resourceLibrarySummaryOnly,
        defaultCover: this.resourceLibraryDefaultCover,
        coverKey,
        coverSource: this.resolveImage(this.coverImagePath),
        coverAlt: this.itemName,
        resourcePath: this.resourcePath,
        resourceType: this.resourcePreviewResourceType,
        resourceId: this.coverOverrideResourceId,
        storageBinding: this.resourcePreviewStorageBinding,
        previewRevision: this.resourcePreviewRevision,
        manualCover: this.resourcePreviewManualCover,
        autoPreviewEnabled: !this.disguiseModeState,
        coverFallbackVisible: this.resourceLibraryCoverFallbackVisible,
        coverFallbackKey: this.resourceLibraryCoverFallbackKey,
        coverFallbackLabel: this.resourceCoverFallbackLabel,
        coverIcon: resolveIconKey(this.type),
        badgeText: this.badgeText,
        showFileError: this.showFileError,
        showArchiveIcon: this.showArchiveIcon,
        typeLabel: this.resourceLibraryTypeLabel,
        meta: this.resourceLibraryMeta,
        unavailableLabel: this.resourceUnavailableLabel,
        isFavorite: this.itemIsFavorite,
        groupBadge: this.groupBadge,
        groupBadgeId: this.groupBadgeId,
        showActionButton: this.showActionButton,
        actionIcon: resolveIconKey(this.actionIcon),
        resourceActionAriaLabel: this.resourceActionAriaLabel,
        hasResourceMenu: this.hasResourceMenu,
        resourceMenuLabel: this.resourceMenuLabel,
        showExeIcon: Boolean(this.cardDisplayConfig?.showExeIcon),
        exeIcon: this.exeIcon,
        subtitle: this.cardSubtitle,
        extra: this.cardExtra,
        description: this.cardDescription,
        tags,
        originalTags: this.cardPresentation.tags,
        maxTags: this.maxDisplayTags,
        tagsClickable: this.tagsClickable,
        tagAriaLabels: canRenderTags ? tags.map((_, index) => this.tagAriaLabel(this.originalTagAt(index))) : [],
        specialItems: this.cardSpecialItems,
        progress: this.cardProgress,
        progressValue: this.cardProgressValue,
        progressText: this.cardProgressText,
        stats: this.cardStats,
        isRunning: this.isRunning,
        sessionDuration: this.sessionDuration,
        formatPlayTime,
      }
    },
    aggregateTypeCaption() {
      return typeof this.aggregateTypeLabel === 'string' ? this.aggregateTypeLabel.trim() : ''
    },
    aggregateCardTitle() {
      const value = this.displayName || this.itemName
      if (typeof value === 'string') return value
      if (typeof value === 'number' && Number.isFinite(value)) return String(value)
      return ''
    },
    aggregateCardAccessibleLabel() {
      return [this.aggregateCardTitle, this.aggregateTypeCaption].filter(Boolean).join('，')
    },
    usesResourceLibraryCoverFallback() {
      return this.resourceLibraryPresentation || this.aggregateReadOnly
    },
    activeCardRenderer() {
      if (this.aggregateReadOnly) return 'aggregate-readonly'
      if (this.resourceLibraryPresentation) return 'resource-library'
      return 'legacy'
    },
    resourceLibraryTypeLabel() {
      const typeKeys = {
        game: 'categories.types.games',
        image: 'categories.types.manga',
        singleimage: 'categories.types.singleImage',
        novel: 'categories.types.novel',
        video: 'categories.types.video',
        audio: 'categories.types.audio',
        folder: 'categories.types.other',
        anime: 'categories.types.videoFolder',
        website: 'categories.types.website',
        other: 'categories.types.other',
      }
      const key = typeKeys[this.type] || 'categories.types.other'
      const label = i18n.global.t(key)
      return label === key ? this.type : label
    },
    hasResourceMenu() {
      return this.showResourceMenu && this.resourceLibraryPresentation && !this.aggregateReadOnly
    },
    resourceMenuLabel() {
      return i18n.global.t('common.resourceCard.actions.more', { name: this.cardTitle || this.displayName })
    },
    resourceActionAriaLabel() {
      const actionKey = this.type === 'game' && this.isRunning
        ? 'stop'
        : this.item?.constructor?.actionConfig?.key || this.actionIcon
      const actionKeys = {
        launch: 'common.resourceCard.actions.launch',
        play: 'common.resourceCard.actions.play',
        read: 'common.resourceCard.actions.read',
        'read-v2': 'common.resourceCard.actions.read',
        open: 'common.resourceCard.actions.open',
        visit: 'common.resourceCard.actions.visit',
        stop: 'common.resourceCard.actions.stop',
      }
      const key = actionKeys[actionKey] || 'common.resourceCard.actions.execute'
      const label = i18n.global.t(key)
      return label === key ? i18n.global.t('common.resourceCard.actions.execute') : label
    },
    resourceCoverFallbackLabel() {
      return i18n.global.t('common.resourceCard.coverFallback')
    },
    resourceUnavailableLabel() {
      return i18n.global.t('common.resourceCard.unavailable')
    },
    actionIcon() {
      if (this.type === 'game' && this.isRunning) {
        return 'stop'
      }
      const configIcon = this.item?.constructor?.actionConfig?.icon
      return configIcon ?? 'play'
    },
    showActionButton() {
      // 对于压缩包类型的游戏，不显示 action 按钮
      if (this.type === 'game') {
        return !this.isArchive
      }
      return true
    },
    
    // 获取显示的名称（支持伪装模式）
    displayName() {
      // 依赖 disguiseModeState 以确保响应式更新
      const disguiseModeEnabled = this.disguiseModeState
      void this.disguiseCacheGeneration
      
      if (disguiseModeEnabled) {
        // 检查伪装文字缓存
        const itemId = getFieldValue(this.item.id)
        if (this.disguiseTextCache[itemId]) {
          return this.disguiseTextCache[itemId]
        }
        
        // 异步获取伪装文字
        this.loadDisguiseText(itemId)
        return getFieldValue(this.item.name) // 先返回原始名称，等异步加载完成
      }
      return getFieldValue(this.item.name)
    },
    
    // Session display belongs to the existing running store; projection receives only seconds.
    livePlayTimeOverride() {
      if (!this.isRunning || typeof window.electronAPI?.launchGameSession !== 'function' || !this.gameRunningStore) {
        return undefined
      }
      const resourceRef = getGameSessionResourceRef(this.item)
      if (!resourceRef) return undefined
      const value = readField(this.item, 'playTime')
      const numeric = typeof value === 'number' ? value : Number(value)
      const fallback = Number.isFinite(numeric) && numeric >= 0 ? numeric : 0
      return this.gameRunningStore.getGameSessionDisplayPlayTime(resourceRef, fallback)
    },
    cardPresentation() {
      const itemId = getFieldValue(this.item.id)
      const titleOverride = this.disguiseModeState ? this.disguiseTextCache[itemId] || undefined : undefined
      return projectMediaCard(this.item, {
        titleOverride,
        playTimeOverride: this.livePlayTimeOverride,
        isRunning: this.isRunning,
        fileExists: this.fileExists,
        resourceType: this.type,
      })
    },
    cardDisplayConfig() {
      return getCardDisplayConfig(this.item)
    },
    cardTitle() {
      // Keep asynchronous disguise discovery in its existing cache owner.
      if (this.disguiseModeState) void this.displayName
      return this.cardPresentation.title
    },
    cardSubtitle() {
      return this.cardPresentation.subtitle
    },
    cardExtra() {
      return this.cardPresentation.extra
    },
    cardDescription() {
      return this.cardPresentation.description
    },
    maxDisplayTags() {
      return this.cardPresentation.maxTags
    },
    cardSpecialItems() {
      return this.cardPresentation.specialItems
    },
    cardProgress() {
      return this.cardDisplayConfig?.progress || null
    },
    cardProgressValue() {
      return this.cardProgress ? this.cardPresentation.progressValue : null
    },
    cardProgressText() {
      return this.cardPresentation.progressText
    },
    cardStats() {
      // Preserve the public facade's raw value / rendered text distinction.
      return this.cardPresentation.stats.map(stat => ({ ...stat, rendered: stat.value, value: stat.rawValue }))
    },
    displayTags() {
      const tags = this.cardPresentation.tags
      void this.disguiseCacheGeneration
      if (this.disguiseModeState) {
        return tags.map(tag => {
          if (this.disguiseTagCache[tag]) return this.disguiseTagCache[tag]
          this.loadDisguiseTag(tag)
          return tag
        })
      }
      return tags
    },
    badgeText() {
      return this.cardPresentation.badge
    },
    showFileError() {
      return this.cardPresentation.isFileMissing
    },
    isArchive() {
      return this.cardPresentation.isArchive
    },
    showArchiveIcon() {
      return (this.type === 'game' || this.type === 'image') && this.isArchive
    },
    // 获取 exe 图标
    exeIcon() {
      if (!isExeIconEligible(this.item, this.cardDisplayConfig)) return null
      const executablePath = getExecutablePath(this.item)

      // 检查缓存
      const cacheKey = executablePath
      if (this.exeIconCache[cacheKey]) {
        return this.exeIconCache[cacheKey]
      }
      
      // 不在 computed 中触发加载，避免重复调用
      // 加载逻辑移到 mounted 和 watch 中
      return null
    },
    // 获取本次游玩时间（仅在资源运行时且配置了运行状态显示）
    sessionDuration() {
      // 依赖 updateTrigger 确保响应式更新
      void this.updateTrigger
      
      const config = this.cardDisplayConfig
      const hasRunningStatus = config?.stats?.some(stat => stat.showRunningStatus)
      if (!hasRunningStatus || !this.isRunning || !this.item?.id || !this.gameRunningStore) {
        return 0
      }
      
      if (typeof window.electronAPI?.launchGameSession === 'function') {
        const resourceRef = getGameSessionResourceRef(this.item)
        return resourceRef ? this.gameRunningStore.getGameSessionDisplayDuration(resourceRef) : 0
      }
      return this.gameRunningStore.getSessionDuration(getFieldValue(this.item.id))
    },
    ratingBorderClass() {
      return this.cardPresentation.ratingBorderClass
    },
    // 获取封面图片路径
    // 优先使用 coverPath，如果没有则从截图文件夹读取第一张图片，最后使用默认图片
    coverImagePath() {
      // 单图类型默认直接使用原图；用户明确设置的封面优先。
      if (this.type === 'singleimage') {
        const coverPath = getFieldValue(this.item.coverPath)
        if (typeof coverPath === 'string' && coverPath.trim()) return coverPath
        const resourcePath = getFieldValue(this.item.resourcePath)
        return resourcePath || ''
      }
      
      // 优先使用 coverPath
      const coverPath = getFieldValue(this.item.coverPath)
      
      if (coverPath) {
        return coverPath
      }
      
      // 如果是游戏类型且没有封面，尝试使用从截图文件夹读取的图片
      if (this.isCanonicalGameResource && this.screenshotCoverPath) {
        return this.screenshotCoverPath
      }
      
      // 其他类型的资源使用各自的字段
      if (this.type !== 'game') {
        const cover = getFieldValue(this.item.cover)
        const thumbnail = getFieldValue(this.item.thumbnail)
        const thumbnailPath = getFieldValue(this.item.thumbnailPath)
        const favicon = this.type === 'website' ? getFieldValue(this.item.favicon) : ''
        return cover || thumbnail || thumbnailPath || favicon || ''
      }
      
      // 游戏类型且没有封面和截图，返回空字符串（会在 resolveImage 中处理为默认图片）
      return ''
    },
    // 仅原始封面来源为空时标记主题默认占位素材，普通卡与资源库卡共用。
    // 不依据当前 img src 判定，避免真实封面异步加载或失败回退时改变真实封面策略。
    resourceLibraryDefaultCover() {
      const coverPath = this.coverImagePath
      return !coverPath || String(coverPath).trim() === ''
    },
    resourcePath() {
      const value = getFieldValue(this.item?.resourcePath)
      return typeof value === 'string' ? value : ''
    },
    resourcePreviewResourceType() {
      return getCanonicalResourceType(this.item, this.type)
    },
    resourcePreviewStorageBinding() {
      const value = getFieldValue(this.item?.storageBinding)
      return value && typeof value === 'object' && !Array.isArray(value) ? value : null
    },
    resourcePreviewRevision() {
      return getMediaCardItemRevision(this.item)
    },
    resourcePreviewManualCover() {
      const coverPath = getFieldValue(this.item?.coverPath)
      if (typeof coverPath === 'string' && coverPath.trim()) return true
      return this.type !== 'singleimage' && !this.resourceLibraryDefaultCover
    },
    isCanonicalGameResource() {
      return ['game', 'games'].includes(getCanonicalResourceType(this.item, this.type))
    },
    // 用于模板中访问 item 字段的辅助 computed 属性
    itemName() {
      return getFieldValue(this.item.name)
    },
    itemIsFavorite() {
      return getFieldValue(this.item.isFavorite)
    },
    itemDeveloper() {
      return getFieldValue(this.item.developer)
    },
    itemPublisher() {
      return getFieldValue(this.item.publisher)
    },
    itemDescription() {
      return getFieldValue(this.item.description)
    },
    itemAuthor() {
      return getFieldValue(this.item.author)
    },
    itemGenre() {
      return getFieldValue(this.item.genre)
    },
    itemSeries() {
      return getFieldValue(this.item.series)
    }
  },
  methods: {
    handleEditorialCoverRatio(ratio) {
      if (!this.editorialCoverRevision || !Number.isFinite(ratio) || ratio <= 0) return
      this.editorialCoverMeasurement = {
        revision: this.editorialCoverRevision,
        ratio: Math.min(1.45, Math.max(0.72, ratio)),
      }
      this.$emit('aspect-ratio-change', ratio)
    },
    getScreenshotCoverOperationIdentity() {
      const item = this.item
      return {
        item,
        type: this.type,
        itemId: getFieldValue(item?.id),
        itemName: getFieldValue(item?.name),
        legacySideEffectGeneration: this.legacySideEffectGeneration
      }
    },
    isScreenshotCoverOperationCurrent(operationId, identity) {
      return Boolean(identity?.item)
        && !this.aggregateReadOnly
        && !this.legacySideEffectsDisposed
        && this.screenshotCoverOperationId === operationId
        && this.legacySideEffectGeneration === identity.legacySideEffectGeneration
        && this.item === identity.item
        && this.type === identity.type
        && this.isCanonicalGameResource
        && getFieldValue(this.item?.id) === identity.itemId
        && getFieldValue(this.item?.name) === identity.itemName
        && !getFieldValue(this.item?.coverPath)
    },
    invalidateScreenshotCoverOperation(clearCover = false) {
      this.screenshotCoverOperationId += 1
      if (this.screenshotCoverTimer !== null) {
        clearTimeout(this.screenshotCoverTimer)
        this.screenshotCoverTimer = null
      }
      if (clearCover) this.screenshotCoverPath = null
    },
    scheduleScreenshotCoverLoad(clearCover = false) {
      this.invalidateScreenshotCoverOperation(clearCover)
      if (
        this.aggregateReadOnly
        || this.legacySideEffectsDisposed
        || !this.isCanonicalGameResource
        || !this.item
        || getFieldValue(this.item.coverPath)
      ) {
        return null
      }

      const operationId = this.screenshotCoverOperationId
      const identity = this.getScreenshotCoverOperationIdentity()
      const timer = setTimeout(() => {
        if (this.screenshotCoverTimer === timer) this.screenshotCoverTimer = null
        if (!this.isScreenshotCoverOperationCurrent(operationId, identity)) return
        void this.loadScreenshotAsCover(operationId, identity)
      }, 100)
      this.screenshotCoverTimer = timer
      return timer
    },
    isLegacySideEffectCurrent(generation) {
      return !this.aggregateReadOnly
        && !this.legacySideEffectsDisposed
        && this.legacySideEffectGeneration === generation
    },
    isExeIconOperationCurrent(operationId, generation) {
      return this.isLegacySideEffectCurrent(generation)
        && this.exeIconOperationId === operationId
    },
    waitForExeIconQueue(operationId, delay) {
      return new Promise(resolve => {
        let timer
        const finish = () => {
          if (this.exeIconOperationId === operationId && this.exeIconQueueWaitTimer === timer) {
            this.exeIconQueueWaitTimer = null
            this.exeIconQueueWaitResolver = null
          }
          resolve()
        }
        timer = setTimeout(finish, delay)
        this.exeIconQueueWaitTimer = timer
        this.exeIconQueueWaitResolver = finish
      })
    },
    cancelActiveExeIconOperation() {
      this.exeIconOperationId += 1
      const timer = this.exeIconQueueWaitTimer
      const resolveWait = this.exeIconQueueWaitResolver
      this.exeIconQueueWaitTimer = null
      this.exeIconQueueWaitResolver = null
      if (timer !== null) clearTimeout(timer)
      if (resolveWait) resolveWait()
      this.exeIconLoading = false
    },
    scheduleLegacySideEffect(callback, delay) {
      if (this.aggregateReadOnly || this.legacySideEffectsDisposed) return null
      const generation = this.legacySideEffectGeneration
      const timer = setTimeout(() => {
        this.legacySideEffectTimers.delete(timer)
        if (this.aggregateReadOnly || this.legacySideEffectsDisposed || generation !== this.legacySideEffectGeneration) return
        callback()
      }, delay)
      this.legacySideEffectTimers.add(timer)
      return timer
    },
    cancelScheduledLegacySideEffects() {
      this.legacySideEffectGeneration += 1
      this.legacySideEffectTimers.forEach(timer => clearTimeout(timer))
      this.legacySideEffectTimers.clear()
      this.cancelActiveExeIconOperation()
    },
    startLegacyCardSideEffects() {
      if (this.aggregateReadOnly || this.legacySideEffectsDisposed) return
      if (!this.gameRunningStore) this.gameRunningStore = useGameRunningStore()

      const cardConfig = getCardDisplayConfig(this.item)
      if (cardConfig?.showExeIcon) {
        const executablePath = getExecutablePath(this.item)
        if (executablePath) {
          const ext = executablePath.toLowerCase().split('.').pop()
          if (ext === 'exe') {
            this.scheduleLegacySideEffect(() => this.loadExeIcon(), Math.random() * 500)
          }
        }
      }

      const hasRunningStatus = cardConfig?.stats?.some(stat => stat.showRunningStatus)
      if (hasRunningStatus && this.isRunning && !this.sessionUpdateTimer) {
        this.sessionUpdateTimer = setInterval(() => {
          this.updateTrigger = Date.now()
        }, 1000)
      }

      if (this.isCanonicalGameResource && !getFieldValue(this.item.coverPath)) {
        this.scheduleScreenshotCoverLoad()
      }
    },
    resolveIconKey,
    /** Phase 14: tag aria-label（经 i18n 单例，不依赖应用级 $t 注入） */
    tagAriaLabel(tag) {
      try { return i18n.global.t('categories.tag.searchAria', { tag }) } catch (_) { return tag }
    },
    /** Phase 14: 取原始标签（伪装模式下 displayTags 是伪装文本，契约按真实数据 emit 原始 tag） */
    originalTagAt(index) {
      const tags = this.cardPresentation.tags
      if (!Array.isArray(tags) || !Number.isInteger(index) || index < 0 || index >= tags.length) return ''
      const original = Array.isArray(tags) ? tags[index] : undefined
      if (typeof original === 'string') return original
      const shown = this.displayTags[index]
      return typeof shown === 'string' ? shown : ''
    },
    /** Phase 14: tag 点击/键盘触发；stop+prevent 阻断冒泡，绝不触发卡片详情 */
    emitTagClick(index, event) {
      if (event) {
        try { event.stopPropagation() } catch (_) { /* ignore */ }
        try { event.preventDefault() } catch (_) { /* ignore */ }
      }
      const tag = this.originalTagAt(index)
      if (tag) this.$emit('tag-click', tag)
    },
    handleVariantTagClick(index, event) {
      this.emitTagClick(index, event)
    },
    handleCardClick() {
      if (this.aggregateReadOnly) {
        this.$emit('click', this.item)
        return
      }
      if (this.isMultiSelectMode) {
        this.$emit('toggle-select')
      } else {
        this.$emit('click', this.item)
      }
    },
    handleCardKeydown(event) {
      if ((!this.aggregateReadOnly && !this.resourceLibraryPresentation) || event?.target !== event?.currentTarget) return
      const isActivationKey = event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar' || event.code === 'Space'
      if (!isActivationKey) return
      event.preventDefault()
      event.stopPropagation()
      this.handleCardClick()
    },
    handleCardContextMenu(event) {
      if (this.aggregateReadOnly) {
        event?.preventDefault?.()
        event?.stopPropagation?.()
        return
      }
      this.$emit('contextmenu', event, this.item)
    },
    handleGroupBadgeClick(event) {
      event?.stopPropagation?.()
      if (this.aggregateReadOnly) return
      this.$emit('group-badge-click', this.groupBadgeId || this.groupBadge)
    },
    emitResourceAction(event) {
      if (event) {
        try { event.stopPropagation() } catch (_) { /* ignore */ }
      }
      if (this.aggregateReadOnly) return
      this.$emit('action', this.item)
    },
    getCardRootElement(refValue) {
      const element = refValue?.$el || refValue
      return element?.nodeType === 1 ? element : null
    },
    getActiveCardRootRef() {
      if (this.activeCardRenderer === 'aggregate-readonly') return this.$refs.aggregateCardRenderer
      if (this.activeCardRenderer === 'resource-library') return this.$refs.resourceLibraryCardRenderer
      return this.$refs.cardRoot
    },
    getActiveCoverIdentity() {
      if (this.activeCardRenderer === 'aggregate-readonly') {
        const owner = this.$refs.aggregateCardRenderer
        return { owner, image: owner?.$refs?.coverImage, key: owner?.card?.coverKey }
      }
      if (this.activeCardRenderer === 'resource-library') {
        const owner = this.$refs.resourceLibraryCardRenderer
        return { owner, image: owner?.$refs?.coverImage, key: owner?.card?.coverKey }
      }
      return {
        owner: this,
        image: this.getResourceLibraryCoverImage(),
        key: this.mediaCoverKey(),
      }
    },
    handleLegacyCoverError(event) {
      this.handleImageError({ ...event, owner: this })
    },
    formatPlayTime,
    // 加载 exe 图标（使用全局缓存避免重复加载）
    async loadExeIcon() {
      if (this.aggregateReadOnly || this.legacySideEffectsDisposed) return
      if (!isExeIconEligible(this.item, this.cardDisplayConfig)) return
      const executablePath = getExecutablePath(this.item)
      if (typeof executablePath !== 'string' || !executablePath) return
      const cacheKey = executablePath
      
      // Reuse either cache without probing the native bridge.
      const globalIcon = readCachedExeIcon(window.__exeIconCache, cacheKey)
      if (globalIcon) {
        this.exeIconCache[cacheKey] = globalIcon
        this.exeIconLoaded = !this.exeIconLoaded
        return
      }
      
      if (readCachedExeIcon(this.exeIconCache, cacheKey)) return
      
      // 如果正在加载中，避免重复加载
      if (this.exeIconLoading) {
        return
      }
      
      // 如果不在 Electron 环境中，无法获取图标
      if (!this.isElectronEnvironment || !window.electronAPI || !window.electronAPI.getFileIcon) {
        return
      }
      
      // 检查全局加载队列，避免同时加载太多图标
      if (!window.__exeIconLoadingQueue) {
        window.__exeIconLoadingQueue = new Set()
      }
      const loadingQueue = window.__exeIconLoadingQueue

      const operationId = this.exeIconOperationId + 1
      this.exeIconOperationId = operationId
      const generation = this.legacySideEffectGeneration
      const isCurrent = () => this.isExeIconOperationCurrent(operationId, generation)
      this.exeIconLoading = true
      let ownsGlobalQueueEntry = false

      try {
        // Wait for another card's owned queue entry, while keeping this wait
        // cancellable by this card's own mode/unmount invalidation.
        let waitCount = 0
        while (loadingQueue.has(cacheKey) && waitCount < 50) {
          await this.waitForExeIconQueue(operationId, 100)
          if (!isCurrent()) return
          waitCount++
          const sharedIcon = readCachedExeIcon(window.__exeIconCache, cacheKey)
          if (sharedIcon) {
            this.exeIconCache[cacheKey] = sharedIcon
            this.exeIconLoaded = !this.exeIconLoaded
            return
          }
        }
        if (loadingQueue.has(cacheKey) || !isCurrent()) return

        // Claim only after the wait ends. A stale finally may release only
        // the queue entry that this operation actually claimed.
        loadingQueue.add(cacheKey)
        ownsGlobalQueueEntry = true
        const result = await window.electronAPI.getFileIcon(executablePath, 32)
        if (!isCurrent()) return
        const icon = readExeIconResult(result)
        if (icon) {
          // 初始化全局缓存
          if (!window.__exeIconCache) {
            window.__exeIconCache = {}
          }
          
          // 保存到全局缓存
          window.__exeIconCache[cacheKey] = icon
          
          // 保存到本地缓存
          this.exeIconCache[cacheKey] = icon
          
          // 更新加载状态以触发 computed 重新计算
          this.exeIconLoaded = !this.exeIconLoaded
        }
      } catch (error) {
        if (isCurrent()) console.warn('加载 exe 图标失败:', error)
      } finally {
        if (ownsGlobalQueueEntry) loadingQueue.delete(cacheKey)
        if (this.exeIconOperationId === operationId) {
          const timer = this.exeIconQueueWaitTimer
          const resolveWait = this.exeIconQueueWaitResolver
          this.exeIconQueueWaitTimer = null
          this.exeIconQueueWaitResolver = null
          if (timer !== null) clearTimeout(timer)
          if (resolveWait) resolveWait()
          this.exeIconLoading = false
        }
      }
    },
    resolveImage(input) {
      const value = getFieldValue(input)
      if (typeof value !== 'string' || !value.trim() || (this.type === 'image' && this.fileExists === false)) {
        return this.getDefaultImage()
      }

      if (this.disguiseModeState) {
        if (this.disguiseImageCache[value]) return this.disguiseImageCache[value]
        this.loadDisguiseImage(value)
        return this.getDefaultImage()
      }

      if (isResolvedCoverSource(value)) return value
      if (Object.prototype.hasOwnProperty.call(this.imageCache, value)) {
        return this.imageCache[value] || this.getDefaultImage()
      }

      const bridge = this.isElectronEnvironment ? window.electronAPI : null
      if (!bridge) return localCoverUrl(value) || this.getDefaultImage()

      if (!this.pendingCoverSources.has(value)) {
        this.pendingCoverSources.add(value)
        void this.loadCoverSource(value, bridge)
      }
      return this.getDefaultImage()
    },
    async loadCoverSource(value, bridge) {
      let source = ''
      try {
        const path = await coverManager.resolveCoverPath(value)
        if (isResolvedCoverSource(path)) {
          source = path
        } else if (bridge.readFileAsDataUrl) {
          source = await bridge.readFileAsDataUrl(path) || ''
        } else if ((this.type === 'video' || this.type === 'audio') && bridge.getFileUrl) {
          const result = await bridge.getFileUrl(path)
          source = result?.success ? result.url || '' : ''
        } else {
          source = localCoverUrl(path)
        }
      } catch {
        // Continue displaying the theme's fallback when the file cannot be read.
      } finally {
        this.pendingCoverSources.delete(value)
      }
      if (!this.legacySideEffectsDisposed) this.imageCache[value] = source
    },
    getCurrentThemePack() {
      const pack = this.themePack
      if (typeof pack === 'string') return pack
      if (pack && typeof pack === 'object' && typeof pack.value === 'string') return pack.value
      return getThemePack()
    },
    getDefaultImage() {
      // 主题默认封面：按当前 type 解析，Anime → anime 不依赖 constructor.name
      return resolveCover(this.type, { themeId: this.getCurrentThemePack() })
    },
    // 封面 img key（方法，随每次渲染重新求值）：资源身份 + type + 原始封面来源 + 当前主题包。
    // 封面来源或主题包变化时重新创建 img，避免复用旧图片元素的 FSM 终态
    // （data-cover-fallback-step=end / display:none / 移除的 src）。只读 getThemePack()，不 acquire。
    mediaCoverKey() {
      const id = getFieldValue(this.item?.id)
      // Resource-library and aggregate cards reset fallback state when an
      // equivalent record instance replaces the item. Legacy cards keep their
      // image DOM for title-only updates; previewRevision still carries object
      // identity into MediaCardCover's asynchronous work separately.
      const itemRevision = this.resourceLibraryPresentation || this.aggregateReadOnly
        ? this.resourcePreviewRevision
        : getMediaCardDeclaredRevision(this.item)
      const baseKey = `${id ?? ''}::${this.type}::${this.coverImagePath}::${this.resourcePath}::${this.resourcePreviewResourceType}::${itemRevision}::${this.getCurrentThemePack()}`
      return this.usesResourceLibraryCoverFallback
        ? `${baseKey}::${this.resourceLibraryCoverRenderEpoch}`
        : baseKey
    },
    getResourceLibraryCoverImage() {
      const image = this.$refs?.resourceLibraryCoverImage
      return image && !Array.isArray(image) ? image : null
    },
    resetResourceLibraryCoverFallback() {
      this.resourceLibraryCoverFallbackVisible = false
      this.resourceLibraryCoverFallbackKey = null
      this.resourceLibraryCoverFallbackImage = null
      if (this.usesResourceLibraryCoverFallback) this.resourceLibraryCoverRenderEpoch += 1
    },
    handleImageError(event) {
      // 有限回退状态机：用户封面失败 → 当前主题封面 → ./cover-placeholder.svg → 隐藏终止
      const coverEvent = event && typeof event === 'object' && 'image' in event ? event : null
      const img = coverEvent?.image || event?.currentTarget || event?.target
      if (!img) return
      const activeCover = this.getActiveCoverIdentity()
      if (activeCover.image !== img) return
      if (coverEvent && (coverEvent.owner !== activeCover.owner || coverEvent.key !== activeCover.key)) return
      if (this.usesResourceLibraryCoverFallback) {
        const currentKey = this.mediaCoverKey()
        // Element identity is the ownership check: detached active images remain valid,
        // while replaced images cannot advance the current fallback FSM.
        if (activeCover.key !== currentKey) return
        if (this.resourceLibraryCoverFallbackImage !== img || this.resourceLibraryCoverFallbackKey !== currentKey) {
          this.resourceLibraryCoverFallbackVisible = false
          this.resourceLibraryCoverFallbackImage = img
          this.resourceLibraryCoverFallbackKey = currentKey
        }
      }
      applyCoverFallback(img, {
        themeCoverPath: resolveCover(this.type, { themeId: this.getCurrentThemePack() })
      })
      this.resourceLibraryCoverFallbackVisible = img.dataset.coverFallbackStep === 'end'
    },
    
    /**
     * 异步加载伪装图片
     * @param {string} imagePath - 原始图片路径
     */
    async loadDisguiseImage(imagePath) {
      return this.loadDisguiseValue('disguiseImageCache', imagePath, () => (
        disguiseManager.getRandomDisguiseImage(imagePath)
      ), '加载伪装图片失败')
    },
    
    /**
     * 异步加载伪装文字
     * @param {string} itemId - 项目ID
     */
    async loadDisguiseText(itemId) {
      return this.loadDisguiseValue('disguiseTextCache', itemId, () => (
        disguiseManager.getRandomDisguiseText()
      ), '加载伪装文字失败')
    },
    
    /**
     * 异步加载标签伪装
     * @param {string} tagName - 标签名称
     */
    async loadDisguiseTag(tagName) {
      return this.loadDisguiseValue('disguiseTagCache', tagName, () => (
        disguiseManager.getDisguiseTag(tagName)
      ), '加载标签伪装失败')
    },

    canStartDisguiseRequest() {
      return !this.legacySideEffectsDisposed
        && !this.aggregateReadOnly
        && this.disguiseModeState
    },

    isDisguiseRequestCurrent(generation) {
      return this.canStartDisguiseRequest()
        && this.disguiseCacheGeneration === generation
    },

    retireDisguiseRequests() {
      this.disguiseCacheGeneration += 1
      this.pendingDisguiseRequests.clear()
    },

    loadDisguiseValue(cacheName, key, request, errorLabel) {
      if (!this.canStartDisguiseRequest()) return Promise.resolve(undefined)
      const cacheKey = String(key)
      const cache = this[cacheName]
      if (Object.prototype.hasOwnProperty.call(cache, cacheKey)) {
        return Promise.resolve(cache[cacheKey])
      }

      const requestKey = cacheName + ':' + cacheKey
      const existing = this.pendingDisguiseRequests.get(requestKey)
      if (existing) return existing

      const generation = this.disguiseCacheGeneration
      let pending
      pending = Promise.resolve()
        .then(() => {
          if (!this.isDisguiseRequestCurrent(generation)) return undefined
          return request()
        })
        .then(value => {
          if (!this.isDisguiseRequestCurrent(generation)) return undefined
          this[cacheName][cacheKey] = value
          return value
        })
        .catch(error => {
          if (this.isDisguiseRequestCurrent(generation)) {
            console.error('MediaCard: ' + errorLabel + ':', error)
          }
          return undefined
        })
        .finally(() => {
          if (this.pendingDisguiseRequests.get(requestKey) === pending) {
            this.pendingDisguiseRequests.delete(requestKey)
          }
        })
      this.pendingDisguiseRequests.set(requestKey, pending)
      return pending
    },
    
    /**
     * 更新伪装模式状态
     */
    updateDisguiseModeState() {
      const newState = isDisguiseModeEnabled()
      if (this.disguiseModeState !== newState) {
        //console.log('MediaCard: 伪装模式状态变化:', this.disguiseModeState, '->', newState)
        this.disguiseModeState = newState
        
        // 清除所有伪装缓存
        this.clearDisguiseCaches()
      }
    },
    
    /**
     * 清除所有伪装相关的缓存
     */
    clearDisguiseCaches() {
      this.retireDisguiseRequests()
      this.disguiseImageCache = {}
      this.disguiseTextCache = {}
      this.disguiseTagCache = {}
    },
    
    /**
     * 监听 localStorage 变化
     */
    handleStorageChange(event) {
      if (event.key === 'butter-manager-settings') {
        //console.log('MediaCard: 检测到设置变化，更新伪装模式状态')
        this.updateDisguiseModeState()
      }
    },
    
    /**
     * 从截图文件夹读取第一张图片作为封面
     * 仅用于游戏类型，且没有 coverPath 时
     */
    async loadScreenshotAsCover(
      operationId = this.screenshotCoverOperationId,
      identity = this.getScreenshotCoverOperationIdentity()
    ) {
      const isCurrent = () => this.isScreenshotCoverOperationCurrent(operationId, identity)
      if (!isCurrent()) return

      // 需要 Electron 环境
      if (!this.isElectronEnvironment || !window.electronAPI || !window.electronAPI.listImageFiles) {
        return
      }
      
      try {
        // 获取游戏截图文件夹路径
        const screenshotFolderPath = await getGameScreenshotFolderPath(
          identity.itemId,
          identity.itemName,
          this.isElectronEnvironment,
          { readOnly: true }
        )
        if (!isCurrent()) return
        
        // 列出截图文件夹中的图片文件
        const result = await window.electronAPI.listImageFiles(screenshotFolderPath)
        if (!isCurrent()) return
        
        if (result.success && result.files && result.files.length > 0) {
          // 使用第一张图片作为封面
          const firstImage = result.files[0]
          this.screenshotCoverPath = firstImage
        } else {
          // 截图文件夹不存在或为空，使用默认图片（screenshotCoverPath 保持为 null）
          this.screenshotCoverPath = null
        }
      } catch (error) {
        if (!isCurrent()) return
        console.warn('[MediaCard] 读取截图文件夹失败:', error)
        this.screenshotCoverPath = null
      }
    }
    
  },
  created() {
    this.disguiseModeState = isDisguiseModeEnabled()

    // Read the shared modern session projection in read-only aggregate cards too;
    // this does not register a second listener or mutate the item.
    if (typeof window.electronAPI?.launchGameSession === 'function') {
      this.gameRunningStore = useGameRunningStore()
    }
    // 主题资产租约：只 acquire 一次（getter 内仅只读 getThemePack，不重复 acquire）
    this._releaseThemeLease = acquireThemeAssets()
  },
  mounted() {
    // 初始化伪装模式状态
    this.disguiseModeState = isDisguiseModeEnabled()
    
    // 监听 storage 事件以响应设置变化
    window.addEventListener('storage', this.handleStorageChange)
    
    // 由于 storage 事件不会在同一标签页触发，我们需要使用自定义事件
    window.addEventListener('disguise-mode-changed', this.updateDisguiseModeState)
    
    // 如果资源正在运行且配置了运行状态显示，启动定时器实时更新会话时长显示
    if (!this.aggregateReadOnly) this.startLegacyCardSideEffects()
  },
  beforeUpdate() {
    if (typeof document === 'undefined') return
    const previousRootRef = this.$refs.cardRoot || this.$refs.aggregateCardRenderer || this.$refs.resourceLibraryCardRenderer
    const previousRoot = this.getCardRootElement(previousRootRef)
    this.focusedCardRootBeforeUpdate = previousRoot && document.activeElement === previousRoot ? previousRoot : null
  },
  updated() {
    const previousRoot = this.focusedCardRootBeforeUpdate
    this.focusedCardRootBeforeUpdate = null
    if (!previousRoot) return
    const currentRoot = this.getCardRootElement(this.getActiveCardRootRef())
    if (currentRoot && currentRoot !== previousRoot) currentRoot.focus?.()
  },
  beforeUnmount() {
    this.legacySideEffectsDisposed = true
    this.retireDisguiseRequests()
    this.invalidateScreenshotCoverOperation()
    this.cancelScheduledLegacySideEffects()

    // 清理事件监听器
    window.removeEventListener('storage', this.handleStorageChange)
    window.removeEventListener('disguise-mode-changed', this.updateDisguiseModeState)

    // 清理会话时长更新定时器
    if (this.sessionUpdateTimer) {
      clearInterval(this.sessionUpdateTimer)
      this.sessionUpdateTimer = null
    }

    // 释放主题资产租约（幂等；保留以上全部既有清理）
    if (this._releaseThemeLease) {
      this._releaseThemeLease()
      this._releaseThemeLease = null
    }
  },
  watch: {
    // 监听 isRunning 变化，动态启动/停止定时器
    isRunning(newVal) {
      if (this.aggregateReadOnly) return
      const config = getCardDisplayConfig(this.item)
      const hasRunningStatus = config?.stats?.some(stat => stat.showRunningStatus)
      if (hasRunningStatus) {
        if (newVal && !this.sessionUpdateTimer) {
          // 资源开始运行，启动定时器
          this.sessionUpdateTimer = setInterval(() => {
            this.updateTrigger = Date.now()
          }, 1000)
        } else if (!newVal && this.sessionUpdateTimer) {
          // 资源停止运行，清理定时器
          clearInterval(this.sessionUpdateTimer)
          this.sessionUpdateTimer = null
        }
      }
    },
    // 监听 item 变化，重新加载截图封面
    item: {
      handler() {
        this.resetResourceLibraryCoverFallback()
        this.scheduleScreenshotCoverLoad(true)
      },
      immediate: false
    },
    type() {
      this.resetResourceLibraryCoverFallback()
      this.scheduleScreenshotCoverLoad(true)
    },
    coverImagePath() {
      this.resetResourceLibraryCoverFallback()
      if (getFieldValue(this.item?.coverPath)) this.invalidateScreenshotCoverOperation(true)
    },
    isCanonicalGameResource: {
      handler() {
        this.scheduleScreenshotCoverLoad(true)
      },
      flush: 'sync',
    },
    themePack(newTheme, oldTheme) {
      if (newTheme !== oldTheme) {
        this.resetResourceLibraryCoverFallback()
      }
    },
    resourceLibraryPresentation() {
      this.resetResourceLibraryCoverFallback()
    },
    aggregateReadOnly(newValue) {
      this.retireDisguiseRequests()
      this.resetResourceLibraryCoverFallback()
      if (newValue) {
        this.invalidateScreenshotCoverOperation()
        this.cancelScheduledLegacySideEffects()
        if (this.sessionUpdateTimer) {
          clearInterval(this.sessionUpdateTimer)
          this.sessionUpdateTimer = null
        }
        return
      }
      this.startLegacyCardSideEffects()
    }
  }
}
</script>

<style scoped src="../styles/components/media-card-tokens.css"></style>
