<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import AppIcon from './AppIcon.vue'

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

defineProps<{ inline?: boolean }>()

const defaultDuration = 3000
const statusIcons = {
  success: 'check-circle',
  error: 'x-circle',
  warning: 'warning',
  info: 'messages',
} as const

const toasts = ref<Notification[]>([])
const timers = new Map<number, ReturnType<typeof setTimeout>>()
let nextId = 1
let disposed = false

function removeToast(id: number) {
  const timer = timers.get(id)
  if (timer !== undefined) {
    clearTimeout(timer)
    timers.delete(id)
  }
  const index = toasts.value.findIndex(toast => toast.id === id)
  if (index !== -1) toasts.value.splice(index, 1)
}

function showToast(options: NotificationOptions = {}): number {
  if (disposed) return 0
  const toast: Notification = {
    id: nextId,
    type: options.type || 'info',
    title: options.title || '通知',
    message: options.message || '',
    duration: options.duration || defaultDuration,
    timestamp: Date.now(),
    persistent: options.persistent ?? false,
  }

  if (toast.type === 'info' && !toast.persistent) {
    const existing = toasts.value.find(active =>
      active.type === toast.type && !active.persistent &&
      active.title === toast.title && active.message === toast.message,
    )
    if (existing) return existing.id
  }

  nextId += 1
  const { id } = toast
  toasts.value.push(toast)
  if (!toast.persistent) timers.set(id, setTimeout(() => removeToast(id), toast.duration))
  return id
}

function withType(type: NotificationType) {
  return (title: string, message: string, options: NotificationOptions = {}) =>
    showToast({ type, title, message, ...options })
}

onBeforeUnmount(() => {
  disposed = true
  for (const timer of timers.values()) clearTimeout(timer)
  timers.clear()
})

defineExpose({
  showToast,
  removeToast,
  success: withType('success'),
  error: withType('error'),
  warning: withType('warning'),
  info: withType('info'),
})
</script>

<template>
  <div
    class="fun-notification-container"
    :class="{
      'fun-notification-container--inline': inline,
      'fun-notification-container--inline-active': inline && toasts.length > 0,
    }"
  >
    <TransitionGroup
      name="toast"
      :css="!inline"
      tag="div"
      class="fun-notification-list"
      aria-live="polite"
      aria-relevant="additions text"
    >
      <div
        v-for="toast in toasts"
        :key="toast.id"
        class="fun-notification-toast"
        :class="`fun-notification-toast--${toast.type}`"
      >
        <AppIcon
          class="fun-notification-toast__icon"
          :name="statusIcons[toast.type] || statusIcons.info"
          decorative
          size="20"
        />
        <div class="fun-notification-toast__content">
          <div class="fun-notification-toast__title">{{ toast.title }}</div>
          <div v-if="toast.message" class="fun-notification-toast__message">{{ toast.message }}</div>
        </div>
        <button
          class="fun-notification-toast__close"
          type="button"
          :aria-label="'关闭通知：' + toast.title"
          @click.stop="removeToast(toast.id)"
        >
          <AppIcon name="close" decorative size="16" />
        </button>
        <span
          v-if="!toast.persistent"
          class="fun-notification-toast__progress"
          :style="{ animationDuration: toast.duration + 'ms' }"
          aria-hidden="true"
        />
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.fun-notification-container {
  position: fixed;
  inset-block-start: var(--spacing-lg);
  inset-inline-end: var(--spacing-lg);
  z-index: 10000;
  width: min(25rem, calc(100vw - 2 * var(--spacing-lg)));
  pointer-events: none;
}

.fun-notification-container--inline {
  --toast-rail-cap: min(6rem, 20vh);
  --toast-rail-padding: clamp(2px, 0.9vh, 8px);
  position: relative;
  inset: auto;
  z-index: auto;
  display: flex;
  justify-content: flex-end;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  height: 0;
  overflow: hidden;
}

.fun-notification-container--inline-active {
  height: auto;
  min-height: var(--toast-rail-cap);
  max-height: var(--toast-rail-cap);
  padding: var(--toast-rail-padding) var(--spacing-md);
}

.fun-notification-list {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}

.fun-notification-container--inline .fun-notification-list {
  width: min(25rem, 100%);
  min-width: 0;
  max-height: max(0px, calc(var(--toast-rail-cap) - 2 * var(--toast-rail-padding)));
  overflow-x: hidden;
  overflow-y: auto;
  pointer-events: auto;
}

.fun-notification-toast {
  --toast-status-color: var(--status-info);
  position: relative;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: start;
  gap: var(--spacing-sm);
  box-sizing: border-box;
  min-width: 0;
  padding: var(--spacing-md);
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-inline-start: 3px solid var(--toast-status-color);
  border-radius: var(--radius-lg);
  background: var(--surface-popover-background, var(--bg-popover));
  color: var(--text-primary);
  box-shadow: var(--shadow-md);
  backdrop-filter: var(--surface-sheet-filter, none);
  overflow: hidden;
  pointer-events: auto;
}

.fun-notification-container--inline .fun-notification-toast {
  flex: 0 0 auto;
  overflow: visible;
}

.fun-notification-toast--success { --toast-status-color: var(--status-success); }
.fun-notification-toast--error { --toast-status-color: var(--status-error); }
.fun-notification-toast--warning { --toast-status-color: var(--status-warning); }

.fun-notification-toast__icon {
  margin-block-start: 2px;
  color: var(--toast-status-color);
}

.fun-notification-toast__content {
  min-width: 0;
  overflow-wrap: anywhere;
}

.fun-notification-toast__title {
  font-size: var(--font-size-base);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-base);
}

.fun-notification-toast__message {
  margin-block-start: var(--spacing-2xs, 2px);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-base);
  white-space: pre-line;
}

.fun-notification-toast__close {
  display: grid;
  place-items: center;
  width: var(--control-min-block-size, 2.75rem);
  height: var(--control-min-block-size, 2.75rem);
  padding: 0;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.fun-notification-toast__close:hover {
  background: var(--action-secondary-hover);
  color: var(--text-primary);
}

.fun-notification-toast__close:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}

.fun-notification-toast__progress {
  position: absolute;
  inset-inline: var(--spacing-xs);
  inset-block-end: 0;
  height: 2px;
  border-radius: var(--radius-pill);
  background: var(--toast-status-color);
  transform-origin: left center;
  animation: toast-time-remaining linear forwards;
  pointer-events: none;
}

@keyframes toast-time-remaining {
  to { transform: scaleX(0); }
}

.toast-enter-active,
.toast-leave-active {
  transition: opacity var(--transition-base), transform var(--transition-base);
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateX(8px);
}

.toast-move {
  transition: transform var(--transition-base);
}

@media (prefers-reduced-motion: reduce) {
  .toast-enter-active,
  .toast-leave-active,
  .toast-move {
    transition: none;
  }

  .fun-notification-toast__progress {
    display: none;
  }
}
</style>
