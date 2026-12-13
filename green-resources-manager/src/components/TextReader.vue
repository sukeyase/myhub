<template>
  <div ref="textReaderRoot" class="text-reader" :class="{ 'text-reader--custom': appearance.mode === 'custom' }" tabindex="-1">
    <!-- 工具栏：标题 + 编码选择 + 搜索 + 从头阅读 -->
    <div class="reader-toolbar" :inert="reading.fileChanged.value" :aria-hidden="reading.fileChanged.value ? 'true' : undefined">
      <div v-if="showTitle" class="toolbar-left">
        <h3 class="reader-title reader-heading" :title="title">{{ title }}</h3>
      </div>
      <div class="toolbar-right">
        <button
          ref="searchButton"
          type="button"
          class="btn-tool"
          :title="t('reading.search')"
          :aria-expanded="showSearch"
          :aria-controls="searchPanelId"
          :class="{ active: showSearch }"
          @click="toggleSearch"
        >
          <AppIcon name="search" decorative size="15" />
          {{ t('reading.search') }}
        </button>
        <button
          type="button"
          class="btn-tool"
          :disabled="reading.loading.value || reading.fileChanged.value"
          :title="t('reading.restartFromBeginning')"
          @click="handleRestart"
        >
          <AppIcon name="refresh" decorative size="15" />
          {{ t('reading.restartFromBeginning') }}
        </button>
        <button
          ref="encodingButton"
          type="button"
          class="btn-tool"
          :class="{ active: showEncodingPicker }"
          :aria-expanded="showEncodingPicker"
          :aria-controls="encodingPanelId"
          @click="toggleEncodingPicker"
        >
          {{ t('reading.currentEncoding') }}: {{ encodingName(reading.encoding.value) }}
          <AppIcon name="chevron-down" decorative size="14" />
        </button>
        <button ref="contentsButton" type="button" class="btn-reader-local" :aria-expanded="showContents" :aria-controls="contentsId"
          :disabled="!reading.sessionId.value || !canScan" @click="toggleContents">
          目录与书签
        </button>
        <div ref="appearanceAnchor" class="reader-appearance-anchor">
          <button ref="appearanceButton" type="button" class="btn-reader-local" :aria-expanded="showAppearance" :aria-controls="appearanceId"
            @click="showAppearance = !showAppearance">
            阅读设置
          </button>
          <div v-if="showAppearance && !reading.fileChanged.value" :id="appearanceId" class="reader-local-controls reader-appearance-popover" role="region" aria-label="阅读设置">
            <label>纸张
              <select v-model="localAppearance.paper">
                <option value="">跟随当前设置</option>
                <option v-for="paper in readerPaperThemes" :key="paper.key" :value="paper.key">{{ paper.name }}</option>
              </select>
            </label>
            <label>字号
              <input type="range" min="14" max="28" :value="visibleFontSize" @input="setFontSize" />
              <output>{{ visibleFontSize }} px</output>
            </label>
            <label>行高
              <input type="range" min="1.5" max="2.2" step="0.1" :value="visibleLineHeight" @input="setLineHeight" />
              <output>{{ visibleLineHeight }}</output>
            </label>
            <label>行宽
              <select v-model.number="localAppearance.width">
                <option v-for="width in textReaderWidths" :key="width" :value="width">{{ width }} px</option>
              </select>
            </label>
            <label>字体
              <select v-model="localAppearance.fontFamily">
                <option value="">跟随当前设置</option>
                <option v-for="(font, index) in textReaderFonts" :key="font" :value="font">{{ ['微软雅黑', '宋体', '等宽'][index] }}</option>
              </select>
            </label>
            <label><input v-model="localAppearance.indent" type="checkbox" /> 首行缩进</label>
          </div>
        </div>
      </div>
    </div>

    <!-- 编码选择面板 -->
    <div
      v-if="showEncodingPicker"
      :id="encodingPanelId"
      class="encoding-panel"
      role="region"
      :aria-label="t('reading.currentEncoding')"
      :inert="reading.fileChanged.value"
      :aria-hidden="reading.fileChanged.value ? 'true' : undefined"
    >
      <TextEncodingPicker
        :current-encoding="reading.encoding.value"
        :detected="reading.detected.value"
        :confidence="reading.confidence.value"
        :candidates="reading.candidates.value"
        :loading="reading.loading.value"
        :disabled="reading.fileChanged.value"
        :error="reading.error.value"
        @change="handleEncodingChange"
      />
    </div>

    <!-- 搜索面板 -->
    <div
      v-if="showSearch"
      :id="searchPanelId"
      class="search-panel"
      role="region"
      :aria-label="t('reading.search')"
      :inert="reading.fileChanged.value"
      :aria-hidden="reading.fileChanged.value ? 'true' : undefined"
    >
      <div class="search-input-row">
        <input
          ref="searchInput"
          class="search-input"
          type="text"
          v-model="searchQuery"
          :aria-label="t('reading.search')"
          :placeholder="t('reading.search')"
          @keydown.enter="handleSearch"
        />
        <button class="btn-tool" :disabled="!searchQuery" @click="handleSearch">
          {{ t('reading.search') }}
        </button>
      </div>
      <div v-if="searchResults.length > 0" class="search-results">
        <button
          v-for="(match, idx) in searchResults"
          :key="idx"
          type="button"
          class="search-result-item"
          @click="handleJumpToMatch(match)"
        >
          <span class="search-result-line">L{{ match.line }}</span>
          <span class="search-result-text">{{ match.text }}</span>
        </button>
      </div>
      <div v-else-if="searched" class="search-empty">
        {{ t('reading.searchResults') }}: 0
      </div>
    </div>

    <div class="reader-body">
      <aside v-if="showContents && !reading.fileChanged.value" :id="contentsId" class="reader-contents" aria-label="目录与书签">
        <div class="reader-local-controls">
          <label>筛选章节 <input v-model="chapterFilter" type="search" /></label>
          <button type="button" class="btn-reader-local" :disabled="chapterBusy || reading.loading.value || (!pendingBookmark && !reading.pageText.value)" @click="saveBookmark">{{ pendingBookmark ? '重试添加书签' : '添加书签' }}</button>
        </div>
        <ul v-if="bookmarks.length" class="bookmark-list" aria-label="书签">
          <li v-for="(entry, index) in bookmarks" :key="index">
            <button type="button" class="btn-reader-local" :disabled="chapterBusy || reading.loading.value" @click="openBookmark(entry)">{{ entry.label }}</button>
            <button type="button" class="btn-reader-local" :aria-label="`移除书签：${entry.label}`" :disabled="chapterBusy" @click="removeBookmark(index)">移除</button>
          </li>
        </ul>
        <p v-if="contentsStatus" role="status">{{ contentsStatus }}</p>
        <p v-if="chapters.length && !filteredChapters.length" role="status">没有匹配章节</p>
        <ol v-if="filteredChapters.length" class="chapter-list" aria-label="章节">
          <li v-for="chapter in filteredChapters" :key="chapter.anchorRef.anchorId">
            <button type="button" class="search-result-item" :disabled="reading.loading.value" @click="jumpToChapter(chapter)">{{ chapter.text }}</button>
          </li>
        </ol>
      </aside>
      <div
        class="text-content reader-paper"
        ref="readingArea"
        tabindex="0"
        role="region"
        aria-label="正文"
        @keydown="handleReadingKey"
        :style="contentStyle"
        :inert="reading.fileChanged.value"
        :aria-hidden="reading.fileChanged.value ? 'true' : undefined"
      >
        <div v-if="reading.loading.value" class="loading-content">
          <div class="loading-spinner"></div>
          <p>{{ t('reading.reload') }}...</p>
        </div>
        <div v-else-if="reading.error.value" class="error-content">
          <p class="error-message">{{ errorText(reading.error.value.code) || reading.error.value.message }}</p>
          <TextEncodingPicker
            v-if="showEncodingOnError(reading.error.value.code)"
            class="error-encoding-picker"
            :current-encoding="reading.encoding.value"
            :detected="reading.detected.value"
            :confidence="reading.confidence.value"
            :candidates="reading.candidates.value"
            :loading="reading.loading.value"
            :error="reading.error.value"
            @change="handleEncodingChange"
          />
          <button class="btn-retry" @click="handleRetry">{{ t('reading.reload') }}</button>
        </div>
        <div v-else class="novel-text" :style="textStyle">
          <template v-for="(block, index) in paragraphBlocks" :key="index">
            <component :is="block.heading ? 'h4' : 'p'" class="reading-paragraph" :class="{ 'reading-paragraph--indent': localAppearance.indent }">
              <template v-for="(line, lineIndex) in block.lines" :key="lineIndex">
                <span class="text-line">{{ line }}</span><br v-if="lineIndex < block.lines.length - 1" />
              </template>
            </component>
            <br v-if="index < paragraphBlocks.length - 1" class="paragraph-boundary" />
          </template>
        </div>
        <div v-if="!reading.loading.value && !reading.error.value && displayLines.length === 0" class="no-content">
          <p>{{ t('reading.reload') }}</p>
        </div>
      </div>
    </div>

    <!-- 文件变化恢复对话框 -->
    <div v-if="reading.fileChanged.value" class="file-changed-overlay" role="group" :aria-labelledby="recoveryTitleId">
      <div class="file-changed-dialog">
        <p ref="recoveryTitle" :id="recoveryTitleId" class="file-changed-title" tabindex="-1">{{ t('reading.fileChanged') }}</p>
        <div class="recovery-actions">
          <button class="btn-recovery" @click="handleRecover('reset')">
            {{ t('reading.restartFromBeginning') }}
          </button>
          <button class="btn-recovery" @click="handleRecover('keep-percentage')">
            {{ t('reading.keepPercentage') }}
          </button>
          <button class="btn-recovery btn-cancel" @click="handleCancelRecovery">
            {{ t('reading.cancel') }}
          </button>
        </div>
      </div>
    </div>

    <!-- 底部导航 -->
    <div class="text-navigation" :inert="reading.fileChanged.value" :aria-hidden="reading.fileChanged.value ? 'true' : undefined">
      <button
        class="btn-nav"
        :disabled="!reading.canGoPrevious.value || reading.loading.value || reading.fileChanged.value"
        @click="handlePreviousPage"
      >
        <AppIcon name="chevron-left" decorative size="14" />{{ t('reading.previousPage') }}
      </button>
      <div class="page-info">
        <span class="page-num">{{ t('reading.readingProgress') }}: {{ reading.progress.value }}%</span>
        <span class="page-count">{{ reading.pageIndex.value }} 页</span>
      </div>
      <input
        class="progress-slider"
        type="range"
        min="0"
        max="100"
        :aria-label="t('reading.readingProgress')"
        :aria-valuetext="reading.progress.value + '%'"
        :value="reading.progress.value"
        :disabled="reading.fileChanged.value"
        @change="handleProgressJump"
      />
      <button
        class="btn-nav"
        :disabled="!reading.canGoNext.value || reading.loading.value || reading.fileChanged.value"
        @click="handleNextPage"
      >
        {{ t('reading.nextPage') }}<AppIcon name="chevron-right" decorative size="14" />
      </button>
    </div>
  </div>
