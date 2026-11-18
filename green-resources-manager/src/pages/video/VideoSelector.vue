<!-- The video selection layout includes styles adapted from GreenResourcesManager. Modified for myhub. See LICENSE.upstream.txt for the terms. -->
<template>
  <div class="video-selector">
    <div class="video-selector-header">
      <h4>{{ title }}</h4>
      <div class="selection-info">
        <span class="selected-count">已选择 {{ selectedVideos.length }} 个视频</span>
        <button 
          type="button"
          v-if="selectedVideos.length > 0" 
          @click="clearSelection" 
          class="btn-clear"
        >
          清空选择
        </button>
      </div>
    </div>
    
    <div class="video-grid">
      <button
        v-for="{ video, thumbnailKey, thumbnailUrl, durationText, selected } in selectableCards"
        :key="video.id"
        type="button"
        class="video-item"
        :class="{ selected }"
        :aria-pressed="selected"
        @click="toggleSelection(video.id)"
      >
        <span class="video-thumbnail">
          <img
            :key="thumbnailKey"
            :src="thumbnailUrl"
            alt=""
            loading="lazy"
            decoding="async"
            @error="handleImageError"
          >
          <span class="selection-overlay" aria-hidden="true">
            <span class="checkbox" :class="{ checked: selected }">
              <span v-if="selected" class="checkmark"><AppIcon name="check" decorative size="14" /></span>
            </span>
          </span>
        </span>
        <span class="video-info">
          <span class="video-title">{{ video.name }}</span>
          <span v-if="video.series" class="video-series">{{ video.series }}</span>
          <span v-if="video.duration" class="video-duration">{{ durationText }}</span>
        </span>
      </button>
    </div>
    
    <div v-if="videos.length === 0" class="empty-state">
      <p>没有可选择的视频</p>
    </div>
  </div>
</template>

<script>
import AppIcon from '../../components/common/AppIcon.vue'
import { resolveCover } from '../../utils/themeRuntime'
import { applyCoverFallback } from '../../utils/coverFallback'
import { localCoverUrl } from '../../utils/localCoverUrl'
import { formatVideoDuration } from '../../utils/formatters'
import { acquireThemeAssets, getThemePack } from '../../composables/themeAssets/useThemeAssets'

export default {
  name: 'VideoSelector',
  components: { AppIcon },
  props: {
    videos: {
      type: Array,
      default: () => []
    },
    selectedVideos: {
      type: Array,
      default: () => []
    },
    title: {
      type: String,
      default: '选择视频'
    }
  },
  emits: ['update:selectedVideos'],
  data() {
    return {
      _releaseThemeLease: null // 主题资产租约 disposer（created acquire / beforeUnmount release）
    }
  },
  computed: {
    videoCards() {
      const themeId = getThemePack()
      const themeCover = resolveCover('video', { themeId })
      return this.videos.map(video => {
        const { id, thumbnail, duration } = video
        const localCover = typeof thumbnail === 'string' ? localCoverUrl(thumbnail) : ''
        return {
          video,
          // A changed source or theme starts a new image fallback lifecycle.
          thumbnailKey: `${id ?? ''}::${thumbnail || ''}::${themeId}`,
          thumbnailUrl: localCover || themeCover,
          durationText: duration ? formatVideoDuration(duration, '') : '',
        }
      })
    },
    selectableCards() {
      const selectedIds = new Set(this.selectedVideos)
      return this.videoCards.map(card => ({ ...card, selected: selectedIds.has(card.video.id) }))
    }
  },
  methods: {
    toggleSelection(videoId) {
      const newSelection = [...this.selectedVideos]
      const index = newSelection.indexOf(videoId)
      
      if (index > -1) {
        newSelection.splice(index, 1)
      } else {
        newSelection.push(videoId)
      }
      
      this.$emit('update:selectedVideos', newSelection)
    },
    
    clearSelection() {
      this.$emit('update:selectedVideos', [])
    },
    
    handleImageError(event) {
      // 有限回退状态机：用户封面失败 → 当前主题封面 → ./cover-placeholder.svg → 隐藏终止
      const img = event?.currentTarget || event?.target
      if (!img) return
      applyCoverFallback(img, {
        themeCoverPath: resolveCover('video', { themeId: getThemePack() })
      })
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
.video-selector {
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-primary);
  overflow: hidden;
}

.video-selector-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16px 20px;
  background: var(--bg-secondary);
  border-bottom: 1px solid var(--border-color);
}

.video-selector-header h4 {
  margin: 0;
  color: var(--text-primary);
  font-size: 16px;
  font-weight: 600;
}

.selection-info {
  display: flex;
  align-items: center;
  gap: 12px;
}

.selected-count {
  color: var(--text-secondary);
  font-size: 14px;
}

.btn-clear {
  padding: 6px 12px;
  background: var(--bg-tertiary);
  color: var(--text-primary);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  font-size: 12px;
  cursor: pointer;
  transition: all 0.3s ease;
}

.btn-clear:hover {
  background: var(--bg-secondary);
  border-color: var(--accent-color);
}

.video-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 16px;
  padding: 20px;
  max-height: 400px;
  overflow-y: auto;
}

.video-item {
  display: flex;
  flex-direction: column;
  padding: 0;
  color: inherit;
  font: inherit;
  text-align: start;
  background: var(--bg-secondary);
  border: 2px solid var(--border-color);
  border-radius: 8px;
  overflow: hidden;
  cursor: pointer;
  transition: all 0.3s ease;
}

.video-item:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.video-item:hover {
  border-color: var(--accent-color);
  transform: translateY(-2px);
  box-shadow: 0 4px 12px var(--shadow-medium);
}

.video-item.selected {
  border-color: var(--accent-color);
  background: var(--accent-color-10);
}

.video-thumbnail {
  position: relative;
  width: 100%;
  height: 120px;
  overflow: hidden;
}

.video-thumbnail img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 0.3s ease;
}

.video-item:hover .video-thumbnail img {
  transform: scale(1.05);
}

.selection-overlay {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 10;
}

.checkbox {
  width: 24px;
  height: 24px;
  border: 2px solid rgba(255, 255, 255, 0.8);
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.3s ease;
  backdrop-filter: blur(4px);
}

.checkbox.checked {
  background: var(--accent-color);
  border-color: var(--accent-color);
}

.checkmark {
  color: white;
  font-size: 14px;
  font-weight: bold;
}

.video-info {
  padding: 12px;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.video-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  line-height: 1.3;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.video-series {
  margin: 0;
  font-size: 12px;
  color: var(--accent-color);
  font-weight: 500;
}

.video-duration {
  margin: 0;
  font-size: 11px;
  color: var(--text-secondary);
  font-family: 'Courier New', monospace;
}

.empty-state {
  padding: 40px 20px;
  text-align: center;
  color: var(--text-secondary);
}

.empty-state p {
  margin: 0;
  font-size: 14px;
}

/* 响应式设计 */
@media (max-width: 768px) {
  .video-grid {
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    gap: 12px;
    padding: 16px;
  }
  
  .video-thumbnail {
    height: 100px;
  }
  
  .video-selector-header {
    flex-direction: column;
    gap: 8px;
    align-items: flex-start;
  }
}
</style>
