<template>
  <div v-if="visible" class="detail-overlay" @mousedown="handleOverlayMouseDown">
    <div class="detail-content" :class="{ 'detail-content--embedded': embedded }" @mousedown.stop>
      <div class="detail-header">
        <button
          v-if="favoriteAllowed"
          class="detail-favorite"
          :class="{ 'favorited': itemFavorited }"
          @click="handleFavoriteClick"
          :title="favoriteLabel"
          :aria-label="favoriteLabel"
        >
          <AppIcon :name="itemFavorited ? 'star-filled' : 'star-outline'" decorative size="20" />
        </button>
        <button v-if="!embedded" class="detail-close" @click="close" :aria-label="translate('common.close')"><AppIcon name="close" decorative size="18" /></button>
      </div>
      <div class="detail-body" v-if="item">
        <div class="detail-left">
          <div class="detail-image" :class="{ 'detail-image--placeholder': !detailCoverSource }">
            <img
              :key="detailImageKey()"
              :src="resolveImage(detailCoverSource)"
              :alt="item.name?.value ?? item.name"
              @error="handleImageError"
            >
            <!-- 文件不存在错误图标 -->
            <div v-if="showFileError" class="file-error-icon" :title="translate('common.detail.localFileMissing')">
              <AppIcon name="warning" decorative size="16" />
            </div>
          </div>
          

        </div>
        <div class="detail-info">
          <!-- 主标题（根据配置动态生成） -->
          <h2 class="detail-title">
            {{ computedTitle }}
            <span class="resource-type-badge">{{ resourceTypeLabel }}</span>
          </h2>
          
          <!-- 操作按钮（根据配置动态生成） -->
          <div class="detail-actions">
            <button 
              v-for="action in primaryDetailActions" 
              :key="action.key"
              :class="action.class"
              :title="action.label"
              @click="handleAction(action.key)"
            >
              <span class="btn-icon"><AppIcon :name="resolveIconKey(action.icon)" decorative size="16" /></span>
              {{ action.label }}
            </button>
          </div>

          <!-- 客观信息区（根据配置动态生成） -->
          <div v-if="computedObjectiveInfo.some(info => info.value)" class="detail-metadata">
          <template v-for="(info, index) in computedObjectiveInfo" :key="index">
            <p 
              v-if="info.value" 
              :class="getObjectiveInfoClass(info.field)"
              :title="info.value"
            >
              <span v-if="info.label" class="info-label">{{ info.label }}：</span>{{ info.value }}
            </p>
          </template>
          </div>
          
          <!-- 描述信息 -->
          <div class="detail-description" v-if="item.description?.value ?? item.description">
            <h4 class="description-title">{{ descriptionTitle }}</h4>
            <p class="description-content">{{ item.description?.value ?? item.description }}</p>
          </div>
          
          <!-- 标签信息 -->
          <div class="detail-tags" v-if="(item.tags?.value ?? item.tags) && (item.tags?.value ?? item.tags).length > 0">
            <h4 class="tags-title">{{ tagsTitle }}</h4>
            <div class="tags-container">
              <!-- Phase 14 裁决 D6：详情面板 tag 可点击（键盘可达），进入 Tag 查询路由契约 -->
              <span
                v-for="tag in (item.tags?.value ?? item.tags)"
                :key="tag"
                class="detail-tag-clickable"
                role="button"
                tabindex="0"
                :aria-label="tagAriaLabel(tag)"
                @click="$emit('tag-click', tag)"
                @keydown.enter.prevent="$emit('tag-click', tag)"
                @keydown.space.prevent="$emit('tag-click', tag)"
              >
                <fun-tag :text="tag" />
              </span>
            </div>
          </div>
          
          <!-- 数据记录区（根据配置动态生成） -->
          <div class="detail-stats" v-if="computedStats.length > 0">
            <div 
              v-for="stat in computedStats" 
              :key="stat.label" 
              class="stat-item"
            >
              <span class="stat-label">{{ stat.label }}</span>
              <span class="stat-value">{{ stat.value }}</span>
            </div>
          </div>
          
          <!-- Secondary personal review follows the resource identity and facts. -->
          <div class="detail-rating">
            <h4 class="rating-title">{{ translate('common.detail.myReview') }}</h4>
            <fun-rate
              :model-value="getFieldValue(item.rating) || 0"
              :comment="getFieldValue(item.comment) || getFieldValue(item.notes) || ''"
              :comment-rows="embedded ? 2 : 4"
              show-comment
              @update:model-value="handleRatingChange"
              @update:comment="handleCommentChange"
            />
          </div>
          <div v-if="secondaryRemovalActions.length" class="detail-actions detail-actions--removal">
            <button v-for="action in secondaryRemovalActions" :key="action.key"
              :class="action.class" :title="action.label" @click="handleAction(action.key)">
              <AppIcon :name="resolveIconKey(action.icon)" decorative size="14" />
              {{ action.label }}
            </button>
          </div>
        </div>
      </div>
      
      <!-- Phase 16: 所属媒体组 -->
      <div v-if="groupData" class="detail-group-section">
        <h4 class="group-section-title"><AppIcon name="link" decorative size="14" /> {{ groupLabel }}</h4>
        <div class="group-info" @click="$emit('open-group', groupData.id)" style="cursor:pointer">
          <span class="group-name">{{ groupData.displayName || groupData.id }}</span>
          <span class="group-role" v-if="groupMemberRole">· {{ groupMemberRole }}</span>
        </div>
      </div>

      <!-- 额外的内容区域（如图片分页等） -->
      <div v-if="$slots.extra" class="extra-section">
        <slot name="extra"></slot>
      </div>
    </div>
  </div>
