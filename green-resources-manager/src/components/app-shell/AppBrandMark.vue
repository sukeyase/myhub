<template>
  <div class="grm-desktop-brand">
    <button
      type="button"
      class="grm-desktop-brand__mark-button"
      :aria-label="appTitle"
      :title="appTitle"
      @click="$emit('logo-click')"
    >
      <img
        :src="logoIcon"
        alt=""
        class="grm-desktop-brand__logo"
        @error="$emit('logo-error')"
      >
    </button>
  </div>
</template>

<script setup lang="ts">
/**
 * 品牌展示层只消费 App.vue 解析后的图标、标题、副标题和版本，并上抛点击/失败事件。
 * 主题资源解析与回退决策不在此组件复制。
 */
defineProps<{
  logoIcon: string
  appTitle: string
  appSubtitle: string
  version: string
}>()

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
</style>
