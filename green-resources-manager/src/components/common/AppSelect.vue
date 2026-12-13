<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, onUpdated, ref, useAttrs, useId, watch } from 'vue'
import AppIcon from './AppIcon.vue'

type Choice = { value: string | number; label: string; triggerLabel?: string; disabled?: boolean }

defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<{
  modelValue: string | number
  options?: Choice[]
  placeholder?: string
  disabled?: boolean
  selectStyle?: Record<string, string | number>
  error?: boolean
  size?: 'sm' | 'md' | 'lg'
}>(), { options: () => [], size: 'md' })

const emit = defineEmits<{
  'update:modelValue': [value: string]
  change: [value: string, event: Event]
  focus: [event: FocusEvent]
  blur: [event: FocusEvent]
}>()

const attrs = useAttrs()
const field = ref<HTMLSelectElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const popup = ref<HTMLElement | null>(null)
const open = ref(false)
const activeIndex = ref(-1)
const id = useId()
const listId = `${id}-listbox`
const selectedIndex = computed(() => props.options.findIndex(option => String(option.value) === String(props.modelValue)))
const selectedOption = computed(() => props.options[selectedIndex.value])
const enabledIndices = computed(() => props.options.flatMap((option, index) => option.disabled ? [] : [index]))
const nativeDialog = ref<HTMLDialogElement | null>(null)
const placement = ref({ left: '0px', top: '0px', width: '0px', maxHeight: '0px' })
let form: HTMLFormElement | null = null
let observer: ResizeObserver | undefined
let owningDialog: Element | null = null
let frame = 0
const pendingResets = new Set<number>()
const initialValue = String(props.modelValue)

function optionId(index: number) {
  return `${listId}-${index}`
}

function triggerAttrs() {
  const forwarded = Object.fromEntries(Object.entries(attrs).filter(([key]) =>
    /^(aria-|on[A-Z])/.test(key) || ['class', 'style', 'title', 'tabindex', 'tabIndex'].includes(key),
  ))
  forwarded['aria-required'] = attrs['aria-required'] ?? (attrs.required != null && attrs.required !== false ? true : undefined)
  forwarded['aria-invalid'] = props.error || attrs['aria-invalid']
  if (selectedOption.value?.triggerLabel && !attrs['aria-labelledby']) {
    forwarded['aria-label'] ??= selectedOption.value.label
  }
  return forwarded
}

function nativeAttrs() {
  return Object.fromEntries(Object.entries(attrs).filter(([key]) =>
    !/^(aria-|on[A-Z])/.test(key) && !['id', 'class', 'style', 'title', 'tabindex', 'tabIndex'].includes(key),
  ))
}

function syncSelection() {
  const select = field.value
  const value = String(props.modelValue ?? '')
  if (select && select.value !== value) select.value = value
}

function syncAssociation() {
  const select = field.value
  if (form === select?.form) return
  form?.removeEventListener('reset', onReset)
  form = select?.form ?? null
  form?.addEventListener('reset', onReset)
}

function onReset(event: Event) {
  // A trusted reset event can run microtasks before the browser resets the field.
  const timer = window.setTimeout(() => {
    pendingResets.delete(timer)
    const select = field.value
    if (!select || select.form !== event.target || event.defaultPrevented) return
    closePopup()
    if (select.value !== String(props.modelValue)) {
      select.dispatchEvent(new Event('change', { bubbles: true }))
    }
  }, 0)
  pendingResets.add(timer)
}

function changeSelection(event: Event) {
  const value = (event.currentTarget as HTMLSelectElement).value
  emit('update:modelValue', value)
  emit('change', value, event)
  void nextTick(syncSelection)
}

function choose(index: number) {
  const option = props.options[index]
  if (!option || option.disabled || !field.value || field.value.matches(':disabled')) return
  closePopup()
  trigger.value?.focus({ preventScroll: true })
  const value = String(option.value)
  if (field.value.value !== value) {
    field.value.value = value
    field.value.dispatchEvent(new Event('change', { bubbles: true }))
  }
}