</template>

<script lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import TextEncodingPicker from './TextEncodingPicker.vue'
import AppIcon from './common/AppIcon.vue'
import { useTextReading } from '../composables/useTextReading'
import saveManager from '../utils/SaveManager.ts'
import type { TextSearchMatch } from '../types/textReading'
import { resolveTextReaderAppearance, type TextReaderAppearance } from '../utils/textReaderAppearance'
import { readerPaperThemes } from '../utils/readerPaperThemes'
import {
  readTextAppearance, readTextBookmarks, textBookmarkKey, textParagraphs, textReaderFonts, textReaderWidths,
  TEXT_BOOKMARK_LIMIT, TEXT_READER_SETTINGS_KEY, writeLocalJson, type TextBookmark, type TextBookmarkEntry,
} from '../utils/textReaderLocal'

let nextTextReaderInstanceId = 0

export default {
  name: 'TextReader',
  components: { TextEncodingPicker, AppIcon },
  props: {
    resourceRef: {
      type: Object as () => { resourceType: string; resourceId: string | number },
      required: true,
    },
    title: { type: String, default: '' },
    showTitle: { type: Boolean, default: true },
    wordsPerPage: { type: Number, default: 1000 },
    readerSettings: {
      type: Object,
      default: () => ({
        fontSize: 16,
        lineHeight: 1.6,
        fontFamily: 'Microsoft YaHei, sans-serif',
      }),
    },
  },
  emits: ['page-changed', 'progress-changed', 'close'],
  setup(props: any, { emit }: any) {
    const { t } = useI18n()
    const reading = useTextReading({
      resourceRef: { ...props.resourceRef },
      maxChars: props.wordsPerPage || 1000,
    })

    const instanceId = ++nextTextReaderInstanceId
    const searchPanelId = `text-reader-search-${instanceId}`
    const encodingPanelId = `text-reader-encoding-${instanceId}`
    const recoveryTitleId = `text-reader-recovery-title-${instanceId}`
    const contentsId = `text-reader-contents-${instanceId}`
    const appearanceId = `text-reader-appearance-${instanceId}`
    const initialAppearance = resolveTextReaderAppearance(props.readerSettings)
    const buildReaderSettings = (source: any, resolved: TextReaderAppearance) => ({
      fontSize: source?.fontSize || 16,
      lineHeight: source?.lineHeight || 1.6,
      fontFamily: source?.fontFamily || 'Microsoft YaHei, sans-serif',
      backgroundColor: resolved.backgroundColor,
      textColor: resolved.textColor,
    })

    const showEncodingPicker = ref(false)
    const showSearch = ref(false)
    const searchQuery = ref('')
    const searchResults = ref<TextSearchMatch[]>([])
    const searched = ref(false)
    const readerSettings = ref(buildReaderSettings(props.readerSettings, initialAppearance))
    const appearance = ref(initialAppearance)
    const textReaderRoot = ref<HTMLElement | null>(null)
    const searchButton = ref<HTMLButtonElement | null>(null)
    const encodingButton = ref<HTMLButtonElement | null>(null)
    const searchInput = ref<HTMLInputElement | null>(null)
    const recoveryTitle = ref<HTMLElement | null>(null)
    const contentsButton = ref<HTMLButtonElement | null>(null)
    const appearanceButton = ref<HTMLButtonElement | null>(null)
    const appearanceAnchor = ref<HTMLElement | null>(null)
    const dismissAppearanceOutside = (event: PointerEvent) => {
      if (showAppearance.value && event.target instanceof Node && !appearanceAnchor.value?.contains(event.target)) {
        showAppearance.value = false
      }
    }
    const readingArea = ref<HTMLElement | null>(null)
    const showAppearance = ref(false)
    const showContents = ref(false)
    const localAppearance = ref(readTextAppearance())
    watch(localAppearance, value => writeLocalJson(TEXT_READER_SETTINGS_KEY, value), { deep: true, flush: 'sync' })
    const selectedPaper = computed(() => readerPaperThemes.find(paper => paper.key === localAppearance.value.paper))
    const visibleFontSize = computed(() => localAppearance.value.fontSize ?? readerSettings.value.fontSize)
    const visibleLineHeight = computed(() => localAppearance.value.lineHeight ?? readerSettings.value.lineHeight)
    const setFontSize = (event: Event) => { localAppearance.value.fontSize = Number((event.target as HTMLInputElement).value) }
    const setLineHeight = (event: Event) => { localAppearance.value.lineHeight = Number((event.target as HTMLInputElement).value) }
    let recoveryReturnTarget: HTMLElement | null = null

    const focusIfAvailable = (target: HTMLElement | null | undefined): boolean => {
      if (!target?.isConnected || target.matches(':disabled') || target.closest('[inert], [aria-hidden="true"]')) return false
      target.focus()
      return document.activeElement === target
    }

    const hasValidFocus = (target: Element | null): boolean => Boolean(
      target
      && target !== document.body
      && target !== document.documentElement
      && target.isConnected
      && !target.matches(':disabled')
      && !target.closest('[inert], [aria-hidden="true"]')
    )

    let readerIsActive = true
    let focusReturnSequence = 0
    const currentResourceKey = () => props.resourceRef
      ? `${props.resourceRef.resourceType}:${props.resourceRef.resourceId}`
      : ''
    const eventTarget = (event: Event): HTMLElement | null =>
      event.currentTarget instanceof HTMLElement ? event.currentTarget : null

    const runWithFocusReturn = async <T>(
      trigger: HTMLElement | null,
      action: () => Promise<T>,
    ): Promise<T> => {
      const sequence = ++focusReturnSequence
      const resourceKey = currentResourceKey()
      const root = textReaderRoot.value
      const focusScope = root?.closest<HTMLElement>('[role="dialog"]') ?? root
      try {
        return await action()
      } finally {
        await nextTick()
        if (
          readerIsActive
          && sequence === focusReturnSequence
          && resourceKey === currentResourceKey()
          && !reading.fileChanged.value
          && !hasValidFocus(document.activeElement)
        ) {
          if (!focusIfAvailable(trigger)) {
            const focusedScope = focusIfAvailable(focusScope)
            if (!focusedScope && focusScope !== root) focusIfAvailable(root)
          }
        }
      }
    }

    /** 上一页是否以 CR 结尾（跨页 CRLF 合并：只生成一次换行，不出现双换行） */
    let prevPageEndsWithCR = false

    /** 只保存并渲染当前分块（不做整文件加载） */
    const displayLines = computed(() => {
      const text = reading.pageText.value
      if (!text) return []
      let t = text
      // 跨页 CRLF：上一页尾部的 \r 已生成一次换行，本页开头的 \n 直接吞掉
      if (prevPageEndsWithCR && t.startsWith('\n')) {
        t = t.slice(1)
      }
      // 混合 CRLF / LF / CR 只生成一次换行；连续换行保持原文
      const parts = t.split(/(\r\n|\r|\n)/)
      prevPageEndsWithCR = t.endsWith('\r')
      return parts.filter((part: string) => {
        if (part === '\r\n' || part === '\r' || part === '\n') return false
        return true
      })
    })
    const paragraphBlocks = computed(() => textParagraphs(displayLines.value))

    // ------------------------------------------------------------------
    // 全局阅读设置（字号/行高/配色）
    // ------------------------------------------------------------------
    const loadGlobalSettings = async () => {
      try {
        const settings = await saveManager.loadSettings()
        const nestedReaderSettings = settings?.novel?.readerSettings
        const hasNestedReaderSettings = typeof nestedReaderSettings === 'object' && nestedReaderSettings !== null
        const legacyReaderKeys = [
          'novelFontSize', 'novelLineHeight', 'novelFontFamily',
          'novelBackgroundColor', 'novelTextColor',
        ]
        const hasLegacyReaderSettings = legacyReaderKeys.some(key =>
          Object.prototype.hasOwnProperty.call(settings || {}, key)
        )
        if (hasNestedReaderSettings || hasLegacyReaderSettings) {
          const source = hasNestedReaderSettings ? nestedReaderSettings : {
            fontSize: settings?.novelFontSize,
            lineHeight: settings?.novelLineHeight,
            fontFamily: settings?.novelFontFamily,
            backgroundColor: settings?.novelBackgroundColor,
            textColor: settings?.novelTextColor,
          }
          appearance.value = resolveTextReaderAppearance(settings)
          readerSettings.value = buildReaderSettings(source, appearance.value)
        }
      } catch {
        // 读取全局设置失败不阻塞阅读
      }
    }

    const textStyle = computed(() => ({
      ...(selectedPaper.value ? { color: selectedPaper.value.color } : appearance.value.mode === 'custom' ? { color: appearance.value.textColor } : {}),
      fontSize: visibleFontSize.value + 'px',
      lineHeight: visibleLineHeight.value,
      fontFamily: localAppearance.value.fontFamily || readerSettings.value.fontFamily,
      maxWidth: localAppearance.value.width + 'px',
    }))

    const contentStyle = computed(() => selectedPaper.value ? { backgroundColor: selectedPaper.value.background } : appearance.value.mode === 'custom'
      ? { backgroundColor: appearance.value.backgroundColor }
      : {})

    // ------------------------------------------------------------------
    // 编码
    // ------------------------------------------------------------------
    const encodingName = (enc: string | null): string => {
      if (!enc) return ''
      const key = `reading.encodingNames.${enc}`
      const translated = t(key)
      return translated && translated !== key ? translated : enc
    }

    const handleEncodingChange = async (enc: string) => {
      const active = document.activeElement
      await runWithFocusReturn(active instanceof HTMLElement ? active : null, () => reading.changeEncoding(enc))
      // 成功后编码面板保留以显示新编码；失败则错误面板展示
      emit('progress-changed', reading.progress.value)
    }

    const showEncodingOnError = (code: string | undefined): boolean => {
      return code === 'DECODE_FAILED' || code === 'ENCODING_UNSUPPORTED' || code === 'SESSION_CREATE_FAILED'
    }

    const errorText = (code: string | undefined): string => {
      if (!code) return ''
      const key = `reading.errorCodes.${code}`
      const translated = t(key)
      return translated && translated !== key ? translated : ''
    }

    const handleRetry = (event: MouseEvent) => {
      void runWithFocusReturn(eventTarget(event), () => reading.open())
    }

    // ------------------------------------------------------------------
    // 搜索
    // ------------------------------------------------------------------
    const hideSearchPanel = (clearSearch: boolean) => {
      showSearch.value = false
      if (clearSearch) {
        searchQuery.value = ''
        searchResults.value = []
        searched.value = false
      }
      void nextTick(() => focusIfAvailable(searchButton.value))
    }

    const closeSearchPanel = () => hideSearchPanel(true)

    const toggleSearch = () => {
      if (showSearch.value) {
        closeSearchPanel()
        return
      }
      showEncodingPicker.value = false
      showSearch.value = true
      void nextTick(() => focusIfAvailable(searchInput.value))
    }

    const closeEncodingPanel = () => {
      showEncodingPicker.value = false
      void nextTick(() => focusIfAvailable(encodingButton.value))
    }

    const toggleEncodingPicker = () => {
      if (showEncodingPicker.value) {
        closeEncodingPanel()
        return
      }
      showSearch.value = false
      showEncodingPicker.value = true
    }

    const handleLocalEscape = (): boolean => {
      if (reading.fileChanged.value) return false
      if (showAppearance.value) {
        showAppearance.value = false
        focusIfAvailable(appearanceButton.value)
        return true
      }
      if (showContents.value) {
        closeContents()
        focusIfAvailable(contentsButton.value)
        return true
      }
      if (showSearch.value) {
        closeSearchPanel()
        return true
      }
      if (showEncodingPicker.value) {
        closeEncodingPanel()
        return true
      }
      return false
    }

    const handleSearch = async () => {
      if (!searchQuery.value.trim()) return
      const matches = await reading.search(searchQuery.value)
      searchResults.value = matches
      searched.value = true
    }

    const handleJumpToMatch = async (match: TextSearchMatch) => {
      await reading.jumpToMatch(match)
      hideSearchPanel(false)
    }

    // ------------------------------------------------------------------
    // 进度 / 从头阅读 / 文件变化恢复
    // ------------------------------------------------------------------
    const handleProgressJump = (event: Event) => {
      const pct = Number((event.target as HTMLInputElement).value)
      if (Number.isFinite(pct)) {
        void reading.jumpToPercent(pct)
      }
    }

    const handleRestart = (event: MouseEvent) => {
      void runWithFocusReturn(eventTarget(event), () => reading.restartFromBeginning())
    }

    const handlePreviousPage = (event: MouseEvent) =>
      runWithFocusReturn(eventTarget(event), () => reading.previousPage())

    const handleNextPage = (event: MouseEvent) =>
      runWithFocusReturn(eventTarget(event), () => reading.nextPage())

    const canScan = typeof window.electronAPI?.scanTextChapters === 'function'
    const chapters = ref<TextSearchMatch[]>([])
    const chapterFilter = ref('')
    const filteredChapters = computed(() => {
      const keyword = chapterFilter.value.trim().toLocaleLowerCase()
      return chapters.value.filter(chapter => chapter.text.toLocaleLowerCase().includes(keyword))
    })
    const contentsStatus = ref('')
    const chapterBusy = ref(false)
    const bookmarkKey = computed(() => textBookmarkKey(props.resourceRef))
    const bookmarks = ref(readTextBookmarks(bookmarkKey.value))
    const pendingBookmark = ref<TextBookmarkEntry | null>(null)
    let contentsSession: string | null = null
    let chapterSequence = 0
    let pendingScan: { sessionId: string; operationId: string } | null = null

    function cancelChapterWork() {
      const operation = pendingScan
      pendingScan = null
      chapterBusy.value = false
      if (operation) void window.electronAPI?.cancelTextOperation(operation).catch(() => {})
    }

    function closeContents() {
      cancelChapterWork()
      showContents.value = false
    }

    watch([reading.sessionId, bookmarkKey, reading.fileChanged], () => {
      closeContents()
      contentsSession = null
      chapters.value = []
      bookmarks.value = readTextBookmarks(bookmarkKey.value)
      pendingBookmark.value = null
      chapterFilter.value = ''
      contentsStatus.value = ''
    }, { flush: 'sync' })

    async function chapterRequest(options: { bookmark?: TextBookmark; bookmarkAnchorId?: number } = {}) {
      const sessionId = reading.sessionId.value
      const key = bookmarkKey.value
      if (!sessionId || chapterBusy.value || reading.fileChanged.value || textBookmarkKey(reading.getResourceRef()) !== key) return
      const operation = { sessionId, operationId: `txt-chapters-${instanceId}-${++chapterSequence}` }
      pendingScan = operation
      chapterBusy.value = true
      try {
        const result = await window.electronAPI?.scanTextChapters?.({ ...operation, ...options })
        if (!readerIsActive || pendingScan !== operation || reading.sessionId.value !== sessionId || bookmarkKey.value !== key) return
        if (result?.code === 'FILE_CHANGED' || result?.code === 'SESSION_STALE') {
          reading.showChapterFileChange(result)
          return
        }
        return result
      } catch {
        if (pendingScan === operation) return { ok: false } as const
      } finally {
        if (pendingScan === operation) {
          chapterBusy.value = false
          pendingScan = null
        }
      }
    }

    async function toggleContents() {
      if (showContents.value) {
        closeContents()
        return
      }
      showContents.value = true
      const sessionId = reading.sessionId.value
      if (contentsSession === sessionId) return
      contentsStatus.value = '正在查找章节…'
      const result = await chapterRequest()
      if (!result || !showContents.value || reading.sessionId.value !== sessionId) return
      if (result.ok && 'chapters' in result) {
        contentsSession = sessionId
        chapters.value = result.chapters ?? []
        contentsStatus.value = result.truncated ? '显示前 2000 章' : chapters.value.length ? '' : '未找到章节'
      } else {
        contentsStatus.value = '无法读取目录，请重试'
      }
    }

    async function jumpToChapter(match: TextSearchMatch) {
      if (match.anchorRef.sessionId !== reading.sessionId.value || reading.loading.value) return
      closeContents()
      await reading.jumpToMatch(match)
      if (readerIsActive && match.anchorRef.sessionId === reading.sessionId.value && !hasValidFocus(document.activeElement)) {
        focusIfAvailable(readingArea.value)
      }
    }

    function persistBookmark(entry: TextBookmarkEntry) {
      const { position } = entry
      const duplicate = bookmarks.value.some(({ position: saved }) => saved.charOffset === position.charOffset &&
        saved.mtimeMs === position.mtimeMs && saved.size === position.size && saved.encoding === position.encoding)
      if (duplicate) {
        pendingBookmark.value = null
        contentsStatus.value = '当前位置已添加书签'
        return
      }
      if (bookmarks.value.length >= TEXT_BOOKMARK_LIMIT) {
        contentsStatus.value = '书签已达 100 条'
        return
      }
      const next = [...bookmarks.value, entry]
      if (!writeLocalJson(bookmarkKey.value, next)) {
        pendingBookmark.value = entry
        contentsStatus.value = '无法保存书签，请重试'
        return
      }
      bookmarks.value = next
      pendingBookmark.value = null
      contentsStatus.value = '已保存当前页书签'
    }

    async function saveBookmark() {
      if (pendingBookmark.value) {
        if (!chapterBusy.value && !reading.loading.value && !reading.fileChanged.value &&
          textBookmarkKey(reading.getResourceRef()) === bookmarkKey.value) persistBookmark(pendingBookmark.value)
        return
      }
      const bookmarkAnchorId = reading.getPageStartAnchor()
      if (!bookmarkAnchorId) return
      const label = Array.from(reading.pageText.value.trim().split(/\r\n|\r|\n/u)[0]).slice(0, 26).join('')
        || `第 ${reading.pageIndex.value} 页`
      const result = await chapterRequest({ bookmarkAnchorId })
      if (!result) return
      if (result.ok && 'savedBookmark' in result && result.savedBookmark) {
        persistBookmark({ label, position: result.savedBookmark })
      } else {
        contentsStatus.value = '无法保存书签'
      }
    }

    async function openBookmark(entry: TextBookmarkEntry) {
      const result = await chapterRequest({ bookmark: { ...entry.position } })
      if (!result) return
      if (result.ok && 'bookmark' in result && result.bookmark) await jumpToChapter(result.bookmark)
      else contentsStatus.value = '无法打开书签，请检查文件或编码是否已变化'
    }

    function removeBookmark(index: number) {
      const next = bookmarks.value.filter((_, bookmarkIndex) => bookmarkIndex !== index)
      if (!writeLocalJson(bookmarkKey.value, next.length ? next : null)) {
        contentsStatus.value = '无法移除书签，请重试'
        return
      }
      bookmarks.value = next
      contentsStatus.value = '已移除书签'
    }

    async function handleReadingKey(event: KeyboardEvent) {
      if (event.target !== readingArea.value || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
        (event.shiftKey && event.key !== ' ') || reading.loading.value || reading.fileChanged.value) return
      const isPrevious = event.key === 'ArrowLeft' || event.key === 'PageUp' || (event.key === ' ' && event.shiftKey)
      const isNext = event.key === 'ArrowRight' || event.key === 'PageDown' || (event.key === ' ' && !event.shiftKey)
      if (!isPrevious && !isNext) return
      event.preventDefault()
      if (isPrevious && reading.canGoPrevious.value) await reading.previousPage()
      if (isNext && reading.canGoNext.value) await reading.nextPage()
    }

    watch(reading.pageText, () => { if (readingArea.value) readingArea.value.scrollTop = 0 })

    const handleRecover = (action: 'reset' | 'keep-percentage') => {
      void reading.recoverFromFileChange(action)
    }

    const handleCancelRecovery = () => {
      emit('close')
    }

    // ------------------------------------------------------------------
    // 生命周期：进度同步 + 卸载清理（flush/cancel/close cursor/session）
    // ------------------------------------------------------------------
    watch(
      () => reading.progress.value,
      (pct) => emit('progress-changed', pct)
    )
    watch(
      () => reading.pageIndex.value,
      (page) => emit('page-changed', page)
    )
    watch(
      () => reading.fileChanged.value,
      (fileChanged) => {
        if (fileChanged) {
          focusReturnSequence += 1
          const active = document.activeElement
          recoveryReturnTarget = active instanceof HTMLElement && textReaderRoot.value?.contains(active)
            ? active
            : null
          void nextTick(() => {
            if (reading.fileChanged.value) recoveryTitle.value?.focus()
          })
          return
        }

        const returnTarget = recoveryReturnTarget
        recoveryReturnTarget = null
        void nextTick(() => {
          if (!reading.fileChanged.value && !focusIfAvailable(returnTarget)) {
            textReaderRoot.value?.focus()
          }
        })
      }
    )

    // Round 4 v4 修复：成功身份与挂起身份分离。
    // - lastSuccessfulResourceKey：只有 switchResource 返回 ok:true 才更新
    // - pendingResourceKey：切换进行中（相同目标挂起时跳过，防重复）
    // - 失败时清除 pending、保留最后成功身份 → 同一目标可再次重试
    // - switchSeq 序号：多个异步 watcher 回调的旧结果不得提交新 key
    // - catch 恢复 pending 状态（不单纯吞错）
    let lastSuccessfulResourceKey = props.resourceRef
      ? `${props.resourceRef.resourceType}:${props.resourceRef.resourceId}`
      : ''
    let pendingResourceKey: string | null = null
    let switchSeq = 0
    watch(
      () => props.resourceRef,
      (next: { resourceType: string; resourceId: string | number } | null | undefined) => {
        focusReturnSequence += 1
        if (!next) return
        const key = `${next.resourceType}:${next.resourceId}`
        // 相同目标已在切换中 → 跳过（防重复）
        if (key === pendingResourceKey) return
        // 相同目标且已成功 → 跳过
        if (key === lastSuccessfulResourceKey) return
        pendingResourceKey = key
        const seq = ++switchSeq
        void reading.switchResource({ ...next }).then((result) => {
          if (seq !== switchSeq) return // 旧回调不得提交新 key
          if (result && result.ok) {
            lastSuccessfulResourceKey = key
            pendingResourceKey = null
            searchQuery.value = ''
            searchResults.value = []
            searched.value = false
          } else {
            // 失败：清除 pending，保留最后成功身份（同一目标可再次重试）
            if (pendingResourceKey === key) pendingResourceKey = null
          }
        }).catch(() => {
          // catch 兜底：恢复 pending 状态，确保可重试且无 unhandled rejection
          if (seq !== switchSeq) return
          if (pendingResourceKey === key) pendingResourceKey = null
        })
      },
      { deep: true }
    )

    onMounted(async () => {
      document.addEventListener('pointerdown', dismissAppearanceOutside, true)
      await loadGlobalSettings()
      if (!readerIsActive) return
      await reading.open()
    })

    onBeforeUnmount(() => {
      document.removeEventListener('pointerdown', dismissAppearanceOutside, true)
      readerIsActive = false
      cancelChapterWork()
      focusReturnSequence += 1
      // 卸载：flush 进度 → cancel operation → close cursor → close session
      void reading.close()
    })

    return {
      t,
      reading,
      prepareExit: (attemptId: string) => {
        closeContents()
        return reading.prepareExit(attemptId)
      },
      abortExit: reading.abortExit,
      commitExit: reading.commitExit,
      showEncodingPicker,
      showSearch,
      searchQuery,
      searchResults,
      searched,
      displayLines,
      textStyle,
      contentStyle,
      encodingName,
      errorText,
      showEncodingOnError,
      handleEncodingChange,
      handleRetry,
      toggleSearch,
      toggleEncodingPicker,
      handleSearch,
      handleJumpToMatch,
      handleLocalEscape,
      handleProgressJump,
      handleRestart,
      handlePreviousPage,
      handleNextPage,
      handleRecover,
      handleCancelRecovery,
      searchPanelId,
      encodingPanelId,
      recoveryTitleId,
      textReaderRoot,
      searchButton,
      encodingButton,
      searchInput,
      recoveryTitle,
      appearance,
      appearanceAnchor,
      appearanceButton,
      appearanceId,
      bookmarks,
      canScan,
      chapterBusy,
      chapters,
      chapterFilter,
      contentsButton,
      contentsId,
      contentsStatus,
      filteredChapters,
      handleReadingKey,
      jumpToChapter,
      localAppearance,
      openBookmark,
      pendingBookmark,
      paragraphBlocks,
      readerPaperThemes,
      readingArea,
      removeBookmark,
      saveBookmark,
      setFontSize,
      setLineHeight,
      showAppearance,
      showContents,
      textReaderFonts,
      textReaderWidths,
      toggleContents,
      visibleFontSize,
      visibleLineHeight,
    }
  },
}
</script>

