<template>
  <Teleport to="body">
  <!-- 漫画阅读器 -->
  <div v-if="visible" class="comic-viewer-overlay" @click="closeViewer">
    <div class="comic-viewer-content reader-workspace" ref="viewerContent" @click.stop>
      <!-- 阅读器头部 -->
      <div class="comic-viewer-header">
        <div class="comic-info reader-identity">
          <span class="reader-identity-mark"><AppIcon :name="isSingleImage ? 'single-image' : 'manga'" decorative size="19" /></span>
          <h3 class="comic-title reader-heading" :title="albumTitle">{{ albumTitle }}</h3>
          <span v-if="!isSingleImage && pages.length" class="page-info" aria-live="polite">
            <strong>{{ currentPageIndex + 1 }}</strong> / {{ pages.length }}
          </span>
        </div>
        <div class="comic-controls">
          <div class="reader-tool-group" role="group" aria-label="缩放">
            <fun-button
              type="tertiary"
              @click="zoomOut"
              :disabled="zoomLevel <= 0.5"
              aria-label="缩小"
              title="缩小"
            >
              <AppIcon name="minus" decorative size="16" />
            </fun-button>
            <span class="zoom-level">{{ Math.round(zoomLevel * 100) }}%</span>
            <fun-button
              type="tertiary"
              @click="zoomIn"
              :disabled="zoomLevel >= 3"
              aria-label="放大"
              title="放大"
            >
              <AppIcon name="plus" decorative size="16" />
            </fun-button>
          </div>
          <fun-button
            type="secondary"
            @click="toggleFullscreen"
          >
            全屏
          </fun-button>
          <fun-button
            type="secondary"
            @click="closeViewer"
            aria-label="关闭"
            title="关闭"
          >
            <AppIcon name="close" decorative size="16" />
          </fun-button>
        </div>
      </div>
      
      <!-- 阅读器主体 -->
      <div class="comic-viewer-body" ref="comicViewerBody">
        <!-- 左侧预览栏 -->
        <div v-if="!isSingleImage" class="sidebar-preview">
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
      
      <!-- 阅读器底部导航 -->
      <div v-if="!isSingleImage || currentPageImage" class="comic-viewer-footer">
        <div v-if="currentPageImage && pages[currentPageIndex]" class="image-filename" :title="getImageFileName(pages[currentPageIndex])">
          {{ getImageFileName(pages[currentPageIndex]) }}
          <span v-if="currentFileSize > 0" class="file-size">({{ formatFileSize(currentFileSize) }})</span>
        </div>
        <nav v-if="!isSingleImage" class="navigation-controls" aria-label="漫画分页">
          <fun-button
            type="secondary"
            @click="previousPage"
            :disabled="currentPageIndex <= 0"
          >
            <AppIcon name="chevron-left" decorative size="16" />
            上一页
          </fun-button>
          <div class="page-jump reader-tool-group">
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
              type="tertiary"
              @click="jumpToPageNumber"
            >
              跳转
            </fun-button>
          </div>
          <fun-button
            type="secondary"
            @click="nextPage"
            :disabled="currentPageIndex >= pages.length - 1"
          >
            <AppIcon name="chevron-right" decorative size="16" />
            下一页
          </fun-button>
        </nav>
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
    isSingleImage() {
      return this.pages.length === 1 &&
        BaseResources.extractPrimitiveValue(this.album?.resourceType) === 'singleImage'
    },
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
/* Reading canvas, page rail and navigation share one bounded reader frame. */
.comic-viewer-overlay {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  padding: clamp(8px, 2vw, 16px);
  overflow: hidden;
  container: comic-reader / inline-size;
  background: var(--bg-overlay);
  color: var(--text-primary);
  font-family: var(--font-family-base);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
}
.comic-viewer-content {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: min(1160px, 100%);
  height: min(900px, 100%);
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--reader-accent-line);
  border-radius: var(--radius-xl);
  background: var(--reader-chrome, var(--bg-card));
  box-shadow: var(--surface-sheet-shadow, var(--shadow-lg));
}
@supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  :global(:root[data-surface-material="frosted"] .comic-viewer-content:not(:fullscreen)) {
    background-color: var(--surface-popover-background, var(--reader-chrome, var(--bg-card)));
    background-image: var(--surface-sheet-highlight, none);
    backdrop-filter: var(--surface-sheet-filter, none);
    -webkit-backdrop-filter: var(--surface-sheet-filter, none);
  }
}
.comic-viewer-content:fullscreen { width: 100vw; height: 100dvh; border: 0; border-radius: 0; }
.comic-viewer-header { display: flex; align-items: center; justify-content: space-between; flex: 0 0 auto; flex-wrap: wrap; gap: 6px 16px; padding: 6px var(--reader-inset); border-bottom: 1px solid var(--reader-accent-line); }
.comic-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.page-info { flex: 0 0 auto; color: var(--text-secondary); font-size: var(--font-size-sm); font-variant-numeric: tabular-nums; white-space: nowrap; }
.page-info strong { color: var(--text-primary); font-weight: var(--font-weight-semibold); }
.comic-controls { display: flex; align-items: center; flex-wrap: wrap; flex: 0 1 auto; gap: 6px; }
.comic-controls :deep(button) { min-width: var(--control-min-block-size); }
.comic-controls :deep(button:focus-visible), .navigation-controls :deep(button:focus-visible), .page-input:focus-visible, .thumbnail-item:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 3px; }
.zoom-level { min-width: 3.25em; color: var(--text-primary); font-size: var(--font-size-sm); font-variant-numeric: tabular-nums; text-align: center; }
.comic-viewer-body { display: flex; flex: 1 1 auto; gap: var(--reader-inset); min-width: 0; min-height: 0; overflow: hidden; padding: var(--reader-inset); background: var(--reader-stage); }
.sidebar-preview { display: flex; flex-direction: column; flex: 0 0 clamp(104px, 16%, 168px); min-width: 0; min-height: 0; overflow: hidden; border: 1px solid var(--reader-line); border-radius: var(--radius-md); background: var(--reader-chrome); }
.sidebar-title { flex: 0 0 auto; padding: 10px 12px; border-block-end: 1px solid var(--reader-line); color: var(--text-secondary); font-size: var(--font-size-sm); font-weight: var(--font-weight-semibold); }
.thumbnail-list { display: flex; flex-direction: column; align-items: stretch; gap: 8px; flex: 1 1 auto; min-height: 0; padding: 8px; overflow: auto; overscroll-behavior: contain; scrollbar-gutter: stable; }
.thumbnail-item { position: relative; display: grid; place-items: center; flex: 0 0 auto; min-height: 74px; padding: 5px; border: 1px solid var(--reader-line); border-radius: var(--radius-md); background: var(--reader-group); color: var(--text-primary); font: inherit; cursor: pointer; }
.thumbnail-item:hover { background: var(--action-secondary-bg, var(--bg-secondary)); }
.thumbnail-item.active { border-color: var(--color-primary); background: var(--color-primary-soft); }
.thumbnail-number { position: absolute; z-index: 1; top: 7px; left: 7px; display: grid; place-items: center; min-width: 24px; min-height: 24px; padding-inline: 4px; border: 1px solid var(--border-color); border-radius: var(--radius-sm); background: var(--bg-card); color: var(--text-primary); font-size: var(--font-size-sm); font-variant-numeric: tabular-nums; line-height: 1.4; }
.thumbnail-image { display: block; width: 100%; height: 104px; border-radius: var(--radius-sm); object-fit: contain; }
.main-reading-area { display: flex; flex: 1 1 auto; min-width: 0; min-height: 0; overflow: hidden; border: 1px solid var(--reader-line); border-radius: var(--radius-md); background: color-mix(in srgb, var(--reader-stage) 64%, var(--bg-card)); }
.comic-image-container { position: relative; display: flex; align-items: center; justify-content: center; flex: 1 1 auto; min-width: 0; min-height: 0; overflow: hidden; isolation: isolate; }
.comic-image { display: block; flex: 0 0 auto; width: auto; height: auto; max-width: 100%; max-height: 100%; object-fit: contain; box-shadow: var(--reader-paper-shadow); transform-origin: center; user-select: none; -webkit-user-drag: none; cursor: grab; }
.comic-image:active { cursor: grabbing; }
.loading-placeholder { display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 12px; padding: 24px; color: var(--text-secondary); font-size: var(--font-size-base); text-align: center; }
.loading-placeholder p { margin: 0; }
.loading-spinner { width: 28px; height: 28px; border: 3px solid var(--border-color-strong, var(--border-color)); border-top-color: var(--color-primary); border-radius: 50%; animation: comic-page-wait 900ms linear infinite; }
.image-filename { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-secondary); font-size: var(--font-size-sm); font-variant-numeric: tabular-nums; }
.file-size { margin-inline-start: 6px; }
.comic-viewer-footer { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: center; flex: 0 0 auto; gap: 6px 16px; padding: 6px var(--reader-inset); border-top: 1px solid var(--reader-line); }
.comic-viewer-footer:has(> .image-filename:only-child) { grid-template-columns: minmax(0, 1fr); min-height: 32px; }
.navigation-controls { grid-column: 2; display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 8px; min-width: 0; }
.navigation-controls :deep(button) { font-size: var(--control-font-size, var(--font-size-base)); }
.page-jump { display: flex; align-items: center; gap: 8px; }
.page-input { box-sizing: border-box; width: 64px; min-height: var(--control-min-block-size); padding: 7px 8px; border: 1px solid var(--border-color-input, var(--border-color)); border-radius: var(--radius-md); background: var(--bg-input, var(--bg-primary)); color: var(--text-primary); font: inherit; font-variant-numeric: tabular-nums; text-align: center; }
@container comic-reader (max-width: 680px) {
  .sidebar-preview { flex-basis: 100px; }
  .thumbnail-image { height: 92px; }
  .comic-viewer-footer { grid-template-columns: minmax(0, 1fr); }
  .image-filename { text-align: center; }
  .navigation-controls { grid-column: 1; }
}
@container comic-reader (max-width: 512px) {
  .comic-info { flex-basis: 100%; }
  .comic-controls { margin-inline-start: auto; gap: 4px; }
  .comic-controls :deep(button) { padding-inline: 8px; }
  .sidebar-preview { flex-basis: 76px; }
  .sidebar-title { padding-inline: 6px; }
  .thumbnail-list { padding-inline: 5px; }
  .thumbnail-image { height: 86px; }
  .thumbnail-number { top: 5px; left: 5px; min-width: 21px; min-height: 21px; }
  .navigation-controls :deep(button) { padding-inline: 10px; }
  .page-jump { gap: 5px; }
  .page-input { width: 58px; }
}
@keyframes comic-page-wait { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .loading-spinner { animation: none; } }
</style>
