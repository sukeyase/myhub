<template>
  <fun-card
    class="media-card"
    :class="[
      aggregateReadOnly ? '' : ratingBorderClass,
      {
        'selected': !aggregateReadOnly && isSelected,
        'media-card--resource-library': resourceLibraryPresentation,
        'media-card--resource-library-detail-selected': resourceLibraryPresentation && !aggregateReadOnly && isDetailSelected,
        'media-card--resource-library-multi-selected': resourceLibraryPresentation && !aggregateReadOnly && isMultiSelectMode && isSelected,
        'media-card--aggregate-readonly': aggregateReadOnly,
        'media-card--aggregate-readonly-detail-selected': aggregateReadOnly && isDetailSelected,
      },
    ]"
    :data-type="type"
    :role="aggregateReadOnly || resourceLibraryPresentation ? 'group' : undefined"
    :tabindex="aggregateReadOnly || resourceLibraryPresentation ? 0 : undefined"
    :aria-label="aggregateReadOnly ? (aggregateCardAccessibleLabel || undefined) : (resourceLibraryPresentation ? (cardTitle || displayName) : undefined)"
    :aria-current="resourceLibraryPresentation && isDetailSelected ? 'true' : undefined"
    :style="{ '--card-scale': scale / 100 }"
    :bordered="false"
    :shadow="false"
    :clickable="true"
    @click="handleCardClick"
    @contextmenu="handleCardContextMenu"
    @keydown="handleCardKeydown"
    @dragstart.prevent
  >
    <div class="media-image" :class="{ 'media-image--default-cover': resourceLibraryDefaultCover }">
      <img
        :key="mediaCoverKey()"
        ref="resourceLibraryCoverImage"
        :src="resolveImage(coverImagePath)"
        :alt="itemName"
        loading="lazy"
        draggable="false"
        @error="handleImageError"
      >
      <div
        v-if="usesResourceLibraryCoverFallback
          && resourceLibraryCoverFallbackVisible
          && resourceLibraryCoverFallbackKey === mediaCoverKey()"
        class="resource-library-cover-fallback"
        role="img"
        :aria-label="resourceCoverFallbackLabel"
      >
        <AppIcon :name="resolveIconKey(type)" decorative size="28" />
        <span>{{ resourceCoverFallbackLabel }}</span>
      </div>
      <!-- 多选框 -->
      <div v-if="!aggregateReadOnly && isMultiSelectMode" class="multi-select-checkbox">
        <input 
          type="checkbox" 
          :checked="isSelected"
          :aria-label="resourceLibraryPresentation ? (cardTitle || displayName) : undefined"
          @change="resourceLibraryPresentation && $emit('toggle-select')"
          @click.stop
        >
      </div>
      <!-- 动态徽章 -->
      <div v-if="!aggregateReadOnly && badgeText && scale >= 30 && !(resourceLibraryPresentation && resourceLibrarySummaryOnly)" class="media-badge">
        {{ badgeText }}
      </div>
      <!-- 左上角标识容器（文件丢失 + 压缩包） -->
      <div v-if="!aggregateReadOnly && (showFileError || showArchiveIcon)" class="top-left-indicators">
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
      <div v-if="!aggregateReadOnly && type === 'folder'" class="folder-indicator" title="文件夹">
        <AppIcon name="folder" decorative size="16" />
      </div>
      <!-- Phase 16: 媒体组标识 -->
      <div v-if="!aggregateReadOnly && groupBadge" class="group-badge" :title="groupBadge" @click.stop="handleGroupBadgeClick">
        <AppIcon name="link" decorative size="14" />
      </div>
      <!-- 收藏标识 -->
      <div v-if="!aggregateReadOnly && itemIsFavorite && !isMultiSelectMode" class="favorite-indicator" title="已收藏">
        <AppIcon name="star-filled" decorative size="16" />
      </div>
      <div class="media-overlay" v-if="!aggregateReadOnly && showActionButton && !isMultiSelectMode && !(resourceLibraryPresentation && resourceLibrarySummaryOnly)">
        <button
          v-if="resourceLibraryPresentation"
          type="button"
          class="action-button resource-library-action"
          :aria-label="resourceActionAriaLabel"
          @click.stop="emitResourceAction"
          @keydown.enter.stop.prevent="emitResourceAction"
          @keydown.space.stop.prevent="emitResourceAction"
        >
          <span class="action-icon"><AppIcon :name="resolveIconKey(actionIcon)" decorative size="18" /></span>
        </button>
        <div v-else class="action-button" @click.stop="$emit('action', item)">
          <span class="action-icon"><AppIcon :name="resolveIconKey(actionIcon)" decorative size="18" /></span>
        </div>
      </div>
    </div>
    <div class="media-info">
      <h3 class="media-title" v-if="aggregateReadOnly || scale >= 30 || (cardDisplayConfig?.showExeIcon && exeIcon && scale >= 20)">
        <img 
          v-if="!aggregateReadOnly && cardDisplayConfig?.showExeIcon && exeIcon && scale >= 20"
          :src="exeIcon" 
          class="exe-icon"
          alt=""
          loading="lazy"
          draggable="false"
        >
        <span
          v-if="aggregateReadOnly || scale >= 30"
          :class="{ 'media-title-text': aggregateReadOnly }"
          :title="aggregateReadOnly ? aggregateCardTitle : (resourceLibraryPresentation ? (cardTitle || displayName) : undefined)"
          :style="aggregateReadOnly ? undefined : { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }"
        >{{ aggregateReadOnly ? aggregateCardTitle : (cardTitle || displayName) }}</span>
      </h3>

      <div v-if="resourceLibraryPresentation && !aggregateReadOnly && (!resourceLibrarySummaryOnly || showFileError)" class="resource-library-meta" data-testid="resource-library-meta">
        <span v-if="!resourceLibrarySummaryOnly" class="resource-library-type">{{ resourceLibraryTypeLabel }}</span>
        <span v-if="!resourceLibrarySummaryOnly && resourceLibraryMeta" class="resource-library-meta-value">{{ resourceLibraryMeta }}</span>
        <span v-if="showFileError" class="resource-library-availability">{{ resourceUnavailableLabel }}</span>
      </div>
      <p v-if="aggregateReadOnly && aggregateTypeCaption" class="aggregate-type-label" data-testid="aggregate-type-label">
        {{ aggregateTypeCaption }}
      </p>
      <template v-if="!resourceLibrarySummaryOnly && !aggregateReadOnly">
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
          <div class="media-actors" v-if="getSpecialItemValue(specialItem) && scale >= 50">
            <span class="actors-label">{{ specialItem.label }}</span>
            <span class="actors-list">{{ formatSpecialItem(specialItem) }}</span>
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
              v-if="stat.rendered"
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
      <div class="media-tags" v-if="aggregateReadOnly && displayTags.length > 0">
        <template v-for="(tag, tagIndex) in displayTags.slice(0, maxDisplayTags)" :key="tagIndex + '::' + tag">
          <span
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
        </template>
        <span v-if="displayTags.length > maxDisplayTags" class="media-tag-more">+{{ displayTags.length - maxDisplayTags }}</span>
      </div>
    </div>
  </fun-card>
</template>

<script>
import { formatPlayTime, formatLastPlayed, formatDuration, formatVideoDuration } from '../utils/formatters'
import AppIcon from './common/AppIcon.vue'
import { resolveIconKey } from '../utils/iconRegistry'
import i18n from '../locales'
import { useGameRunningStore } from '../stores/game-running'
import disguiseManager from '../utils/DisguiseManager'
import { isDisguiseModeEnabled } from '../utils/disguiseMode'
import { getGameScreenshotFolderPath } from '../composables/game/useGameScreenshot'
import { ResourceField } from '@resources/base/ResourceField.ts'
import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import coverManager from '../utils/CoverManager.ts'
import { resolveCover } from '../utils/themeRuntime'
import { applyCoverFallback } from '../utils/coverFallback'
import { acquireThemeAssets, getThemePack, getThemePackRef } from '../composables/themeAssets/useThemeAssets'

/**
 * 安全获取资源属性值的辅助函数
 * 如果属性是 ResourceField，返回其 value；否则直接返回属性值
 * @param {any} field - 可能是 ResourceField 或普通值
 * @returns {any} 字段的实际值
 */
