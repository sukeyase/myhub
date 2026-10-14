<template>
  <div class="grm-desktop-brand">
    <button
      type="button"
      class="grm-desktop-brand__mark-button"
      :aria-label="appTitle"
      :title="appTitle"
      @click="$emit('logo-click')"
    >
      <svg
        v-if="useCompactBuiltinMark"
        class="grm-desktop-brand__logo grm-desktop-brand__logo--compact"
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        width="24"
        height="24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.7"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M12 6.5C9.5 5 6.5 4.5 3.5 5.5v13c3-1 6-.5 8.5 1 2.5-1.5 5.5-2 8.5-1v-13c-3-1-6-.5-8.5 1Z" />
        <path d="M12 6.5v13M6.5 9h2.5M6.5 12h2.5M15 9h2.5M15 12h2.5" />
      </svg>
      <img
        v-else
        :src="logoIcon"
        alt=""
        class="grm-desktop-brand__logo"
        @error="$emit('logo-error')"
      >
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { APP_MARK_BY_PACK } from '../../utils/themeAssetIndex'

/**
 * 品牌展示层只消费 App.vue 解析后的图标、标题、副标题和版本，并上抛点击/失败事件。
 * 主题资源解析与回退决策不在此组件复制。
 */
const props = defineProps<{
  logoIcon: string
  appTitle: string
  appSubtitle: string
  version: string
}>()

// Only substitute the known bundled illustration at this small sidebar slot.
// Custom logo URLs and the existing click/error image flow remain unchanged.
const useCompactBuiltinMark = computed(() => {
  const path = props.logoIcon.split(/[?#]/, 1)[0]
  return Object.values(APP_MARK_BY_PACK).some((builtin) => path === builtin || path.endsWith(`/${builtin}`))
})

defineEmits<{
  'logo-click': []
  'logo-error': []
}>()
</script>

<style scoped>
.grm-desktop-brand {
  display: grid;
  flex: 0 0 auto;
  width: 56px;
  min-width: 56px;
  height: 56px;
  box-sizing: border-box;
  place-items: center;
  padding: 8px;
  border-bottom: 1px solid var(--border-color, #d7dee8);
  background: var(--bg-card, #ffffff);
}

.grm-desktop-brand__mark-button {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  cursor: pointer;
}

.grm-desktop-brand__mark-button:hover {
  background: var(--bg-hover, #eef3f8);
}

.grm-desktop-brand__mark-button:focus-visible {
  outline: 2px solid var(--color-primary, #7dd3fc);
  outline-offset: 3px;
}

.grm-desktop-brand__logo {
  display: block;
  width: 32px;
  height: 32px;
  object-fit: contain;
}
.grm-desktop-brand__logo--compact {
  width: 24px;
  height: 24px;
  color: var(--color-primary, #3976cf);
}
</style>
