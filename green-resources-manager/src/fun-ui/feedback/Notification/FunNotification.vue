<template>
  <div
    :class="[
      'fun-notification-container',
      { 'fun-notification-container--inline': props.inline, 'fun-notification-container--inline-active': props.inline && toasts.length > 0 },
    ]"
  >
    <!-- Toast 通知 -->
    <TransitionGroup
      name="toast"
      tag="div"
      class="fun-notification-list"
      aria-live="polite"
      aria-relevant="additions text"
    >
      <div
        v-for="toast in toasts"
        :key="toast.id"
        :class="['fun-notification-toast', `fun-notification-toast--${toast.type}`]"
      >
        <div class="fun-notification-toast__icon">
          <AppIcon v-if="toast.type === 'success'" name="check-circle" decorative size="20" />
          <AppIcon v-else-if="toast.type === 'error'" name="x-circle" decorative size="20" />
          <AppIcon v-else-if="toast.type === 'warning'" name="warning" decorative size="20" />
          <AppIcon v-else-if="toast.type === 'info'" name="messages" decorative size="20" />
          <AppIcon v-else name="messages" decorative size="20" />
        </div>
        <div class="fun-notification-toast__content">
          <div class="fun-notification-toast__title">{{ toast.title }}</div>
          <div class="fun-notification-toast__message" v-if="toast.message">{{ toast.message }}</div>
        </div>
        <button
          class="fun-notification-toast__close"
          type="button"
          :aria-label="`关闭通知：${toast.title}`"
          @click.stop="removeToast(toast.id)"
        >×</button>
        <div class="fun-notification-toast__progress" :style="{ animationDuration: `${toast.duration}ms` }"></div>
      </div>
    </TransitionGroup>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import AppIcon from '../../../components/common/AppIcon.vue'

const props = withDefaults(defineProps<{
  /** inline 仅供 DesktopFrame 通知轨道使用；默认消费者保持独立布局。 */
  inline?: boolean
}>(), {
  inline: false,
})

// 导出类型定义
export type NotificationType = 'success' | 'error' | 'warning' | 'info'

export interface NotificationOptions {
  type?: NotificationType
  title?: string
  message?: string
  duration?: number
  persistent?: boolean
}

export interface Notification {
  id: number
  type: NotificationType
  title: string
  message: string
  duration: number
  timestamp: number
  persistent: boolean
}

// 数据
const toasts = ref<Notification[]>([])
const nextId = ref(1)

// 显示 Toast 通知
const showToast = (options: NotificationOptions = {}): number => {
  const toast: Notification = {
    id: nextId.value++,
    type: options.type || 'info',
    title: options.title || '通知',
    message: options.message || '',
    duration: options.duration || 3000,
    timestamp: Date.now(),
    persistent: options.persistent || false
  }

  toasts.value.push(toast)

  // 自动移除（除非是持久化消息）
  if (!toast.persistent) {
    setTimeout(() => {
      removeToast(toast.id)
    }, toast.duration)
  }

  return toast.id
}

// 移除 Toast
const removeToast = (id: number): void => {
  const index = toasts.value.findIndex(t => t.id === id)
  if (index > -1) {
    toasts.value.splice(index, 1)
  }
}

// 便捷方法
const success = (title: string, message: string, options: Partial<NotificationOptions> = {}): number => {
  return showToast({ type: 'success', title, message, ...options })
}

const error = (title: string, message: string, options: Partial<NotificationOptions> = {}): number => {
  return showToast({ type: 'error', title, message, ...options })
}

const warning = (title: string, message: string, options: Partial<NotificationOptions> = {}): number => {
  return showToast({ type: 'warning', title, message, ...options })
}

const info = (title: string, message: string, options: Partial<NotificationOptions> = {}): number => {
  return showToast({ type: 'info', title, message, ...options })
}

// 暴露方法给外部调用
defineExpose({
  showToast,
  removeToast,
  success,
  error,
  warning,
  info
})
</script>

<style scoped lang="scss">
.fun-notification-container {
  position: fixed;
  top: 20px;
  right: 20px;
  z-index: 10000;
  pointer-events: none;
}

