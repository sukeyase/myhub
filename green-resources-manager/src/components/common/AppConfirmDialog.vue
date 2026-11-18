<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, shallowRef, useId, watch } from 'vue'
import AppIcon from './AppIcon.vue'

defineOptions({ name: 'FunConfirmDialog' })

const props = withDefaults(defineProps<{
  visible?: boolean
  title?: string
  message?: string
  defaultCancel?: boolean
}>(), {
  title: '确认',
  message: '',
  defaultCancel: true,
})

const emit = defineEmits<{ confirm: []; cancel: []; close: [] }>()

type Confirmation = {
  title: string
  message: string
  defaultCancel: boolean
  source: 'props' | 'service'
  answer?: (accepted: boolean) => void
}

const active = shallowRef<Confirmation | null>(null)
const overlay = ref<HTMLElement | null>(null)
const acceptButton = ref<HTMLButtonElement | null>(null)
const cancelButton = ref<HTMLButtonElement | null>(null)
const dialogId = useId()

let opener: HTMLElement | null = null
let revision = 0
let disposed = false

function present(next: Confirmation) {
  if (disposed) {
    next.answer?.(false)
    return
  }

  const current = active.value
  const focused = document.activeElement
  if (!current && !overlay.value?.contains(focused)) {
    opener = focused instanceof HTMLElement ? focused : null
  }

  const ticket = ++revision
  active.value = next
  document.addEventListener('keydown', onKeydown, true)
  void nextTick(() => {
    if (revision !== ticket) return
    const button = next.defaultCancel ? cancelButton.value : acceptButton.value
    button?.focus()
  })
  current?.answer?.(false)
}

function close() {
  const previous = active.value
  if (!previous) return
  const target = opener
  const closingOverlay = overlay.value
  const ticket = ++revision

  active.value = null
  document.removeEventListener('keydown', onKeydown, true)
  void nextTick(() => {
    if (revision !== ticket) return
    opener = null
    const focused = document.activeElement
    if (target?.isConnected && (!focused || focused === document.body || closingOverlay?.contains(focused))) {
      target.focus()
    }
  })
  return previous
}

function complete(accepted: boolean) {
  const request = close()
  if (!request) return
  if (accepted) emit('confirm')
  else emit('cancel')
  emit('close')
  request.answer?.(accepted)
}

function onKeydown(event: KeyboardEvent) {
  const focused = document.activeElement
  const owner = focused?.closest('.fun-confirm-overlay, .fun-alert-overlay')
  if (!overlay.value || event.defaultPrevented || (owner && owner !== overlay.value)) return

  if (event.key === 'Escape') {
    event.preventDefault()
    complete(false)
  } else if (event.key === 'Tab') {
    const edge = event.shiftKey ? acceptButton.value : cancelButton.value
    if (!overlay.value.contains(focused) || focused === edge) {
      event.preventDefault()
      const next = event.shiftKey ? cancelButton.value : acceptButton.value
      next?.focus()
    }
  }
}

watch(() => props.visible, visible => {
  if (visible) {
    present({ title: props.title, message: props.message, defaultCancel: props.defaultCancel, source: 'props' })
  } else if (active.value?.source === 'props') {
    close()
  }
}, { immediate: true })

function showConfirm(title: string, message: string, answer?: Confirmation['answer'], defaultCancel = true) {
  present({ title, message, answer, defaultCancel, source: 'service' })
}

onBeforeUnmount(() => {
  disposed = true
  revision++
  opener = null
  document.removeEventListener('keydown', onKeydown, true)
  const request = active.value
  active.value = null
  request?.answer?.(false)
})

defineExpose({ showConfirm })
</script>

<template>
  <div v-if="active" ref="overlay" class="fun-confirm-overlay" @mousedown.self="complete(false)">
    <section
      class="fun-confirm-content"
      role="alertdialog"
      aria-modal="true"
      :aria-labelledby="dialogId + '-title'"
      :aria-describedby="dialogId + '-message'"
      @mousedown.stop
    >
      <header class="fun-confirm__header">
        <div class="fun-confirm__icon"><AppIcon name="help" decorative size="20" /></div>
        <h3 :id="dialogId + '-title'" class="fun-confirm__title">{{ active.title }}</h3>
      </header>
      <div class="fun-confirm__body">
        <p :id="dialogId + '-message'" class="fun-confirm__message">{{ active.message }}</p>
      </div>
      <footer class="fun-confirm__footer">
        <button ref="acceptButton" type="button" class="fun-confirm__button fun-confirm__button--confirm" @click="complete(true)">确定</button>
        <button ref="cancelButton" type="button" class="fun-confirm__button fun-confirm__button--cancel" @click="complete(false)">取消</button>
      </footer>
    </section>
  </div>
</template>

<style scoped lang="scss">
.fun-confirm-overlay {
  position: fixed;
  inset: 0;
  z-index: 10000;
  display: grid;
  place-items: center;
  padding: var(--spacing-md);
  background: var(--bg-overlay);
}

.fun-confirm-content {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  box-sizing: border-box;
  width: min(100%, 28.125rem);
  max-height: calc(100vh - 2 * var(--spacing-md));
  overflow: hidden;
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-xl);
  background: var(--surface-popover-background, var(--bg-popover));
  color: var(--text-primary);
  box-shadow: var(--shadow-lg);
  backdrop-filter: var(--surface-sheet-filter, none);
}

.fun-confirm__header,
.fun-confirm__body,
.fun-confirm__footer {
  padding: var(--spacing-lg);
}

.fun-confirm__header,
.fun-confirm__footer {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
}

.fun-confirm__header {
  border-bottom: 1px solid var(--surface-border-color, var(--border-color));
}

.fun-confirm__icon {
  display: grid;
  flex: 0 0 2.5rem;
  aspect-ratio: 1;
  place-items: center;
  border-radius: 50%;
  background: var(--action-secondary-bg);
  color: var(--color-primary);
}

.fun-confirm__title {
  min-width: 0;
  margin: 0;
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-semibold);
  overflow-wrap: anywhere;
}

.fun-confirm__body {
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
}

.fun-confirm__message {
  margin: 0;
  font-size: var(--font-size-base);
  line-height: var(--control-line-height);
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.fun-confirm__footer {
  flex-wrap: wrap;
  justify-content: flex-end;
  border-top: 1px solid var(--surface-border-color, var(--border-color));
}

.fun-confirm__button {
  min-width: 5rem;
  min-height: var(--control-min-block-size);
  padding: var(--control-padding-block) var(--control-padding-inline);
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  font-family: inherit;
  font-size: var(--control-font-size);
  font-weight: var(--control-action-font-weight);
  line-height: var(--control-line-height);
  cursor: pointer;
  transition: background-color var(--transition-base), border-color var(--transition-base);
}

.fun-confirm__button--confirm {
  background: var(--bg-tertiary);
  color: var(--text-primary);
  border-color: var(--border-color);

  &:hover:not(:disabled) {
    background: var(--bg-secondary);
    border-color: var(--color-primary);
  }

  &:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
    border-color: var(--color-primary);
    box-shadow: 0 0 0 3px var(--color-primary-soft);
  }
}

.fun-confirm__button--cancel {
  background: var(--color-primary);
  color: var(--action-primary-fg);

  &:hover:not(:disabled) {
    background: var(--color-primary-hover);
  }

  &:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
    background: var(--color-primary-hover);
    box-shadow: 0 0 0 3px var(--color-primary-soft);
  }

  &:active:not(:disabled) {
    background: var(--color-primary-active);
  }
}

@media (prefers-reduced-motion: reduce) {
  .fun-confirm__button { transition: none; }
}
</style>
