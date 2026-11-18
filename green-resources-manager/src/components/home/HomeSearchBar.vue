<template>
  <form class="home-search-bar" role="search" @submit.prevent="submit">
    <label class="home-search-bar__label" :for="inputId">
      <span class="home-scene-readable-text">{{ $t('home.searchInputLabel') }}</span>
    </label>
    <div class="home-search-bar__box">
      <AppSearchField
        ref="inputEl"
        class="home-search-bar__field"
        :model-value="keyword"
        :input-id="inputId"
        type="text"
        input-class="home-search-bar__input"
        :max-length="maxLength"
        :placeholder="$t('home.searchPlaceholder')"
        :aria-label="$t('home.searchInputLabel')"
        :clear-label="$t('search.clearSearch')"
        :show-clear="false"
        @input="onInput"
        @keydown.enter="submitFromKeyboard"
        @compositionstart="composing = true"
        @compositionend="composing = false"
      />
      <button type="submit" class="home-search-bar__submit">
        <span class="home-search-bar__submit-text">{{ $t('home.searchSubmit') }}</span>
        <kbd class="home-search-bar__key" aria-hidden="true">Enter</kbd>
      </button>
    </div>
    <p v-if="hint" class="home-search-bar__hint" role="status">{{ hint }}</p>
  </form>
</template>

<script setup lang="ts">
import { ref, useId } from 'vue'
import AppSearchField from '../common/AppSearchField.vue'

// 纯展示组件：只负责输入框、提交按钮、键盘 Enter 提交、焦点与可访问性。
// 关键词清洗、规范路由构造与导航失败处理全部由 useHomeSearchNavigation 唯一实现；
// 本组件通过 props/emits 与 HomeView 交互，不执行 IPC、不导入全局搜索执行链、
// 不复制 SearchView 的查询/筛选/分页/结果状态。
defineProps<{
  maxLength: number
  hint?: string
}>()

const emit = defineEmits<{
  submit: [keyword: string]
}>()

const inputEl = ref<{ focus: () => void } | null>(null)
const inputId = useId()
const keyword = ref('')
const composing = ref(false)

function onInput(event: Event) {
  const target = event.target
  if (target instanceof HTMLInputElement) {
    keyword.value = target.value
  }
}

function submit() {
  if (composing.value) return
  emit('submit', keyword.value)
}

function submitFromKeyboard(event: KeyboardEvent) {
  // Enter first confirms the candidate when a CJK input method is active.
  if (event.isComposing || composing.value || event.keyCode === 229) return
  event.preventDefault()
  submit()
}

function focusInput() {
  inputEl.value?.focus()
}

defineExpose({ focusInput })
</script>

<style scoped>
/* AppSearchField owns the input skin; this wrapper only places it beside the submit action. */
.home-search-bar {
  min-width: 0;
}

.home-search-bar__label {
  display: block;
  margin-bottom: var(--spacing-sm);
  color: var(--text-primary);
  font-family: var(--font-family-display, inherit);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-tight);
}

.home-search-bar__box {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
}

.home-search-bar__field {
  flex: 1 1 0%;
  align-self: stretch;
  min-width: 0;
}

.home-search-bar__submit {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-sm);
  flex-shrink: 0;
  min-width: 44px;
  min-height: max(44px, var(--control-min-block-size));
  border: none;
  border-radius: var(--radius-md);
  padding: var(--spacing-xs) var(--spacing-md);
  background: var(--color-primary);
  color: var(--text-inverse);
  font: inherit;
  font-weight: var(--font-weight-semibold);
  cursor: pointer;
  transition: background var(--duration-base) var(--ease-out);
}

.home-search-bar__key {
  padding: 2px var(--spacing-xs);
  border: 1px solid color-mix(in srgb, currentColor 48%, transparent);
  border-radius: var(--radius-sm);
  font-family: inherit;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-tight);
}

@container home-content (max-width: 26rem) {
  .home-search-bar__key {
    display: none;
  }
}

.home-search-bar__submit:hover {
  background: var(--color-primary-hover);
}

.home-search-bar__submit:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.home-search-bar__hint {
  margin: var(--spacing-sm) 0 0;
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
}
</style>
