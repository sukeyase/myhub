<script setup lang="ts">
import AppButton from './AppButton.vue'
import AppIcon from './AppIcon.vue'
import { resolveIconKey } from '../../utils/iconRegistry'

withDefaults(defineProps<{
  icon?: string
  title?: string
  description?: string
  showButton?: boolean
  buttonText?: string
}>(), {
  buttonText: '添加第一个项目',
})

const emit = defineEmits<{ action: [] }>()
</script>

<template>
  <div class="fun-empty-state">
    <div class="fun-empty-state__icon">
      <slot name="icon">
        <AppIcon v-if="icon" :name="resolveIconKey(icon)" decorative size="48" />
      </slot>
    </div>

    <h3 v-if="title || $slots.title" class="fun-empty-state__title">
      <slot name="title">{{ title }}</slot>
    </h3>
    <p v-if="description || $slots.description" class="fun-empty-state__description">
      <slot name="description">{{ description }}</slot>
    </p>

    <AppButton v-if="showButton" type="primary" class="fun-empty-state__button" @click="emit('action')">
      {{ buttonText }}
    </AppButton>
    <div v-if="$slots.default" class="fun-empty-state__extra">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.fun-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: var(--spacing-xxl) var(--spacing-lg);
  color: var(--text-secondary);
  text-align: center;
}

.fun-empty-state__icon {
  margin-block-end: var(--spacing-xl);
  opacity: 0.6;
  line-height: 1;
}

.fun-empty-state__icon:empty {
  display: none;
}

.fun-empty-state__title,
.fun-empty-state__description {
  max-inline-size: 100%;
  overflow-wrap: anywhere;
}

.fun-empty-state__title {
  margin: 0;
  color: var(--text-primary);
  font-size: var(--font-size-xl);
}

.fun-empty-state__description {
  margin: var(--spacing-sm) 0 0;
}

.fun-empty-state__button {
  margin-block-start: var(--spacing-lg);
}

.fun-empty-state__extra {
  margin-block-start: var(--spacing-md);
}
</style>