<style scoped>
.text-reader {
  position: relative;
  container: text-reader / inline-size;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--reader-stage, var(--bg-page));
  color: var(--text-primary);
}

.reader-toolbar {
  position: relative;
  z-index: 2;
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  min-width: 0;
  padding: 6px var(--reader-inset, 12px);
  border-bottom: 1px solid var(--reader-line, var(--border-color));
  background: var(--reader-chrome, var(--bg-card));
  gap: 8px;
}

.toolbar-left {
  flex: 1 1 12rem;
  min-width: 0;
}

.reader-title {
  margin: 0;
  font-weight: 600;
  color: var(--text-primary);
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.toolbar-right {
  display: flex;
  flex: 0 1 auto;
  flex-wrap: wrap;
  justify-content: flex-end;
  min-width: 0;
  margin-inline-start: auto;
  gap: 8px;
}

.btn-tool, .btn-reader-local {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  box-sizing: border-box;
  min-width: 44px;
  min-height: 44px;
  padding: 8px 12px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--reader-group, var(--bg-input));
  color: var(--text-primary);
  font: inherit;
  font-size: 0.875rem;
  line-height: 1.35;
  cursor: pointer;
  transition: background-color 160ms ease, border-color 160ms ease, color 160ms ease;
}

.btn-tool:hover:not(:disabled), .btn-reader-local:hover:not(:disabled) {
  background: var(--bg-popover);
}

