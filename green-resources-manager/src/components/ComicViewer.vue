<template>
  <Teleport to="body">
  <!-- 漫画阅读器 -->
  <div v-if="visible" class="comic-viewer-overlay" :class="{ 'rail-hidden': !showRail && !isSingleImage }" @click="closeViewer">
    <div class="comic-viewer-content reader-workspace" ref="viewerContent" role="dialog" aria-modal="true" :aria-label="albumTitle" tabindex="-1" @click.stop @pointermove="revealAtEdge" @pointerleave="handleStageLeave" @focusin="revealFocusedChrome">
      <!-- 阅读器头部 -->
      <div ref="readerHeader" class="comic-viewer-header reader-glass" :class="{ 'chrome-hidden': !chromeVisible }" :inert="!chromeVisible">
        <div class="comic-info reader-identity">
          <span class="reader-identity-mark"><AppIcon :name="isSingleImage ? 'single-image' : 'manga'" decorative size="19" /></span>
          <h3 class="comic-title reader-heading" :title="albumTitle">{{ albumTitle }}</h3>
          <span v-if="!isSingleImage && pages.length" class="page-info" aria-live="polite">
            <strong>{{ currentPageIndex + 1 }}</strong> / {{ pages.length }}
          </span>
        </div>
        <div class="comic-controls">
          <AppSegmentedControl
            v-if="!isSingleImage"
            class="reader-segments"
            :model-value="readingMode"
            :options="modeOptions"
            aria-label="阅读模式"
            pressed
            @update:model-value="preferences.mode = $event"
          />
          <details class="reader-options" @toggle="displayOpen = $event.target.open">
            <summary>显示选项</summary>
            <div class="reader-options-menu reader-glass">
              <label v-if="readingMode === 'single'">适应方式
                <select v-model="preferences.fit" aria-label="适应方式" class="reader-select">
                  <option value="fit">适应窗口</option>
                  <option value="width">适应宽度</option>
                  <option value="original">原始大小</option>
                </select>
              </label>
              <label v-if="!isSingleImage">阅读方向
                <select v-model="preferences.direction" aria-label="阅读方向" class="reader-select">
                  <option value="ltr">从左到右</option>
                  <option value="rtl">从右到左</option>
                </select>
              </label>
              <label v-if="readingMode === 'spread'" class="reader-checkbox"><input v-model="preferences.firstSolo" type="checkbox"> 首页单独显示</label>
              <button type="button" @click="rotatePage">顺时针旋转 90°</button>
              <label class="reader-checkbox"><input v-model="mirrored" type="checkbox"> 水平镜像</label>
              <label v-if="!isSingleImage">播放间隔
                <select v-model.number="preferences.interval" aria-label="播放间隔" class="reader-select">
                  <option :value="3">3 秒</option>
                  <option :value="5">5 秒</option>
                  <option :value="8">8 秒</option>
                </select>
              </label>
              <button v-if="boundAlbumId && pages.length && !disguised" type="button" :disabled="mediaBusy"
                @click="setPageCover">设当前页为封面</button>
            </div>
          </details>
          <fun-button v-if="!isSingleImage" type="secondary" title="页面预览 (T)"
            :aria-pressed="showRail" @click="toggleRail">页面预览</fun-button>
          <fun-button v-if="boundAlbumId && !disguised && pages.length" type="secondary"
            class="reader-bookmark-action" :disabled="mediaBusy" :aria-pressed="Boolean(currentBookmark)"
            :title="currentBookmark ? '删除本页书签 (B)' : '添加本页书签 (B)'" @click="toggleBookmark">
            <AppIcon name="bookmark" decorative size="16" />
            {{ currentBookmark ? '已加书签' : '添加书签' }}
          </fun-button>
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
          <AppIconButton icon="close" label="关闭" variant="soft" @click="closeViewer" />
        </div>
      </div>
      
      <!-- 阅读器主体 -->
      <div class="comic-viewer-body" ref="comicViewerBody">
        <!-- 左侧预览栏 -->
        <div v-if="!isSingleImage && showRail" class="sidebar-preview reader-glass" :style="railInsets" @focusin="edgeChrome = true">
          <div class="sidebar-title">页面预览</div>
          <div v-if="boundAlbumId && !disguised" class="reader-bookmarks">
            <label>书签
              <select :value="''" @change="selectBookmark">
                <option value="" disabled>跳至书签</option>
                <option v-for="mark in bookmarks" :key="mark.id" :value="mark.pageIndex">
                  第 {{ mark.pageIndex + 1 }} 页{{ mark.label ? ' · ' + mark.label : '' }}
                </option>
              </select>
            </label>
            <label>显示
              <select v-model="bookmarkPagesOnly" aria-label="筛选页面">
                <option :value="false">全部页</option>
                <option :value="true">仅看书签页</option>
              </select>
            </label>
          </div>
          <p v-if="bookmarkPagesOnly && boundAlbumId && !disguised && !railPages.length" class="reader-bookmarks-empty">暂无书签</p>
          <div class="thumbnail-list" ref="thumbnailList">
            <button
              v-for="{ page, index } in railPages"
              :key="index"
              :data-page-index="index"
              type="button"
              class="thumbnail-item"
              :class="{ active: index === currentPageIndex }"
              :aria-current="index === currentPageIndex ? 'page' : undefined"
              :aria-label="`第 ${index + 1} 页${bookmarkedPages.has(index) ? '，已加书签' : ''}`"
              @click="navigateTo(index)"
            >
              <span class="thumbnail-number">{{ index + 1 }}</span>
              <span v-if="bookmarkedPages.has(index)" class="thumbnail-bookmark">
                <AppIcon name="bookmark" decorative size="14" />
              </span>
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
        <div class="main-reading-area" :class="{ 'quarter-turn': pageRotation % 180 }" @wheel="onImageWheel" @dblclick="handleStageDoubleClick" @pointerdown="setStagePress" @click="handleStageClick">
          <div v-if="readingMode === 'webtoon'" class="webtoon-scroll" ref="webtoonScroll" tabindex="0"
            aria-label="连续阅读" @scroll="onWebtoonScroll">
            <div class="webtoon-pages" :style="{ width: webtoonWidth }">
              <div v-for="(page, index) in pages" :key="thumbnailKey(page, index)" class="webtoon-page"
                :style="{ aspectRatio: webtoonAspect(index), '--page-aspect': webtoonAspect(index) }"
                :aria-current="index === currentPageIndex ? 'page' : undefined">
                <img v-if="Math.abs(index - currentPageIndex) <= 4"
                  :src="getThumbnailUrl(page)" :alt="'第 ' + (index + 1) + ' 页'" :style="pageOrientation"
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
                :alt="'第 ' + (index + 1) + ' 页'" class="comic-image" :style="pageOrientation" @error="onImageError">
            </div>
            <img
              v-else-if="currentPageImage"
              :key="mainImageKey()"
              :src="currentPageImage"
              :alt="'第 ' + (currentPageIndex + 1) + ' 页'"
              class="comic-image"
              :class="'image-' + preferences.fit"
              ref="readerImage"
              :style="[imageTransform, pageOrientation]"
              @error="onImageError"
            >
            <div v-else class="loading-placeholder">
              <div class="loading-spinner"></div>
              <p>加载中...</p>
            </div>
          </div>
        </div>
      </div>
      
      <!-- 阅读器底部导航 -->
      <div v-if="!isSingleImage || currentPageImage" ref="readerFooter" class="comic-viewer-footer reader-glass" :class="{ 'chrome-hidden': !chromeVisible }" :inert="!chromeVisible">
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
        <fun-button v-if="!isSingleImage && pages.length > 1" class="reader-autoplay" type="secondary"
          title="自动播放 (空格)" @click="toggleSlideshow">{{ slideshowPlaying ? '暂停' : '自动播放' }}</fun-button>
      </div>
      <div v-if="resumePage" class="reader-resume reader-glass">
        <span role="status">已继续阅读 · 第 {{ resumePage + 1 }} 页</span>
        <button type="button" @click="restartReading">从第一页开始</button>
      </div>
      <p v-if="mediaStatus" class="reader-notice reader-glass" role="status">{{ mediaStatus }}</p>
    </div>
  </div>
  </Teleport>