</template>

<script>
import { isResourceFavorited, isFavoritableResourceType } from '../utils/favoriteStatus'
import AppIcon from './common/AppIcon.vue'
import { resolveIconKey } from '../utils/iconRegistry'
import i18n from '../locales'
import { resolveCover } from '../utils/themeRuntime'
import { applyCoverFallback } from '../utils/coverFallback'
import { acquireThemeAssets, getThemePack } from '../composables/themeAssets/useThemeAssets'

export default {
  name: 'DetailPanel',
  components: { AppIcon },
  props: {
    visible: {
      type: Boolean,
      default: false
    },
    embedded: {
      type: Boolean,
      default: false
    },
    item: {
      type: Object,
      default: null
    },
    type: {
      type: String,
      required: true,
      validator: value => ['game', 'software', 'image', 'album', 'video', 'audio', 'novel', 'website', 'file', 'folder'].includes(value)
    },
    isRunning: {
      type: Boolean,
      default: false
    },
    canTerminate: {
      type: Boolean,
      default: true
    },
    stats: {
      type: Array,
      default: () => []
    },
    actions: {
      type: Array,
      default: () => []
    },
    // 统一的更新函数（如果提供，组件内部会自动处理评分、评论）
    onUpdateResource: {
      type: Function,
      default: null
    },
    // Phase 12: 统一收藏切换入口（favoriteService.toggleFavorite）。
    onToggleFavorite: {
      type: Function,
      default: null
    },
    // Phase 16: 媒体组数据（资源所属的组信息）
    groupData: {
      type: Object,
      default: null
    },
    groupMemberRole: {
      type: String,
      default: ''
    }
  },
  emits: ['close', 'action', 'update-rating', 'update-comment', 'toggle-favorite', 'tag-click', 'open-group'],
  data() {
    return {
      _releaseThemeLease: null // 主题资产租约 disposer（created acquire / beforeUnmount release）
    }
  },
  computed: {
    favoriteLabel() {
      return i18n.global.t(this.itemFavorited ? 'home.favoriteToggleOn' : 'home.favoriteToggleOff')
    },
    primaryDetailActions() {
      return this.embedded ? this.computedActions.filter(action => action.key !== 'remove') : this.computedActions
    },
    secondaryRemovalActions() {
      return this.embedded ? this.computedActions.filter(action => action.key === 'remove') : []
    },
    // SingleImage stores its original image in resourcePath, not coverPath.
    // Keep explicit artwork priority and never treat executable/folder paths as images.
    detailCoverSource() {
      const item = this.item
      if (!item) return ''
      const cover = ['coverPath', 'image', 'cover', 'thumbnail', 'favicon']
        .map(key => this.getFieldValue(item[key])).find(Boolean)
      if (cover) return cover
      const resourceType = this.getFieldValue(item.resourceType)
      return ['single-image', 'singleImage', 'image'].includes(resourceType) || this.type === 'image'
        ? this.getFieldValue(item.resourcePath) || '' : ''
    },
    // Phase 16: 媒体组标签
    groupLabel() { return this.groupData ? '所属媒体组' : '' },
    // Phase 12: 严格收藏判定（true/1 → true），与全局口径一致
    itemFavorited() {
      return isResourceFavorited(this.item)
    },
    // Phase 12: 容器（audioFolder/videoFolder/animation）不显示收藏按钮
    favoriteAllowed() {
      const raw = this.item?.resourceType?.value ?? this.item?.resourceType
      return isFavoritableResourceType(raw)
    },
    descriptionTitle() {
      // 从配置中读取，如果没有配置返回默认值
      const config = this.detailPanelConfig
      return config?.descriptionTitle || '简介'
    },
    tagsTitle() {
      // 从配置中读取，如果没有配置返回默认值
      const config = this.detailPanelConfig
      return config?.tagsTitle || '标签'
    },
    // 获取资源的详情页配置
    detailPanelConfig() {
      if (!this.item) return null
      // 从资源的构造函数获取配置
      const ResourceClass = this.item.constructor
      return ResourceClass?.detailPanelConfig || null
    },
    // 根据配置生成主标题
    computedTitle() {
      if (!this.item) return ''
      const config = this.detailPanelConfig
      if (config?.title) {
        const fieldValue = this.getFieldValueFromItem(this.item, config.title.field)
        if (config.title.formatter) {
          return this.applyFormatter(fieldValue, config.title.formatter)
        }
        return fieldValue || ''
      }
      // 如果没有配置，使用默认的 name 字段
      return this.item.name?.value ?? this.item.name ?? ''
    },
    // 资源类型标签
    resourceTypeLabel() {
      const raw = this.item?.resourceType?.value ?? this.item?.resourceType ?? this.type
      const aliases = { game: 'games', 'single-image': 'singleImage', image: 'singleImage', animation: 'videoFolder' }
      const key = `categories.types.${aliases[raw] || raw}`
      return i18n.global.te(key) ? i18n.global.t(key) : raw
    },
    // 根据配置生成客观信息区
    computedObjectiveInfo() {
      if (!this.item) return []
      const config = this.detailPanelConfig
      if (!config?.objectiveInfo || !Array.isArray(config.objectiveInfo)) {
        return []
      }
      
      return config.objectiveInfo.map(infoConfig => {
        let fieldValue = this.getFieldValueFromItem(this.item, infoConfig.field)
        
        // 如果字段值为空且有 fallbackFields，尝试使用 fallback 字段
        if (!fieldValue && infoConfig.fallbackFields && Array.isArray(infoConfig.fallbackFields)) {
          for (const fallbackField of infoConfig.fallbackFields) {
            const fallbackValue = this.getFieldValueFromItem(this.item, fallbackField)
            if (fallbackValue) {
              fieldValue = fallbackValue
              break
            }
          }
        }
        
        // 如果是数组，使用连接符连接
        if (Array.isArray(fieldValue)) {
          const joinChar = infoConfig.arrayJoin || '、'
          fieldValue = fieldValue.join(joinChar)
        }
        
        // 应用格式化函数
        if (fieldValue && infoConfig.formatter) {
          fieldValue = this.applyFormatter(fieldValue, infoConfig.formatter)
        }
        
        return {
          field: infoConfig.field,
          label: infoConfig.label,
          value: fieldValue || ''
        }
      }).filter(info => info.value) // 只返回有值的项
    },
    // 根据配置生成数据记录区
    computedDataRecords() {
      if (!this.item) return []
      const config = this.detailPanelConfig
      if (!config?.dataRecords || !Array.isArray(config.dataRecords)) {
        return [] // 如果没有配置，返回空数组，由 computedStats 处理
      }
      
      // 如果资源正在运行，在最前面显示运行状态（从配置中判断）
      const records = []
      if (this.isRunning && config?.showRunningStatus !== false) {
        records.push({ label: '运行状态', value: '运行中' })
      }
      
      config.dataRecords.forEach(recordConfig => {
        let fieldValue = this.getFieldValueFromItem(this.item, recordConfig.field)
        
        // 如果是数组，使用连接符连接
        if (Array.isArray(fieldValue)) {
          const joinChar = recordConfig.arrayJoin || '、'
          fieldValue = fieldValue.join(joinChar)
        }
        
        // 应用格式化函数
        if (fieldValue !== undefined && fieldValue !== null && recordConfig.formatter) {
          fieldValue = this.applyFormatter(fieldValue, recordConfig.formatter)
        }
        
        // 如果值为空，使用默认值
        if (fieldValue === undefined || fieldValue === null || fieldValue === '') {
          fieldValue = recordConfig.defaultValue || ''
        }
        
        records.push({
          label: recordConfig.label,
          value: fieldValue
        })
      })
      
      return records.filter(record => record.value !== undefined && record.value !== null && record.value !== '')
    },
    // 统计信息：优先使用配置，如果没有配置返回空数组
    computedStats() {
      if (this.stats.length > 0) {
        return this.stats
      }
      
      // 如果有配置的数据记录，使用配置生成的数据记录
      const configRecords = this.computedDataRecords
      if (configRecords.length > 0) {
        return configRecords
      }
      
      // 如果没有配置，返回空数组（不再提供向后兼容的默认值）
      return []
    },
    computedActions() {
      // Prefer an explicit action list when supplied; otherwise use the configured actions.
      let actions
      if (this.actions && Array.isArray(this.actions) && this.actions.length > 0) {
        actions = this.actions
      } else {
        const config = this.detailPanelConfig
        actions = config?.actions && Array.isArray(config.actions)
          ? this.generateActionsFromConfig(config.actions)
          : []
      }

      // Filter the resolved action so both configured running alternatives and
      // explicit action lists honor the current session capability.
      return actions
        .filter(action => this.canTerminate !== false || action?.key !== 'terminate')
        .map(action => action && (action.key === 'remove' || action.key === 'delete')
          ? { ...action, label: i18n.global.t('common.resourceTrash.removeRecord') }
          : action)
    },
    hasRating() {
      // 判断是否有评价数据（有星级或评论）
      const rating = this.item?.rating?.value ?? this.item?.rating
      const comment = this.item?.comment?.value ?? this.item?.comment
      const notes = this.item?.notes?.value ?? this.item?.notes
      return (rating && rating > 0) || comment || notes
    },
    showFileError() {
      // 从配置中判断是否需要检查文件存在性
      const config = this.detailPanelConfig
      if (config?.checkFileExists === false) {
        return false
      }
      // 检查 fileExists 属性，如果明确为 false 则显示错误
      const fileExists = this.item?.fileExists?.value ?? this.item?.fileExists
      if (fileExists === false) {
        return true
      }
      return false
    }
  },
  methods: {
    translate(key) { return i18n.global.t(key) },
    resolveIconKey,
    /** Phase 14: tag aria-label（经 i18n 单例，不依赖应用级 $t 注入） */
    tagAriaLabel(tag) {
      try { return i18n.global.t('categories.tag.searchAria', { tag }) } catch (_) { return tag }
    },
    close() {
      this.$emit('close')
    },
    /**
     * 安全获取字段值
     * 如果字段是 ResourceField，返回其 value；否则直接返回字段值
     * 如果值是对象（非原始类型），返回 undefined，避免显示 JSON
     */
    getFieldValue(field) {
      if (!field) return undefined
      // 如果是 ResourceField，提取 value
      if (field && typeof field === 'object' && 'value' in field) {
        const value = field.value
        // 如果 value 是原始类型（字符串、数字、布尔值），返回它
        if (value !== undefined && value !== null && 
            (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || Array.isArray(value))) {
          return value
        }
        // 如果 value 是对象，返回 undefined（不显示）
        return undefined
      }
      // 如果字段本身就是原始类型，直接返回
      if (typeof field === 'string' || typeof field === 'number' || typeof field === 'boolean' || Array.isArray(field)) {
        return field
      }
      // 如果是对象，返回 undefined（不显示）
      return undefined
    },
    /**
     * 获取开发商显示文本
     * 支持 developers（数组）和 developer（字符串）两种格式
     */
    getDevelopersDisplay(item) {
      // 优先检查 developers（数组）
      const developers = item?.developers?.value ?? item?.developers
      if (developers && Array.isArray(developers) && developers.length > 0) {
        return developers.join('、')
      }
      // 兼容 developer（字符串）
      const developer = item?.developer?.value ?? item?.developer
      if (developer && typeof developer === 'string') {
        return developer
      }
      return ''
    },
    async handleFavoriteClick() {
      // 检查 item 是否存在，避免在面板关闭时触发更新
      const itemId = this.item?.id?.value ?? this.item?.id
      if (!this.item || !itemId) {
        return
      }

      // Phase 12: 统一收藏切换入口。
      // 本组件不计算目标状态、不写任何本地收藏状态：
      // favoriteService 在数据库成功后写共享实例（commit-after-success），
      // 本组件经响应式自动更新；失败时保持旧状态（toast 由服务统一发出）。
      if (this.onToggleFavorite && typeof this.onToggleFavorite === 'function') {
        try {
          await this.onToggleFavorite(this.item)
        } catch (error) {
          // 保持旧状态；不重复提示
        }
      } else {
        // 兼容分支：无统一入口时仅 emit（不持久化、不写本地状态）
        this.$emit('toggle-favorite', this.item)
      }
    },
    /**
     * 处理 overlay 区域的 mousedown 事件
     * 使用 mousedown 而不是 click，避免在复制文字时（鼠标在外部区域释放）误关闭
     * 这样只有在外部区域按下鼠标时才会关闭，符合常见软件的交互习惯
     */
    handleOverlayMouseDown(event) {
      if (this.embedded) return
      // 只在 overlay 背景上按下鼠标时才关闭（不是 content 区域）
      // event.target 是 overlay 本身，而不是 content
      if (event.target === event.currentTarget) {
        this.close()
      }
    },
    handleAction(actionKey) {
      this.$emit('action', actionKey, this.item)
    },
    async handleRatingChange(rating) {
      // 检查 item 是否存在，避免在面板关闭时触发更新
      const itemId = this.item?.id?.value ?? this.item?.id
      if (!this.item || !itemId) {
        return
      }
      
      // 如果提供了统一的更新函数，直接调用
      if (this.onUpdateResource && typeof this.onUpdateResource === 'function') {
        try {
          await this.onUpdateResource(itemId, { rating })
          // 立即更新UI
          if (this.item.rating?.value !== undefined) {
            this.item.rating.value = rating
          } else {
            this.item.rating = rating
          }
        } catch (error) {
          console.error('更新评分失败:', error)
        }
      } else {
        // 否则 emit 事件（向后兼容）
        this.$emit('update-rating', rating, this.item)
      }
    },
    async handleCommentChange(comment) {
      // 检查 item 是否存在，避免在面板关闭时触发更新
      const itemId = this.item?.id?.value ?? this.item?.id
      if (!this.item || !itemId) {
        return
      }
      
      // 如果提供了统一的更新函数，直接调用
      if (this.onUpdateResource && typeof this.onUpdateResource === 'function') {
        try {
          await this.onUpdateResource(itemId, { comment })
          // 立即更新UI
          if (this.item.comment?.value !== undefined) {
            this.item.comment.value = comment
          } else {
            this.item.comment = comment
          }
        } catch (error) {
          console.error('更新评论失败:', error)
        }
      } else {
        // 否则 emit 事件（向后兼容）
        this.$emit('update-comment', comment, this.item)
      }
    },
    isArchiveFile(filePath) {
      if (!filePath) return false
      const fileName = filePath.toLowerCase()
      const archiveExtensions = ['.zip', '.rar', '.7z', '.tar', '.gz', '.tar.gz', '.bz2', '.tar.bz2', '.xz', '.tar.xz']
      return archiveExtensions.some(ext => fileName.endsWith(ext))
    },
    resolveImage(imagePath) {
      // 如果传入的是 ResourceField 对象，提取其 value
      if (imagePath?.value !== undefined) {
        imagePath = imagePath.value
      }

      // 获取配置（只获取一次）
      const config = this.detailPanelConfig

      // 空值返回主题默认封面（按 item.resourceType 解析）
      if (!imagePath || (typeof imagePath === 'string' && imagePath.trim() === '')) {
        return this.getThemeCoverPath()
      }
      
      // 网络资源直接返回
      if (typeof imagePath === 'string' && (imagePath.startsWith('http://') || imagePath.startsWith('https://'))) {
        return imagePath
      }
      
      // 已是 data: 或 file: 直接返回
      if (typeof imagePath === 'string' && (imagePath.startsWith('data:') || imagePath.startsWith('file:'))) {
        return imagePath
      }
      
      // 对于视频缩略图，从配置中判断是否需要特殊处理
      if (config?.useVideoThumbnail === true) {
        return this.resolveVideoThumbnail(imagePath)
      }
      
      // 回退：尝试 file://，正确处理中文路径
      try {
        // 将反斜杠转换为正斜杠，并确保路径以 / 开头（Windows 盘符处理）
        const normalized = String(imagePath).replace(/\\/g, '/').replace(/^([A-Za-z]:)/, '/$1')
        
        // 对路径进行编码，处理中文和特殊字符
        const encoded = normalized.split('/').map(seg => {
          if (seg.includes(':')) {
            // 处理 Windows 盘符（如 C:）
            return seg
          }
          return encodeURIComponent(seg)
        }).join('/')
        
        return `file://${encoded}`
      } catch (error) {
        console.error('构建文件URL失败:', error)
        // 降级处理：简单拼接
        const normalizedPath = String(imagePath).replace(/\\/g, '/')
        return `file:///${normalizedPath}`
      }
    },
    resolveVideoThumbnail(thumbnail) {
      // 处理视频缩略图路径，参考VideoView.vue的逻辑
      if (!thumbnail) {
        return this.getThemeCoverPath()
      }
      
      // 相对路径处理（以 SaveData 开头）
      if (thumbnail.startsWith('SaveData/')) {
        const normalized = thumbnail.replace(/\\/g, '/')
        // 对相对路径也进行编码，处理中文和特殊字符
        const encoded = normalized.split('/').map(seg => {
          return encodeURIComponent(seg)
        }).join('/')
        return `file:///${encoded}`
      }
      
      // 绝对路径处理
      if (thumbnail.includes(':')) {
        const normalized = thumbnail.replace(/\\/g, '/').replace(/^([A-Za-z]:)/, '/$1')
        const encoded = normalized.split('/').map(seg => {
          if (seg.includes(':')) return seg
          return encodeURIComponent(seg)
        }).join('/')
        return `file://${encoded}`
      }
      
      // 其他情况直接返回
      return thumbnail
    },
    handleImageError(event) {
      // 有限回退状态机：用户封面失败 → 当前主题封面 → ./cover-placeholder.svg → 隐藏终止
      const img = event?.currentTarget || event?.target
      if (!img) return
      applyCoverFallback(img, {
        themeCoverPath: this.getThemeCoverPath()
      })
    },
    // 主题默认封面路径：按 item.resourceType 解析（兼容 ResourceField .value 包装）
    getThemeCoverPath() {
      const raw = this.item?.resourceType?.value ?? this.item?.resourceType ?? this.type
      return resolveCover(raw, { themeId: getThemePack() })
    },
    // 详情封面 img key（方法，随每次渲染重新求值）：资源身份 + resourceType + 原始封面来源 + 当前主题包。
    // 来源或主题包变化时重新创建 img，避免复用旧图片元素的 FSM 终态。只读 getThemePack()，不 acquire。
    detailImageKey() {
      const id = this.item?.id?.value ?? this.item?.id ?? ''
      const rt = this.item?.resourceType?.value ?? this.item?.resourceType ?? this.type
      const cover = this.detailCoverSource
      return `${id}::${rt}::${String(cover)}::${getThemePack()}`
    },
    formatDate(date) {
      if (!date) return '未知'
      try {
        return new Date(date).toLocaleDateString('zh-CN')
      } catch {
        return '未知'
      }
    },
    formatPlayTime(seconds) {
      if (!seconds || seconds === 0) return '0 分钟'
      const hours = Math.floor(seconds / 3600)
      const minutes = Math.floor((seconds % 3600) / 60)
      if (hours > 0) {
        return `${hours} 小时 ${minutes} 分钟`
      }
      return `${minutes} 分钟`
    },
    formatLastPlayed(date) {
      if (!date) return '从未游玩'
      try {
        return new Date(date).toLocaleDateString('zh-CN')
      } catch {
        return '未知'
      }
    },
    formatFirstPlayed(date) {
      if (!date) return '从未游玩'
      try {
        return new Date(date).toLocaleDateString('zh-CN')
      } catch {
        return '未知'
      }
    },
    /**
     * 从 item 中获取字段值（支持 ResourceField 和普通值）
     */
    getFieldValueFromItem(item, fieldName) {
      if (!item || !fieldName) return undefined
      const field = item[fieldName]
      return this.getFieldValue(field)
    },
    /**
     * 应用格式化函数
     */
    applyFormatter(value, formatterName) {
      if (!formatterName || !value) return value
      
      // 格式化函数映射
      const formatters = {
        formatPlayTime: this.formatPlayTime,
        formatLastPlayed: this.formatLastPlayed,
        formatFirstPlayed: this.formatFirstPlayed,
        formatDate: this.formatDate
      }
      
      const formatter = formatters[formatterName]
      if (formatter && typeof formatter === 'function') {
        return formatter(value)
      }
      
      return value
    },
    /**
     * 获取客观信息区的 CSS 类名（根据字段名）
     */
    getObjectiveInfoClass(fieldName) {
      // 根据字段名返回对应的 CSS 类
      const classMap = {
        'author': 'detail-author',
        'developers': 'detail-developer',
        'developer': 'detail-developer',
        'publisher': 'detail-publisher',
        'engine': 'detail-engine',
        'resourcePath': 'detail-folder',
        'executablePath': 'detail-folder',
        'filePath': 'detail-folder',
        'folderPath': 'detail-folder',
        'url': 'detail-folder'
      }
      return classMap[fieldName] || 'detail-info-item'
    },
    /**
     * 根据配置生成按钮组
     */
    generateActionsFromConfig(actionsConfig) {
      if (!this.item) return []
      
      const actions = []
      
      actionsConfig.forEach(actionConfig => {
        // 检查显示条件
        if (actionConfig.showCondition) {
          const condition = actionConfig.showCondition
          
          // 检查是否为压缩包
          if (condition.notArchive) {
            const resourcePath = this.item?.resourcePath?.value ?? this.item?.resourcePath ?? 
                                this.item?.executablePath?.value ?? this.item?.executablePath
            const itemIsArchive = this.item?.isArchive?.value ?? this.item?.isArchive
            const isArchive = itemIsArchive || (resourcePath && this.isArchiveFile(resourcePath))
            if (isArchive) {
              return // 跳过这个按钮
            }
          }
          
          // 检查运行状态替代按钮
          if (condition.runningAlternative && this.isRunning) {
            actions.push(condition.runningAlternative)
            return
          }
        }
        
        // 添加按钮
        actions.push({
          key: actionConfig.key,
          icon: actionConfig.icon,
          label: actionConfig.label,
          class: actionConfig.class
        })
      })
      
      return actions
    }
  },
  created() {
    // 主题资产租约：只 acquire 一次（getter 内仅只读 getThemePack，不重复 acquire）
    this._releaseThemeLease = acquireThemeAssets()
  },
  beforeUnmount() {
    // 释放主题资产租约（幂等）
    if (this._releaseThemeLease) {
      this._releaseThemeLease()
      this._releaseThemeLease = null
    }
  }
}
</script>

