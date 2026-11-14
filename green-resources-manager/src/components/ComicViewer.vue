<template>
  <Teleport to="body">
  <!-- 漫画阅读器 -->
  <div v-if="visible" class="comic-viewer-overlay" @click="closeViewer">
    <div class="comic-viewer-content" ref="viewerContent" @click.stop>
      <!-- 阅读器头部 -->
      <div class="comic-viewer-header">
        <div class="comic-info">
          <h3 class="comic-title" :title="albumTitle">{{ albumTitle }}</h3>
          <span class="page-info">{{ currentPageIndex + 1 }} / {{ pages.length }}</span>
        </div>
        <div class="comic-controls">
          <fun-button
            type="secondary"
            @click="zoomOut"
            :disabled="zoomLevel <= 0.5"
            aria-label="缩小"
          >
            <AppIcon name="search" decorative size="16" />
          </fun-button>
          <span class="zoom-level">{{ Math.round(zoomLevel * 100) }}%</span>
          <fun-button
            type="secondary"
            @click="zoomIn"
            :disabled="zoomLevel >= 3"
            aria-label="放大"
          >
            <AppIcon name="search" decorative size="16" />
          </fun-button>
          <fun-button
            type="secondary"
            @click="toggleFullscreen"
          >
            全屏
          </fun-button>
          <fun-button
            type="danger"
            @click="closeViewer"
            aria-label="关闭"
          >
            <AppIcon name="close" decorative size="16" />
          </fun-button>
        </div>
      </div>
      
      <!-- 阅读器主体 -->
      <div class="comic-viewer-body" ref="comicViewerBody">
        <!-- 左侧预览栏 -->
        <div class="sidebar-preview">
          <div class="sidebar-title">页面预览</div>
          <div class="thumbnail-list" ref="thumbnailList">
            <button
              v-for="(page, index) in pages"
              :key="index"
              type="button"
              class="thumbnail-item"
              :class="{ active: index === currentPageIndex }"
              :aria-current="index === currentPageIndex ? 'page' : undefined"
              :aria-label="`第 ${index + 1} 页`"
              @click="navigateTo(index)"
            >
              <span class="thumbnail-number">{{ index + 1 }}</span>
              <img
                :key="thumbnailKey(page, index)"
                :src="getThumbnailUrl(page)"
                alt=""
                loading="lazy"
                class="thumbnail-image"
                @error="onThumbnailError"
              >
            </button>
          </div>
        </div>
        
        <!-- 主阅读区域 -->
        <div class="main-reading-area">
          <div class="comic-image-container" ref="imageContainer">
            <img
              v-if="currentPageImage"
              :key="mainImageKey()"
              :src="currentPageImage"
              :alt="`第 ${currentPageIndex + 1} 页`"
              class="comic-image"
              ref="readerImage"
              :style="{ transform: `translate3d(${imageOffsetX}px, ${imageOffsetY}px, 0) scale(${zoomLevel})` }"
              @error="onImageError"
              @wheel="onImageWheel"
              @mousedown="onImageMouseDown"
              @mousemove="onImageMouseMove"
              @mouseup="onImageMouseUp"
              @mouseleave="onImageMouseUp"
            >
            <div v-else class="loading-placeholder">
              <div class="loading-spinner"></div>
              <p>加载中...</p>
            </div>
          </div>
        </div>
      </div>
      
      <!-- 图片文件名显示 -->
      <div class="image-filename" v-if="currentPageImage && pages[currentPageIndex]">
        {{ getImageFileName(pages[currentPageIndex]) }}
        <span v-if="currentFileSize > 0" class="file-size">({{ formatFileSize(currentFileSize) }})</span>
      </div>
      
      <!-- 阅读器底部导航 -->
      <div class="comic-viewer-footer">
        <div class="navigation-controls">
          <fun-button
            type="primary"
            @click="previousPage"
            :disabled="currentPageIndex <= 0"
          >
            <AppIcon name="chevron-left" decorative size="16" />
            上一页
          </fun-button>
          <div class="page-jump">
            <input 
              type="number" 
              v-model.number="jumpToPage" 
              :min="1" 
              :max="pages.length"
              @keyup.enter="jumpToPageNumber"
              class="page-input"
              aria-label="跳转页码"
            >
            <fun-button
              type="secondary"
              @click="jumpToPageNumber"
            >
              跳转
            </fun-button>
          </div>
          <fun-button
            type="primary"
            @click="nextPage"
            :disabled="currentPageIndex >= pages.length - 1"
          >
            <AppIcon name="chevron-right" decorative size="16" />
            下一页
          </fun-button>
        </div>
      </div>
    </div>
  </div>
  </Teleport>
