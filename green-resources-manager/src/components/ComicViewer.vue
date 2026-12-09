<template>
  <Teleport to="body">
  <!-- 漫画阅读器 -->
  <div v-if="visible" class="comic-viewer-overlay" :class="{ 'rail-hidden': !showRail && !isSingleImage }" @click="closeViewer">
    <div class="comic-viewer-content reader-workspace" ref="viewerContent" role="dialog" aria-modal="true" :aria-label="albumTitle" tabindex="-1" @click.stop>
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
          <select v-if="!isSingleImage" v-model="preferences.mode" aria-label="阅读模式" class="reader-select">
            <option value="single">单页</option>
            <option value="webtoon">连续</option>
            <option value="spread">双页</option>
          </select>
          <select v-if="readingMode === 'single'" v-model="preferences.fit" aria-label="适应方式" class="reader-select">
            <option value="fit">适应窗口</option>
            <option value="width">适应宽度</option>
            <option value="original">原始大小</option>
          </select>
          <template v-if="readingMode === 'spread'">
            <select v-model="preferences.direction" aria-label="阅读方向" class="reader-select">
              <option value="ltr">从左到右</option>
              <option value="rtl">从右到左</option>
            </select>
            <label class="reader-checkbox"><input v-model="preferences.firstSolo" type="checkbox"> 首页单独显示</label>
          </template>
          <fun-button v-if="!isSingleImage" type="secondary" title="页面预览 (T)"
            :aria-pressed="showRail" @click="toggleRail">页面预览</fun-button>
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
        <div v-if="!isSingleImage && showRail" class="sidebar-preview">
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
        <div class="main-reading-area" @wheel="onImageWheel" @dblclick="onDoubleClick">
          <div v-if="readingMode === 'webtoon'" class="webtoon-scroll" ref="webtoonScroll" tabindex="0"
            aria-label="连续阅读" @scroll="onWebtoonScroll">
            <div class="webtoon-pages" :style="{ width: webtoonWidth }">
              <div v-for="(page, index) in pages" :key="thumbnailKey(page, index)" class="webtoon-page"
                :style="{ aspectRatio: webtoonRatios[index] || 0.7 }"
                :aria-current="index === currentPageIndex ? 'page' : undefined">
                <img v-if="Math.abs(index - currentPageIndex) <= 4"
                  :src="getThumbnailUrl(page)" :alt="'第 ' + (index + 1) + ' 页'"
                  @load="onWebtoonImageLoad(index, $event)" @error="onImageError">
              </div>
            </div>
          </div>
          <div v-else class="comic-image-container" ref="imageContainer"
            :class="{ 'scrollable-image': readingMode === 'single' && preferences.fit !== 'fit' }"
            @mousedown="onImageMouseDown">
            <div v-if="readingMode === 'spread' && currentPageImage" class="comic-spread" ref="readerImage"
              :style="[imageTransform, { flexDirection: preferences.direction === 'rtl' ? 'row-reverse' : 'row' }]">
              <img v-for="index in spreadPages" :key="thumbnailKey(pages[index], index)"
                :src="index === currentPageIndex ? currentPageImage : getThumbnailUrl(pages[index])"
                :alt="'第 ' + (index + 1) + ' 页'" class="comic-image" @error="onImageError">
            </div>
            <img
              v-else-if="currentPageImage"
              :key="mainImageKey()"
              :src="currentPageImage"
              :alt="'第 ' + (currentPageIndex + 1) + ' 页'"
              class="comic-image"
              :class="'image-' + preferences.fit"
              ref="readerImage"
              :style="imageTransform"
              @error="onImageError"
            >
            <div v-else class="loading-placeholder">
              <div class="loading-spinner"></div>
              <p>加载中...</p>
            </div>
          </div>
          <div v-if="!isSingleImage && pages.length > 1" class="slideshow-controls"
            :class="{ 'slideshow-playing': slideshowPlaying }" @dblclick.stop @wheel.stop>
            <label><span class="sr-reader-only">播放间隔</span>
              <select v-model.number="preferences.interval" class="reader-select">
                <option :value="3">3 秒</option>
                <option :value="5">5 秒</option>
                <option :value="8">8 秒</option>
              </select>
            </label>
            <fun-button type="secondary" title="自动播放 (空格)" @click="toggleSlideshow">
              {{ slideshowPlaying ? '暂停' : '自动播放' }}
            </fun-button>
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
            :disabled="previousIndex < 0"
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
            :disabled="nextIndex >= pages.length"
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