function placePopup() {
  const anchor = trigger.value
  const menu = popup.value
  if (!anchor || !menu) return
  const rect = anchor.getBoundingClientRect()
  const viewportWidth = document.documentElement.clientWidth || window.innerWidth
  const viewportHeight = document.documentElement.clientHeight || window.innerHeight
  const margin = 8
  const gap = 4
  if (rect.width > 0 && rect.height > 0 && !document.elementFromPoint(
    Math.min(viewportWidth - 1, Math.max(0, (rect.left + rect.right) / 2)),
    Math.min(viewportHeight - 1, Math.max(0, (rect.top + rect.bottom) / 2)),
  )?.closest('.fun-select')?.isSameNode(anchor)) {
    closePopup()
    return
  }
  const dialog = nativeDialog.value
  const bounds = dialog?.getBoundingClientRect()
  // A native modal leaves body portals inert. Use the dialog padding box as the containing block.
  const originX = bounds && dialog ? bounds.left + dialog.clientLeft : 0
  const originY = bounds && dialog ? bounds.top + dialog.clientTop : 0
  const leftEdge = Math.max(0, originX) + margin
  const topEdge = Math.max(0, originY) + margin
  const rightEdge = Math.min(viewportWidth, dialog ? originX + dialog.clientWidth : viewportWidth) - margin
  const bottomEdge = Math.min(viewportHeight, dialog ? originY + dialog.clientHeight : viewportHeight) - margin
  const width = Math.min(Math.max(rect.width, 156), Math.max(0, rightEdge - leftEdge))
  // Measure wrapping at the actual menu width before choosing a side.
  menu.style.width = `${width}px`
  const left = Math.max(leftEdge, Math.min(rect.left, rightEdge - width))
  const below = Math.max(0, bottomEdge - rect.bottom - gap)
  const above = Math.max(0, rect.top - gap - topEdge)
  const preferredHeight = Math.min(menu.scrollHeight + 2, 288)
  const flip = below < preferredHeight && above > below
  const maxHeight = Math.min(288, flip ? above : below)
  const top = flip ? rect.top - gap - Math.min(preferredHeight, maxHeight) : rect.bottom + gap
  placement.value = {
    left: `${left - originX}px`,
    top: `${top - originY}px`,
    width: `${width}px`,
    maxHeight: `${maxHeight}px`,
  }
}

function schedulePlacement() {
  if (frame) return
  frame = window.requestAnimationFrame(() => {
    frame = 0
    placePopup()
  })
}

function highlight(index: number) {
  activeIndex.value = index
  void nextTick(() => {
    const menu = popup.value
    const option = menu?.children[index] as HTMLElement | undefined
    if (!menu || !option || activeIndex.value !== index) return
    const row = option.getBoundingClientRect()
    const bounds = menu.getBoundingClientRect()
    if (row.top < bounds.top) menu.scrollTop -= bounds.top - row.top
    else if (row.bottom > bounds.bottom) menu.scrollTop += row.bottom - bounds.bottom
  })
}

function ownedIds(dialog: Element) {
  return dialog.getAttribute('aria-owns')?.trim().split(/\s+/).filter(Boolean) ?? []
}

function associatePopupWithDialog(anchor: HTMLElement) {
  const dialog = anchor.closest('[role="dialog"][aria-modal="true"]')
  if (!dialog) return
  const ids = ownedIds(dialog)
  if (ids.includes(listId)) return
  dialog.setAttribute('aria-owns', [...ids, listId].join(' '))
  owningDialog = dialog
}

function releasePopupFromDialog() {
  if (!owningDialog) return
  const remaining = ownedIds(owningDialog).filter(id => id !== listId)
  if (remaining.length) owningDialog.setAttribute('aria-owns', remaining.join(' '))
  else owningDialog.removeAttribute('aria-owns')
  owningDialog = null
}

function interceptDialogCancel(event: Event) {
  event.preventDefault()
  event.stopImmediatePropagation()
  closePopup()
}

function showPopup(index: number) {
  if (!props.options.length || field.value?.matches(':disabled')) return
  nativeDialog.value = trigger.value?.closest<HTMLDialogElement>('dialog[open]') ?? null
  nativeDialog.value?.addEventListener('cancel', interceptDialogCancel, true)
  open.value = true
  activeIndex.value = index
  window.addEventListener('keydown', captureEscape, true)
  window.addEventListener('resize', schedulePlacement)
  window.addEventListener('scroll', schedulePlacement, true)
  document.addEventListener('pointerdown', outsidePointer, true)
  void nextTick(() => {
    if (!open.value || !popup.value || !trigger.value) return
    placePopup()
    if (!open.value) return
    if (!nativeDialog.value) associatePopupWithDialog(trigger.value)
    highlight(activeIndex.value)
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(schedulePlacement)
      observer.observe(trigger.value)
      observer.observe(popup.value)
      if (nativeDialog.value) observer.observe(nativeDialog.value)
    }
  })
}

function closePopup() {
  if (!open.value) return
  open.value = false
  releasePopupFromDialog()
  nativeDialog.value?.removeEventListener('cancel', interceptDialogCancel, true)
  nativeDialog.value = null
  window.removeEventListener('keydown', captureEscape, true)
  window.removeEventListener('resize', schedulePlacement)
  window.removeEventListener('scroll', schedulePlacement, true)
  document.removeEventListener('pointerdown', outsidePointer, true)
  observer?.disconnect()
  observer = undefined
  if (frame) window.cancelAnimationFrame(frame)
  frame = 0
}

