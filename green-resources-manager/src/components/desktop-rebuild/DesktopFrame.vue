<template>
  <div
    class="grm-desktop-frame"
    :class="{
      'grm-desktop-frame--with-titlebar': hasSlot('titlebar'),
      'grm-desktop-frame--with-header': hasSlot('header'),
      'grm-desktop-frame--navigation-docked': shouldRenderPanel(props.navigationMode, 'navigation') && props.navigationMode === 'docked',
      'grm-desktop-frame--context-docked': shouldRenderPanel(props.contextMode, 'context') && props.contextMode === 'docked',
    }"
    role="region"
    :aria-label="props.ariaLabel"
  >
    <div v-if="hasSlot('titlebar')" class="grm-desktop-frame__titlebar">
      <slot name="titlebar" />
    </div>

    <div v-if="hasSlot('header')" class="grm-desktop-frame__header">
      <slot name="header" />
    </div>

    <div v-if="hasSlot('notifications')" class="grm-desktop-frame__notifications">
      <slot name="notifications" />
    </div>

    <div class="grm-desktop-frame__workspace">
      <div v-if="hasSlot('backdrop')" class="grm-desktop-frame__backdrop">
        <slot name="backdrop" />
      </div>

      <aside
        v-if="shouldRenderPanel(props.navigationMode, 'navigation')"
        class="grm-desktop-frame__navigation"
        :class="`grm-desktop-frame__navigation--${props.navigationMode}`"
        :data-display-mode="props.navigationMode"
      >
        <slot name="navigation" />
      </aside>

      <main class="grm-desktop-frame__main" tabindex="-1">
        <slot />
      </main>

      <aside
        v-if="shouldRenderPanel(props.contextMode, 'context')"
        class="grm-desktop-frame__context"
        :class="`grm-desktop-frame__context--${props.contextMode}`"
        :data-display-mode="props.contextMode"
      >
        <slot name="context" />
      </aside>

      <div v-if="hasSlot('overlays')" class="grm-desktop-frame__overlays">
        <div class="grm-desktop-frame__overlay-content">
          <slot name="overlays" />
        </div>
      </div>
    </div>

    <div v-if="hasSlot('decoration')" class="grm-desktop-frame__decoration" aria-hidden="true" inert>
      <slot name="decoration" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { useSlots } from 'vue'
import type { DesktopFramePanelMode, DesktopFrameProps } from './desktop-frame.types'

const props = withDefaults(defineProps<DesktopFrameProps>(), {
  navigationMode: 'hidden' as DesktopFramePanelMode,
  contextMode: 'hidden' as DesktopFramePanelMode,
  ariaLabel: '资源工作区',
})

const slots = useSlots()

type DesktopFrameSlotName = 'titlebar' | 'header' | 'notifications' | 'backdrop' | 'navigation' | 'context' | 'overlays' | 'decoration'

function hasSlot(name: DesktopFrameSlotName): boolean {
  return Boolean(slots[name])
}

function shouldRenderPanel(mode: DesktopFramePanelMode, slotName: 'navigation' | 'context'): boolean {
  return mode !== 'hidden' && hasSlot(slotName)
}
</script>

<style scoped>
.grm-desktop-frame {
  --grm-desktop-frame-navigation-track: 0px;
  --grm-desktop-frame-context-track: 0px;
  --grm-desktop-frame-navigation-width: clamp(220px, 18vw, 280px);
  --grm-desktop-frame-context-width: clamp(280px, 24vw, 360px);

  position: relative;
  display: grid;
  grid-template-rows: 0 0 0 minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr);
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  isolation: isolate;
  border-radius: var(--radius-md);
  background: var(--theme-frame-background, var(--bg-page));
  color: var(--text-primary);
  font-family: var(--font-family-base);
}

.grm-desktop-frame--with-titlebar {
  grid-template-rows: auto 0 0 minmax(0, 1fr);
}

.grm-desktop-frame--with-header {
  grid-template-rows: 0 auto 0 minmax(0, 1fr);
}

.grm-desktop-frame--with-titlebar.grm-desktop-frame--with-header {
  grid-template-rows: auto auto 0 minmax(0, 1fr);
}

