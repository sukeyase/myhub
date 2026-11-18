<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, shallowRef, useId, watch } from 'vue'
import AppButton from './AppButton.vue'
import AppIcon from './AppIcon.vue'

defineOptions({ name: 'FunAlert' })

type AlertType = 'info' | 'success' | 'warning' | 'error'
type Notice = {
  title: string
  message: string
  type: AlertType
  source: 'props' | 'service'
  acknowledge?: () => void
}

const props = withDefaults(defineProps<{
  visible?: boolean
  title?: string
  message?: string
  type?: AlertType
}>(), {
  title: '提示',
  message: '',
  type: 'info',
})

const emit = defineEmits<{ confirm: []; close: [] }>()

const icons = { info: 'messages', success: 'check-circle', warning: 'warning', error: 'x-circle' } as const
const active = shallowRef<Notice | null>(null)
const queued: Notice[] = []
const overlay = ref<HTMLElement | null>(null)
const button = ref<InstanceType<typeof AppButton> | null>(null)
const dialogId = useId()
let opener: HTMLElement | null = null
let revision = 0
let disposed = false

function focusAction() {
  const action = button.value?.$el
  if (action instanceof HTMLButtonElement) action.focus()
}

function display(notice: Notice) {
  const ticket = ++revision
  active.value = notice
  document.addEventListener('keydown', onKeydown, true)
  void nextTick(() => {
    if (revision === ticket) focusAction()
  })
}

function enqueue(notice: Notice) {
  if (disposed) {
    notice.acknowledge?.()
    return
  }
  if (active.value) {
    queued.push(notice)
    return
  }

  const focused = document.activeElement
  if (!overlay.value?.contains(focused)) opener = focused instanceof HTMLElement ? focused : null
  display(notice)
}

function advance() {
  const next = queued.shift()
  if (next) {
    display(next)
    return
  }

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
}

function dismiss() {
  const current = active.value
  if (!current) return
  advance()
  emit('confirm')
  emit('close')
  current.acknowledge?.()
}

function onKeydown(event: KeyboardEvent) {
  const owner = document.activeElement?.closest('.fun-confirm-overlay, .fun-alert-overlay')
  if (!overlay.value || event.defaultPrevented || (owner && owner !== overlay.value)) return

  if (event.key === 'Escape') {
    event.preventDefault()
    if (!event.repeat) dismiss()
  } else if (event.key === 'Tab') {
    event.preventDefault()
    focusAction()
  }
}

watch(() => props.visible, visible => {
  if (visible) {
    enqueue({ title: props.title, message: props.message, type: props.type, source: 'props' })
    return
  }

  const pending = queued.findIndex(notice => notice.source === 'props')
  if (pending >= 0) queued.splice(pending, 1)
  if (active.value?.source === 'props') advance()
}, { immediate: true })

function showAlert(title: string, message: string, type: AlertType, acknowledge?: Notice['acknowledge']) {
  enqueue({ title, message, type, acknowledge, source: 'service' })
}

onBeforeUnmount(() => {
  disposed = true
  revision++
  opener = null
  document.removeEventListener('keydown', onKeydown, true)
  const current = active.value
  active.value = null
  current?.acknowledge?.()
  for (const notice of queued.splice(0)) notice.acknowledge?.()
})

defineExpose({ showAlert })
</script>

<template>
  <div v-if="active" ref="overlay" class="fun-alert-overlay" @mousedown.self="dismiss">
    <section
      class="fun-alert-content"
      role="alertdialog"
      aria-modal="true"
      :aria-labelledby="dialogId + '-title'"
      :aria-describedby="dialogId + '-message'"
      @mousedown.stop
    >
      <header class="fun-alert__header">
        <div class="fun-alert__icon"><AppIcon :name="icons[active.type]" decorative size="20" /></div>
        <h3 :id="dialogId + '-title'" class="fun-alert__title">{{ active.title }}</h3>
      </header>
      <div class="fun-alert__body">
        <p :id="dialogId + '-message'" class="fun-alert__message">{{ active.message }}</p>
      </div>
      <footer class="fun-alert__footer">
        <AppButton ref="button" type="primary" @click="dismiss">确定</AppButton>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.fun-alert-overlay {
  position: fixed;
  inset: 0;
  z-index: 10000;
  display: grid;
  place-items: center;
  padding: var(--spacing-md);
  background: var(--bg-overlay);
}

.fun-alert-content {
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

.fun-alert__header,
.fun-alert__body,
.fun-alert__footer {
  padding: var(--spacing-lg);
}

.fun-alert__header,
.fun-alert__footer {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
}

.fun-alert__header {
  border-bottom: 1px solid var(--surface-border-color, var(--border-color));
}

.fun-alert__icon {
  display: grid;
  flex: 0 0 2.5rem;
  aspect-ratio: 1;
  place-items: center;
  border-radius: 50%;
  background: var(--action-secondary-bg);
  color: var(--color-primary);
}

.fun-alert__title {
  min-width: 0;
  margin: 0;
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-semibold);
  overflow-wrap: anywhere;
}

.fun-alert__body {
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
}

.fun-alert__message {
  margin: 0;
  font-size: var(--font-size-base);
  line-height: var(--control-line-height);
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.fun-alert__footer {
  justify-content: flex-end;
  border-top: 1px solid var(--surface-border-color, var(--border-color));
}
</style>