.btn-tool.active {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.btn-tool:disabled, .btn-reader-local:disabled,
.btn-nav:disabled,
.btn-recovery:disabled {
  opacity: 0.58;
  cursor: not-allowed;
}

.btn-tool:focus-visible, .btn-reader-local:focus-visible,
.btn-nav:focus-visible,
.btn-recovery:focus-visible,
.btn-retry:focus-visible,
.search-input:focus-visible,
.progress-slider:focus-visible,
:deep(.picker-select:focus-visible) {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.encoding-panel {
  flex: 0 1 auto;
  max-height: min(30dvh, 220px);
  min-width: 0;
  overflow: auto;
  padding: 8px var(--reader-inset, 12px);
  border-bottom: 1px solid var(--reader-line, var(--border-color));
  background: var(--reader-group, var(--bg-card));
}

:deep(.picker-select) {
  box-sizing: border-box;
  min-height: 44px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-input);
  color: var(--text-primary);
  font: inherit;
}

.search-panel {
  flex: 0 1 auto;
  max-height: min(30dvh, 220px);
  min-width: 0;
  overflow: auto;
  padding: 8px var(--reader-inset, 12px);
  border-bottom: 1px solid var(--reader-line, var(--border-color));
  background: var(--reader-group, var(--bg-card));
}

.search-input-row {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 8px;
}

.search-input {
  box-sizing: border-box;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 44px;
  padding: 8px 12px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-input);
  color: var(--text-primary);
  font: inherit;
}

