<template>
  <section class="resource-context-panel" :aria-label="ariaLabel || title || undefined">
    <header v-if="title || $slots.header || $slots.actions" class="resource-context-panel__header">
      <div class="resource-context-panel__heading">
        <slot name="header">
          <h2 v-if="title" class="resource-context-panel__title">{{ title }}</h2>
        </slot>
      </div>
      <div v-if="$slots.actions" class="resource-context-panel__actions">
        <slot name="actions" />
      </div>
    </header>
    <div class="resource-context-panel__content">
      <slot />
    </div>
    <footer v-if="$slots.footer" class="resource-context-panel__footer">
      <slot name="footer" />
    </footer>
  </section>
</template>

<script setup lang="ts">
withDefaults(defineProps<{
  title?: string
  ariaLabel?: string
}>(), {
  title: '',
  ariaLabel: '',
})
</script>

<style src="../../styles/components/library-shell.scss" lang="scss"></style>

<style scoped>
/* Keep the detail body inside the scrolling edge. The GRV shell owns the surrounding chrome. */
.generic-resource-workspace .grv-right-context-panel > .resource-context-panel__content:has(> .resource-library-context) {
  padding: 12px 8px;
}
</style>
