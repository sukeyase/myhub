<template>
  <div class="text-encoding-picker">
    <div v-if="currentEncoding" class="picker-row">
      <span class="picker-label">{{ t('reading.currentEncoding') }}</span>
      <span class="picker-value">{{ encodingName(currentEncoding) }}</span>
      <span v-if="detected && detected !== currentEncoding" class="picker-detected">
        （{{ t('reading.autoDetectEncoding') }}：{{ encodingName(detected) }}）
      </span>
    </div>

    <div v-if="confidence" class="picker-row picker-confidence">
      <span class="picker-label">{{ t('reading.confidence') }}</span>
      <span class="picker-value">{{ confidence }}</span>
    </div>

    <div class="picker-row picker-select-row">
      <span class="picker-label">{{ t('reading.encodingCandidates') }}</span>
      <select
        class="picker-select"
        :value="currentEncoding || ''"
        :disabled="disabled || loading"
        @change="handleSelect"
      >
        <option value="" disabled>{{ t('reading.autoDetectEncoding') }}</option>
        <option v-for="enc in manualEncodings" :key="enc" :value="enc">
          {{ encodingName(enc) }}
        </option>
      </select>
    </div>

    <!-- 候选预览（服务端检测结果，预览截断不暴露路径） -->
    <div v-if="candidates.length > 0" class="picker-candidates">
      <div v-for="(c, idx) in candidates" :key="idx" class="picker-candidate">
        <div class="picker-candidate-head">
          <span class="picker-candidate-name">{{ encodingName(c.encoding) }}</span>
          <span class="picker-candidate-score">{{ c.score }}</span>
        </div>
        <div v-if="c.preview" class="picker-candidate-preview">
          <span class="preview-label">{{ t('reading.preview') }}</span>
          <span class="preview-text">{{ c.preview }}</span>
        </div>
      </div>
    </div>

    <!-- 结构化错误展示：仅显示 i18n 文案，不暴露内部路径/SQL/堆栈 -->
    <div v-if="error && errorText(error.code)" class="picker-error">
      {{ errorText(error.code) }}
    </div>
  </div>
</template>

<script lang="ts">
import { useI18n } from 'vue-i18n'

/** 手动覆盖编码白名单（与 SUPPORTED_READING_ENCODINGS 同源，不含 auto） */
const MANUAL_ENCODINGS = ['utf-8', 'utf-16le', 'utf-16be', 'gb18030', 'big5', 'shift_jis']

export interface EncodingCandidateProp {
  encoding: string
  score: number
  preview?: string
}

export default {
  name: 'TextEncodingPicker',
  props: {
    currentEncoding: { type: String, default: null },
    detected: { type: String, default: null },
    confidence: { type: String, default: null },
    candidates: { type: Array as () => EncodingCandidateProp[], default: () => [] },
    loading: { type: Boolean, default: false },
    disabled: { type: Boolean, default: false },
    error: { type: Object as () => { code: string; message?: string } | null, default: null },
  },
  emits: ['change'],
  setup(props: any, { emit }: any) {
    const { t } = useI18n()
    return { t, emit }
  },
  computed: {
    manualEncodings(): string[] {
      return MANUAL_ENCODINGS
    },
  },
  methods: {
    encodingName(enc: string): string {
      if (!enc) return ''
      const key = `reading.encodingNames.${enc}`
      const translated = this.t(key)
      // 找不到翻译时回退到编码名本身（不暴露内部键）
      return translated && translated !== key ? translated : enc
    },
    errorText(code: string): string {
      if (!code) return ''
      const key = `reading.errorCodes.${code}`
      const translated = this.t(key)
      return translated && translated !== key ? translated : ''
    },
    handleSelect(event: Event) {
      const value = (event.target as HTMLSelectElement).value
      if (!value) return
      this.emit('change', value)
    },
  },
}
</script>

<style scoped>
.text-encoding-picker {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 0.85rem;
  color: var(--text-secondary, #475569);
}

.picker-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.picker-label {
  font-weight: 600;
  color: var(--text-primary, #0f172a);
  min-width: 72px;
}

.picker-value {
  font-variant-numeric: tabular-nums;
}

.picker-detected {
  color: var(--text-tertiary, #94a3b8);
}

.picker-select {
  padding: 4px 8px;
  border: 1px solid var(--border-color, #e2e8f0);
  border-radius: 6px;
  background: var(--bg-primary, #fff);
  color: var(--text-primary, #0f172a);
  font-size: 0.85rem;
  min-width: 160px;
}

.picker-select:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.picker-candidates {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 160px;
  overflow-y: auto;
}

.picker-candidate {
  border: 1px solid var(--border-color, #e2e8f0);
  border-radius: 6px;
  padding: 6px 8px;
  background: var(--bg-secondary, #f8fafc);
}

.picker-candidate-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.picker-candidate-name {
  font-weight: 600;
  color: var(--text-primary, #0f172a);
}

.picker-candidate-score {
  color: var(--text-tertiary, #94a3b8);
  font-variant-numeric: tabular-nums;
}

.picker-candidate-preview {
  display: flex;
  gap: 6px;
  margin-top: 2px;
  overflow: hidden;
}

.preview-label {
  flex-shrink: 0;
  color: var(--text-tertiary, #94a3b8);
}

.preview-text {
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 48px;
  overflow: hidden;
}

.picker-error {
  padding: 8px 10px;
  border-radius: 6px;
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #b91c1c;
  font-size: 0.8rem;
}
</style>