.search-results {
  min-width: 0;
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.search-result-item {
  display: flex;
  width: 100%;
  min-width: 0;
  min-height: 44px;
  align-items: center;
  gap: 8px;
  padding: 8px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.search-result-item:hover {
  background: var(--bg-popover);
}

.search-result-line {
  color: var(--text-secondary);
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.search-result-text {
  min-width: 0;
  color: var(--text-primary);
  white-space: normal;
  overflow: hidden;
  text-overflow: ellipsis;
  overflow-wrap: anywhere;
}

.search-empty {
  margin-top: 8px;
  color: var(--text-secondary);
  font-size: 0.8rem;
  line-height: 1.5;
}

.text-content {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  margin: var(--reader-inset, 12px);
  padding: clamp(16px, 4cqi, 40px);
  scrollbar-gutter: stable both-edges;
  background: var(--bg-card);
}

.reader-body {
  display: flex;
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
}

.novel-text {
  margin-inline: auto;
  color: var(--text-primary);
  line-height: 1.6;
  text-align: start;
  word-break: normal;
  overflow-wrap: anywhere;
}

.text-line {
  white-space: pre-wrap;
}

.reading-paragraph { margin: 0; min-block-size: 1lh; }
.reading-paragraph + .paragraph-boundary + .reading-paragraph:not(h4) { margin-block-start: 0.35em; }
.reading-paragraph--indent:not(h4) { text-indent: 2em; }
h4.reading-paragraph {
  margin-block: 0.85em 0.55em;
  font-size: 1.18em;
  text-align: center;
}
h4.reading-paragraph:first-child { margin-block-start: 0; }
.paragraph-boundary { display: none; }
.reader-local-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
  align-items: center;
  padding: 6px 12px;
}
.reader-local-controls label { display: inline-flex; align-items: center; gap: 4px; }
.reader-local-controls select, .reader-local-controls input { min-width: 0; max-width: 100%; }
.reader-local-controls select, .reader-local-controls input[type="search"] {
  color: var(--text-primary);
  background: var(--bg-card);
  border: 1px solid var(--reader-line, var(--border-color));
  border-radius: 4px;
}
.reader-appearance-anchor { position: relative; }
.reader-appearance-popover {
  position: absolute;
  inset-block-start: calc(100% + 6px);
  inset-inline-end: 0;
  box-sizing: border-box;
  inline-size: min(25rem, calc(100cqi - 2 * var(--reader-inset, 12px)));
  max-block-size: min(22rem, 62dvh);
  overflow: auto;
  padding: 12px;
  color: var(--text-primary);
  background: var(--reader-chrome, var(--bg-card));
  border: 1px solid var(--reader-line, var(--border-color));
  border-radius: var(--radius-md, 8px);
  box-shadow: var(--shadow-md, 0 6px 20px rgba(0, 0, 0, .18));
}
.reader-contents {
  box-sizing: border-box;
  flex: 0 0 clamp(12rem, 29cqi, 19rem);
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  background: var(--reader-chrome, var(--bg-card));
  border-inline-end: 1px solid var(--reader-line, var(--border-color));
  padding: 6px 12px;
}
.reader-contents .reader-local-controls { padding-inline: 0; }
.reader-contents label { flex-wrap: wrap; }
.chapter-list { padding-inline-start: 24px; }
.chapter-list button { text-align: start; }
.bookmark-list { list-style: none; padding: 0; margin: 0; }
.bookmark-list li { display: flex; gap: 8px; align-items: center; }

.loading-content,
.error-content,
.no-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 100%;
  color: var(--text-primary);
  background: transparent;
  gap: 12px;
}

.error-content {
  box-sizing: border-box;
  width: min(100%, 48rem);
  margin-inline: auto;
  padding: 24px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
}

.error-message {
  color: var(--text-primary);
  text-align: center;
  font-weight: 600;
  line-height: 1.5;
}

.error-encoding-picker {
  width: 100%;
  max-width: 420px;
}

.loading-spinner {
  width: 40px;
  height: 40px;
  border: 3px solid var(--border-color);
  border-top: 3px solid var(--color-primary);
  border-radius: 50%;
  animation: spin 1s linear infinite;
  margin-bottom: 15px;
}

@keyframes spin {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(360deg); }
}

