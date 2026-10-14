<template>
  <li :id="optionId" class="option-item" role="option" :aria-selected="isSelected"
    :class="{ 'is-selected': isSelected, 'is-active': active }"
    @mousedown.prevent @click="handleSelect">
    <slot>{{ label }}</slot>
  </li>
</template>

<script setup>
import { inject, computed } from 'vue'
const props = defineProps({ value: [String, Number, Object], label: String, optionId: String, active: Boolean })
const selectContext = inject('selectContext')
const isSelected = computed(() => selectContext?.modelValue.value === props.value)
const handleSelect = () => selectContext?.changeValue(props.value, props.label)
</script>

<style scoped>
.option-item { min-height: 40px; box-sizing: border-box; display: flex; align-items: center; padding: 8px 12px; border-radius: var(--radius-sm, 4px); cursor: pointer; list-style: none; overflow-wrap: anywhere; color: var(--text-primary); }
.option-item:hover, .option-item.is-active { background: var(--color-primary-soft); outline: 1px solid var(--color-primary); outline-offset: -1px; }
.option-item.is-selected { color: var(--color-primary); font-weight: 600; background: var(--color-primary-soft); }
</style>