<style scoped>
/* 详情面板样式 */
.detail-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.8);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 2000;
}

.detail-content {
  background: var(--bg-secondary);
  border-radius: 12px;
  width: 800px;
  max-width: 90vw;
  max-height: 90vh;
  overflow-y: auto;
  overflow-x: hidden; /* 防止横向滚动 */
  box-shadow: 0 20px 40px var(--shadow-medium);
  transition: background-color 0.3s ease;
}

.detail-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 15px 20px;
  border-bottom: 1px solid var(--border-color);
}

.detail-favorite {
  background: none;
  border: none;
  font-size: 1.5rem;
  cursor: pointer;
  color: var(--text-secondary);
  transition: color 0.3s ease, background-color 0.3s ease, border-color 0.3s ease;
  padding: 5px;
  line-height: 1;
}

.detail-favorite:hover {
  color: #fbbf24;
}

.detail-favorite.favorited {
  color: #fbbf24;
}

.detail-close {
  background: none;
  border: none;
  font-size: 1.5rem;
  cursor: pointer;
  color: var(--text-secondary);
  transition: color 0.3s ease;
}

.detail-close:hover {
  color: var(--text-primary);
}

.detail-body {
  display: flex;
  gap: 30px;
  padding: 30px;
}

.detail-left {
  flex-shrink: 0;
  width: 300px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.detail-image {
  width: 100%;
  height: 400px;
  border-radius: 8px;
  overflow: hidden;
  box-shadow: 0 8px 25px var(--shadow-medium);
  position: relative;
}

.detail-image img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.file-error-icon {
  position: absolute;
  top: 10px;
  left: 10px;
  background: #ef4444;
  color: white;
  border-radius: 50%;
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
  font-weight: bold;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);
  z-index: 10;
  animation: pulse 2s infinite;
}