</template>

<script>
import AppIcon from './common/AppIcon.vue'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { resolveCover } from '../utils/themeRuntime'
import { applyCoverFallback } from '../utils/coverFallback'
import { acquireThemeAssets, getThemePack } from '../composables/themeAssets/useThemeAssets'
import { localCoverUrl } from '../utils/localCoverUrl'

function comicImageUrl(path) {
  if (typeof path !== 'string' || !path.trim()) return ''
  if (path.startsWith('archive://')) return path
  return localCoverUrl(path)
}

function pageWithin(index, pages) {
  return Math.max(0, Math.min(pages.length - 1, Number.isInteger(index) ? index : 0))
}


export default {
  name: 'ComicViewer',
  components: {
    AppIcon
  },
  props: {
    visible: {
      type: Boolean,
      default: false
    },
    album: {
      type: Object,
      default: null
    },
    pages: {
      type: Array,
      default: () => []
    },
    initialPageIndex: {
      type: Number,
      default: 0
    }
  },
  emits: ['close', 'page-change', 'view-count-update'],
  computed: {
    albumTitle() {
      return BaseResources.extractPrimitiveValue(this.album?.name) || '漫画阅读器'
    }
  },
  data() {
    return {
      currentPageIndex: 0,
      currentPageImage: null,
      currentFileSize: 0,
      pageImageRequest: 0,
      zoomLevel: 1,
      jumpToPage: 1,
      isDragging: false,
      dragStartX: 0,
      dragStartY: 0,
      imageOffsetX: 0,
      imageOffsetY: 0,
      preloadedImages: new Map(),
      _releaseThemeLease: null // 主题资产租约 disposer（created acquire / beforeUnmount release）
    }
  },
  watch: {
    visible: {
      handler(visible) {
        if (visible) {
          this.syncPage(this.initialPageIndex)
          document.addEventListener('keydown', this.handleKeydown)
        } else {
          document.removeEventListener('keydown', this.handleKeydown)
          this.cleanup()
        }
      },
      immediate: true
    },
    initialPageIndex(index) {
      if (this.visible && pageWithin(index, this.pages) !== this.currentPageIndex) {
        this.syncPage(index)
      }
    },
    pages() {
      if (this.visible) this.syncPage(this.currentPageIndex)
    },
    currentPageIndex() {
      if (this.visible) this.$nextTick(() => this.scrollThumbnailIntoView(this.currentPageIndex))
    }
  },
  methods: {
    closeViewer() {
      this.$emit('close')
    },

    cleanup() {
      this.pageImageRequest += 1
      this.currentPageIndex = 0
      this.currentPageImage = null
      this.currentFileSize = 0
      this.zoomLevel = 1
      this.jumpToPage = 1
      this.resetPan()
      this.clearPreloadedImages()
      this.exitOwnFullscreen()
    },

    resetPan() {
      this.endDragging()
      this.imageOffsetX = 0
      this.imageOffsetY = 0
    },

    syncPage(index) {
      this.currentPageIndex = pageWithin(index, this.pages)
      this.jumpToPage = this.currentPageIndex + 1
      this.resetPan()
      void this.loadCurrentPage()
    },

    navigateTo(index) {
      if (!this.visible || !Number.isInteger(index) || index < 0 ||
          index >= this.pages.length || index === this.currentPageIndex) return
      // The parent can save the selection even if the reader closes before the image is ready.
      this.currentPageIndex = index
      this.jumpToPage = index + 1
      this.resetPan()
      this.$emit('page-change', index)
      void this.loadCurrentPage()
    },

    async loadCurrentPage() {
      const request = ++this.pageImageRequest
      const index = this.currentPageIndex
      const imagePath = this.pages[index]
      this.currentFileSize = 0
      this.currentPageImage = null

      if (!this.visible || index < 0 || index >= this.pages.length) {
        this.clearPreloadedImages()
        return
      }

      const isCurrentPage = () => this.visible && request === this.pageImageRequest &&
        index === this.currentPageIndex && imagePath === this.pages[index]

      const url = await this.resolveImageAsync(imagePath)
      if (!isCurrentPage()) return
      this.currentPageImage = url

      void this.getFileSize(imagePath).then(size => {
        if (isCurrentPage()) this.currentFileSize = size
      })
      this.preloadImages(index)
    },

    nextPage() {
      this.navigateTo(this.currentPageIndex + 1)
    },

    previousPage() {
      this.navigateTo(this.currentPageIndex - 1)
    },

    jumpToPageNumber() {
      this.navigateTo(Number(this.jumpToPage) - 1)
    },

    setZoom(value) {
      this.zoomLevel = Math.min(3, Math.max(0.5, value))
      if (this.zoomLevel <= 1) this.resetPan()
      else this.$nextTick(() => this.constrainImagePosition())
    },

    zoomIn() {
      this.setZoom(this.zoomLevel + 0.25)
    },

    zoomOut() {
      this.setZoom(this.zoomLevel - 0.25)
    },

    exitOwnFullscreen() {
      const content = this.$refs.viewerContent
      if (content && document.fullscreenElement === content) {
        void document.exitFullscreen?.()?.catch(() => undefined)
      }
    },

    async toggleFullscreen() {
      const content = this.$refs.viewerContent
      if (!content) return
      if (document.fullscreenElement === content) this.exitOwnFullscreen()
      else if (!document.fullscreenElement) {
        try {
          await content.requestFullscreen?.()
        } catch {
          // A platform-denied fullscreen request leaves the reader open.
        }
      }
    },

    async resolveImageAsync(imagePath) {
      return comicImageUrl(imagePath) || this.getThemeCover()
    },

    preloadImages(index) {
      const nearby = [index - 1, index + 1, index + 2]
      const wanted = new Set(nearby.map(page => comicImageUrl(this.pages[page])).filter(Boolean))
      wanted.delete(comicImageUrl(this.pages[index]))
      for (const [url, image] of this.preloadedImages) {
        if (wanted.has(url)) continue
        image.removeAttribute('src')
        this.preloadedImages.delete(url)
      }
      for (const url of wanted) {
        if (this.preloadedImages.has(url)) continue
        const image = new Image()
        image.src = url
        this.preloadedImages.set(url, image)
      }
    },

    clearPreloadedImages() {
      for (const image of this.preloadedImages.values()) image.removeAttribute('src')
      this.preloadedImages.clear()
    },

    async getFileSize(filePath) {
      if (typeof filePath !== 'string' || !filePath || /^(archive:|data:)/i.test(filePath)) return 0
      try {
        let bytes
        if (!/^https?:/i.test(filePath) && window.electronAPI?.getFileStats) {
          const result = await window.electronAPI.getFileStats(filePath)
          if (!result?.success) return 0
          bytes = result.size ?? result.stats?.size
        } else if (/^https?:/i.test(filePath)) {
          const response = await fetch(filePath, { method: 'HEAD' })
          bytes = Number(response.headers.get('content-length'))
        }
        return Number.isFinite(bytes) && bytes > 0 ? bytes : 0
      } catch {
        return 0
      }
    },

    // 格式化文件大小
    formatFileSize(bytes) {
      if (!bytes || bytes === 0) return '0 B'
      
      const k = 1024
      const sizes = ['B', 'KB', 'MB', 'GB']
      const i = Math.floor(Math.log(bytes) / Math.log(k))
      
      return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i]
    },

    // 获取图片文件名
    getImageFileName(imagePath) {
      if (!imagePath) return ''
      // archive:// 协议 URL：取 # 后的条目名作为文件名
      if (typeof imagePath === 'string' && imagePath.startsWith('archive://')) {
        const hashIndex = imagePath.indexOf('#')
        if (hashIndex >= 0) {
          try {
            const entry = decodeURIComponent(imagePath.slice(hashIndex + 1))
            return entry.split(/[/\\]/).pop() || entry
          } catch {
            return imagePath.slice(hashIndex + 1)
          }
        }
      }
      const fileName = imagePath.split(/[\\/]/).pop()
      return fileName || imagePath
    },

    onImageError(event) {
      console.error('图片加载失败:', this.pages[this.currentPageIndex])
      // 正文页加载失败走有限回退状态机：当前主题漫画封面 → ./cover-placeholder.svg → 隐藏终止。
      // 不把漫画正文页永久替换为资源封面——每元素有界回退。
      const img = event?.currentTarget || event?.target
      if (!img) return
      applyCoverFallback(img, {
        themeCoverPath: this.getThemeCover()
      })
    },

    // 鼠标滚轮缩放
    onImageWheel(event) {
      event.preventDefault()
      if (event.deltaY < 0) {
        this.zoomIn()
      } else {
        this.zoomOut()
      }
    },

    // 图片拖动相关方法
    onImageMouseDown(event) {
      // 只有在放大状态下才允许拖动
      if (this.zoomLevel > 1) {
        event.preventDefault()
        this.isDragging = true
        this.dragStartX = event.clientX - this.imageOffsetX
        this.dragStartY = event.clientY - this.imageOffsetY
        
        // 添加全局鼠标事件监听
        document.addEventListener('mousemove', this.onDocumentMouseMove)
        document.addEventListener('mouseup', this.onDocumentMouseUp)
      }
    },

    onImageMouseMove(event) {
      // 这个方法主要用于防止默认行为，实际拖动在 onDocumentMouseMove 中处理
      if (this.isDragging) {
        event.preventDefault()
      }
    },

    onImageMouseUp(event) {
      this.endDragging()
    },

    onDocumentMouseMove(event) {
      if (this.isDragging) {
        event.preventDefault()
        this.imageOffsetX = event.clientX - this.dragStartX
        this.imageOffsetY = event.clientY - this.dragStartY
        
        // 根据图片和容器尺寸动态计算拖动边界
        this.constrainImagePosition()
      }
    },

    onDocumentMouseUp(event) {
      this.endDragging()
    },

    endDragging() {
      if (this.isDragging) {
        this.isDragging = false
        
        // 移除全局鼠标事件监听
        document.removeEventListener('mousemove', this.onDocumentMouseMove)
        document.removeEventListener('mouseup', this.onDocumentMouseUp)
      }
    },

    constrainImagePosition() {
      const image = this.$refs.readerImage
      const container = this.$refs.imageContainer
      if (!image || !container || !image.naturalWidth || !image.naturalHeight) return

      const { width, height } = container.getBoundingClientRect()
      const fit = Math.min(1, width / image.naturalWidth, height / image.naturalHeight)
      const limitX = Math.max(0, (image.naturalWidth * fit * this.zoomLevel - width) / 2)
      const limitY = Math.max(0, (image.naturalHeight * fit * this.zoomLevel - height) / 2)
      this.imageOffsetX = Math.min(limitX, Math.max(-limitX, this.imageOffsetX))
      this.imageOffsetY = Math.min(limitY, Math.max(-limitY, this.imageOffsetY))
    },

    handleKeydown(event) {
      if (!this.visible || event.defaultPrevented || event.isComposing ||
          event.altKey || event.ctrlKey || event.metaKey) return
      if (event.key === 'Escape') {
        event.preventDefault()
        this.closeViewer()
        return
      }
      if (event.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return

      const actions = {
        ArrowLeft: this.previousPage,
        ArrowRight: this.nextPage,
        '+': this.zoomIn,
        '=': this.zoomIn,
        '-': this.zoomOut,
        '0': () => this.setZoom(1),
        f: this.toggleFullscreen,
        F: this.toggleFullscreen
      }
      if (!Object.hasOwn(actions, event.key)) return
      event.preventDefault()
      actions[event.key]()
    },

    getThumbnailUrl(imagePath) {
      return comicImageUrl(imagePath) || this.getThemeCover()
    },

    // 缩略图加载失败
    onThumbnailError(event) {
      const img = event?.currentTarget || event?.target
      if (!img) return
      applyCoverFallback(img, {
        themeCoverPath: this.getThemeCover()
      })
    },
    // 漫画主题默认封面（所有封面/占位路径统一为 manga）
    getThemeCover() {
      return resolveCover('manga', { themeId: getThemePack() })
    },
    // 正文页 img key（方法，随每次渲染重新求值）：页面索引 + 页面图源 + 当前主题包。
    // 页/源/主题包变化时重新创建 img，避免复用旧图片元素的 FSM 终态。只读 getThemePack()，不 acquire。
    mainImageKey() {
      return `main-${this.currentPageIndex}-${this.currentPageImage || ''}-${getThemePack()}`
    },
    // 缩略图 img key（方法）：索引 + 缩略图源 + 当前主题包。
    thumbnailKey(page, index) {
      return `thumb-${index}-${this.getThumbnailUrl(page)}-${getThemePack()}`
    },

    // 滚动缩略图到可视区域
    scrollThumbnailIntoView(index) {
      const thumbnailList = this.$refs.thumbnailList
      if (thumbnailList && thumbnailList.children[index]) {
        thumbnailList.children[index].scrollIntoView?.({
          block: 'nearest',
          behavior: 'smooth'
        })
      }
    }
  },

  created() {
    // 主题资产租约：只 acquire 一次（getter 内仅只读 getThemePack，不重复 acquire）
    this._releaseThemeLease = acquireThemeAssets()
  },
  beforeUnmount() {
    // 清理事件监听器
    document.removeEventListener('keydown', this.handleKeydown)
    this.cleanup()

    // 释放主题资产租约（幂等；保留以上全部既有清理）
    if (this._releaseThemeLease) {
      this._releaseThemeLease()
      this._releaseThemeLease = null
    }
  }
}
</script>

