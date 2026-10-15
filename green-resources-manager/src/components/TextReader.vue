<template>
  <div class="text-reader">
    <!-- 工具栏：标题 + 编码选择 + 搜索 + 从头阅读 -->
    <div class="reader-toolbar">
      <div class="toolbar-left">
        <span class="reader-title" :title="title">{{ title }}</span>
      </div>
      <div class="toolbar-right">
        <button
          class="btn-tool"
          :title="t('reading.search')"
          :class="{ active: showSearch }"
          @click="toggleSearch"
        >
          {{ t('reading.search') }}
        </button>
        <button
          class="btn-tool"
          :disabled="reading.loading.value || reading.fileChanged.value"
          :title="t('reading.restartFromBeginning')"
          @click="handleRestart"
        >
          {{ t('reading.restartFromBeginning') }}
        </button>
        <button
          class="btn-tool"
          :class="{ active: showEncodingPicker }"
          @click="showEncodingPicker = !showEncodingPicker"
        >
          {{ t('reading.currentEncoding') }}: {{ encodingName(reading.encoding.value) }}
        </button>
      </div>
    </div>

    <!-- 编码选择面板 -->
    <div v-if="showEncodingPicker" class="encoding-panel">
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
    <div v-if="showSearch" class="search-panel">
      <div class="search-input-row">
        <input
          class="search-input"
          type="text"
          v-model="searchQuery"
          :placeholder="t('reading.search')"
          @keydown.enter="handleSearch"
        />
        <button class="btn-tool" :disabled="!searchQuery" @click="handleSearch">
          {{ t('reading.search') }}
        </button>
      </div>
      <div v-if="searchResults.length > 0" class="search-results">
        <div
          v-for="(match, idx) in searchResults"
          :key="idx"
          class="search-result-item"
          @click="handleJumpToMatch(match)"
        >
          <span class="search-result-line">L{{ match.line + 1 }}</span>
          <span class="search-result-text">{{ match.text }}</span>
        </div>
      </div>
      <div v-else-if="searched" class="search-empty">
        {{ t('reading.searchResults') }}: 0
      </div>
    </div>

    <!-- 文本内容区域：只保存并渲染当前分块 -->
    <div class="text-content" :style="contentStyle">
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
        <template v-for="(line, i) in displayLines" :key="i">
          <span class="text-line">{{ line }}</span>
          <br v-if="i < displayLines.length - 1" />
        </template>
      </div>
      <div v-if="!reading.loading.value && !reading.error.value && displayLines.length === 0" class="no-content">
        <p>{{ t('reading.reload') }}</p>
      </div>
    </div>

    <!-- 文件变化恢复对话框 -->
    <div v-if="reading.fileChanged.value" class="file-changed-overlay">
      <div class="file-changed-dialog">
        <p class="file-changed-title">{{ t('reading.fileChanged') }}</p>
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
    <div class="text-navigation">
      <button
        class="btn-nav"
        :disabled="!reading.canGoPrevious.value || reading.loading.value || reading.fileChanged.value"
        @click="reading.previousPage()"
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
        :value="reading.progress.value"
        :disabled="reading.fileChanged.value"
        @change="handleProgressJump"
      />
      <button
        class="btn-nav"
        :disabled="!reading.canGoNext.value || reading.loading.value || reading.fileChanged.value"
        @click="reading.nextPage()"
      >
        {{ t('reading.nextPage') }}<AppIcon name="chevron-right" decorative size="14" />
      </button>
    </div>
  </div>
</template>

<script lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import TextEncodingPicker from './TextEncodingPicker.vue'
import AppIcon from './common/AppIcon.vue'
import { useTextReading } from '../composables/useTextReading'
import saveManager from '../utils/SaveManager.ts'
import type { TextSearchMatch } from '../types/textReading'