@keyframes pulse {
  0%, 100% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.8;
    transform: scale(1.05);
  }
}

.detail-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 20px;
  min-width: 0; /* 防止 flex 子元素溢出 */
  overflow-wrap: break-word; /* 允许在单词内部换行 */
}

.detail-title {
  color: var(--text-primary);
  font-size: 2rem;
  font-weight: 700;
  margin: 0;
  transition: color 0.3s ease;
  word-break: break-all;
  overflow-wrap: break-word; /* 允许在单词内部换行 */
  word-wrap: break-word; /* 兼容旧浏览器 */
  max-width: 100%; /* 确保不超过容器宽度 */
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
}

.resource-type-badge {
  display: inline-flex;
  align-items: center;
  padding: 4px 12px;
  font-size: 0.75rem;
  font-weight: 500;
  background: var(--accent-color);
  color: var(--action-accent-fg);
  border-radius: var(--radius-md);
  white-space: nowrap;
  flex-shrink: 0;
}

.detail-author,
.detail-developer {
  color: var(--text-secondary);
  font-size: 1.1rem;
  margin: 0 0 8px 0;
  transition: color 0.3s ease;
}

.detail-info-item {
  color: var(--text-secondary);
  font-size: 1rem;
  margin: 0 0 8px 0;
  transition: color 0.3s ease;
}