<style scoped>
/* 漫画阅读器样式 */
.comic-viewer-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.95);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 3000;
  backdrop-filter: blur(5px);
}

.comic-viewer-content {
  background: var(--bg-secondary);
  border-radius: 12px;
  width: 95vw;
  height: 95vh;
  max-width: 1400px;
  max-height: 900px;
  display: flex;
  flex-direction: column;
  box-shadow: 0 20px 40px rgba(0, 0, 0, 0.3);
  transition: background-color 0.3s ease;
}

.comic-viewer-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 15px 20px;
  border-bottom: 1px solid var(--border-color);
  background: var(--bg-tertiary);
  border-radius: 12px 12px 0 0;
}

.comic-info {
  display: flex;
  align-items: center;
  gap: 20px;
  min-width: 0;
  flex: 1;
}

.comic-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-primary);
  font-size: 1.2rem;
  font-weight: 600;
  margin: 0;
  transition: color 0.3s ease;
}

.page-info {
  flex-shrink: 0;
  white-space: nowrap;
  color: var(--text-secondary);
  font-size: 0.9rem;
  background: var(--bg-secondary);
  padding: 4px 12px;
  border-radius: 20px;
  border: 1px solid var(--border-color);
}

.comic-controls {
  display: flex;
  align-items: center;
  gap: 10px;
}


