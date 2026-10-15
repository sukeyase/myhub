<template>
  <div class="fun-empty-state">
    <div class="fun-empty-state__icon">
      <slot name="icon"><AppIcon v-if="icon" :name="resolveIconKey(icon)" decorative size="48" /></slot>
    </div>
    <h3 class="fun-empty-state__title">
      <slot name="title">{{ title }}</slot>
    </h3>
    <p class="fun-empty-state__description">
      <slot name="description">{{ description }}</slot>
    </p>
    <fun-button
      v-if="showButton"
      class="fun-empty-state__button"
      @click="handleAction"
    >
      {{ buttonText }}
    </fun-button>
    <div v-if="$slots.default" class="fun-empty-state__extra">
      <slot></slot>
    </div>
  </div>
</template>

<script setup lang="ts">
import AppIcon from '../../../components/common/AppIcon.vue'
import { resolveIconKey } from '../../../utils/iconRegistry'

interface Props {
  /** 图标（规范图标键 / 遗留值，经 AppIcon 解析为 SVG，禁止直接输出 Emoji） */
  icon?: string
  /** 标题 */
  title?: string
  /** 描述 */
  description?: string
  /** 是否显示按钮 */
  showButton?: boolean
  /** 按钮文本 */
  buttonText?: string
}

const props = withDefaults(defineProps<Props>(), {
  icon: '',
  title: '',
  description: '',
  showButton: false,
  buttonText: '添加第一个项目'
})

const emit = defineEmits<{
  action: []
}>()

function handleAction() {
  emit('action')
}
</script>

<style scoped lang="scss">
.fun-empty-state {
  text-align: center;
  padding: var(--spacing-xxl) var(--spacing-lg);
  color: var(--text-secondary);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

.fun-empty-state__icon {
  font-size: 4rem;
  margin-bottom: var(--spacing-xl);
  opacity: 0.6;
  line-height: 1;
  display: block;
}

.fun-empty-state__title {
  color: var(--text-primary);
  font-size: var(--font-size-xl);
  margin: 0 0 var(--spacing-sm) 0;
  transition: color var(--transition-base);
  display: block;
  width: 100%;
}

.fun-empty-state__description {
  margin: 0 0 var(--spacing-lg) 0;
  transition: color var(--transition-base);
}

.fun-empty-state__button {
  background: var(--color-primary, #66c0f4);
  color: var(--action-primary-fg);
  font-weight: 600;
  
  &:hover:not(:disabled) {
    background: var(--color-primary-hover, #4da8d4);
  }

  &:active:not(:disabled) {
    background: var(--color-primary-active, #3a9cc4);
  }
}

.fun-empty-state__extra {
  margin-top: var(--spacing-md);
}
</style>