.btn-retry {
  min-height: 44px;
  padding: 8px 16px;
  border: 0;
  border-radius: var(--radius-md);
  background: var(--color-primary);
  color: var(--action-primary-fg);
  font: inherit;
  cursor: pointer;
  transition: background-color 160ms ease;
}

.btn-retry:hover {
  background: var(--color-primary-hover, var(--color-primary));
}

/* 文件变化恢复组：父级 TXT dialog 保持唯一 modal/focus owner。 */
.file-changed-overlay {
  position: absolute;
  inset: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  overflow: auto;
  background: color-mix(in srgb, var(--bg-page) 55%, transparent);
}

.file-changed-dialog {
  box-sizing: border-box;
  width: min(100%, 28rem);
  min-width: 0;
  padding: 24px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  background: var(--bg-card);
  color: var(--text-primary);
}

.file-changed-title {
  margin: 0 0 16px;
  color: var(--text-primary);
  font-size: 1rem;
  font-weight: 650;
  line-height: 1.5;
  text-align: center;
}

.recovery-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.btn-recovery {
  min-height: 44px;
  padding: 8px 16px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-popover);
  color: var(--text-primary);
  font: inherit;
  cursor: pointer;
}

.btn-recovery:hover:not(:disabled) {
  border-color: var(--color-primary);
  background: var(--bg-input);
}