.zoom-level {
  color: var(--text-secondary);
  font-size: 0.9rem;
  min-width: 50px;
  text-align: center;
}

.comic-viewer-body {
  flex: 1;
  display: flex;
  overflow: hidden;
  position: relative;
  /* GPU硬件加速优化 */
  will-change: transform;
  transform: translateZ(0);
  /* 优化渲染性能 */
  contain: layout style paint;
}

/* 左侧预览栏 */
.sidebar-preview {
  width: 200px;
  background: var(--bg-tertiary);
  border-right: 1px solid var(--border-color);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.sidebar-title {
  padding: 12px 15px;
  font-size: 0.95rem;
  font-weight: 600;
  color: var(--text-primary);
  border-bottom: 1px solid var(--border-color);
  text-align: center;
}

.thumbnail-list {
  flex: 1;
  overflow-y: auto;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.thumbnail-list::-webkit-scrollbar {
  width: 6px;
}

.thumbnail-list::-webkit-scrollbar-track {
  background: var(--bg-secondary);
  border-radius: 3px;
}

.thumbnail-list::-webkit-scrollbar-thumb {
  background: var(--border-color);
  border-radius: 3px;
}

.thumbnail-list::-webkit-scrollbar-thumb:hover {
  background: var(--text-tertiary);
}

.thumbnail-item {
  width: 100%;
  background: transparent;
  font: inherit;
  display: flex;
  flex-direction: column;
  align-items: center;
  cursor: pointer;
  border: 2px solid transparent;
  border-radius: 6px;
  padding: 5px;
  transition: all 0.2s ease;
}

.thumbnail-item:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.thumbnail-item:hover {
  background: var(--bg-secondary);
  border-color: var(--accent-color);
}

.thumbnail-item.active {
  border-color: var(--accent-color);
  background: var(--action-secondary-hover);

}

.thumbnail-number {
  font-size: 0.8rem;
  color: var(--text-secondary);
  margin-bottom: 5px;
  font-weight: 500;
}

.thumbnail-image {
  width: 100%;
  height: auto;
  max-height: 150px;
  object-fit: contain;
  border-radius: 4px;
  background: var(--bg-primary);
}

/* 主阅读区域 */
.main-reading-area {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  overflow: hidden;
}

.comic-image-container {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  position: relative;
  /* GPU硬件加速优化 */
  will-change: transform;
  transform: translateZ(0);
  /* 优化渲染性能 */
  contain: layout style paint;
}

.comic-image {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  transition: transform 0.2s ease;
  cursor: grab;
  user-select: none;
  /* GPU硬件加速优化 */
  will-change: transform;
  transform: translateZ(0); /* 强制启用硬件加速 */
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
  /* 优化渲染性能 */
  image-rendering: -webkit-optimize-contrast;
  image-rendering: crisp-edges;
  /* 减少重绘 */
  contain: layout style paint;
}

.comic-image:active {
  cursor: grabbing;
}

/* 当图片放大时显示拖动光标 */
.comic-image[style*="scale(1.25)"],
.comic-image[style*="scale(1.5)"],
.comic-image[style*="scale(1.75)"],
.comic-image[style*="scale(2)"],
.comic-image[style*="scale(2.25)"],
.comic-image[style*="scale(2.5)"],
.comic-image[style*="scale(2.75)"],
.comic-image[style*="scale(3)"] {
  cursor: grab;
}

.image-filename {
  text-align: center;
  padding: 8px 16px;
  color: var(--text-secondary);
  border-radius: 6px;
  font-size: 0.9rem;
  font-family: 'Courier New', monospace;
  white-space: nowrap;
  max-width: 90%;
  margin-left: auto;
  margin-right: auto;
  overflow: hidden;
  text-overflow: ellipsis;
}

.file-size {
  color: var(--text-tertiary);
  font-size: 0.8rem;
  margin-left: 8px;
  opacity: 0.8;
}

.loading-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
  gap: 15px;
}

.loading-spinner {
  width: 40px;
  height: 40px;
  border: 3px solid var(--border-color);
  border-top: 3px solid var(--accent-color);
  border-radius: 50%;
  animation: spin 1s linear infinite;
}

@keyframes spin {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(360deg); }
}

