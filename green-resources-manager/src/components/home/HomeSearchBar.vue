<template>
  <div class="home-search-bar">
    <div class="home-search-bar__box">
      <AppSearchField
        ref="inputEl"
        class="home-search-bar__field"
        :model-value="keyword"
        type="text"
        input-class="home-search-bar__input"
        :max-length="maxLength"
        :placeholder="$t('home.searchPlaceholder')"
        :aria-label="$t('home.searchInputLabel')"
        :clear-label="$t('search.clearSearch')"
        :show-clear="false"
        @input="onInput"
        @keydown.enter="submit"
      />
      <button type="button" class="home-search-bar__submit" @click="submit">
        <AppIcon name="search" decorative size="16" />
        <span class="home-search-bar__submit-text">{{ $t('home.searchSubmit') }}</span>
      </button>
    </div>
    <p v-if="hint" class="home-search-bar__hint" role="status">{{ hint }}</p>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import AppIcon from '../common/AppIcon.vue'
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
const keyword = ref('')

function onInput(event: Event) {
  const target = event.target
  if (target instanceof HTMLInputElement) {
    keyword.value = target.value
  }
}

function submit() {
  emit('submit', keyword.value)
}

function focusInput() {
  inputEl.value?.focus()
}

defineExpose({ focusInput })
</script>

<style scoped>
/* AppSearchField owns the input skin; this wrapper only places it beside the submit action. */
.home-search-bar {
  width: 100%;
  max-width: 52rem;
  margin-bottom: var(--spacing-lg);
}

.home-search-bar__box {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  min-width: 0;
}

.home-search-bar__field {
  flex: 1 1 0%;
  min-width: 0;
}

.home-search-bar__submit {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-xs);
  flex-shrink: 0;
  min-width: 44px;
  min-height: 44px;
  border: none;
  border-radius: var(--radius-md);
  padding: var(--spacing-xs) var(--spacing-md);
  background: var(--color-primary);
  color: var(--text-inverse);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  cursor: pointer;
  transition: background var(--duration-base) var(--ease-out);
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