.btn-recovery.btn-cancel {
  color: var(--text-secondary);
}

.text-navigation {
  display: grid;
  flex: 0 0 auto;
  grid-template-columns: auto auto minmax(8rem, 1fr) auto;
  grid-template-areas: 'previous info progress next';
  align-items: center;
  min-width: 0;
  gap: 8px 16px;
  padding: 6px var(--reader-inset, 12px);
  border-top: 1px solid var(--reader-line, var(--border-color));
  background: var(--reader-chrome, var(--bg-card));
}

.btn-nav {
  display: inline-flex;
  box-sizing: border-box;
  min-width: 44px;
  min-height: 44px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px 12px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--reader-group, var(--bg-card));
  color: var(--text-primary);
  font: inherit;
  line-height: 1.35;
  cursor: pointer;
  transition: background-color 160ms ease, border-color 160ms ease;
}

.btn-nav:first-child { grid-area: previous; }
.btn-nav:last-child { grid-area: next; }

.btn-nav:hover:not(:disabled) {
  border-color: var(--color-primary);
  background: var(--bg-popover);
}

.btn-nav:disabled {
  color: var(--text-secondary);
}

.page-info {
  display: flex;
  grid-area: info;
  flex-wrap: wrap;
  gap: 2px 12px;
  color: var(--text-secondary);
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}

