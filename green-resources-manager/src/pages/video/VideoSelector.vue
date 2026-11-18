<template>
  <section class="video-selector" :aria-label="title">
    <header class="video-selector-header">
      <h4>{{ title }}</h4>
      <div class="selection-info">
        <output class="selected-count" aria-live="polite">已选择 {{ selectedVideos.length }} 个视频</output>
        <button
          v-if="selectedVideos.length"
          type="button"
          class="btn-clear"
          @click="$emit('update:selectedVideos', [])"
        >
          清空选择
        </button>
      </div>
    </header>
    
    <div v-if="videos.length" class="video-grid" role="group" :aria-label="title">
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
    
    <div v-else class="empty-state" role="status">
      <p>没有可选择的视频</p>
    </div>
  </section>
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
      // Remove only the first matching occurrence; preserve external IDs,
      // duplicate entries, order, and the distinction between 9 and '9'.
      const ids = this.selectedVideos
      const position = ids.indexOf(videoId)
      const next = position < 0
        ? ids.concat([videoId])
        : ids.slice(0, position).concat(ids.slice(position + 1))
      this.$emit('update:selectedVideos', next)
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
  min-width: 0;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-xl);
  background: var(--bg-card);
  color: var(--text-primary);
  overflow: hidden;
}

.video-selector-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-sm) var(--spacing-lg);
  padding: var(--spacing-md) var(--spacing-lg);
  border-bottom: 1px solid var(--border-color);
}

.video-selector-header h4 {
  flex: 1 1 10rem;
  margin: 0;
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
}

.selection-info {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
}

.selected-count {
  padding: var(--spacing-xs) var(--spacing-sm);
  border-radius: var(--radius-pill);
  background: var(--bg-popover);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-variant-numeric: tabular-nums;
}

.btn-clear {
  min-height: var(--control-min-block-size);
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid var(--action-secondary-border);
  border-radius: var(--radius-lg);
  background: var(--action-secondary-bg);
  color: var(--action-secondary-fg);
  font: inherit;
  cursor: pointer;
  transition: background-color var(--duration-fast), border-color var(--duration-fast);
}

.btn-clear:hover {
  background: var(--action-secondary-hover);
  border-color: var(--color-primary);
}

.video-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 11rem), 1fr));
  align-items: start;
  gap: var(--spacing-md);
  max-height: 25rem;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  padding: var(--spacing-md);
}

.video-item {
  display: grid;
  grid-template-rows: auto 1fr;
  min-width: 0;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--border-color-strong);
  border-radius: var(--radius-lg);
  background: var(--bg-card);
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
  transition: border-color var(--duration-fast), background-color var(--duration-fast);
}

.video-item:hover {
  border-color: var(--color-primary);
  background: var(--bg-input-hover);
}

.video-item.selected {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 8%, var(--bg-card));
  box-shadow: inset 0 -3px var(--color-primary);
}

.video-item:focus-visible,
.btn-clear:focus-visible {
  outline: 3px solid var(--color-primary);
  outline-offset: -3px;
}

.video-thumbnail {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  background: var(--cover-placeholder-bg);
}

.video-thumbnail img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.selection-overlay {
  position: absolute;
  inset-block-start: var(--spacing-sm);
  inset-inline-end: var(--spacing-sm);
  pointer-events: none;
}

.checkbox {
  display: grid;
  place-items: center;
  width: 1.75rem;
  height: 1.75rem;
  border: 1px solid var(--border-color-strong);
  border-radius: var(--radius-pill);
  background: var(--bg-card);
  color: var(--text-secondary);
  box-shadow: var(--shadow-xs);
  transition: background-color var(--duration-fast), border-color var(--duration-fast);
}

.checkbox.checked {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--action-primary-fg);
}

.checkmark {
  display: inline-flex;
  color: inherit;
}

.video-info {
  display: grid;
  align-content: start;
  gap: var(--spacing-xs);
  min-width: 0;
  padding: var(--spacing-sm) var(--spacing-md) var(--spacing-md);
}

.video-title {
  display: -webkit-box;
  overflow: hidden;
  overflow-wrap: anywhere;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  color: var(--text-primary);
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
}

.video-series {
  overflow-wrap: anywhere;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
}

.video-duration {
  color: var(--text-secondary);
  font-family: var(--font-family-mono);
  font-size: var(--font-size-xs);
  font-variant-numeric: tabular-nums;
}

.empty-state {
  margin: var(--spacing-md);
  padding: var(--spacing-xl) var(--spacing-lg);
  border: 1px dashed var(--border-color-strong);
  border-radius: var(--radius-lg);
  color: var(--text-secondary);
  text-align: center;
}

.empty-state p {
  margin: 0;
  font-size: var(--font-size-base);
}
</style>
