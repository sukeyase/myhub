<script setup lang="ts">
const props = withDefaults(defineProps<{
  shadow?: boolean
  bordered?: boolean
  clickable?: boolean
}>(), { shadow: true, bordered: true })

const emit = defineEmits<{ click: [event: MouseEvent] }>()

function activate(event: MouseEvent) {
  if (props.clickable) emit('click', event)
}
</script>

<template>
  <div
    class="fun-card"
    :class="{
      'fun-card--no-shadow': !shadow,
      'fun-card--no-border': !bordered,
      'fun-card--clickable': clickable,
    }"
    @click="activate"
  >
    <slot />
  </div>
</template>

<style scoped lang="scss">
.fun-card {
  min-width: 0;
  background: var(--bg-card);
  padding: var(--spacing-xl);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  transition: box-shadow var(--transition-base), border-color var(--transition-base), transform var(--transition-base);
}

.fun-card--no-shadow {
  box-shadow: none;
}

.fun-card--no-border {
  border: 0;
}

.fun-card--clickable {
  cursor: pointer;
}

.fun-card--clickable:hover {
  transform: translateY(-2px);
  box-shadow: 0 4px 12px var(--shadow-medium);
  border-color: var(--accent-color);
}

.fun-card--clickable:active {
  transform: translateY(0);
}

.fun-card:not(.fun-card--clickable):hover {
  box-shadow: 0 2px 8px var(--shadow-small);
}

.fun-card.fun-card--no-shadow:hover,
.fun-card.fun-card--no-shadow:focus,
.fun-card.fun-card--no-shadow:focus-visible,
.fun-card.fun-card--no-shadow:active {
  box-shadow: none;
}

@media (prefers-reduced-motion: reduce) {
  .fun-card {
    transition: none;
  }

  .fun-card--clickable:hover {
    transform: none;
  }
}
</style>
