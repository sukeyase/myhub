<script lang="ts">
let nextWorkspaceShellId = 0
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import AppIcon from '../common/AppIcon.vue'

type ViewportMode = 'desktop' | 'tablet' | 'compact'

const props = withDefaults(
  defineProps<{
    leftOpen: boolean
    rightOpen: boolean
    leftLabel?: string
    rightLabel?: string
    idPrefix?: string
    hideLeftToggle?: boolean
    hideRightToggle?: boolean
  }>(),
  {
    leftLabel: 'Navigation panel',
    rightLabel: 'Details panel',
    hideLeftToggle: false,
    hideRightToggle: false,
  },
)

const emit = defineEmits<{
  'update:leftOpen': [open: boolean]
  'update:rightOpen': [open: boolean]
}>()

const viewportMode = ref<ViewportMode>('desktop')
const instanceId = ++nextWorkspaceShellId
const safeIdPrefix = computed(() => {
  const requested = props.idPrefix?.trim()
  return requested && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(requested)
    ? requested
    : `adaptive-workspace-${instanceId}`
})
const leftPanelId = computed(() => `${safeIdPrefix.value}-left-panel`)
const rightPanelId = computed(() => `${safeIdPrefix.value}-right-panel`)
let compactQuery: MediaQueryList | undefined
let tabletQuery: MediaQueryList | undefined

const leftOverlay = computed(() => viewportMode.value === 'compact')
const rightOverlay = computed(() => viewportMode.value !== 'desktop')
const overlayVisible = computed(
  () => (leftOverlay.value && props.leftOpen) || (rightOverlay.value && props.rightOpen),
)

function updateViewportMode() {
  viewportMode.value = compactQuery?.matches
    ? 'compact'
    : tabletQuery?.matches
      ? 'tablet'
      : 'desktop'
}

function toggleLeft() {
  emit('update:leftOpen', !props.leftOpen)
}

function toggleRight() {
  emit('update:rightOpen', !props.rightOpen)
}

function closeOverlays() {
  if (leftOverlay.value && props.leftOpen) emit('update:leftOpen', false)
  if (rightOverlay.value && props.rightOpen) emit('update:rightOpen', false)
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !overlayVisible.value) return
  event.preventDefault()
  closeOverlays()
}

onMounted(() => {
  if (typeof window.matchMedia === 'function') {
    compactQuery = window.matchMedia('(max-width: 800px)')
    tabletQuery = window.matchMedia('(max-width: 1100px)')
    updateViewportMode()
    compactQuery.addEventListener('change', updateViewportMode)
    tabletQuery.addEventListener('change', updateViewportMode)
  } else {
    viewportMode.value = window.innerWidth <= 800 ? 'compact' : window.innerWidth <= 1100 ? 'tablet' : 'desktop'
  }
  window.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  compactQuery?.removeEventListener('change', updateViewportMode)
  tabletQuery?.removeEventListener('change', updateViewportMode)
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <section
    class="adaptive-workspace-shell"
    :class="[
      `adaptive-workspace-shell--${viewportMode}`,
      { 'adaptive-workspace-shell--left-open': leftOpen, 'adaptive-workspace-shell--right-open': rightOpen },
    ]"
    :data-viewport-mode="viewportMode"
  >
    <header class="adaptive-workspace-shell__header">
      <button
        v-if="$slots.left && !hideLeftToggle"
        class="adaptive-workspace-shell__toggle adaptive-workspace-shell__toggle--left"
        type="button"
        :aria-expanded="leftOpen"
        :aria-controls="leftPanelId"
        :aria-label="`${leftOpen ? 'Collapse' : 'Show'} ${leftLabel}`"
        @click="toggleLeft"
      >
        <AppIcon :name="leftOpen ? 'chevron-left' : 'chevron-right'" decorative />
      </button>
      <div class="adaptive-workspace-shell__header-content">
        <slot name="header" :toggle-left="toggleLeft" :toggle-right="toggleRight" />
      </div>
      <button
        v-if="$slots.right && !hideRightToggle"
        class="adaptive-workspace-shell__toggle adaptive-workspace-shell__toggle--right"
        type="button"
        :aria-expanded="rightOpen"
        :aria-controls="rightPanelId"
        :aria-label="`${rightOpen ? 'Collapse' : 'Show'} ${rightLabel}`"
        @click="toggleRight"
      >
        <AppIcon :name="rightOpen ? 'chevron-right' : 'chevron-left'" decorative />
      </button>
    </header>

    <button
      v-if="overlayVisible"
      class="adaptive-workspace-shell__backdrop"
      type="button"
      aria-label="Close open panels"
      @click="closeOverlays"
    />

    <aside
      v-if="leftOpen"
      :id="leftPanelId"
      class="adaptive-workspace-shell__panel adaptive-workspace-shell__panel--left"
      :class="{ 'adaptive-workspace-shell__panel--overlay': leftOverlay }"
      :aria-label="leftLabel"
    >
      <slot name="left" />
    </aside>

    <main class="adaptive-workspace-shell__main">
      <slot name="main" />
    </main>

    <aside
      v-if="rightOpen"
      :id="rightPanelId"
      class="adaptive-workspace-shell__panel adaptive-workspace-shell__panel--right"
      :class="{ 'adaptive-workspace-shell__panel--overlay': rightOverlay }"
      :aria-label="rightLabel"
    >
      <slot name="right" />
    </aside>
  </section>
</template>

<style scoped lang="scss" src="../../styles/components/adaptive-workspace-shell.scss"></style>