function outsidePointer(event: PointerEvent) {
  const path = event.composedPath()
  if (trigger.value && path.includes(trigger.value)) return
  if (popup.value && path.includes(popup.value)) return
  closePopup()
}

function captureEscape(event: KeyboardEvent) {
  if (event.target === trigger.value && event.key === 'Escape') onKeydown(event)
}

function startIndex(fallback: number) {
  return enabledIndices.value.includes(selectedIndex.value) ? selectedIndex.value : fallback
}

function togglePopup() {
  trigger.value?.focus({ preventScroll: true })
  if (open.value) closePopup()
  else showPopup(startIndex(enabledIndices.value[0] ?? -1))
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Tab') {
    closePopup()
    return
  }
  if (event.key === 'Escape' && !open.value) return
  const indices = enabledIndices.value
  const first = indices[0] ?? -1
  const last = indices[indices.length - 1] ?? -1
  const current = indices.indexOf(activeIndex.value)
  switch (event.key) {
    case 'ArrowDown':
      if (open.value) highlight(indices[Math.min(current + 1, indices.length - 1)] ?? -1)
      else showPopup(startIndex(first))
      break
    case 'ArrowUp':
      if (open.value) highlight(current === -1 ? last : indices[Math.max(0, current - 1)])
      else showPopup(startIndex(last))
      break
    case 'Home':
      if (open.value) highlight(first)
      else showPopup(first)
      break
    case 'End':
      if (open.value) highlight(last)
      else showPopup(last)
      break
    case 'Enter':
    case ' ':
      if (open.value) choose(activeIndex.value)
      else togglePopup()
      break
    case 'Escape':
      closePopup()
      break
    default:
      return
  }
  event.preventDefault()
  event.stopPropagation()
}

function syncNativeControl() {
  const options = Array.from(field.value?.options ?? [])
  const initialOption = options.find(option => option.value === initialValue)
  for (const option of options) {
    option.toggleAttribute('selected', option === initialOption)
  }
  syncSelection()
  syncAssociation()
}

onMounted(syncNativeControl)
onUpdated(syncNativeControl)
watch([enabledIndices, () => props.disabled], () => {
  if (props.disabled || !props.options.length) closePopup()
  else if (open.value && !enabledIndices.value.includes(activeIndex.value)) {
    highlight(startIndex(enabledIndices.value[0] ?? -1))
  }
})
onBeforeUnmount(() => {
  closePopup()
  for (const timer of pendingResets) window.clearTimeout(timer)
  pendingResets.clear()
  form?.removeEventListener('reset', onReset)
})

defineExpose({
  focus: () => trigger.value?.focus(),
  blur: () => trigger.value?.blur(),
  getSelectElement: () => field.value,
})
</script>

<template>
  <button
    v-bind="triggerAttrs()"
    :id="String(attrs.id ?? id)"
    ref="trigger"
    class="fun-select"
    :class="[`fun-select--${size}`, { 'fun-select--error': error, 'fun-select--disabled': disabled }]"
    :style="selectStyle"
    type="button"
    role="combobox"
    :disabled="disabled"
    :aria-expanded="open"
    :aria-controls="open ? listId : undefined"
    :aria-activedescendant="open && activeIndex >= 0 ? optionId(activeIndex) : undefined"
    @click="togglePopup"
    @keydown="onKeydown"
    @focus="syncAssociation(); emit('focus', $event)"
    @blur="closePopup(); emit('blur', $event)"
  >
    <span class="fun-select__value">{{ selectedOption?.triggerLabel ?? selectedOption?.label ?? placeholder }}</span>
    <AppIcon class="fun-select__chevron" name="chevron-down" decorative size="16" />
  </button>
  <select
    v-bind="nativeAttrs()"
    ref="field"
    class="fun-select__native"
    :class="[attrs.class, { 'fun-select--disabled': disabled, 'fun-select--error': error }]"
    tabindex="-1"
    aria-hidden="true"
    :disabled="disabled"
    :value="modelValue"
    @click.prevent
    @focus="trigger?.focus({ preventScroll: true })"
    @invalid="trigger?.focus({ preventScroll: true })"
    @change="changeSelection"
  >
    <option v-if="placeholder" value="" disabled>{{ placeholder }}</option>
    <option v-for="option in options" :key="option.value" :value="option.value" :disabled="option.disabled">
      {{ option.label }}
    </option>
  </select>
  <Teleport :to="nativeDialog ?? 'body'">
    <div
      v-if="open"
      :id="listId"
      ref="popup"
      class="fun-select__popup"
      :class="{ 'fun-select__popup--in-dialog': nativeDialog }"
      role="listbox"
      :aria-labelledby="String(attrs.id ?? id)"
      :style="placement"
    >
      <div
        v-for="(option, index) in options"
        :id="optionId(index)"
        :key="option.value"
        class="fun-select__option"
        :class="{ 'fun-select__option--highlighted': activeIndex === index }"
        role="option"
        :aria-selected="selectedIndex === index"
        :aria-disabled="option.disabled || undefined"
        @pointermove="!option.disabled && (activeIndex = index)"
        @mousedown.prevent
        @click="choose(index)"
      >
        <span>{{ option.label }}</span>
        <AppIcon v-if="selectedIndex === index" name="check" decorative size="14" />
      </div>
    </div>
  </Teleport>