.fun-notification-container--inline {
  --fun-notification-rail-cap: min(96px, 20vh);
  --fun-notification-rail-padding-block: clamp(2px, 0.9vh, 8px);
  position: relative;
  inset: auto;
  z-index: auto;
  box-sizing: border-box;
  display: flex;
  justify-content: flex-end;
  width: 100%;
  min-width: 0;
  height: 0;
  max-height: 0;
  padding: 0;
  overflow: hidden;
}

.fun-notification-container--inline-active {
  max-height: var(--fun-notification-rail-cap);
  height: auto;
  padding: var(--fun-notification-rail-padding-block) 16px;
}

.fun-notification-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.fun-notification-container--inline .fun-notification-list {
  width: min(400px, 100%);
  min-width: 0;
  max-height: 80px;
  max-height: max(0px, calc(var(--fun-notification-rail-cap) - var(--fun-notification-rail-padding-block) - var(--fun-notification-rail-padding-block)));
  overflow-x: hidden;
  overflow-y: auto;
  gap: 8px;
  pointer-events: auto;
}

.fun-notification-toast {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 16px;
  background: var(--bg-secondary, #ffffff);
  border-radius: 12px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.2);
  border: 1px solid var(--border-color, #e0e0e0);
  min-width: 320px;
  max-width: 400px;
  position: relative;
  overflow: hidden;
  pointer-events: auto;
  transition: all var(--transition-base, 0.3s ease);

  &:hover {
    transform: translateX(-5px);
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.25);
  }

  &--success {
    border-left: 4px solid #10b981;
  }

  &--error {
    border-left: 4px solid #ef4444;
  }

  &--warning {
    border-left: 4px solid #f59e0b;
  }

  &--info {
    border-left: 4px solid #3b82f6;
  }
}

.fun-notification-container--inline .fun-notification-toast {
  width: 100%;
  min-width: min(280px, 100%);
  max-width: 400px;
  min-height: 64px;
  padding: 12px;
  flex: 0 0 auto;
  overflow: visible;
}

.fun-notification-toast__icon {
  font-size: 20px;
  flex-shrink: 0;
  margin-top: 2px;
}

.fun-notification-toast__content {
  flex: 1;
  min-width: 0;
}

.fun-notification-toast__title {
  font-weight: 600;
  font-size: 14px;
  color: var(--text-primary, #333333);
  margin-bottom: 4px;
  line-height: 1.4;
}

.fun-notification-toast__message {
  font-size: 13px;
  color: var(--text-secondary, #666666);
  line-height: 1.4;
  word-break: break-word;
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.fun-notification-toast__close {
  background: none;
  border: none;
  font-size: 18px;
  color: var(--text-tertiary, #999999);
  cursor: pointer;
  padding: 0;
  width: 44px;
  min-width: 44px;
  height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  transition: all var(--transition-base, 0.2s ease);
  flex-shrink: 0;

  &:hover {
    background: var(--bg-tertiary, #f5f5f5);
    color: var(--text-primary, #333333);
  }

  &:focus-visible {
    outline: 2px solid var(--accent-color, #66c0f4);
    outline-offset: 2px;
  }
}

.fun-notification-toast__progress {
  position: absolute;
  bottom: 0;
  left: 0;
  height: 3px;
  background: var(--accent-color, #66c0f4);
  animation: fun-notification-progress linear;
}

@keyframes fun-notification-progress {
  from { width: 100%; }
  to { width: 0%; }
}

/* Toast 动画 */
.toast-enter-active,
.toast-leave-active {
  transition: all var(--transition-base, 0.3s ease);
}

.toast-enter-from {
  opacity: 0;
  transform: translateX(100%);
}

.toast-leave-to {
  opacity: 0;
  transform: translateX(100%);
}

.toast-move {
  transition: transform var(--transition-base, 0.3s ease);
}

/* 响应式 */
@media (max-width: 768px) {
  .fun-notification-container:not(.fun-notification-container--inline) {
    top: 10px;
    right: 10px;
    left: 10px;
  }
  
  .fun-notification-container:not(.fun-notification-container--inline) .fun-notification-toast {
    min-width: auto;
    max-width: none;
  }

  .fun-notification-container--inline {
    top: auto;
    right: auto;
    left: auto;
  }
}
</style>