.page-num { font-weight: var(--font-weight-semibold); color: var(--text-primary); }
.page-count { white-space: nowrap; }

.progress-slider {
  box-sizing: border-box;
  grid-area: progress;
  width: 100%;
  min-width: 0;
  height: 44px;
  margin: 0;
  accent-color: var(--color-primary);
}

@container text-reader (max-width: 38rem) {
  .reader-body { flex-direction: column; }
  .reader-contents {
    flex: 0 1 auto;
    max-block-size: 40%;
    border-inline-end: 0;
    border-block-end: 1px solid var(--reader-line, var(--border-color));
  }
  .reader-appearance-anchor { position: static; }
  .reader-appearance-popover { inset-inline-end: var(--reader-inset, 12px); }
  .text-navigation {
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    grid-template-areas:
      'previous info next'
      'progress progress progress';
  }

  .page-info {
    justify-content: center;
    text-align: center;
  }
}

@container text-reader (max-width: 28rem) {
  .text-navigation {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    grid-template-areas: 'info progress' 'previous next';
    gap: 4px 8px;
  }
}

@media (max-height: 479px) {
  .encoding-panel,
  .search-panel {
    flex: 0 0 auto;
    max-height: none;
    overflow: visible;
  }
}

@media (prefers-reduced-motion: reduce) {
  .btn-tool,
  .btn-reader-local,
  .btn-retry,
  .btn-recovery,
  .btn-nav {
    transition: none;
  }
}
</style>