.info-label {
  font-weight: 600;
  color: var(--text-primary);
}

.detail-publisher {
  color: var(--text-tertiary);
  font-size: 1rem;
  margin: 0 0 15px 0;
  font-style: italic;
  transition: color 0.3s ease;
}

.detail-engine {
  color: var(--text-tertiary);
  font-size: 0.95rem;
  margin: 0 0 15px 0;
  transition: color 0.3s ease;
}

.detail-engine .engine-label {
  font-weight: 600;
  color: var(--text-secondary);
}

.detail-folder {
  color: var(--text-tertiary);
  font-size: 0.9rem;
  margin: 0 0 15px 0;
  word-break: break-all; /* 允许在任意字符间换行 */
  overflow-wrap: break-word; /* 允许在单词内部换行 */
  word-wrap: break-word; /* 兼容旧浏览器 */
  line-height: 1.4;
  transition: color 0.3s ease;
  white-space: normal; /* 确保允许换行 */
  max-width: 100%; /* 确保不超过容器宽度 */
}

.detail-description {
  margin-bottom: 20px;
  padding: 15px;
  background: var(--bg-tertiary);
  border-radius: 8px;
  border-left: 4px solid var(--accent-color);
  transition: background-color 0.3s ease;
}

.description-title {
  color: var(--text-primary);
  font-size: 1rem;
  font-weight: 600;
  margin: 0 0 8px 0;
  transition: color 0.3s ease;
}

