<template>
  <article class="resource-package-card" :class="{ 'resource-package-card--expanded': expanded }">
    <div class="resource-package-card__row">
      <div
        class="resource-package-card__toggle"
        role="button"
        tabindex="0"
        :aria-expanded="expanded ? 'true' : 'false'"
        :aria-label="ariaLabel || title"
        @click="toggle"
        @keydown.enter.prevent="toggle"
        @keydown.space.prevent="toggle"
      >
        <span v-if="$slots.cover" class="resource-package-card__cover" aria-hidden="true">
          <slot name="cover" />
        </span>
        <span class="resource-package-card__summary">
          <slot name="summary">
            <span v-if="title" class="resource-package-card__title">{{ title }}</span>
          </slot>
        </span>
        <AppIcon
          name="chevron-right"
          decorative
          size="20"
          class="resource-package-card__chevron"
        />
      </div>

      <div v-if="$slots.actions" class="resource-package-card__actions">
        <slot name="actions" />
      </div>
    </div>

    <div v-if="expanded" class="resource-package-card__details">
      <slot name="details" />
    </div>
  </article>
</template>

<script setup lang="ts">
import AppIcon from '../common/AppIcon.vue'

const props = withDefaults(defineProps<{
  title?: string
  ariaLabel?: string
  expanded?: boolean
}>(), {
  title: '',
  ariaLabel: '',
  expanded: false,
})

const emit = defineEmits<{
  toggle: [expanded: boolean]
}>()

function toggle() {
  emit('toggle', !props.expanded)
}
</script>

<style src="../../styles/components/library-shell.scss" lang="scss"></style>