.comic-viewer-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 15px 20px;
  border-top: 1px solid var(--border-color);
  background: var(--bg-tertiary);
  border-radius: 0 0 12px 12px;
}

.navigation-controls {
  display: flex;
  align-items: center;
  gap: 15px;
}


.page-jump {
  display: flex;
  align-items: center;
  gap: 8px;
}

.page-input {
  width: 60px;
  padding: 6px 8px;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  background: var(--bg-secondary);
  color: var(--text-primary);
  text-align: center;
  font-size: 0.9rem;
}


/* 全屏模式 */
.comic-viewer-content:fullscreen {
  width: 100vw;
  height: 100vh;
  border-radius: 0;
  max-width: none;
  max-height: none;
  background: var(--bg-primary);
}

.comic-viewer-content:fullscreen .comic-viewer-header,
.comic-viewer-content:fullscreen .comic-viewer-footer {
  border-radius: 0;
  background: var(--bg-secondary);
  backdrop-filter: blur(10px);
  border: none;
}

.comic-viewer-content:fullscreen .comic-viewer-header {
  border-bottom: 1px solid var(--border-color);
}

.comic-viewer-content:fullscreen .comic-viewer-footer {
  border-top: 1px solid var(--border-color);
}

/* 全屏时隐藏文件名显示，避免遮挡图片 */
.comic-viewer-content:fullscreen .image-filename {
  display: none;
}

/* 响应式 */
@media (max-width: 768px) {
  .comic-viewer-content {
    width: 100vw;
    height: 100vh;
    border-radius: 0;
  }
  
  .comic-viewer-header {
    flex-direction: column;
    gap: 10px;
    padding: 10px 15px;
  }
  
  .comic-controls {
    flex-wrap: wrap;
    justify-content: center;
  }
  
  
  .comic-viewer-footer {
    flex-direction: column;
    gap: 10px;
    padding: 10px 15px;
  }
  
  .navigation-controls {
    flex-wrap: wrap;
    justify-content: center;
  }
}
</style>