const preferenceKey = 'comic-reader-preferences'

function readPreferences() {
  let saved
  try {
    saved = JSON.parse(localStorage.getItem(preferenceKey))
  } catch {
    // Reader settings can still be used in this session.
  }
  return {
    mode: ['single', 'webtoon', 'spread'].includes(saved?.mode) ? saved.mode : 'single',
    fit: ['fit', 'width', 'original'].includes(saved?.fit) ? saved.fit : 'fit',
    direction: saved?.direction === 'rtl' ? 'rtl' : 'ltr',
    firstSolo: saved?.firstSolo === true,
    interval: [3, 5, 8].includes(saved?.interval) ? saved.interval : 5
  }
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
    readingMode() {
      return this.isSingleImage ? 'single' : this.preferences.mode
    },
    spreadStart() {
      const firstPair = this.preferences.firstSolo ? 1 : 0
      return this.currentPageIndex < firstPair ? 0
        : firstPair + Math.floor((this.currentPageIndex - firstPair) / 2) * 2
    },
    spreadPages() {
      const start = this.spreadStart
      if ((start === 0 && this.preferences.firstSolo) || start + 1 >= this.pages.length) return [start]
      return [start, start + 1]
    },
    nextIndex() {
      return this.readingMode === 'spread'
        ? this.spreadStart + this.spreadPages.length : this.currentPageIndex + 1
    },
    previousIndex() {
      if (this.readingMode !== 'spread') return this.currentPageIndex - 1
      return this.spreadStart <= 1 ? this.spreadStart - 1 : Math.max(0, this.spreadStart - 2)
    },
    imageTransform() {
      return { transform: 'translate3d(' + this.imageOffsetX + 'px, ' + this.imageOffsetY + 'px, 0) scale(' + this.zoomLevel + ')' }
    },
    webtoonWidth() {
      return 'calc(min(100%, 960px) * ' + this.zoomLevel + ')'
    },
    albumTitle() {
      return BaseResources.extractPrimitiveValue(this.album?.name) || '漫画阅读器'
    }
  },
  data() {
    return {
      preferences: readPreferences(),
      showRail: true,
      slideshowPlaying: false,
      slideshowTimer: null,
      opener: null,
      wheelTime: -Infinity,
      webtoonRatios: {},
      webtoonAnchor: null,
      webtoonProgrammaticTop: null,
      webtoonScrollEpoch: 0,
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
          this.opener = document.activeElement
          this.syncPage(this.initialPageIndex)
          this.$nextTick(() => {
            if (this.visible) this.$refs.viewerContent?.focus()
          })
          document.addEventListener('keydown', this.handleKeydown, true)
        } else {
          document.removeEventListener('keydown', this.handleKeydown, true)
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
      this.webtoonRatios = {}
      if (this.visible) this.syncPage(this.currentPageIndex)
      this.scheduleSlideshow()
    },
    preferences: {
      deep: true,
      handler() {
        try {
          localStorage.setItem(preferenceKey, JSON.stringify(this.preferences))
        } catch {
          // Settings remain available until the reader is destroyed.
        }
      }
    },
    readingMode() {
      this.resetLayout()
      this.scrollWebtoonToCurrent()
      this.scheduleSlideshow()
    },
    'preferences.fit'() {
      this.resetLayout()
    },
    'preferences.firstSolo'() {
      if (this.readingMode === 'spread') this.scheduleSlideshow()
    },
    'preferences.interval'() {
      this.scheduleSlideshow()
    },
    currentPageIndex() {
      if (this.visible) this.$nextTick(() => this.scrollThumbnailIntoView(this.currentPageIndex))
      this.scheduleSlideshow()
    }
  },
  methods: {
    closeViewer() {
      this.$emit('close')
    },

    cleanup() {
      const content = this.$refs.viewerContent
      const opener = this.opener
      this.opener = null
      if (opener?.isConnected && content?.contains(document.activeElement)) opener.focus()
      this.stopSlideshow()
      this.webtoonScrollEpoch++
      this.webtoonAnchor = null
      this.webtoonProgrammaticTop = null
      this.webtoonRatios = {}
      this.wheelTime = -Infinity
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
      this.scrollWebtoonToCurrent()
      this.resetPagedScroll()
    },

    navigateTo(index, fromScroll = false) {
      if (!this.visible || !Number.isInteger(index) || index < 0 ||
          index >= this.pages.length || index === this.currentPageIndex) return
      // The parent can save the selection even if the reader closes before the image is ready.
      this.currentPageIndex = index
      this.jumpToPage = index + 1
      this.resetPan()
      this.$emit('page-change', index)
      void this.loadCurrentPage()
      if (!fromScroll) this.scrollWebtoonToCurrent()
      this.resetPagedScroll()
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
      if (this.readingMode === 'webtoon') this.clearPreloadedImages()
      else this.preloadImages(index)
    },

    nextPage() {
      this.navigateTo(this.nextIndex)
    },

    previousPage() {
      this.navigateTo(this.previousIndex)
    },

    jumpToPageNumber() {
      this.navigateTo(Number(this.jumpToPage) - 1)
    },

    toggleRail() {
      if (this.isSingleImage) return
      const anchor = this.captureWebtoonAnchor()
      const restoreFocus = this.$refs.thumbnailList?.contains(document.activeElement)
      this.showRail = !this.showRail
      this.$nextTick(() => {
        this.restoreWebtoonAnchor(anchor)
        this.scrollThumbnailIntoView(this.currentPageIndex)
        if (restoreFocus) this.$refs.viewerContent?.querySelector('[title="页面预览 (T)"]')?.focus()
      })
    },

    scheduleSlideshow() {
      clearTimeout(this.slideshowTimer)
      this.slideshowTimer = null
      if (!this.slideshowPlaying) return
      if (this.nextIndex >= this.pages.length) {
        this.stopSlideshow()
        return
      }
      this.slideshowTimer = setTimeout(() => {
        this.slideshowTimer = null
        if (this.nextIndex >= this.pages.length) this.stopSlideshow()
        else this.nextPage()
      }, this.preferences.interval * 1000)
    },

    stopSlideshow() {
      clearTimeout(this.slideshowTimer)
      this.slideshowTimer = null
      this.slideshowPlaying = false
    },

    toggleSlideshow() {
      if (this.slideshowPlaying) this.stopSlideshow()
      else if (this.nextIndex < this.pages.length) {
        this.slideshowPlaying = true
        this.scheduleSlideshow()
      }
    },

    resetLayout() {
      this.zoomLevel = 1
      this.resetPan()
      this.$nextTick(() => this.resetPagedScroll())
    },

    resetPagedScroll() {
      const container = this.$refs.imageContainer
      if (container) {
        container.scrollTop = 0
        container.scrollLeft = 0
      }
    },

    scrollWebtoonToCurrent() {
      if (this.readingMode !== 'webtoon') return
      const epoch = ++this.webtoonScrollEpoch
      this.webtoonAnchor = null
      this.$nextTick(() => {
        if (epoch !== this.webtoonScrollEpoch) return
        const scroller = this.$refs.webtoonScroll
        const row = scroller?.firstElementChild?.children[this.currentPageIndex]
        if (row) this.setWebtoonScroll(scroller, row.offsetTop)
      })
    },

    setWebtoonScroll(scroller, top) {
      scroller.scrollTop = top
      this.webtoonProgrammaticTop = scroller.scrollTop
    },

    webtoonIndexAt(top) {
      const rows = this.$refs.webtoonScroll?.firstElementChild?.children
      if (!rows?.length) return -1
      let first = 0
      let last = rows.length - 1
      while (first < last) {
        const middle = Math.ceil((first + last) / 2)
        if (rows[middle].offsetTop <= top) first = middle
        else last = middle - 1
      }
      return first
    },

    onWebtoonScroll(event) {
      const scroller = event.currentTarget
      if (!scroller.clientHeight || scroller.scrollTop === this.webtoonProgrammaticTop) return
      this.webtoonProgrammaticTop = null
      const index = this.webtoonIndexAt(scroller.scrollTop + Math.min(100, scroller.clientHeight / 4))
      this.navigateTo(index, true)
    },

    captureWebtoonAnchor(viewportY = 0) {
      const scroller = this.$refs.webtoonScroll
      if (!scroller) return null
      const top = scroller.scrollTop + viewportY
      const index = this.webtoonIndexAt(top)
      const row = scroller.firstElementChild?.children[index]
      if (!row?.offsetHeight) return null
      return { scroller, index, viewportY, fraction: (top - row.offsetTop) / row.offsetHeight }
    },

    restoreWebtoonAnchor(anchor) {
      if (!anchor || anchor.scroller !== this.$refs.webtoonScroll) return
      const row = anchor.scroller.firstElementChild?.children[anchor.index]
      if (row) this.setWebtoonScroll(anchor.scroller, row.offsetTop + row.offsetHeight * anchor.fraction - anchor.viewportY)
    },

    onWebtoonImageLoad(index, event) {
      const image = event.currentTarget
      if (!image.naturalWidth || !image.naturalHeight || image.dataset.coverFallbackStep) return
      const ratio = image.naturalWidth / image.naturalHeight
      if (this.webtoonRatios[index] === ratio) return
      if (!this.webtoonAnchor) {
        this.webtoonAnchor = this.captureWebtoonAnchor()
        const anchor = this.webtoonAnchor
        this.$nextTick(() => {
          if (this.webtoonAnchor !== anchor) return
          this.webtoonAnchor = null
          this.restoreWebtoonAnchor(anchor)
        })
      }
      this.webtoonRatios[index] = ratio
    },

    setZoom(value, event) {
      const zoom = Math.min(3, Math.max(0.5, value))
      if (zoom === this.zoomLevel && event) return
      const factor = zoom / this.zoomLevel
      const hasPointer = Number.isFinite(event?.clientX) && Number.isFinite(event?.clientY)
      const scroller = this.$refs.webtoonScroll
      if (scroller) {
        const rect = scroller.getBoundingClientRect()
        const cursorY = hasPointer ? event.clientY - rect.top : scroller.clientHeight / 2
        const cursorX = hasPointer ? event.clientX - rect.left : scroller.clientWidth / 2
        const sheet = scroller.firstElementChild
        const portionX = sheet.offsetWidth ? (cursorX + scroller.scrollLeft - sheet.offsetLeft) / sheet.offsetWidth : 0.5
        const anchor = this.captureWebtoonAnchor(cursorY)
        this.zoomLevel = zoom
        this.$nextTick(() => {
          this.restoreWebtoonAnchor(anchor)
          scroller.scrollLeft = sheet.offsetLeft + sheet.offsetWidth * portionX - cursorX
        })
        return
      }
      const image = this.$refs.readerImage
      if (image && hasPointer) {
        const rect = image.getBoundingClientRect()
        this.imageOffsetX += (1 - factor) * (event.clientX - rect.left - rect.width / 2)
        this.imageOffsetY += (1 - factor) * (event.clientY - rect.top - rect.height / 2)
      }
      this.zoomLevel = zoom
      this.constrainImagePosition()
    },

    onDoubleClick(event) {
      if (event.target?.closest?.('img, .webtoon-page')) {
        this.setZoom(this.zoomLevel === 1 ? 2 : 1, event)
      }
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
      console.error('图片加载失败:', event?.currentTarget?.getAttribute('src'))
      // 正文页加载失败走有限回退状态机：当前主题漫画封面 → ./cover-placeholder.svg → 隐藏终止。
      // 不把漫画正文页永久替换为资源封面——每元素有界回退。
      const img = event?.currentTarget || event?.target
      if (!img) return
      applyCoverFallback(img, {
        themeCoverPath: this.getThemeCover()
      })
    },

    onImageWheel(event) {
      if (!event.deltaY) return
      if (event.ctrlKey) {
        event.preventDefault()
        this.setZoom(this.zoomLevel + (event.deltaY < 0 ? 0.25 : -0.25), event)
        return
      }
      if (this.readingMode === 'webtoon' || this.isSingleImage) return
      const container = this.$refs.imageContainer
      const scrollable = container?.classList.contains('scrollable-image')
      const canScroll = scrollable && (event.deltaY < 0
        ? container.scrollTop > 0
        : container.scrollTop + container.clientHeight < container.scrollHeight - 1)
      if (canScroll) {
        this.wheelTime = performance.now()
        return
      }
      event.preventDefault()
      const image = this.$refs.readerImage
      if (image && container && !scrollable && image.offsetHeight * this.zoomLevel > container.clientHeight) {
        this.imageOffsetY -= event.deltaY
        this.constrainImagePosition()
        return
      }
      const now = performance.now()
      if (now - this.wheelTime < 350) return
      this.wheelTime = now
      if (event.deltaY > 0) this.nextPage()
      else this.previousPage()
    },

    onImageMouseDown(event) {
      if (this.zoomLevel <= 1 || event.button !== 0) return
      event.preventDefault()
      this.isDragging = true
      this.dragStartX = event.clientX - this.imageOffsetX
      this.dragStartY = event.clientY - this.imageOffsetY
      document.addEventListener('mousemove', this.onDocumentMouseMove)
      document.addEventListener('mouseup', this.onDocumentMouseUp)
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
      if (!image || !container) return

      const limitX = Math.max(0, (image.offsetWidth * this.zoomLevel - container.clientWidth) / 2)
      const limitY = Math.max(0, (image.offsetHeight * this.zoomLevel - container.clientHeight) / 2)
      this.imageOffsetX = Math.min(limitX, Math.max(-limitX, this.imageOffsetX))
      this.imageOffsetY = Math.min(limitY, Math.max(-limitY, this.imageOffsetY))
    },

    handleKeydown(event) {
      if (!this.visible || event.defaultPrevented || event.isComposing ||
          event.altKey || event.ctrlKey || event.metaKey) return
      const content = this.$refs.viewerContent
      if (!content || (event.target instanceof Element && event.target !== document.body && !content.contains(event.target))) return
      if (event.key === 'Tab') {
        const controls = Array.from(content.querySelectorAll('button:not(:disabled), select:not(:disabled), input:not(:disabled), [tabindex="0"]'))
        const first = controls[0]
        const last = controls.at(-1)
        if (first && ((event.shiftKey && (event.target === first || event.target === content)) ||
            (!event.shiftKey && event.target === last))) {
          event.preventDefault()
          const destination = event.shiftKey ? last : first
          destination.focus()
        }
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        this.closeViewer()
        return
      }
      if (event.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return

      if (event.key === ' ' && !this.isSingleImage && !event.target?.closest?.('button, a')) {
        event.preventDefault()
        if (!event.repeat) this.toggleSlideshow()
        return
      }
      const rtl = this.readingMode === 'spread' && this.preferences.direction === 'rtl'
      const actions = {
        ArrowLeft: rtl ? this.nextPage : this.previousPage,
        ArrowRight: rtl ? this.previousPage : this.nextPage,
        t: this.toggleRail,
        T: this.toggleRail,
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
    document.removeEventListener('keydown', this.handleKeydown, true)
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
.rail-hidden { padding: 0; }
.rail-hidden .comic-viewer-content { width: 100%; height: 100%; border-radius: 0; }
.rail-hidden .comic-viewer-body { padding: 0; }
.reader-select {
  max-width: 100%; min-height: var(--control-min-block-size); padding-inline: 8px;
  background: var(--bg-input, var(--bg-card)); color: var(--text-primary);
  border: 1px solid var(--reader-line); border-radius: var(--radius-md); font: inherit;
}
.reader-checkbox { display: inline-flex; align-items: center; gap: 4px; }
.reader-select:focus-visible, .reader-checkbox input:focus-visible, .webtoon-scroll:focus-visible {
  outline: 2px solid var(--color-primary); outline-offset: -2px;
}
.main-reading-area { position: relative; }
.comic-image-container.scrollable-image {
  display: block; overflow: auto; overscroll-behavior: contain;
}
.scrollable-image .comic-image { margin-inline: auto; max-height: none; transform-origin: center; }
.scrollable-image .image-width { width: 100%; }
.scrollable-image .image-original { max-width: none; }
.comic-spread {
  display: flex; align-items: center; justify-content: center; gap: 2px;
  width: 100%; height: 100%; overflow: hidden;
}
.comic-spread .comic-image { flex: 0 1 auto; min-width: 0; max-width: calc(50% - 1px); }
.comic-spread .comic-image:only-child { max-width: 100%; }
.webtoon-scroll {
  position: relative; width: 100%; container-type: size; overflow: auto; overflow-anchor: none; overscroll-behavior: contain;
}
.webtoon-pages { margin-inline: auto; }
.webtoon-page { width: 100%; }
.webtoon-page:last-child { min-height: 100cqh; }
.webtoon-page img { display: block; width: 100%; height: 100%; object-fit: contain; }
.slideshow-controls {
  position: absolute; inset-inline-end: 8px; inset-block-end: 8px;
  z-index: 1; display: flex; gap: 6px; padding: 4px; align-items: center;
  background: var(--reader-chrome); border: 1px solid var(--reader-line); border-radius: var(--radius-md);
}
@media (hover: hover) {
  .slideshow-playing { opacity: 0; }
  .main-reading-area:hover .slideshow-playing, .slideshow-playing:focus-within { opacity: 1; }
}
.sr-reader-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
</style>