</template>

<style scoped lang="scss">
.fun-select {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: var(--control-min-block-size, 36px);
  padding-block: 0;
  padding-inline: var(--control-padding-inline, 12px);
  border: 1px solid var(--btn-hairline, var(--border-color));
  border-radius: var(--radius-md, 9px);
  background-color: var(--bg-input);
  color: var(--text-primary);
  box-shadow: var(--btn-shadow-secondary);
  text-align: start;
  font-family: inherit;
  font-size: var(--control-font-size, var(--font-size-base, 0.875rem));
  font-weight: var(--font-weight-regular, 400);
  line-height: var(--control-line-height, var(--line-height-base, 1.5));
  cursor: pointer;
  transition-property: color, background-color, border-color;
  transition-duration: var(--duration-ui-press, 150ms);
  transition-timing-function: var(--ease-ui-press, ease-out);
}

.fun-select--sm {
  height: 32px;
  min-height: 32px;
  padding-inline: 10px;
  font-size: var(--font-size-compact, 13px);
  border-radius: 8px;
}
.fun-select--lg { min-height: 42px; }

.fun-select:hover:not(:disabled):not(.fun-select--error),
.fun-select[aria-expanded="true"] {
  border-color: var(--border-color-strong);
  background-color: var(--bg-input-hover);
}

.fun-select:focus-visible {
  border-color: var(--color-primary);
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.fun-select--disabled {
  background-color: var(--bg-input-hover);
  color: var(--text-secondary);
  cursor: not-allowed;
}

.fun-select--error {
  border-color: var(--status-error);
  background-color: color-mix(in srgb, var(--status-error) 10%, var(--bg-input));
}

.fun-select--error:focus-visible {
  border-color: var(--status-error);
  outline-color: var(--status-error);
}

.fun-select__value {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fun-select__chevron {
  flex: none;
  color: var(--text-secondary);
  transition: transform var(--duration-ui-press, 150ms) var(--ease-ui-press, ease-out);
}

.fun-select[aria-expanded="true"] .fun-select__chevron { transform: rotate(180deg); }

.fun-select__native {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  padding: 0;
  margin: -1px;
  border: 0;
  clip-path: inset(50%);
  overflow: hidden;
  pointer-events: none;
}

.fun-select__popup {
  position: fixed;
  z-index: 2200;
  box-sizing: border-box;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 4px;
  border: 1px solid var(--surface-border-color, var(--btn-hairline));
  border-radius: var(--radius-lg, 12px);
  background: var(--surface-popover-background, var(--bg-popover, var(--bg-card)));
  background-image: var(--surface-sheet-highlight, none);
  backdrop-filter: var(--surface-sheet-filter, none);
  box-shadow: var(--shadow-lg);
  color: var(--text-primary);
  font-size: var(--control-font-size, var(--font-size-base, 0.875rem));
}

.fun-select__popup--in-dialog { position: absolute; }

.fun-select__option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  box-sizing: border-box;
  min-height: 32px;
  padding: 5px 8px;
  border-radius: var(--radius-md, 8px);
  overflow-wrap: anywhere;
  cursor: pointer;
  transition: background-color var(--duration-ui-press, 150ms) var(--ease-ui-press, ease-out);
}

.fun-select__option[aria-selected="true"] {
  font-weight: var(--font-weight-semibold, 600);
  background-color: color-mix(in srgb, var(--color-primary) 8%, transparent);
}

.fun-select__option.fun-select__option--highlighted {
  background-color: color-mix(in srgb, var(--color-primary) 15%, transparent);
}

.fun-select__option[aria-disabled="true"] {
  color: var(--text-secondary);
  opacity: 0.6;
  cursor: not-allowed;
}

@media (pointer: coarse) {
  .fun-select, .fun-select__option { min-height: 44px; }
  .fun-select--sm { height: 44px; }
}

@media (prefers-reduced-motion: reduce) {
  .fun-select, .fun-select__chevron, .fun-select__option { transition-duration: 0s; }
}
</style>
