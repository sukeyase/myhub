<script setup lang="ts">
withDefaults(defineProps<{ text?: string }>(), {
  text: '正在加载...',
})
</script>

<template>
  <div class="fun-loading">
    <span class="fun-loading__spinner" aria-hidden="true" />
    <p v-if="text" class="fun-loading__text">{{ text }}</p>
  </div>
</template>

<style scoped>
.fun-loading {
  display: grid;
  justify-items: center;
  gap: var(--spacing-lg);
  padding: calc(var(--spacing-xl) * 2) var(--spacing-xl);
  color: var(--text-secondary);
  text-align: center;
}

.fun-loading__spinner {
  inline-size: 2rem;
  aspect-ratio: 1;
  border: 0.1875rem solid var(--border-color);
  border-inline-end-color: var(--color-primary);
  border-radius: 50%;
  animation: app-loading-turn 1s linear infinite;
}

.fun-loading__text {
  margin: 0;
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
}

@keyframes app-loading-turn {
  to {
    transform: rotate(1turn);
  }
}

@media (prefers-reduced-motion: reduce) {
  .fun-loading__spinner {
    animation: none;
  }
}
</style>