</template>

<script>
import AppSegmentedControl from './common/AppSegmentedControl.vue'
import AppIconButton from './common/AppIconButton.vue'
import AppIcon from './common/AppIcon.vue'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { resolveCover } from '../utils/themeRuntime'
import { applyCoverFallback } from '../utils/coverFallback'
import { acquireThemeAssets, getThemePack } from '../composables/themeAssets/useThemeAssets'
import { isDisguiseModeEnabled } from '../utils/disguiseMode'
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
    AppIcon,
    AppSegmentedControl,
    AppIconButton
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
    resumedPageIndex: { type: Number, default: 0 },
    boundAlbumId: { type: String, default: null },
    initialPageIndex: {
      type: Number,
      default: 0
    }
  },
  emits: ['close', 'page-change', 'view-count-update'],
  computed: {
    chromeVisible() {
      return this.pinnedChrome || this.edgeChrome || this.displayOpen
    },
    railInsets() {
      return {
        insetBlockStart: this.chromeVisible ? (this.readerHeaderHeight + 16) + 'px' : '8px',
        insetBlockEnd: this.chromeVisible ? (this.readerFooterHeight + 16) + 'px' : '8px',
      }
    },
    bookmarkedPages() {
      return new Set(this.bookmarks.map(mark => mark.pageIndex))
    },
    railPages() {
      const entries = this.pages.map((page, index) => ({ page, index }))
      return this.bookmarkPagesOnly && this.boundAlbumId && !this.disguised
        ? entries.filter(entry => this.bookmarkedPages.has(entry.index))
        : entries
    },
    currentBookmark() {
      return this.bookmarks.find(mark => mark.pageIndex === this.currentPageIndex)
    },
    pageOrientation() {
      return { rotate: this.pageRotation + 'deg', scale: this.mirrored ? '-1 1' : '1' }
    },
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
      showRail: false,
      chromeSizeObserver: null,
      readerHeaderHeight: 0,
      readerFooterHeight: 0,
      modeOptions: [{ value: 'single', label: '单页' }, { value: 'webtoon', label: '连续' }, { value: 'spread', label: '双页' }],
      pinnedChrome: false,
      edgeChrome: false,
      displayOpen: false,
      stagePress: null,
      stageTimer: null,
      resumePage: 0,
      resumeTimer: null,
      pageRotation: 0,
      mirrored: false,
      disguised: isDisguiseModeEnabled(),
      bookmarks: [],
      bookmarkPagesOnly: false,
      mediaBusy: false,
      mediaStatus: '',
      mediaTimer: null,
      mediaEpoch: 0,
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
          this.showResume()
          void this.refreshBookmarks()
          this.$nextTick(() => {
            if (!this.visible) return
            this.observeChromeSize()
            this.$refs.viewerContent?.focus()
          })
          document.addEventListener('keydown', this.handleKeydown, true)
        } else {
          document.removeEventListener('keydown', this.handleKeydown, true)
          this.cleanup()
        }
      },
      immediate: true
    },
    boundAlbumId() {
      this.bookmarkPagesOnly = false
      if (this.visible) void this.refreshBookmarks()
    },
    resumedPageIndex(index) {
      if (this.visible && index && index === this.currentPageIndex) this.showResume()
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
    observeChromeSize() {
      this.chromeSizeObserver?.disconnect()
      const header = this.$refs.readerHeader
      const footer = this.$refs.readerFooter
      const measure = () => {
        this.readerHeaderHeight = header?.getBoundingClientRect().height ?? 0
        this.readerFooterHeight = footer?.getBoundingClientRect().height ?? 0
      }
      measure()
      if (typeof ResizeObserver === 'undefined') return
      this.chromeSizeObserver = new ResizeObserver(measure)
      if (header) this.chromeSizeObserver.observe(header)
      if (footer) this.chromeSizeObserver.observe(footer)
    },

    closeViewer() {
      this.$emit('close')
    },

    showResume() {
      clearTimeout(this.resumeTimer)
      this.resumePage = this.resumedPageIndex === this.currentPageIndex ? this.resumedPageIndex : 0
      if (this.resumePage) this.resumeTimer = setTimeout(() => this.clearResume(), 4000)
    },

    clearResume() {
      clearTimeout(this.resumeTimer)
      if (document.activeElement?.closest?.('.reader-resume')) this.$refs.viewerContent?.focus()
      this.resumePage = 0
    },

    restartReading() {
      this.clearResume()
      this.navigateTo(0)
    },

    revealFocusedChrome(event) {
      if (event.target?.closest?.('.comic-viewer-header, .comic-viewer-footer')) this.edgeChrome = true
    },

    handleStageLeave() {
      this.edgeChrome = Boolean(document.activeElement?.closest?.('.comic-viewer-header, .comic-viewer-footer'))
    },

    revealAtEdge(event) {
      const press = this.stagePress
      if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 5) press.moved = true
      const bounds = this.$refs.viewerContent?.getBoundingClientRect()
      if (!bounds) return
      const overChrome = event.target?.closest?.('.comic-viewer-header, .comic-viewer-footer')
      this.handleStageLeave()
      this.edgeChrome ||= !!overChrome || event.clientY - bounds.top < 28 || bounds.bottom - event.clientY < 28
    },

    setStagePress(event) {
      this.stagePress = { x: event.clientX, y: event.clientY, moved: false }
    },

    handleStageClick(event) {
      const press = this.stagePress
      this.stagePress = null
      if (event.detail > 1 || (press && (press.moved || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 5))) return
      const bounds = event.currentTarget.getBoundingClientRect()
      const x = bounds.width ? (event.clientX - bounds.left) / bounds.width : 0.5
      clearTimeout(this.stageTimer)
      this.stageTimer = setTimeout(() => {
        if (!this.visible) return
        if (!this.isSingleImage && this.readingMode !== 'webtoon' && this.zoomLevel <= 1 && (x < 0.22 || x > 0.78)) {
          const next = (x > 0.78) !== (this.preferences.direction === 'rtl')
          if (next) this.nextPage()
          else this.previousPage()
        } else if (x >= 0.22 && x <= 0.78) {
          this.toggleChrome()
        }
      }, 500)
    },

    toggleChrome() {
      const wasVisible = this.chromeVisible
      this.pinnedChrome = !wasVisible
      this.edgeChrome = false
      if (wasVisible) {
        const display = this.$refs.viewerContent?.querySelector('.reader-options')
        if (display) display.open = false
        this.$refs.viewerContent?.focus()
      }
    },

    handleStageDoubleClick(event) {
      clearTimeout(this.stageTimer)
      this.onDoubleClick(event)
    },

    rotatePage() {
      const anchor = this.captureWebtoonAnchor()
      this.pageRotation = (this.pageRotation + 90) % 360
      this.resetPan()
      this.$nextTick(() => this.restoreWebtoonAnchor(anchor))
    },

    webtoonAspect(index) {
      const ratio = this.webtoonRatios[index] || 0.7
      return this.pageRotation % 180 ? 1 / ratio : ratio
    },

    disguiseChanged() {
      this.disguised = isDisguiseModeEnabled()
      if (this.visible) void this.refreshBookmarks()
    },

    async refreshBookmarks() {
      const epoch = ++this.mediaEpoch
      const resourceId = this.boundAlbumId
      this.bookmarks = []
      this.mediaBusy = false
      this.mediaStatus = ''
      if (!resourceId || this.disguised || !window.electronAPI?.listMediaBookmarks) return
      try {
        const result = await window.electronAPI.listMediaBookmarks({ resourceType: 'manga', resourceId })
        if (epoch !== this.mediaEpoch) return
        if (!result?.ok) throw new Error()
        this.bookmarks = (result.bookmarks || []).filter(mark => Number.isInteger(mark.pageIndex) &&
          mark.pageIndex >= 0 && mark.pageIndex < this.pages.length)
          .sort((a, b) => a.pageIndex - b.pageIndex)
      } catch {
        if (epoch === this.mediaEpoch) this.showMediaStatus('无法读取书签')
      }
    },

    selectBookmark(event) {
      this.navigateTo(Number(event.target.value))
      event.target.value = ''
    },

    async toggleBookmark() {
      const resourceId = this.boundAlbumId
      const pageIndex = this.currentPageIndex
      if (!this.visible || !resourceId || !this.pages.length || this.disguised || this.mediaBusy) return
      const api = window.electronAPI
      const epoch = ++this.mediaEpoch
      const existing = this.currentBookmark
      this.mediaBusy = true
      try {
        const result = existing ? await api?.deleteMediaBookmark?.({ resourceType: 'manga', resourceId, id: existing.id })
          : await api?.addMediaBookmark?.({ resourceType: 'manga', resourceId, pageIndex, label: '' })
        if (epoch !== this.mediaEpoch) return
        if (!result?.ok) throw new Error()
        if (existing) {
          this.bookmarks = this.bookmarks.filter(mark => mark.id !== existing.id)
        } else {
          const bookmark = result.bookmark
          if (typeof bookmark?.id !== 'string' || !bookmark.id || bookmark.pageIndex !== pageIndex) throw new Error()
          this.bookmarks = [...this.bookmarks.filter(mark => mark.id !== bookmark.id), bookmark]
            .sort((a, b) => a.pageIndex - b.pageIndex)
        }
        this.showMediaStatus(existing ? '已删除书签' : '已添加书签')
      } catch {
        if (epoch === this.mediaEpoch) this.showMediaStatus('无法保存书签')
      } finally {
        if (epoch === this.mediaEpoch) this.mediaBusy = false
      }
    },

    async setPageCover() {
      const resourceId = this.boundAlbumId
      if (!this.visible || !resourceId || !this.pages.length || this.disguised || this.mediaBusy) return
      const epoch = ++this.mediaEpoch
      this.mediaBusy = true
      try {
        const pageIndex = this.currentPageIndex
        const page = this.pages[pageIndex]
        const pageName = page.startsWith('archive://')
          ? decodeURIComponent(page.slice(page.indexOf('#') + 1))
          : this.getImageFileName(page)
        const result = await window.electronAPI?.setMangaPageCover?.({ resourceId, pageIndex, pageName })
        if (epoch === this.mediaEpoch) this.showMediaStatus(result?.ok ? '已更新封面' : '无法更新封面')
      } catch {
        if (epoch === this.mediaEpoch) this.showMediaStatus('无法更新封面')
      } finally {
        if (epoch === this.mediaEpoch) this.mediaBusy = false
      }
    },

    showMediaStatus(message) {
      clearTimeout(this.mediaTimer)
      this.mediaStatus = message
      this.mediaTimer = setTimeout(() => { this.mediaStatus = '' }, 4000)
    },

    cleanup() {
      this.chromeSizeObserver?.disconnect()
      this.chromeSizeObserver = null
      clearTimeout(this.stageTimer)
      clearTimeout(this.mediaTimer)
      this.clearResume()
      this.stagePress = null
      this.pinnedChrome = false
      this.edgeChrome = false
      this.displayOpen = false
      this.showRail = false
      this.bookmarkPagesOnly = false
      this.pageRotation = 0
      this.mirrored = false
      this.mediaEpoch++
      this.mediaBusy = false
      this.bookmarks = []
      this.mediaStatus = ''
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
      clearTimeout(this.stageTimer)
      this.clearResume()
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
      this.pinnedChrome = true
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
      clearTimeout(this.stageTimer)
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
      if (event.key === 'Tab' && !this.chromeVisible) {
        this.pinnedChrome = true
        event.preventDefault()
        this.$nextTick(() => content.querySelector('.comic-viewer-header button:not([tabindex="-1"]), .comic-viewer-header summary')?.focus())
        return
      }
      if (event.key === 'Tab') {
        const controls = Array.from(content.querySelectorAll('button:not(:disabled), select:not(:disabled), input:not(:disabled), summary, [tabindex="0"]'))
          .filter(element => element.tabIndex >= 0 && !element.closest('[inert]') &&
            (!element.closest('details:not([open])') || element.tagName === 'SUMMARY'))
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
      if (event.key === 'Escape' && this.displayOpen) {
        event.preventDefault()
        const display = content.querySelector('.reader-options')
        display.open = false
        display.querySelector('summary')?.focus()
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        this.closeViewer()
        return
      }
      if (event.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return
      if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
          event.target?.closest?.('.reader-segments')) return

      if (event.key === ' ' && !this.isSingleImage && !event.target?.closest?.('button, a')) {
        event.preventDefault()
        if (!event.repeat) this.toggleSlideshow()
        return
      }
      const rtl = this.readingMode !== 'webtoon' && this.preferences.direction === 'rtl'
      const actions = {
        ArrowLeft: rtl ? this.nextPage : this.previousPage,
        ArrowRight: rtl ? this.previousPage : this.nextPage,
        t: this.toggleRail,
        T: this.toggleRail,
        b: () => { if (!event.repeat) void this.toggleBookmark() },
        B: () => { if (!event.repeat) void this.toggleBookmark() },
        h: this.toggleChrome,
        H: this.toggleChrome,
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
      const thumbnail = thumbnailList?.querySelector(`[data-page-index="${index}"]`)
      if (thumbnail) {
        thumbnail.scrollIntoView?.({
          block: 'nearest',
          behavior: 'smooth'
        })
      }
    }
  },

  created() {
    // 主题资产租约：只 acquire 一次（getter 内仅只读 getThemePack，不重复 acquire）
    this._releaseThemeLease = acquireThemeAssets()
    window.addEventListener('disguise-mode-changed', this.disguiseChanged)
    window.addEventListener('storage', this.disguiseChanged)
  },
  beforeUnmount() {
    window.removeEventListener('disguise-mode-changed', this.disguiseChanged)
    window.removeEventListener('storage', this.disguiseChanged)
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
.comic-controls :deep(button:not(.app-icon-button, .app-segmented__option)) { min-width: var(--control-min-block-size); }
.comic-controls :deep(button:not(.app-icon-button, .app-segmented__option):focus-visible), .navigation-controls :deep(button:focus-visible), .page-input:focus-visible, .thumbnail-item:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 3px; }
.zoom-level { min-width: 3.25em; color: var(--text-primary); font-size: var(--font-size-sm); font-variant-numeric: tabular-nums; text-align: center; }
.comic-viewer-body { display: flex; flex: 1 1 auto; gap: var(--reader-inset); min-width: 0; min-height: 0; overflow: hidden; padding: var(--reader-inset); background: var(--reader-stage); }
.sidebar-preview { display: flex; flex-direction: column; flex: 0 0 clamp(104px, 16%, 168px); min-width: 0; min-height: 0; overflow: hidden; border: 1px solid var(--reader-line); border-radius: var(--radius-md); background: var(--reader-chrome); }
.sidebar-title { flex: 0 0 auto; padding: 10px 12px; border-block-end: 1px solid var(--reader-line); color: var(--text-secondary); font-size: var(--font-size-sm); font-weight: var(--font-weight-semibold); }
.thumbnail-list { display: flex; flex-direction: column; align-items: stretch; gap: 8px; flex: 1 1 auto; min-height: 0; padding: 8px; overflow: auto; overscroll-behavior: contain; scrollbar-gutter: stable; }
.thumbnail-item { position: relative; display: grid; place-items: center; flex: 0 0 auto; min-height: 74px; padding: 5px; border: 1px solid var(--reader-line); border-radius: var(--radius-md); background: var(--reader-group); color: var(--text-primary); font: inherit; cursor: pointer; }
.thumbnail-item:hover { background: var(--action-secondary-bg, var(--bg-secondary)); }
.thumbnail-item.active { border-color: var(--color-primary); background: var(--color-primary-soft); }
.thumbnail-number { position: absolute; z-index: 1; top: 7px; left: 7px; display: grid; place-items: center; min-width: 24px; min-height: 24px; padding-inline: 4px; border: 1px solid var(--border-color); border-radius: var(--radius-sm); background: var(--bg-card); color: var(--text-primary); font-size: var(--font-size-sm); font-variant-numeric: tabular-nums; line-height: 1.4; }
.thumbnail-bookmark { position: absolute; inset-block-start: 7px; inset-inline-end: 7px; padding: 3px; border-radius: var(--radius-sm); background: var(--bg-card); color: var(--text-primary); }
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
  .comic-viewer-footer { display: flex; flex-wrap: wrap; justify-content: center; }
  .image-filename { text-align: center; }
  .navigation-controls { grid-column: 1; }
}
@container comic-reader (max-width: 512px) {
  .comic-info { flex-basis: 100%; }
  .comic-controls { margin-inline-start: auto; gap: 4px; }
  .comic-controls :deep(button:not(.app-icon-button, .app-segmented__option)) { padding-inline: 8px; }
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
/* Chrome overlays the stage so showing it leaves reading position and geometry intact. */
.comic-viewer-overlay { padding: 0; }
.comic-viewer-content { position: relative; width: 100%; height: 100%; border: 0; border-radius: 0; }
.comic-viewer-body { padding: 0; gap: 0; }
.main-reading-area { border: 0; border-radius: 0; container-type: size; }
.quarter-turn .comic-image-container:not(.scrollable-image) > .comic-image {
  max-width: 100cqh;
  max-height: 100cqw;
}
.quarter-turn .comic-spread .comic-image {
  max-height: 48cqw;
}
.quarter-turn .comic-spread .comic-image:only-child { max-height: 100cqw; }
.quarter-turn .webtoon-page { position: relative; }
.quarter-turn .webtoon-page img {
  position: absolute;
  width: calc(100% / var(--page-aspect));
  height: calc(100% * var(--page-aspect));
  inset: 50% auto auto 50%;
  translate: -50% -50%;
}
.reader-glass {
  background: color-mix(in srgb, var(--reader-chrome, var(--bg-card)) 90%, transparent);
  backdrop-filter: blur(16px);
  border: 1px solid var(--reader-line);
  box-shadow: var(--shadow-lg);
}
.comic-viewer-header, .comic-viewer-footer {
  position: absolute;
  inset-inline: clamp(8px, 2vw, 20px);
  z-index: 4;
  border-radius: var(--radius-lg);
  transition: opacity 140ms ease;
}
.comic-viewer-header { inset-block-start: 8px; }
.comic-viewer-footer { inset-block-end: 8px; }
.chrome-hidden { opacity: 0; pointer-events: none; }
.sidebar-preview {
  position: absolute;
  inset-inline-start: 8px;
  width: clamp(88px, 20vw, 160px);
  z-index: 3;
}
.reader-options summary, .reader-options-menu button, .reader-resume button, .reader-bookmarks button,
.reader-bookmarks select {
  border: 1px solid var(--reader-line);
  border-radius: var(--radius-sm);
  padding: 5px 8px;
  color: var(--text-primary);
  background: var(--bg-card);
  font: inherit;
}
.reader-options summary, .reader-options-menu button, .reader-resume button, .reader-bookmarks button { cursor: pointer; }
.reader-options-menu {
  position: absolute;
  z-index: 1;
  inset-block-start: calc(100% + 5px);
  inset-inline-end: 0;
  display: grid;
  gap: 8px;
  padding: 10px;
  border-radius: var(--radius-md);
  min-width: min(230px, 90%);
  max-height: 54vh;
  overflow: auto;
}
.reader-options-menu label { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.reader-bookmarks { display: grid; padding: 6px; gap: 4px; }
.reader-bookmarks select { width: 100%; }
.reader-bookmarks-empty { padding: 6px; color: var(--text-secondary); text-align: center; }
.reader-autoplay { justify-self: end; }
.reader-resume, .reader-notice {
  position: absolute;
  z-index: 5;
  inset-inline-start: 50%;
  inset-block-start: min(162px, 34%);
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 8px;
  width: max-content;
  max-width: calc(100% - 24px);
  margin: 0;
  padding: 8px 12px;
  border-radius: var(--radius-md);
}
.reader-notice { inset-block-start: min(218px, 46%); }
@media (max-height: 540px) {
  .comic-viewer-header, .comic-viewer-footer { padding-block: 4px; }
  .comic-viewer-header { gap: 4px 8px; }
  .comic-controls { gap: 4px; }
  .comic-controls :deep(button:not(.app-icon-button, .app-segmented__option)), .navigation-controls :deep(button), .reader-autoplay {
    min-height: 30px;
    padding-block: 3px;
    padding-inline: 8px;
  }
  .sidebar-preview { display: block; width: clamp(122px, 23vw, 168px); overflow: auto; overscroll-behavior: contain; }
  .sidebar-title { padding: 4px 6px; }
  .reader-bookmarks { padding: 4px 6px; gap: 3px; }
  .reader-bookmarks label { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 4px; }
  .reader-bookmarks select { padding: 2px 3px; }
  .thumbnail-list { overflow: visible; padding: 4px 6px; }
  .thumbnail-item { min-height: 46px; padding: 2px; }
  .thumbnail-image { height: 48px; }
}
@media (prefers-reduced-motion: reduce) {
  .comic-viewer-header, .comic-viewer-footer { transition: none; }
}
</style>