export default {
  name: 'TextReader',
  components: { TextEncodingPicker, AppIcon },
  props: {
    resourceRef: {
      type: Object as () => { resourceType: string; resourceId: string | number },
      required: true,
    },
    title: { type: String, default: '' },
    wordsPerPage: { type: Number, default: 1000 },
    readerSettings: {
      type: Object,
      default: () => ({
        fontSize: 16,
        lineHeight: 1.6,
        fontFamily: 'Microsoft YaHei, sans-serif',
        backgroundColor: '#ffffff',
        textColor: '#333333',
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

    const showEncodingPicker = ref(false)
    const showSearch = ref(false)
    const searchQuery = ref('')
    const searchResults = ref<TextSearchMatch[]>([])
    const searched = ref(false)
    const readerSettings = ref(props.readerSettings)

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

    // ------------------------------------------------------------------
    // 全局阅读设置（字号/行高/配色）
    // ------------------------------------------------------------------
    const loadGlobalSettings = async () => {
      try {
        const settings = await saveManager.loadSettings()
        if (settings?.novel?.readerSettings) {
          readerSettings.value = {
            fontSize: settings.novel.readerSettings.fontSize || 16,
            lineHeight: settings.novel.readerSettings.lineHeight || 1.6,
            fontFamily: settings.novel.readerSettings.fontFamily || 'Microsoft YaHei, sans-serif',
            backgroundColor: settings.novel.readerSettings.backgroundColor || '#ffffff',
            textColor: settings.novel.readerSettings.textColor || '#333333',
          }
        }
      } catch {
        // 读取全局设置失败不阻塞阅读
      }
    }

    const textStyle = computed(() => ({
      color: readerSettings.value.textColor,
      fontSize: readerSettings.value.fontSize + 'px',
      lineHeight: readerSettings.value.lineHeight,
      fontFamily: readerSettings.value.fontFamily,
    }))

    const contentStyle = computed(() => ({
      backgroundColor: readerSettings.value.backgroundColor,
    }))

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
      await reading.changeEncoding(enc)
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

    const handleRetry = () => {
      void reading.open()
    }

    // ------------------------------------------------------------------
    // 搜索
    // ------------------------------------------------------------------
    const toggleSearch = () => {
      showSearch.value = !showSearch.value
      if (!showSearch.value) {
        searchQuery.value = ''
        searchResults.value = []
        searched.value = false
      }
    }

    const handleSearch = async () => {
      if (!searchQuery.value.trim()) return
      const matches = await reading.search(searchQuery.value)
      searchResults.value = matches
      searched.value = true
    }

    const handleJumpToMatch = async (match: TextSearchMatch) => {
      await reading.jumpToMatch(match)
      showSearch.value = false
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

    const handleRestart = () => {
      void reading.restartFromBeginning()
    }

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
      await loadGlobalSettings()
      await reading.open()
    })

    onBeforeUnmount(() => {
      // 卸载：flush 进度 → cancel operation → close cursor → close session
      void reading.close()
    })

    return {
      t,
      reading,
      prepareExit: reading.prepareExit,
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
      handleSearch,
      handleJumpToMatch,
      handleProgressJump,
      handleRestart,
      handleRecover,
      handleCancelRecovery,
    }
  },
}
</script>

<style scoped>
.text-reader {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--bg-primary, #fff);
  position: relative;
}

.reader-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10px 16px;
  border-bottom: 1px solid var(--border-color, #e2e8f0);
  background: var(--bg-secondary, #f8fafc);
  flex-shrink: 0;
  gap: 8px;
}

.toolbar-left {
  min-width: 0;
}

.reader-title {
  font-weight: 600;
  color: var(--text-primary, #0f172a);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 240px;
  display: inline-block;
}

.toolbar-right {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}

.btn-tool {
  background: var(--bg-primary, #fff);
  color: var(--text-primary, #0f172a);
  border: 1px solid var(--border-color, #e2e8f0);
  padding: 4px 10px;
  border-radius: 6px;
  cursor: pointer;
  font-size: 0.8rem;
  transition: background 0.2s;
}

.btn-tool:hover:not(:disabled) {
  background: var(--bg-tertiary, #eef2f7);
}

.btn-tool.active {
  border-color: var(--accent-color, #2563eb);
  color: var(--accent-color, #2563eb);
}

.btn-tool:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.encoding-panel {
  padding: 10px 16px;
  border-bottom: 1px solid var(--border-color, #e2e8f0);
  background: var(--bg-secondary, #f8fafc);
}

.search-panel {
  padding: 10px 16px;
  border-bottom: 1px solid var(--border-color, #e2e8f0);
  background: var(--bg-secondary, #f8fafc);
  max-height: 220px;
  overflow-y: auto;
}

.search-input-row {
  display: flex;
  gap: 6px;
}

.search-input {
  flex: 1;
  padding: 4px 8px;
  border: 1px solid var(--border-color, #e2e8f0);
  border-radius: 6px;
  font-size: 0.85rem;
}

.search-results {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.search-result-item {
  display: flex;
  gap: 8px;
  padding: 4px 8px;
  border-radius: 6px;
  cursor: pointer;
  font-size: 0.8rem;
}

.search-result-item:hover {
  background: var(--bg-primary, #fff);
}

.search-result-line {
  color: var(--text-tertiary, #94a3b8);
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.search-result-text {
  color: var(--text-primary, #0f172a);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.search-empty {
  margin-top: 8px;
  color: var(--text-tertiary, #94a3b8);
  font-size: 0.8rem;
}

.text-content {
  flex: 1;
  padding: 20px;
  overflow-y: auto;
  background: var(--bg-primary, #fff);
}

.novel-text {
  line-height: 1.8;
  text-align: justify;
  word-break: break-word;
}

.text-line {
  white-space: pre-wrap;
}

.loading-content,
.error-content,
.no-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--text-secondary, #475569);
  gap: 12px;
}

.error-message {
  color: #b91c1c;
  text-align: center;
}

.error-encoding-picker {
  width: 100%;
  max-width: 420px;
}

.loading-spinner {
  width: 40px;
  height: 40px;
  border: 3px solid var(--border-color, #e2e8f0);
  border-top: 3px solid var(--accent-color, #2563eb);
  border-radius: 50%;
  animation: spin 1s linear infinite;
  margin-bottom: 15px;
}

@keyframes spin {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(360deg); }
}

.btn-retry {
  background: var(--accent-color, #2563eb);
  color: var(--action-accent-fg);
  border: none;
  padding: 8px 16px;
  border-radius: 6px;
  cursor: pointer;
  margin-top: 10px;
  transition: background 0.3s ease;
}

.btn-retry:hover {
  background: var(--accent-hover, #1d4ed8);
}

/* 文件变化恢复对话框 */
.file-changed-overlay {
  position: absolute;
  inset: 0;
  background: rgba(15, 23, 42, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 30;
}

.file-changed-dialog {
  background: var(--bg-primary, #fff);
  border-radius: 12px;
  padding: 24px;
  min-width: 280px;
  box-shadow: 0 10px 40px rgba(15, 23, 42, 0.2);
}

.file-changed-title {
  font-weight: 600;
  color: var(--text-primary, #0f172a);
  margin-bottom: 16px;
  text-align: center;
}

.recovery-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.btn-recovery {
  padding: 8px 16px;
  border-radius: 6px;
  border: 1px solid var(--border-color, #e2e8f0);
  background: var(--bg-primary, #fff);
  color: var(--text-primary, #0f172a);
  cursor: pointer;
  font-size: 0.85rem;
}

.btn-recovery:hover {
  background: var(--bg-tertiary, #eef2f7);
}

.btn-recovery.btn-cancel {
  color: var(--text-tertiary, #94a3b8);
}

/* 底部导航 */
.text-navigation {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 20px;
  border-top: 1px solid var(--border-color, #e2e8f0);
  background: var(--bg-secondary, #f8fafc);
  flex-shrink: 0;
  gap: 12px;
}

.btn-nav {
  background: var(--accent-color, #2563eb);
  color: var(--action-accent-fg);
  border: none;
  padding: 8px 16px;
  border-radius: 6px;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 5px;
  transition: background 0.3s ease;
  font-size: 0.9rem;
  flex-shrink: 0;
}

.btn-nav:hover:not(:disabled) {
  background: var(--accent-hover, #1d4ed8);
}

.btn-nav:disabled {
  background: var(--bg-tertiary, #eef2f7);
  color: var(--text-tertiary, #94a3b8);
  cursor: not-allowed;
  opacity: 0.6;
}

.page-info {
  color: var(--text-secondary, #475569);
  font-size: 0.9rem;
  font-weight: 500;
  display: flex;
  gap: 12px;
  white-space: nowrap;
}

.progress-slider {
  flex: 1;
  min-width: 80px;
  accent-color: var(--accent-color, #2563eb);
}
</style>