.description-content {
  color: var(--text-secondary);
  font-size: 0.95rem;
  line-height: 1.6;
  margin: 0;
  white-space: pre-wrap;
  transition: color 0.3s ease;
}

.detail-tags {
  margin-bottom: 20px;
  padding: 15px;
  background: var(--bg-tertiary);
  border-radius: 8px;
  border-left: 4px solid var(--accent-color);
  transition: background-color 0.3s ease;
}

.tags-title {
  color: var(--text-primary);
  font-size: 1rem;
  font-weight: 600;
  margin: 0 0 10px 0;
  transition: color 0.3s ease;
}

.detail-tag-clickable {
  display: inline-flex;
  cursor: pointer;
  border-radius: 4px;
}
.detail-tag-clickable:focus-visible {
  outline: 2px solid var(--primary-color, #3b82f6);
  outline-offset: 1px;
}

.tags-container {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}


.detail-stats {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 15px;
  padding: 20px;
  background: var(--bg-tertiary);
  border-radius: 8px;
  transition: background-color 0.3s ease;
}

.stat-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.stat-label {
  color: var(--text-secondary);
  font-size: 0.9rem;
  font-weight: 500;
  transition: color 0.3s ease;
}

.stat-value {
  color: var(--text-primary);
  font-size: 1.1rem;
  font-weight: 600;
  transition: color 0.3s ease;
}

.detail-actions {
  display: flex;
  gap: 15px;
  flex-wrap: wrap;
}


.btn-stop-game {
  background: #ef4444;
  color: white;
  border: none;
  padding: 12px 24px;
  border-radius: 8px;
  cursor: pointer;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 8px;
  transition: background 0.3s ease;
  flex: 1;
  justify-content: center;
}

.btn-stop-game:hover {
  background: #dc2626;
}


.btn-open-folder {
  background: var(--bg-tertiary);
  color: var(--text-primary);
  border: 1px solid var(--border-color);
  padding: 12px 20px;
  border-radius: 8px;
  cursor: pointer;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 8px;
  transition: color 0.3s ease, background-color 0.3s ease, border-color 0.3s ease;
}

.btn-open-folder:hover {
  background: var(--bg-secondary);
}

.btn-open {
  background: var(--accent-color);
  color: var(--action-accent-fg);
  border: none;
  padding: 12px 24px;
  border-radius: 8px;
  cursor: pointer;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 8px;
  transition: background 0.3s ease;
  flex: 1;
  justify-content: center;
}

.btn-open:hover {
  background: var(--accent-hover);
}

.btn-update-duration {
  background: #17a2b8;
  color: white;
  border: none;
  padding: 12px 20px;
  border-radius: 8px;
  cursor: pointer;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 8px;
  transition: color 0.3s ease, background-color 0.3s ease, border-color 0.3s ease;
}

.btn-update-duration:hover {
  background: #138496;
}

.btn-visit {
  background: var(--accent-color);
  color: var(--action-accent-fg);
  border: none;
  padding: 12px 24px;
  border-radius: 8px;
  cursor: pointer;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 8px;
  transition: background 0.3s ease;
  flex: 1;
  justify-content: center;
}

.btn-visit:hover {
  background: var(--accent-hover);
}

.btn-refresh-favicon {
  background: #28a745;
  color: white;
  border: none;
  padding: 12px 20px;
  border-radius: 8px;
  cursor: pointer;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 8px;
  transition: color 0.3s ease, background-color 0.3s ease, border-color 0.3s ease;
}

.btn-refresh-favicon:hover {
  background: #218838;
}

.btn-edit {
  background: var(--bg-tertiary);
  color: var(--text-primary);
  border: 1px solid var(--border-color);
  padding: 12px 20px;
  border-radius: 8px;
  cursor: pointer;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 8px;
  transition: color 0.3s ease, background-color 0.3s ease, border-color 0.3s ease;
}

.btn-edit:hover {
  background: var(--bg-secondary);
}


.btn-remove {
  background: #fee2e2;
  color: #dc2626;
  border: 1px solid #fecaca;
  padding: 12px 20px;
  border-radius: 8px;
  cursor: pointer;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 8px;
  transition: color 0.3s ease, background-color 0.3s ease, border-color 0.3s ease;
}

.btn-remove:hover {
  background: #fecaca;
}

.btn-add-to-playlist {
  background: #28a745;
  color: white;
  border: none;
  padding: 12px 20px;
  border-radius: 8px;
  cursor: pointer;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 8px;
  transition: color 0.3s ease, background-color 0.3s ease, border-color 0.3s ease;
}

.btn-add-to-playlist:hover {
  background: #218838;
}



.btn-icon {
  font-size: 1rem;
}

.detail-rating {
  width: 100%;
  padding: 15px;
  background: var(--bg-tertiary);
  border-radius: 8px;
  border-left: 4px solid var(--accent-color);
  transition: background-color 0.3s ease;
}

.rating-title {
  color: var(--text-primary);
  font-size: 1rem;
  font-weight: 600;
  margin: 0 0 12px 0;
  transition: color 0.3s ease;
}

.rating-content {
  display: flex;
  flex-direction: column;
  gap: 12px;
}


.comment-content {
  color: var(--text-secondary);
  font-size: 0.95rem;
  line-height: 1.6;
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  transition: color 0.3s ease;
}

.extra-section {
  border-top: 1px solid var(--border-color);
  padding: 20px;
}

/* 响应式设计 */
@media (max-width: 768px) {
  .detail-content {
    width: 95vw;
    margin: 20px;
  }
  
  .detail-body {
    flex-direction: column;
    gap: 20px;
  }
  
  .detail-left {
    width: 100%;
  }
  
  .detail-image {
    width: 100%;
    height: 250px;
  }
  
  .detail-stats {
    grid-template-columns: 1fr;
  }
  
  .detail-actions {
    flex-direction: column;
  }
}
</style>


<style>
/* Modal details own one dense glass plane; embedded inspectors inherit theirs. */
:root[data-surface-material="frosted"] .detail-overlay > .detail-content:not(.detail-content--embedded) {
  background: var(--surface-popover-background);
  background-image: var(--surface-sheet-highlight);
  border: 1px solid var(--surface-border-color);
  backdrop-filter: var(--surface-sheet-filter);
  -webkit-backdrop-filter: var(--surface-sheet-filter);
  box-shadow: var(--surface-sheet-shadow), var(--shadow-lg);
}
:root[data-surface-material="frosted"] .detail-content :is(.detail-description, .detail-tags, .detail-stats, .detail-rating) {
  background: transparent;
  border: 0;
  border-top: 1px solid var(--surface-border-color);
  border-radius: 0;
  padding-inline: 0;
  box-shadow: none;
}
:root[data-surface-material="frosted"] .detail-content :is(.detail-header, .extra-section) {
  border-color: var(--surface-border-color);
}
</style>
