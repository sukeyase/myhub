<template>
  <button
    class="fun-button"
    :class="[
      `fun-button--${type}`,
      { 'fun-button--icon-only': icon && !$slots.default }
    ]"
    :disabled="disabled"
    :type="nativeType"
    @click="handleClick"
  >
    <span v-if="icon" class="fun-button__icon">
      <AppIcon :name="resolveIconKey(icon)" decorative />
    </span>
    <slot></slot>
  </button>
</template>

<script setup lang="ts">
import AppIcon from '../../../components/common/AppIcon.vue'
import { resolveIconKey } from '../../../utils/iconRegistry'

interface Props {
  /** 按钮类型 */
  type?: 'default' | 'primary' | 'secondary' | 'tertiary' | 'info' | 'success' | 'warning' | 'danger'
  /** 图标（规范图标键 / 遗留值，经 AppIcon 解析为 SVG，禁止直接输出 Emoji） */
  icon?: string
  /** 是否禁用 */
  disabled?: boolean
  /** 原生 button 类型 */
  nativeType?: 'button' | 'submit' | 'reset'
}

const props = withDefaults(defineProps<Props>(), {
  type: 'default',
  icon: '',
  disabled: false,
  nativeType: 'button'
})

const emit = defineEmits<{
  click: [event: MouseEvent]
}>()

const handleClick = (event: MouseEvent) => {
  if (!props.disabled) {
    emit('click', event)
  }
}
</script>

<style scoped lang="scss">
.fun-button {
  box-sizing: border-box;
  padding: var(--control-padding-block) var(--control-padding-inline);
  border-radius: var(--radius-md);
  font-family: inherit;
  font-size: var(--control-font-size);
  font-weight: var(--control-action-font-weight);
  line-height: var(--control-line-height);
  min-height: var(--control-min-block-size);
  cursor: pointer;
  transition:
    background-color var(--transition-base, 0.3s ease),
    color var(--transition-base, 0.3s ease),
    border-color var(--transition-base, 0.3s ease),
    opacity var(--transition-base, 0.3s ease);
  border: 1px solid transparent;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  white-space: nowrap;
  outline: none;
  
  &__icon {
    font-size: 1.2rem;
    line-height: 1;
  }
  
  // 默认样式
  background: var(--bg-tertiary, #f5f5f5);
  color: var(--text-primary, #333333);
  
  &:hover:not(:disabled) {
    background: var(--bg-secondary, #ffffff);
  }
  
  // Primary 类型（主要按钮）
  &--primary {
    background: var(--color-primary);
    color: var(--action-primary-fg);
    
    &:hover:not(:disabled) {
      background: var(--color-primary-hover);
    }

    &:active:not(:disabled) {
      background: var(--color-primary-active);
    }
  }
  
  // Secondary 类型（次要按钮）
  &--secondary {
    background: var(--action-secondary-bg);
    color: var(--action-secondary-fg);
    border-color: var(--action-secondary-border);
    
    &:hover:not(:disabled) {
      background: var(--action-secondary-hover);
      border-color: var(--color-primary);
    }
  }
  
  &--tertiary {
    background: transparent;
    color: var(--text-secondary);
    &:hover:not(:disabled) {
      background: var(--action-secondary-bg);
      color: var(--text-primary);
    }
  }

  // Info 类型（信息按钮）
  &--info {
    background: var(--info-color, #3b82f6);
    color: white;
    
    &:hover:not(:disabled) {
      background: var(--info-hover, #2563eb);
    }
  }
  
  // Success 类型（成功按钮）
  &--success {
    background: var(--success-color, #10b981);
    color: white;
    
    &:hover:not(:disabled) {
      background: var(--success-hover, #059669);
    }
  }
  
  // Warning 类型（警告按钮）
  &--warning {
    background: var(--warning-color, #f59e0b);
    color: white;
    
    &:hover:not(:disabled) {
      background: var(--warning-hover, #d97706);
    }
  }
  
  // Danger 类型（危险按钮）
  &--danger {
    background: var(--danger-color, #ef4444);
    color: white;
    
    &:hover:not(:disabled) {
      background: var(--danger-hover, #dc2626);
    }
  }
  
  // 仅图标按钮
  &--icon-only {
    padding: 10px;
    aspect-ratio: 1;
  }
  
  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  
  &:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .fun-button {
    transition: none;
  }
}
</style>