function getFieldValue(field) {
  if (field instanceof ResourceField) {
    let result = field.value
    
    // 如果提取的值仍然是 ResourceField 对象，递归提取（处理嵌套情况）
    if (result instanceof ResourceField) {
      console.warn('[getFieldValue] 检测到嵌套 ResourceField，递归提取')
      result = getFieldValue(result)
    }
    
    return result
  }
  
  return field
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

/**
 * 获取资源类的显示文本配置
 * 注意：虽然静态方法的多态由编译时类型决定，但这里通过 item.constructor
 * 获取的是运行时的实际构造函数，所以能正确调用子类的静态方法
 * 
 * 这是因为：
 * - item.constructor 指向创建该实例的实际类（运行时类型）
 * - 例如：new Game() 创建的实例，item.constructor 就是 Game
 * - 调用 item.constructor.getDisplayTexts() 等同于调用 Game.getDisplayTexts()
 * 
 * @param item - 资源实例
 * @returns 显示文本配置
 */
function getDisplayTexts(item) {
  // 通过 item.constructor 获取运行时的实际构造函数
  // 这样可以绕过 TypeScript 的编译时类型检查，实现真正的运行时多态
  if (item && item.constructor && typeof item.constructor.getDisplayTexts === 'function') {
    // 直接调用构造函数上的静态方法（运行时类型）
    return item.constructor.getDisplayTexts()
  }
  // 否则返回默认配置
  return BaseResources.getDisplayTexts()
}

/**
 * 获取资源类的卡片显示配置
 * @param item - 资源实例
 * @returns 卡片显示配置
 */
function getCardDisplayConfig(item) {
  if (!item) {
    return null
  }
  
  if (item.constructor) {
    // 优先使用 getCardDisplayConfig 静态方法
    if (typeof item.constructor.getCardDisplayConfig === 'function') {
      const methodResult = item.constructor.getCardDisplayConfig()
      // 如果方法返回的不是 null，使用方法的返回值
      if (methodResult !== null) {
        return methodResult
      }
    }
    // 如果方法返回 null 或不存在，尝试直接访问 cardDisplayConfig 静态属性
    if (item.constructor.cardDisplayConfig) {
      return item.constructor.cardDisplayConfig
    }
    // 检查原型链
    let proto = Object.getPrototypeOf(item.constructor)
    while (proto && proto !== Object) {
      if (proto.cardDisplayConfig) {
        return proto.cardDisplayConfig
      }
      proto = Object.getPrototypeOf(proto)
    }
  }
  return null
}

/**
 * 获取嵌套字段值（支持 'developers.0' 这样的路径）
 * @param item - 资源实例
 * @param fieldPath - 字段路径
 * @returns 字段值
 */
function getNestedFieldValue(item, fieldPath) {
  if (!item || !fieldPath) return null
  
  const parts = fieldPath.split('.')
  let value = item
  
  for (const part of parts) {
    if (value == null) return null
    value = getFieldValue(value[part])
  }
  
  return value
}

/**
 * 从字段列表中获取第一个有值的字段
 * @param item - 资源实例
 * @param fields - 字段名列表
 * @returns 第一个有值的字段值
 */
function getFirstAvailableField(item, fields) {
  if (!fields || !Array.isArray(fields)) return null
  
  for (const field of fields) {
    const value = getNestedFieldValue(item, field)
    if (value != null && value !== '') {
      return value
    }
  }
  return null
}

export default {
  name: 'MediaCard',
  components: { AppIcon },
  props: {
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
  emits: ['click', 'contextmenu', 'action', 'toggle-select', 'tag-click', 'group-badge-click'],
  data() {
    return {
      imageCache: {},
      disguiseImageCache: {}, // 伪装图片缓存
      disguiseTextCache: {}, // 伪装文字缓存
      disguiseTagCache: {}, // 伪装标签缓存
      disguiseModeState: false, // 伪装模式状态，用于触发响应式更新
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
      legacySideEffectsDisposed: false
    }
  },
  computed: {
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
    
    // 获取卡片显示配置
    cardDisplayConfig() {
      return getCardDisplayConfig(this.item)
    },
    
    // 获取标题（根据配置，默认使用 name）
    cardTitle() {
      const config = this.cardDisplayConfig
      if (config && config.title) {
        return getNestedFieldValue(this.item, config.title)
      }
      // 默认使用 name 字段
      return getFieldValue(this.item.name)
    },
    
    // 获取副标题（根据配置）
    cardSubtitle() {
      const config = this.cardDisplayConfig
      if (!config || !config.subtitle) return null
      const value = getNestedFieldValue(this.item, config.subtitle)
      
      // 如果没有值或值为空，返回 null（不显示）
      if (value == null || value === '') return null
      
      // 如果是数组，返回数组（用于标签显示）
      if (Array.isArray(value)) {
        return value.length > 0 ? value : null
      }
      
      // 字符串直接返回
      return String(value)
    },
    
    // 获取额外信息（根据配置，替代原来的 tertiary）
    cardExtra() {
      const config = this.cardDisplayConfig
      if (!config || !config.extra) return null
      
      const value = getNestedFieldValue(this.item, config.extra)
      
      // 如果没有值或值为空，返回 null（不显示）
      if (value == null || value === '') return null
      
      // 如果是数组，返回数组（用于标签显示）
      if (Array.isArray(value)) {
        return value.length > 0 ? value : null
      }
      
      // 字符串直接返回
      return String(value)
    },
    
    // 获取描述（根据配置，如果 subtitle 或 extra 不是 description，则显示 description）
    cardDescription() {
      const config = this.cardDisplayConfig
      // 如果没有配置，使用默认的 description 字段
      if (!config) {
        return getFieldValue(this.item.description)
      }
      
      // 如果 subtitle 或 extra 已经是 description，就不重复显示
      if (config.subtitle === 'description' || config.extra === 'description') {
        return null
      }
      
      // 否则显示 description 字段
      const desc = getFieldValue(this.item.description)
      return desc && desc !== '' ? desc : null
    },
    
    // 获取最大标签显示数量
    maxDisplayTags() {
      const config = this.cardDisplayConfig
      return config?.maxTags || 3
    },
    
    // 获取特殊项列表
    cardSpecialItems() {
      const config = this.cardDisplayConfig
      return config?.specialItems || []
    },
    
    // 获取进度条配置
    cardProgress() {
      const config = this.cardDisplayConfig
      return config?.progress || null
    },
    
    // 获取进度条值
    cardProgressValue() {
      const progress = this.cardProgress
      if (!progress) return null
      const value = getNestedFieldValue(this.item, progress.field)
      return value != null ? Number(value) : 0
    },
    
    // 获取进度条文本
    cardProgressText() {
      const progress = this.cardProgress
      if (!progress || !progress.textField) return null
      const value = getNestedFieldValue(this.item, progress.textField)
      const progressValue = this.cardProgressValue
      const unit = progress.unit || '%'
      return value || `${progressValue}${unit}`
    },
    
    // 获取统计信息列表（已渲染）
    cardStats() {
      const config = this.cardDisplayConfig
      if (!config || !config.stats || !Array.isArray(config.stats)) {
        return []
      }
      
      return config.stats.map(statConfig => {
        const fieldValue = getNestedFieldValue(this.item, statConfig.field)
        let displayValue = fieldValue
        if (
          this.isRunning &&
          statConfig.field === 'playTime' &&
          typeof window.electronAPI?.launchGameSession === 'function' &&
          this.gameRunningStore
        ) {
          const resourceRef = getGameSessionResourceRef(this.item)
          if (resourceRef) {
            const numericFallback = typeof fieldValue === 'number' ? fieldValue : Number(fieldValue)
            const fallbackPlayTime = Number.isFinite(numericFallback) && numericFallback >= 0 ? numericFallback : 0
            displayValue = this.gameRunningStore.getGameSessionDisplayPlayTime(resourceRef, fallbackPlayTime)
          }
        }
        let rendered = ''
        
        if (statConfig.render) {
          // 使用自定义渲染函数
          rendered = statConfig.render(displayValue, this.item)
        } else if (statConfig.formatter) {
          // 使用格式化函数
          const formatter = this[statConfig.formatter]
          if (typeof formatter === 'function') {
            rendered = formatter(displayValue)
          } else {
            rendered = String(displayValue || '')
          }
        } else {
          // 默认显示
          rendered = String(displayValue || '')
        }
        
        return {
          ...statConfig,
          rendered,
          value: displayValue
        }
      }).filter(stat => {
        const hasEmptyValue = stat.value === null || stat.value === undefined || stat.value === ''
        const keepsRunningStatus = stat.showRunningStatus && this.isRunning
        const hidesEmptyValue = stat.hideWhenEmpty && hasEmptyValue && !keepsRunningStatus
        return !hidesEmptyValue && stat.rendered !== '' && stat.rendered != null
      })
    },
    
    // 获取显示的标签（支持伪装模式和配置）
    displayTags() {
      const config = this.cardDisplayConfig
      const tagsField = config?.tags || 'tags'
      const tags = getNestedFieldValue(this.item, tagsField)
      
      if (!tags || tags.length === 0) {
        return []
      }
      
      // 依赖 disguiseModeState 以确保响应式更新
      const disguiseModeEnabled = this.disguiseModeState
      //console.log(`[displayTags] 伪装模式状态: ${disguiseModeEnabled}, 项目ID: ${getFieldValue(this.item.id)}, 原始标签:`, tags)
      
      if (disguiseModeEnabled) {
        // 为每个标签使用全局伪装方法（确保在所有地方显示一致）
        // 使用缓存，如果缓存中没有则异步加载
        const disguisedTags = tags.map(tag => {
          // 检查标签缓存
          if (this.disguiseTagCache[tag]) {
            return this.disguiseTagCache[tag]
          }
          
          // 异步加载标签伪装（不阻塞渲染）
          this.loadDisguiseTag(tag)
          return tag // 先返回原始标签，等异步加载完成后再更新
        })
        
        // console.log(`[displayTags] 最终伪装标签:`, disguisedTags)
        return disguisedTags
      }
      
      // console.log(`[displayTags] 伪装模式未启用，返回原始标签:`, tags)
      return tags
    },
    badgeText() {
      const config = this.cardDisplayConfig
      
      // 优先使用配置的 badge
      if (config && config.badge) {
        // folderSize 可能是普通属性，不是 ResourceField
        // 先尝试直接访问，如果是 ResourceField 就用 getFieldValue，否则直接使用
        let fieldValue = null
        const rawField = this.item[config.badge.field]
        
        if (rawField != null) {
          // 如果是 ResourceField，使用 getFieldValue 提取值
          if (rawField instanceof ResourceField) {
            fieldValue = getFieldValue(rawField)
          } else {
            // 否则直接使用
            fieldValue = rawField
          }
        }
        
        // 如果直接访问失败，尝试用 getNestedFieldValue（支持嵌套路径）
        if (fieldValue == null) {
          fieldValue = getNestedFieldValue(this.item, config.badge.field)
        }
        
        if (config.badge.render) {
          // 使用自定义渲染函数
          const result = config.badge.render(fieldValue, this.item)
          return result
        } else if (config.badge.formatter) {
          // 使用格式化函数
          const formatter = this[config.badge.formatter]
          if (typeof formatter === 'function') {
            return formatter(fieldValue)
          }
        }
        
        // 如果没有格式化函数，返回字段值
        return fieldValue != null ? String(fieldValue) : ''
      }
      
      // 如果没有配置 badge，则不显示徽章
      return ''
    },
    showFileError() {
      // 优先使用 item.fileExists（如果存在），否则使用 prop 的 fileExists
      // 这样可以避免 prop 默认值导致的误判
      const itemFileExists = getFieldValue(this.item?.fileExists)
      const fileExistsValue = itemFileExists !== undefined ? itemFileExists : this.fileExists
      const shouldShow = ['game', 'audio', 'image', 'singleimage', 'novel', 'video', 'folder', 'anime'].includes(this.type) && fileExistsValue === false
      return shouldShow
    },
    isArchive() {
      if (this.type === 'game') {
        const isArchive = getFieldValue(this.item?.isArchive)
        const executablePath = getExecutablePath(this.item)
        return isArchive || (executablePath && this.isArchiveFile(executablePath))
      } else if (this.type === 'image') {
        const isArchive = getFieldValue(this.item?.isArchive)
        const folderPath = getFieldValue(this.item?.folderPath)
        return isArchive || (folderPath && this.isArchiveFile(folderPath))
      }
      return false
    },
    showArchiveIcon() {
      return (this.type === 'game' || this.type === 'image') && this.isArchive
    },
    // 获取 exe 图标
    exeIcon() {
      const config = this.cardDisplayConfig
      // 只有配置了 showExeIcon 才显示
      if (!config?.showExeIcon) {
        return null
      }
      
      const executablePath = getExecutablePath(this.item)
      if (!executablePath) {
        return null
      }
      
      // 检查是否为 exe 文件
      const ext = executablePath.toLowerCase().split('.').pop()
      if (ext !== 'exe') {
        return null
      }
      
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
    // 根据评分获取边框类名
    ratingBorderClass() {
      const rating = getFieldValue(this.item?.rating)
      if (!rating || rating < 1 || rating > 5) {
        return '' // 没有评分或评分无效时返回空，保持原样
      }
      return `rating-border-${rating}`
    },
    // 获取封面图片路径
    // 优先使用 coverPath，如果没有则从截图文件夹读取第一张图片，最后使用默认图片
    coverImagePath() {
      // 单图类型：直接使用图片自身（resourcePath）作为封面
      if (this.type === 'singleimage') {
        const resourcePath = getFieldValue(this.item.resourcePath)
        return resourcePath || ''
      }
      
      // 优先使用 coverPath
      const coverPath = getFieldValue(this.item.coverPath)
      
      if (coverPath) {
        return coverPath
      }
      
      // 如果是游戏类型且没有封面，尝试使用从截图文件夹读取的图片
      if (this.type === 'game' && this.screenshotCoverPath) {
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
        && this.type === 'game'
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
        || this.type !== 'game'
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

      if (this.type === 'game' && !getFieldValue(this.item.coverPath)) {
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
      const config = this.cardDisplayConfig
      const tagsField = config?.tags || 'tags'
      const tags = getNestedFieldValue(this.item, tagsField)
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
      this.$emit('group-badge-click', this.groupBadge)
    },
    emitResourceAction(event) {
      if (event) {
        try { event.stopPropagation() } catch (_) { /* ignore */ }
      }
      if (this.aggregateReadOnly) return
      this.$emit('action', this.item)
    },
    // 获取特殊项的值
    getSpecialItemValue(specialItem) {
      const value = getNestedFieldValue(this.item, specialItem.field)
      if (specialItem.isArray) {
        return Array.isArray(value) && value.length > 0 ? value : null
      }
      return value != null && value !== '' ? value : null
    },
    
    // 格式化特殊项显示
    formatSpecialItem(specialItem) {
      const value = getNestedFieldValue(this.item, specialItem.field)
      if (!value) return ''
      
      if (specialItem.isArray && Array.isArray(value)) {
        const maxItems = specialItem.maxArrayItems || 2
        const join = specialItem.arrayJoin || ', '
        const displayItems = value.slice(0, maxItems)
        let result = displayItems.join(join)
        if (value.length > maxItems) {
          result += `等${value.length}人`
        }
        return result
      }
      
      return String(value)
    },
    formatPlayTime,
    // 包装 formatLastPlayed，使其使用配置
    formatLastPlayed(dateString) {
      const texts = getDisplayTexts(this.item)
      if (!dateString) return texts.neverAccessed
      return formatLastPlayed(dateString, texts)
    },
    formatReadTime(seconds) {
      if (!seconds) return '未阅读'
      return formatPlayTime(seconds)
    },
    formatLastRead(dateString) {
      const texts = getDisplayTexts(this.item)
      if (!dateString) return texts.neverAccessed
      const date = new Date(dateString)
      const now = new Date()
      const diffTime = Math.abs(now - date)
      const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24))
      const diffHours = Math.floor(diffTime / (1000 * 60 * 60))
      const diffMinutes = Math.floor(diffTime / (1000 * 60))
      
      if (diffDays === 0) {
        if (diffMinutes < 1) return texts.justAccessed
        if (diffMinutes < 60) return `${diffMinutes}分钟前`
        if (diffHours < 24) return `${diffHours}小时前`
      }
      
      if (diffDays === 1) return texts.yesterdayAccessed
      if (diffDays < 7) return `${diffDays}天前`
      if (diffDays < 30) return `${Math.floor(diffDays / 7)}周前`
      return this.formatDateTime(date)
    },
    formatViewCount(count) {
      if (!count || count === 0) return '未浏览'
      return `已浏览 ${count} 次`
    },
    formatLastViewed(dateString) {
      const texts = getDisplayTexts(this.item)
      if (!dateString) return texts.neverAccessed
      const date = new Date(dateString)
      const now = new Date()
      const diffTime = Math.abs(now - date)
      const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24))
      const diffHours = Math.floor(diffTime / (1000 * 60 * 60))
      const diffMinutes = Math.floor(diffTime / (1000 * 60))
      
      if (diffDays === 0) {
        if (diffMinutes < 1) return `刚刚${texts.accessAction}`
        if (diffMinutes < 60) return `${diffMinutes}分钟前${texts.accessAction}`
        if (diffHours < 24) return `${diffHours}小时前${texts.accessAction}`
      }
      
      if (diffDays === 1) return `昨天${texts.accessAction}`
      if (diffDays < 7) return `${diffDays}天前${texts.accessAction}`
      if (diffDays < 30) return `${Math.floor(diffDays / 7)}周前${texts.accessAction}`
      return this.formatDateTime(date)
    },
    formatLastWatched(dateString) {
      const texts = getDisplayTexts(this.item)
      if (!dateString) return texts.neverAccessed
      const date = new Date(dateString)
      const now = new Date()
      const diffTime = Math.abs(now - date)
      const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24))
      const diffHours = Math.floor(diffTime / (1000 * 60 * 60))
      const diffMinutes = Math.floor(diffTime / (1000 * 60))
      
      if (diffDays === 0) {
        if (diffMinutes < 1) return `刚刚${texts.accessAction}`
        if (diffMinutes < 60) return `${diffMinutes}分钟前${texts.accessAction}`
        if (diffHours < 24) return `${diffHours}小时前${texts.accessAction}`
      }
      
      if (diffDays === 1) return `昨天${texts.accessAction}`
      if (diffDays < 7) return `${diffDays}天前${texts.accessAction}`
      if (diffDays < 30) return `${Math.floor(diffDays / 7)}周前${texts.accessAction}`
      return this.formatDateTime(date)
    },
    formatAddedDate(dateString) {
      if (!dateString) return ''
      
      const date = new Date(dateString)
      const now = new Date()
      const diffTime = Math.abs(now.getTime() - date.getTime())
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24))
      
      if (diffDays === 0) return '今天'
      if (diffDays === 1) return '昨天'
      if (diffDays < 7) return `${diffDays}天前`
      if (diffDays < 30) return `${Math.ceil(diffDays / 7)}周前`
      if (diffDays < 365) return `${Math.ceil(diffDays / 30)}个月前`
      return `${Math.ceil(diffDays / 365)}年前`
    },
    formatDuration(minutes) {
      return formatVideoDuration(minutes, '未知时长')
    },
    formatAudioDuration(seconds) {
      return formatDuration(seconds, '未知时长')
    },
    formatDateTime(date) {
      const year = date.getFullYear()
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const day = String(date.getDate()).padStart(2, '0')
      const hours = String(date.getHours()).padStart(2, '0')
      const minutes = String(date.getMinutes()).padStart(2, '0')
      return `${year}-${month}-${day} ${hours}:${minutes}`
    },
    formatWordCount(wordCount) {
      if (!wordCount || wordCount === 0) return '未知字数'
      
      if (wordCount < 1000) {
        return `${wordCount} 字`
      } else if (wordCount < 10000) {
        return `${(wordCount / 1000).toFixed(1)} 千字`
      } else if (wordCount < 100000) {
        return `${(wordCount / 10000).toFixed(1)} 万字`
      } else {
        return `${(wordCount / 10000).toFixed(0)} 万字`
      }
    },
    formatFolderSize(sizeInBytes) {
      if (!sizeInBytes || sizeInBytes === 0) return '未知大小'
      
      const units = ['B', 'KB', 'MB', 'GB', 'TB']
      let size = sizeInBytes
      let unitIndex = 0
      
      while (size >= 1024 && unitIndex < units.length - 1) {
        size /= 1024
        unitIndex++
      }
      
      // 保留1位小数，但如果是整数则不显示小数
      const formattedSize = size % 1 === 0 ? size.toString() : size.toFixed(1)
      return `${formattedSize} ${units[unitIndex]}`
    },
    // 加载 exe 图标（使用全局缓存避免重复加载）
    async loadExeIcon() {
      if (this.aggregateReadOnly || this.legacySideEffectsDisposed) return
      const executablePath = getExecutablePath(this.item)
      if (this.type !== 'game' || !executablePath) {
        return
      }
      
      // 检查是否为 exe 文件
      const ext = executablePath.toLowerCase().split('.').pop()
      if (ext !== 'exe') {
        return
      }
      
      const cacheKey = executablePath
      
      // 检查全局缓存（如果存在）
      if (window.__exeIconCache && window.__exeIconCache[cacheKey]) {
        this.exeIconCache[cacheKey] = window.__exeIconCache[cacheKey]
        this.exeIconLoaded = !this.exeIconLoaded
        return
      }
      
      // 如果已经在本地缓存中，直接返回
      if (this.exeIconCache[cacheKey]) {
        return
      }
      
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
        while (window.__exeIconLoadingQueue.has(cacheKey) && waitCount < 50) {
          await this.waitForExeIconQueue(operationId, 100)
          if (!isCurrent()) return
          waitCount++
          if (window.__exeIconCache && window.__exeIconCache[cacheKey]) {
            this.exeIconCache[cacheKey] = window.__exeIconCache[cacheKey]
            this.exeIconLoaded = !this.exeIconLoaded
            return
          }
        }
        if (window.__exeIconLoadingQueue.has(cacheKey) || !isCurrent()) return

        // Claim only after the wait ends. A stale finally may release only
        // the queue entry that this operation actually claimed.
        window.__exeIconLoadingQueue.add(cacheKey)
        ownsGlobalQueueEntry = true
        const result = await window.electronAPI.getFileIcon(executablePath, 32)
        if (!isCurrent()) return
        if (result.success && result.icon) {
          // 初始化全局缓存
          if (!window.__exeIconCache) {
            window.__exeIconCache = {}
          }
          
          // 保存到全局缓存
          window.__exeIconCache[cacheKey] = result.icon
          
          // 保存到本地缓存
          if (this.$set) {
            this.$set(this.exeIconCache, cacheKey, result.icon)
          } else {
            this.exeIconCache[cacheKey] = result.icon
          }
          
          // 更新加载状态以触发 computed 重新计算
          this.exeIconLoaded = !this.exeIconLoaded
        }
      } catch (error) {
        if (isCurrent()) console.warn('加载 exe 图标失败:', error)
      } finally {
        if (ownsGlobalQueueEntry) window.__exeIconLoadingQueue.delete(cacheKey)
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
    resolveImage(imagePath) {
      // 如果传入的是 ResourceField 对象，提取其 value
      if (imagePath instanceof ResourceField) {
        imagePath = imagePath.value
      }
      
      // 确保 imagePath 是字符串类型
      if (imagePath && typeof imagePath !== 'string') {
        console.warn('[resolveImage] imagePath 不是字符串，尝试转换:', typeof imagePath)
        imagePath = String(imagePath)
      }
      
      // 空值返回默认
      if (!imagePath || (typeof imagePath === 'string' && imagePath.trim() === '')) {
        return this.getDefaultImage()
      }
      
      // 对于图片类型，如果文件不存在，直接返回默认图片（感叹号会通过 showFileError 显示）
      if (this.type === 'image' && this.fileExists === false) {
        return this.getDefaultImage()
      }
      
      // 检查是否启用伪装模式（对所有类型有效）
      // 依赖 disguiseModeState 以确保响应式更新
      if (this.disguiseModeState) {
        // 检查伪装图片缓存
        if (this.disguiseImageCache[imagePath]) {
          return this.disguiseImageCache[imagePath]
        }
        
        // 异步获取伪装图片
        this.loadDisguiseImage(imagePath)
        return this.getDefaultImage() // 先返回默认图片，等异步加载完成
      }
      
      // 网络资源直接返回
      if (typeof imagePath === 'string' && (imagePath.startsWith('http://') || imagePath.startsWith('https://'))) {
        return imagePath
      }
      // 已是 data: 或 file: 直接返回
      if (typeof imagePath === 'string' && (imagePath.startsWith('data:') || imagePath.startsWith('file:'))) {
        return imagePath
      }
      // 命中缓存
      if (this.imageCache[imagePath]) return this.imageCache[imagePath]
      
      // 检查是否是相对路径（使用 coverManager 检查）
      const isRelativePath = !imagePath.includes(':') && !imagePath.startsWith('archive://')
      
      if (isRelativePath) {
        // 相对路径，异步使用 CoverManager 处理
        if (this.isElectronEnvironment && window.electronAPI) {
          coverManager.getCoverUrl(imagePath).then((coverUrl) => {
            this.processImageUrl(coverUrl, imagePath)
          }).catch((error) => {
            console.error('[resolveImage] 获取封面 URL 失败:', error)
            this.processImageUrl(imagePath, imagePath)
          })
        } else {
          this.processImageUrl(imagePath, imagePath)
        }
      } else {
        // 绝对路径，直接处理
        this.processImageUrl(imagePath, imagePath)
      }
      
      // 初次返回默认图，待异步完成后会自动刷新
      return this.imageCache[imagePath] || this.getDefaultImage()
    },
    processImageUrl(coverUrl, cacheKey) {
      // 网络资源直接返回
      if (coverUrl.startsWith('http://') || coverUrl.startsWith('https://')) {
        this.$set ? this.$set(this.imageCache, cacheKey, coverUrl) : (this.imageCache[cacheKey] = coverUrl)
        return
      }
      
      // 已是 data: 或 file: 直接返回
      if (coverUrl.startsWith('data:') || coverUrl.startsWith('file:')) {
        this.$set ? this.$set(this.imageCache, cacheKey, coverUrl) : (this.imageCache[cacheKey] = coverUrl)
        return
      }
      
      // 对于视频和音频，使用专门的缩略图处理方法
      if (this.type === 'video' || this.type === 'audio') {
        // 使用 Electron API 处理缩略图
        if (this.isElectronEnvironment && window.electronAPI && window.electronAPI.readFileAsDataUrl) {
          window.electronAPI.readFileAsDataUrl(coverUrl).then((dataUrl) => {
            if (dataUrl) {
              this.$set ? this.$set(this.imageCache, cacheKey, dataUrl) : (this.imageCache[cacheKey] = dataUrl)
            } else {
              const defaultImage = this.getDefaultImage()
              this.$set ? this.$set(this.imageCache, cacheKey, defaultImage) : (this.imageCache[cacheKey] = defaultImage)
            }
          }).catch(() => {
            const defaultImage = this.getDefaultImage()
            this.$set ? this.$set(this.imageCache, cacheKey, defaultImage) : (this.imageCache[cacheKey] = defaultImage)
          })
        } else if (this.isElectronEnvironment && window.electronAPI && window.electronAPI.getFileUrl) {
          // 使用 getFileUrl API
          window.electronAPI.getFileUrl(coverUrl).then((result) => {
            if (result && result.success) {
              this.$set ? this.$set(this.imageCache, cacheKey, result.url) : (this.imageCache[cacheKey] = result.url)
            } else {
              const defaultImage = this.getDefaultImage()
              this.$set ? this.$set(this.imageCache, cacheKey, defaultImage) : (this.imageCache[cacheKey] = defaultImage)
            }
          }).catch(() => {
            const defaultImage = this.getDefaultImage()
            this.$set ? this.$set(this.imageCache, cacheKey, defaultImage) : (this.imageCache[cacheKey] = defaultImage)
          })
        } else {
          // 降级处理：构建 file:// URL
          const normalizedPath = String(coverUrl).replace(/\\/g, '/')
          const fileUrl = `file:///${normalizedPath}`
          this.$set ? this.$set(this.imageCache, cacheKey, fileUrl) : (this.imageCache[cacheKey] = fileUrl)
        }
      } else {
        // 其他类型的媒体使用原有逻辑
        if (this.isElectronEnvironment && window.electronAPI && window.electronAPI.readFileAsDataUrl) {
          window.electronAPI.readFileAsDataUrl(coverUrl).then((dataUrl) => {
            if (dataUrl) {
              this.$set ? this.$set(this.imageCache, cacheKey, dataUrl) : (this.imageCache[cacheKey] = dataUrl)
            } else {
              const defaultImage = this.getDefaultImage()
              this.$set ? this.$set(this.imageCache, cacheKey, defaultImage) : (this.imageCache[cacheKey] = defaultImage)
            }
          }).catch(() => {
            const defaultImage = this.getDefaultImage()
            this.$set ? this.$set(this.imageCache, cacheKey, defaultImage) : (this.imageCache[cacheKey] = defaultImage)
          })
        } else {
          // 回退：尝试 file://
          const normalizedPath = String(coverUrl).replace(/\\/g, '/')
          const fileUrl = `file:///${normalizedPath}`
          this.$set ? this.$set(this.imageCache, cacheKey, fileUrl) : (this.imageCache[cacheKey] = fileUrl)
        }
      }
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
      const baseKey = `${id ?? ''}::${this.type}::${this.coverImagePath}::${this.getCurrentThemePack()}`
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
      const img = event?.currentTarget || event?.target
      if (!img) return
      if (this.usesResourceLibraryCoverFallback) {
        const currentImage = this.getResourceLibraryCoverImage()
        const currentKey = this.mediaCoverKey()
        // 旧 key 或已移除的图片元素晚到 error 时，不得污染当前资源的终态。
        if (img !== currentImage) return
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
      try {
        const disguiseImage = await disguiseManager.getRandomDisguiseImage(imagePath)
        // 使用Vue的响应式更新
        this.$set ? this.$set(this.disguiseImageCache, imagePath, disguiseImage) : (this.disguiseImageCache[imagePath] = disguiseImage)
        // 强制更新组件
        this.$forceUpdate()
      } catch (error) {
        console.error('MediaCard: 加载伪装图片失败:', error)
      }
    },
    
    /**
     * 异步加载伪装文字
     * @param {string} itemId - 项目ID
     */
    async loadDisguiseText(itemId) {
      // console.log('MediaCard: 开始加载伪装文字，项目ID:', itemId)
      try {
        const disguiseText = await disguiseManager.getRandomDisguiseText()
        // console.log('MediaCard: 获取到伪装文字:', disguiseText)
        // 使用Vue的响应式更新
        this.$set ? this.$set(this.disguiseTextCache, itemId, disguiseText) : (this.disguiseTextCache[itemId] = disguiseText)
        // 强制更新组件
        this.$forceUpdate()
        // console.log('MediaCard: 伪装文字已更新到缓存')
      } catch (error) {
        console.error('MediaCard: 加载伪装文字失败:', error)
      }
    },
    
    /**
     * 异步加载标签伪装
     * @param {string} tagName - 标签名称
     */
    async loadDisguiseTag(tagName) {
      // console.log('MediaCard: 开始加载标签伪装，标签:', tagName)
      try {
        const disguiseTag = await disguiseManager.getDisguiseTag(tagName)
        // console.log('MediaCard: 获取到标签伪装:', disguiseTag)
        // 使用Vue的响应式更新
        this.$set ? this.$set(this.disguiseTagCache, tagName, disguiseTag) : (this.disguiseTagCache[tagName] = disguiseTag)
        // 强制更新组件
        this.$forceUpdate()
        // console.log('MediaCard: 标签伪装已更新到缓存')
      } catch (error) {
        console.error('MediaCard: 加载标签伪装失败:', error)
      }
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
      this.disguiseImageCache = {}
      this.disguiseTextCache = {}
      this.disguiseTagCache = {}
      // 强制组件重新渲染
      this.$forceUpdate()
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
     * 检查文件是否为压缩包
     */
    isArchiveFile(filePath) {
      if (!filePath) {
        return false
      }
      
      if (typeof filePath !== 'string') {
        console.error('[isArchiveFile] filePath 不是字符串类型:', typeof filePath)
        return false
      }
      
      const fileName = filePath.toLowerCase()
      const archiveExtensions = ['.zip', '.rar', '.7z', '.tar', '.gz', '.tar.gz', '.bz2', '.tar.bz2', '.xz', '.tar.xz']
      return archiveExtensions.some(ext => fileName.endsWith(ext))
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
  beforeUnmount() {
    this.legacySideEffectsDisposed = true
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
    themePack(newTheme, oldTheme) {
      if (newTheme !== oldTheme) {
        this.resetResourceLibraryCoverFallback()
      }
    },
    resourceLibraryPresentation() {
      this.resetResourceLibraryCoverFallback()
    },
    aggregateReadOnly(newValue) {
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

<style lang="scss" scoped>
.media-card[data-type] {
  --media-card-surface: var(--bg-card, var(--bg-secondary, #ffffff));
  --media-card-cover-surface: var(--bg-popover, var(--bg-tertiary, #f1f5f9));
  --media-card-border: var(--border-color, #dbe3ec);
  --media-card-accent: var(--color-primary, var(--accent-color, #3976cf));
  --media-card-accent-soft: var(--color-primary-soft, rgba(57, 118, 207, 0.14));
  --media-card-radius: var(--radius-xl, 12px);
  --media-card-cover-ratio: 16 / 9;
  --media-card-cover-frame-inset: 0px;
  --media-card-cover-frame-width: 0px;
  --media-card-cover-frame-color: transparent;
  --media-card-cover-frame-radius: var(--media-card-radius);

  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: visible;
  box-sizing: border-box;
  padding: 0 !important;
  color: var(--text-primary);
  background: var(--media-card-surface);
  border: 1px solid var(--media-card-border);
  border-radius: var(--media-card-radius);
  cursor: pointer;
  transition:
    transform var(--transition-fast, 150ms) ease-out,
    border-color var(--transition-fast, 150ms) ease-out,
    background-color var(--transition-fast, 150ms) ease-out;
}

/* Quiet library pilot: semantic tokens and a stable outline preserve theme identity. */
.media-card[data-type].media-card--resource-library {
  --media-card-cover-surface: var(--resource-card-preview-surface);
  border-radius: var(--resource-card-radius, var(--media-card-radius));
  transition:
    border-color var(--resource-card-motion, 140ms) ease-out,
    background-color var(--resource-card-motion, 140ms) ease-out;
}

.media-card[data-type].media-card--resource-library:hover {
  transform: none;
}

/* A keeps a crisp, cool library card; B uses a paper mat and a taller cover window;
   D gets a fine sky-colored frame around the artwork. All colors come from theme tokens. */
[data-theme="a"] .media-card[data-type].media-card--resource-library,
[data-theme="a"] .media-card[data-type].media-card--aggregate-readonly {
  --media-card-radius: var(--radius-xl, 12px);
  --media-card-cover-ratio: 16 / 9;
}

[data-theme="b"] .media-card[data-type].media-card--resource-library,
[data-theme="b"] .media-card[data-type].media-card--aggregate-readonly {
  --media-card-radius: calc(var(--radius-xl, 12px) + 4px);
  --media-card-cover-ratio: 4 / 3;
  --media-card-cover-frame-inset: var(--spacing-xs, 4px);
  --media-card-cover-frame-width: 1px;
  --media-card-cover-frame-color: color-mix(in srgb, var(--color-accent, #c48d73) 36%, var(--border-color));
  --media-card-cover-frame-radius: var(--radius-lg, 8px);
}

[data-theme="d"] .media-card[data-type].media-card--resource-library,
[data-theme="d"] .media-card[data-type].media-card--aggregate-readonly {
  --media-card-radius: calc(var(--radius-xl, 12px) + 2px);
  --media-card-cover-ratio: 16 / 9;
  --media-card-cover-frame-width: 1px;
  --media-card-cover-frame-color: color-mix(in srgb, var(--color-primary, #4b86df) 32%, var(--border-color));
}

/* The media root remains unclipped so keyboard focus and selected outlines stay visible. */
.media-card[data-type]:hover {
  transform: translateY(-1px);
  border-block-color: var(--border-color-strong, var(--media-card-accent));
  border-inline-end-color: var(--border-color-strong, var(--media-card-accent));
}

.media-card[data-type].selected {
  border-width: 2px;
  border-color: var(--media-card-accent);
}

.media-card[data-type].media-card--resource-library-detail-selected,
.media-card[data-type].media-card--aggregate-readonly-detail-selected {
  border: 2px solid var(--media-card-accent);
  outline: 1px solid var(--media-card-accent-soft);
  outline-offset: -4px;
}

.media-card[data-type].media-card--resource-library-multi-selected {
  border: 2px dashed var(--media-card-accent);
}

.media-card[data-type].rating-border-5 {
  border-inline-start: 4px solid var(--warning-color, #b7791f);
}

.media-card[data-type].rating-border-4 {
  border-inline-start: 4px solid var(--color-accent, #9670a8);
}

.media-card[data-type].rating-border-3 {
  border-inline-start: 4px solid var(--danger-color, #b42318);
}

.media-card[data-type].rating-border-2 {
  border-inline-start: 4px solid var(--success-color, #2f855a);
}

.media-card[data-type].rating-border-1 {
  border-inline-start: 4px solid var(--color-primary, var(--media-card-accent));
}

/* Rating remains a slim inset rail, without changing the pilot's box geometry. */
.media-card[data-type].media-card--resource-library[class*="rating-border-"] {
  border-inline-start-width: 1px;
  box-shadow: inset 3px 0 0 var(--resource-card-rating-color, transparent);
}

.media-card--resource-library.rating-border-5 { --resource-card-rating-color: var(--warning-color, #b7791f); }
.media-card--resource-library.rating-border-4 { --resource-card-rating-color: var(--color-accent, #9670a8); }
.media-card--resource-library.rating-border-3 { --resource-card-rating-color: var(--danger-color, #b42318); }
.media-card--resource-library.rating-border-2 { --resource-card-rating-color: var(--success-color, #2f855a); }
.media-card--resource-library.rating-border-1 { --resource-card-rating-color: var(--color-primary, var(--media-card-accent)); }

/* Selection never changes the cover or caption dimensions. Multi-select also has a checkbox. */
.media-card[data-type].media-card--resource-library.selected,
.media-card[data-type].media-card--resource-library-detail-selected,
.media-card[data-type].media-card--resource-library-multi-selected {
  border-width: 1px;
  outline: 2px solid var(--media-card-accent);
  outline-offset: 1px;
}

.media-card[data-type].media-card--resource-library-multi-selected {
  outline-style: dashed;
  outline-color: var(--media-card-accent);
}

.media-card[data-type]:focus-visible {
  z-index: 2;
  outline: 3px solid var(--media-card-accent);
  outline-offset: 3px;
}

.media-image {
  position: relative;
  display: block;
  flex: 0 0 auto;
  width: 100%;
  min-width: 0;
  height: auto;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  isolation: isolate;
  background: var(--media-card-cover-surface);
  border-top-left-radius: calc(var(--media-card-radius) - 1px);
  border-top-right-radius: calc(var(--media-card-radius) - 1px);
}

.media-card[data-type="image"] .media-image {
  aspect-ratio: 4 / 3;
}

.media-image img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  object-position: center;
}

.media-card[data-type="video"] .media-image img,
.media-card[data-type="novel"] .media-image img {
  object-fit: cover;
}

.media-card--resource-library .media-image,
.media-card--aggregate-readonly .media-image {
  aspect-ratio: var(--media-card-cover-ratio, 16 / 9);
}

.media-card--resource-library .media-image img {
  object-fit: var(--resource-card-cover-fit, contain);
}

.media-card--aggregate-readonly .media-image img {
  object-fit: cover;
}

.media-card--resource-library[data-type="image"] .media-image img,
.media-card--aggregate-readonly[data-type="image"] .media-image img {
  object-fit: contain;
}

// 默认主题占位素材完整呈现；优先级高于 video/novel 的真实封面裁切规则。
.media-card[data-type] .media-image.media-image--default-cover img {
  object-fit: contain;
}

.media-card[data-type].media-card--resource-library .media-image.media-image--default-cover img,
.media-card[data-type].media-card--aggregate-readonly .media-image.media-image--default-cover img {
  object-fit: contain;
}

.media-card--resource-library .media-image::after,
.media-card--aggregate-readonly .media-image::after {
  position: absolute;
  inset: var(--media-card-cover-frame-inset, 0);
  z-index: 2;
  border: var(--media-card-cover-frame-width, 0) solid var(--media-card-cover-frame-color, transparent);
  border-radius: var(--media-card-cover-frame-radius, var(--media-card-radius));
  pointer-events: none;
  content: "";
}

.resource-library-cover-fallback {
  position: absolute;
  inset: 0;
  z-index: 3;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-xs, 4px);
  box-sizing: border-box;
  padding: var(--spacing-sm, 8px);
  color: var(--text-tertiary);
  background: var(--media-card-cover-surface);
  font-size: max(var(--font-size-xs, 0.6875rem), calc(var(--font-size-sm, 0.75rem) * var(--card-scale, 1)));
  line-height: 1.5;
  text-align: center;
}

.media-info {
  flex: 1 1 auto;
  min-width: 0;
  padding: max(6px, calc(var(--spacing-md, 12px) * var(--card-scale, 1)));
}

.media-card--resource-library .media-info,
.media-card--aggregate-readonly .media-info {
  flex: 0 0 auto;
  min-height: 0;
  padding-block: var(--spacing-sm, 8px);
  padding-inline: var(--spacing-md, 12px);
}

/* A short caption takes one line; optional metadata adds only its own space. */
.media-card--resource-library .media-info > :last-child,
.media-card--aggregate-readonly .media-info > :last-child {
  margin-bottom: 0;
}

.media-card--resource-library .media-info:empty,
.media-card--aggregate-readonly .media-info:empty {
  display: none;
}

.media-title {
  display: flex;
  align-items: flex-start;
  gap: max(4px, calc(var(--spacing-xs, 4px) * var(--card-scale, 1)));
  min-width: 0;
  margin: 0 0 max(4px, calc(var(--spacing-xs, 4px) * var(--card-scale, 1)));
  color: var(--text-primary);
  font-size: max(var(--font-size-sm, 0.75rem), calc(var(--font-size-base, 0.875rem) * var(--card-scale, 1)));
  font-weight: 600;
  line-height: 1.5;
}

/* Caption typography is a content role, independent of local material. */
.media-card--resource-library .media-info > .media-title,
.media-card--aggregate-readonly .media-info > .media-title {
  font-size: clamp(var(--font-size-sm, 0.75rem), calc(var(--font-size-base, 0.875rem) * var(--card-scale, 1)), calc(var(--font-size-base, 0.875rem) * 1.15));
}

.exe-icon {
  display: var(--show-icon, block);
  flex: 0 0 auto;
  width: max(16px, calc(20px * var(--card-scale, 1)));
  height: max(16px, calc(20px * var(--card-scale, 1)));
  object-fit: contain;
}

.media-card--aggregate-readonly .media-title {
  display: block;
  overflow: visible;
  white-space: normal;
  text-overflow: clip;
  -webkit-line-clamp: unset;
  line-clamp: unset;
}

.media-card--aggregate-readonly .media-title > .media-title-text {
  display: block;
  min-width: 0;
  overflow: visible;
  overflow-wrap: anywhere;
  white-space: normal !important;
  text-overflow: clip;
}

.media-card--resource-library .media-title > span {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: var(--resource-card-title-lines, 2);
  line-clamp: var(--resource-card-title-lines, 2);
  min-width: 0;
  overflow-wrap: anywhere;
  white-space: normal !important;
}

.resource-library-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: max(4px, calc(var(--spacing-xs, 4px) * var(--card-scale, 1)));
  min-width: 0;
  margin: max(4px, calc(var(--spacing-xs, 4px) * var(--card-scale, 1))) 0
    max(6px, calc(var(--spacing-sm, 8px) * var(--card-scale, 1)));
  color: var(--text-tertiary);
  font-size: max(var(--font-size-xs, 0.6875rem), calc(var(--font-size-sm, 0.75rem) * var(--card-scale, 1)));
  line-height: 1.5;
}

/* Essential metadata uses readable secondary text rather than decorative tertiary text. */
.media-card--resource-library .resource-library-meta {
  color: var(--resource-card-meta-color, var(--text-secondary));
  font-size: max(0.75rem, calc(var(--font-size-sm, 0.75rem) * var(--card-scale, 1)));
}

/* Keep supporting copy readable in the existing dark palette as well as A/B/D. */
.media-card--resource-library .resource-library-cover-fallback,
.media-card--resource-library .resource-library-type,
.media-card--resource-library .media-subtitle,
.media-card--resource-library .media-tertiary,
.media-card--resource-library .media-description,
.media-card--resource-library .stat-item,
.media-card--resource-library .media-tag-more {
  color: var(--resource-card-meta-color, var(--text-secondary));
}

.media-card--resource-library .resource-library-availability {
  color: var(--text-primary);
  font-weight: var(--font-weight-medium, 500);
}

.resource-library-type,
.resource-library-meta-value,
.resource-library-availability {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.resource-library-type {
  color: var(--text-secondary);
  font-weight: var(--font-weight-medium, 500);
}

.resource-library-meta-value::before,
.resource-library-availability::before {
  margin-inline-end: var(--spacing-xs, 4px);
  color: var(--border-color-strong, var(--media-card-accent));
  content: "·";
}

.resource-library-availability {
  color: var(--danger-color, #b42318);
}

.aggregate-type-label {
  margin: max(4px, calc(var(--spacing-xs, 4px) * var(--card-scale, 1))) 0
    max(6px, calc(var(--spacing-sm, 8px) * var(--card-scale, 1)));
  color: var(--text-secondary);
  font-size: max(var(--font-size-xs, 0.6875rem), calc(var(--font-size-sm, 0.75rem) * var(--card-scale, 1)));
  font-weight: var(--font-weight-medium, 500);
  line-height: 1.5;
}

.media-subtitle,
.media-tertiary,
.media-description {
  min-width: 0;
  margin: 0 0 max(6px, calc(var(--spacing-sm, 8px) * var(--card-scale, 1)));
  color: var(--text-secondary);
  font-size: max(var(--font-size-xs, 0.6875rem), calc(var(--font-size-sm, 0.75rem) * var(--card-scale, 1)));
  line-height: 1.5;
}

.media-subtitle,
.media-tertiary {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.media-tertiary {
  color: var(--text-tertiary);
  font-style: italic;
}

.media-description {
  display: -webkit-box;
  overflow: hidden;
  color: var(--text-tertiary);
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
}

.media-tags {
  display: var(--show-stats, flex);
  flex-wrap: wrap;
  align-items: center;
  gap: max(3px, calc(var(--spacing-xs, 4px) * var(--card-scale, 1)));
  min-width: 0;
  margin-block-end: max(6px, calc(var(--spacing-sm, 8px) * var(--card-scale, 1)));
}

.media-tag-clickable {
  display: inline-flex;
  max-width: 100%;
  border-radius: var(--radius-sm, 4px);
  font-size: max(var(--font-size-sm, 0.75rem), calc(var(--font-size-base, 0.875rem) * var(--card-scale, 1)));
  line-height: 1.5;
  cursor: pointer;
}

.media-tag-clickable:focus-visible {
  outline: 2px solid var(--media-card-accent);
  outline-offset: 2px;
}

.media-tags > :deep(.fun-tag) {
  font-size: max(var(--font-size-xs, 0.6875rem), calc(var(--font-size-sm, 0.75rem) * var(--card-scale, 1)));
  line-height: 1.5;
}

.media-tag-clickable :deep(.fun-tag) {
  font-size: max(var(--font-size-sm, 0.75rem), calc(var(--font-size-base, 0.875rem) * var(--card-scale, 1)));
  line-height: 1.5;
}

.media-tag-more {
  padding: max(2px, calc(2px * var(--card-scale, 1)))
    max(5px, calc(6px * var(--card-scale, 1)));
  border: 1px solid var(--media-card-border);
  border-radius: 999px;
  color: var(--text-tertiary);
  background: var(--bg-tertiary, var(--media-card-cover-surface));
  font-size: max(var(--font-size-xs, 0.6875rem), calc(var(--font-size-sm, 0.75rem) * var(--card-scale, 1)));
  line-height: 1.5;
}

.media-actors {
  margin-block-end: max(6px, calc(var(--spacing-sm, 8px) * var(--card-scale, 1)));
  color: var(--text-secondary);
  font-size: max(var(--font-size-xs, 0.6875rem), calc(var(--font-size-sm, 0.75rem) * var(--card-scale, 1)));
  line-height: 1.5;
}

.actors-label,
.stat-label,
.play-time-label {
  color: var(--text-tertiary);
  font-weight: var(--font-weight-medium, 500);
}

.actors-label,
.play-time-label {
  margin-inline-end: var(--spacing-xs, 4px);
}

.actors-list,
.watch-count,
.play-count {
  color: var(--text-primary);
}

.actors-more {
  color: var(--text-tertiary);
  font-style: italic;
}

.media-stats,
.media-meta {
  display: var(--show-stats, flex);
  flex-direction: column;
  gap: max(3px, calc(var(--spacing-xs, 4px) * var(--card-scale, 1)));
  min-width: 0;
}

.stat-item,
.meta-item {
  min-width: 0;
  color: var(--text-tertiary);
  font-size: max(var(--font-size-xs, 0.6875rem), calc(var(--font-size-sm, 0.75rem) * var(--card-scale, 1)));
  line-height: 1.5;
}

.running-status {
  color: var(--success-color, #2f855a);
  font-weight: 600;
}

.running-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.running-indicator {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-xs, 4px);
}

.running-icon {
  display: inline-flex;
  align-items: center;
  line-height: 1;
}

.running-text {
  letter-spacing: 0.01em;
}

.session-time,
.last-read,
.last-watched,
.last-played {
  color: var(--text-tertiary);
  font-size: max(var(--font-size-xs, 0.6875rem), calc(var(--font-size-sm, 0.75rem) * var(--card-scale, 1)));
  line-height: 1.5;
}

.progress-bar {
  width: 100%;
  height: max(3px, calc(4px * var(--card-scale, 1)));
  margin-block-end: max(4px, calc(6px * var(--card-scale, 1)));
  overflow: hidden;
  border-radius: 999px;
  background: var(--bg-tertiary, var(--media-card-cover-surface));
}

.progress-fill {
  height: 100%;
  border-radius: inherit;
  background: var(--color-primary, var(--accent-color, #3976cf));
}

.stats-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: var(--spacing-xs, 4px);
  min-width: 0;
}

.media-meta {
  margin-block-start: max(4px, calc(var(--spacing-xs, 4px) * var(--card-scale, 1)));
}

.top-left-indicators {
  position: absolute;
  top: max(6px, calc(8px * var(--card-scale, 1)));
  left: max(6px, calc(8px * var(--card-scale, 1)));
  z-index: 10;
  display: flex;
  align-items: center;
  gap: max(3px, calc(4px * var(--card-scale, 1)));
}

.file-error-icon,
.archive-icon {
  display: grid;
  place-items: center;
  width: max(28px, calc(32px * var(--card-scale, 1)));
  height: max(28px, calc(32px * var(--card-scale, 1)));
  box-sizing: border-box;
  flex: 0 0 auto;
  border: 1px solid var(--media-card-border);
  border-radius: 50%;
  background: var(--media-card-surface);
}

.file-error-icon {
  border-color: color-mix(in srgb, var(--danger-color, #b42318) 38%, var(--media-card-border));
  color: var(--danger-color, #b42318);
}

.archive-icon {
  border-color: color-mix(in srgb, var(--media-card-accent) 38%, var(--media-card-border));
  color: var(--media-card-accent);
}

.multi-select-checkbox,
.favorite-indicator {
  position: absolute;
  top: max(6px, calc(8px * var(--card-scale, 1)));
  right: max(6px, calc(8px * var(--card-scale, 1)));
  z-index: 12;
  display: grid;
  place-items: center;
  width: max(32px, calc(36px * var(--card-scale, 1)));
  height: max(32px, calc(36px * var(--card-scale, 1)));
  box-sizing: border-box;
  border: 1px solid var(--media-card-border);
  border-radius: 50%;
  background: var(--media-card-surface);
}

.multi-select-checkbox input {
  width: 18px;
  height: 18px;
  margin: 0;
  accent-color: var(--media-card-accent);
  cursor: pointer;
}

.media-card--resource-library .multi-select-checkbox input {
  width: 24px;
  height: 24px;
}

.favorite-indicator {
  color: var(--warning-color, #a66b18);
}

.group-badge {
  position: absolute;
  top: max(6px, calc(8px * var(--card-scale, 1)));
  right: 48px;
  z-index: 12;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  box-sizing: border-box;
  border: 1px solid var(--media-card-border);
  border-radius: var(--radius-md, 8px);
  color: var(--media-card-accent);
  background: var(--media-card-surface);
  cursor: pointer;
}

.folder-indicator {
  position: absolute;
  bottom: max(6px, calc(8px * var(--card-scale, 1)));
  left: max(6px, calc(8px * var(--card-scale, 1)));
  z-index: 10;
  display: grid;
  place-items: center;
  width: max(32px, calc(36px * var(--card-scale, 1)));
  height: max(32px, calc(36px * var(--card-scale, 1)));
  box-sizing: border-box;
  border: 1px solid var(--media-card-border);
  border-radius: var(--radius-md, 8px);
  color: var(--media-card-accent);
  background: var(--media-card-surface);
}

.media-badge {
  position: absolute;
  right: max(6px, calc(8px * var(--card-scale, 1)));
  bottom: max(6px, calc(8px * var(--card-scale, 1)));
  z-index: 10;
  max-width: calc(100% - 16px);
  overflow: hidden;
  padding: max(3px, calc(4px * var(--card-scale, 1)))
    max(6px, calc(8px * var(--card-scale, 1)));
  border: 1px solid var(--media-card-border);
  border-radius: 999px;
  color: var(--text-secondary);
  background: var(--media-card-surface);
  font-family: inherit;
  font-size: max(var(--font-size-xs, 0.6875rem), calc(var(--font-size-sm, 0.75rem) * var(--card-scale, 1)));
  font-weight: 500;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.media-overlay {
  position: absolute;
  inset: 0;
  z-index: 8;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--transition-fast, 150ms) ease-out;
}

.media-card[data-type]:hover .media-overlay,
.media-card[data-type]:focus-within .media-overlay {
  opacity: 1;
  pointer-events: auto;
}

.action-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: max(44px, calc(48px * var(--card-scale, 1)));
  height: max(44px, calc(48px * var(--card-scale, 1)));
  box-sizing: border-box;
  padding: 0;
  border: 1px solid var(--color-primary, var(--media-card-accent));
  border-radius: 50%;
  color: var(--text-on-accent, #ffffff);
  background: var(--color-primary, var(--media-card-accent));
  font: inherit;
  cursor: pointer;
  transition: background-color var(--transition-fast, 150ms) ease-out;
}

.media-card--resource-library .action-button {
  color: var(--text-on-accent, var(--text-inverse, #ffffff));
}

.action-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
}

.action-button:hover {
  background: var(--color-primary-hover, var(--accent-hover, var(--media-card-accent)));
}

.action-button:focus-visible {
  outline: 2px solid var(--media-card-accent);
  outline-offset: 3px;
}

/* Touch/no-hover users retain the same visible action as pointer and keyboard users. */
@media (hover: none) {
  .media-card--resource-library .media-overlay {
    opacity: 1;
    pointer-events: auto;
    align-items: flex-end;
    justify-content: flex-end;
    padding: var(--spacing-sm, 8px);
    box-sizing: border-box;
  }
}

@media (forced-colors: active) {
  .media-card[data-type].media-card--resource-library:focus-visible,
  .media-card[data-type].media-card--resource-library-detail-selected,
  .media-card[data-type].media-card--resource-library-multi-selected {
    outline-color: Highlight;
  }
}

@media (prefers-reduced-motion: reduce) {
  .media-card[data-type],
  .media-image img,
  .media-overlay,
  .progress-fill {
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
  }

  .media-card[data-type]:hover {
    transform: none;
  }
}
</style>

<style scoped src="../styles/components/media-card-tokens.css"></style>