.grm-desktop-frame--navigation-docked {
  --grm-desktop-frame-navigation-track: var(--grm-desktop-frame-navigation-width);
}

.grm-desktop-frame--context-docked {
  --grm-desktop-frame-context-track: var(--grm-desktop-frame-context-width);
}

.grm-desktop-frame__titlebar,
.grm-desktop-frame__header {
  position: relative;
  z-index: 1;
  min-width: 0;
  overflow-x: hidden;
  overflow-wrap: anywhere;
  background: var(--bg-card);
  color: var(--text-primary);
}

.grm-desktop-frame__titlebar {
  grid-row: 1;
}

.grm-desktop-frame__header {
  grid-row: 2;
  border-bottom: 1px solid var(--border-color);
}

.grm-desktop-frame__notifications {
  /* Share the workspace cell: transient messages must not resize the desktop. */
  grid-row: 4;
  grid-column: 1;
  align-self: start;
  position: relative;
  z-index: 4;
  display: flex;
  align-items: stretch;
  min-width: 0;
  min-height: 0;
  max-height: 96px;
  max-height: min(96px, 20vh);
  overflow: hidden;
  pointer-events: none;
  background: transparent;
}

.grm-desktop-frame__notifications > :deep(*) {
  width: 100%;
  min-width: 0;
  min-height: 0;
  pointer-events: none;
}

.grm-desktop-frame__workspace {
  position: relative;
  z-index: 1;
  display: grid;
  grid-row: 4;
  grid-column: 1;
  grid-template-columns:
    var(--grm-desktop-frame-navigation-track)
    minmax(0, 1fr)
    var(--grm-desktop-frame-context-track);
  grid-template-rows: minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--theme-frame-background, var(--bg-page));
}

.grm-desktop-frame__navigation,
.grm-desktop-frame__main,
.grm-desktop-frame__context {
  min-width: 0;
  min-height: 0;
  overflow: auto;
  overflow-x: hidden;
  overflow-y: auto;
  overflow-wrap: anywhere;
  background: var(--bg-card);
  color: var(--text-primary);
}

.grm-desktop-frame__navigation,
.grm-desktop-frame__context {
  position: relative;
  z-index: 2;
  border-color: var(--border-color);
}

.grm-desktop-frame__backdrop {
  position: absolute;
  inset: 0;
  z-index: 1;
  min-width: 0;
  min-height: 0;
}

.grm-desktop-frame__navigation--docked {
  grid-column: 1;
  border-inline-end: 1px solid var(--border-color);
}

.grm-desktop-frame__context--docked {
  grid-column: 3;
  border-inline-start: 1px solid var(--border-color);
}

.grm-desktop-frame__navigation--overlay,
.grm-desktop-frame__context--overlay {
  position: absolute;
  top: 0;
  bottom: 0;
  width: min(var(--grm-desktop-frame-navigation-width), 100%);
  max-width: 100%;
  box-shadow: var(--shadow-md);
}

.grm-desktop-frame__navigation--overlay {
  left: 0;
}

.grm-desktop-frame__context--overlay {
  right: 0;
  width: min(var(--grm-desktop-frame-context-width), 100%);
}

.grm-desktop-frame__main {
  position: relative;
  grid-column: 2;
  z-index: 0;
  outline-offset: -2px;
  background: var(--theme-frame-background, var(--bg-card));
}

.grm-desktop-frame__overlays {
  position: absolute;
  inset: 0;
  z-index: 3;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  pointer-events: none;
}

.grm-desktop-frame__overlay-content {
  position: relative;
  z-index: 0;
  min-width: 0;
  min-height: 0;
  pointer-events: none;
}

.grm-desktop-frame__overlay-content > :deep(*) {
  pointer-events: auto;
}

.grm-desktop-frame__decoration {
  position: absolute;
  inset: 0;
  z-index: 0;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  pointer-events: none;
}

@media (prefers-reduced-motion: reduce) {
  .grm-desktop-frame,
  .grm-desktop-frame * {
    scroll-behavior: auto;
  }
}
</style>
