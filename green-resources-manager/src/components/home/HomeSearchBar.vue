<template>
  <div class="home-search-bar">
    <div class="home-search-bar__box">
      <span class="home-search-bar__icon" aria-hidden="true">
        <AppIcon name="search" decorative size="18" />
      </span>
      <input
        ref="inputEl"
        type="text"
        class="home-search-bar__input"
        :value="keyword"
        :maxlength="maxLength"
        :placeholder="$t('home.searchPlaceholder')"
        :aria-label="$t('home.searchInputLabel')"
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

const inputEl = ref<HTMLInputElement | null>(null)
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
/* 搜索入口：中央内容轴 + 毛玻璃层级 + 交互状态（D 首页文字规格 §23.2）。
   只做搜索入口，不提前实现类型胶囊或其他区域。全部使用语义令牌，无硬编码颜色。 */
.home-search-bar {
  width: 100%;
  max-width: 52rem;
  margin-bottom: var(--spacing-lg);
}

.home-search-bar__box {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  background: var(--workspace-glass-soft, var(--bg-card));
  border: 1px solid var(--border-color);
  border-radius: var(--radius-full, 999px);
  padding: var(--spacing-xs) var(--spacing-sm);
  min-height: 48px;
  box-shadow: var(--shadow-sm);
  transition: border-color var(--duration-base) var(--ease-out), box-shadow var(--duration-base) var(--ease-out);
}

/* 键盘焦点：清晰柔和的双层蓝白焦点环（聚焦输入或按钮时都反馈到外框） */
.home-search-bar__box:focus-within {
  border-color: var(--color-primary);
  box-shadow: var(--shadow-md), 0 0 0 2px var(--color-primary-soft);
}

.home-search-bar__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-tertiary);
  flex-shrink: 0;
  padding-left: var(--spacing-xs);
}

.home-search-bar__input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--text-primary);
  font-size: var(--font-size-md);
  padding: var(--spacing-xs) var(--spacing-sm);
}

.home-search-bar__input::placeholder {
  color: var(--text-tertiary);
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
