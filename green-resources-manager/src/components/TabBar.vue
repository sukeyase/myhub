<template>
  <div class="grm-desktop-tabs">
    <div v-if="$slots.leading" class="grm-desktop-tabs__leading">
      <slot name="leading" />
    </div>
    <div class="grm-desktop-tabs__list" role="tablist" aria-label="工作区标签页">
      <div
        v-for="(tab, index) in tabs"
        :key="tab.id"
        class="grm-desktop-tabs__tab"
        :class="{ 'grm-desktop-tabs__tab--active': tab.id === activeTabId }"
        role="tab"
        :aria-selected="tab.id === activeTabId"
        :tabindex="tab.id === activeTabId ? 0 : -1"
        @click="$emit('activate', tab.id)"
        @keydown="onTabKeydown($event, index)"
      >
        <span class="grm-desktop-tabs__title">{{ tab.title }}</span>
        <span v-if="tab.isHome" class="grm-desktop-tabs__home-indicator" aria-hidden="true" />
        <button
          v-else
          class="grm-desktop-tabs__close"
          type="button"
          :aria-label="`关闭${tab.title}`"
          @click.stop="$emit('close', tab.id)"
          @keydown.enter.stop="stopTabActivation"
          @keydown.space.stop="stopTabActivation"
        >
          <AppIcon name="close" decorative size="14" />
        </button>
      </div>
    </div>
    <button
      class="grm-desktop-tabs__new"
      type="button"
      aria-label="新建标签页"
      title="新建标签页"
      @click="$emit('create-new')"
    >
      <AppIcon name="plus" decorative size="16" />
    </button>
  </div>
</template>

<script lang="ts">
import AppIcon from './common/AppIcon.vue'

interface TabItem {
  id: string
  title: string
  isHome?: boolean
}

export default {
  name: 'TabBar',
  components: { AppIcon },
  props: {
    tabs: { type: Array as () => TabItem[], default: () => [] },
    activeTabId: { type: String, default: 'home-tab' },
    revision: { type: Number, default: 0 },
  },
  emits: ['create-new', 'activate', 'close'],
  methods: {
    onTabKeydown(event: KeyboardEvent, index: number): void {
      const key = event.key
      const lastIndex = this.tabs.length - 1
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' '].includes(key)) return
      if (key === 'Enter' || key === ' ') {
        event.preventDefault()
        this.$emit('activate', this.tabs[index].id)
        return
      }
      if (lastIndex < 0) return
      event.preventDefault()
      const nextIndex = key === 'Home'
        ? 0
        : key === 'End'
          ? lastIndex
          : key === 'ArrowLeft'
            ? (index + lastIndex) % (lastIndex + 1)
            : (index + 1) % (lastIndex + 1)
      const nextTab = this.tabs[nextIndex]
      if (nextTab) {
        this.$emit('activate', nextTab.id)
        const currentTab = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
        const tabList = currentTab?.closest('[role="tablist"]')
        const tabElements = tabList ? Array.from(tabList.querySelectorAll<HTMLElement>('[role="tab"]')) : []
        tabElements[nextIndex]?.focus()
      }
    },
    stopTabActivation(): void {
      // The native button activation emits close through click; this keeps Enter/Space
      // from bubbling to the parent tab and activating it a second time.
    },
  },
}
</script>

<style scoped>
.grm-desktop-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  min-width: 0;
  padding: 0 8px;
  overflow: hidden;
  border-bottom: 1px solid var(--border-color, #d7dee8);
  background: var(--bg-page, #fff);
  color: var(--text-primary, #1f2937);
}

.grm-desktop-tabs__leading {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  min-width: 0;
}

.grm-desktop-tabs__list {
  display: flex;
  align-items: stretch;
  gap: 4px;
  flex: 1;
  min-width: 0;
  min-height: 32px;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: thin;
}

.grm-desktop-tabs__tab,
.grm-desktop-tabs__new {
  font: inherit;
  color: inherit;
  cursor: pointer;
}

.grm-desktop-tabs__close {
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;
  cursor: pointer;
}

.grm-desktop-tabs__tab {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 120px;
  max-width: 240px;
  min-height: 32px;
  align-self: end;
  padding: 4px 10px 4px 13px;
  border: 1px solid transparent;
  border-bottom: 0;
  border-radius: 9px 9px 0 0;
  background: color-mix(in srgb, var(--bg-secondary, #f3f6fa) 88%, transparent);
  white-space: nowrap;
  transition: background-color 0.16s ease, border-color 0.16s ease;
}

.grm-desktop-tabs__tab:hover,
.grm-desktop-tabs__tab:focus-visible,
.grm-desktop-tabs__new:hover,
.grm-desktop-tabs__new:focus-visible {
  background: var(--bg-hover, #e8eef5);
}

.grm-desktop-tabs__tab--active {
  border-color: var(--border-color, #d7dee8);
  background: var(--bg-page, #fff);
  box-shadow: 0 -2px 8px rgba(15, 23, 42, 0.08);
}

.grm-desktop-tabs__tab:focus-visible,
.grm-desktop-tabs__new:focus-visible,
.grm-desktop-tabs__close:focus-visible {
  outline: 2px solid var(--color-primary, #0ea5e9);
  outline-offset: 1px;
}

.grm-desktop-tabs__title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--text-secondary);
  font-size: var(--font-size-compact);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-base);
}

.grm-desktop-tabs__tab--active .grm-desktop-tabs__title {
  color: var(--text-primary);
  font-weight: var(--font-weight-semibold);
}

.grm-desktop-tabs__home-indicator {
  width: 6px;
  height: 6px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--color-primary, #0ea5e9);
}

.grm-desktop-tabs__close {
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 22px;
  flex: 0 0 auto;
  margin-left: auto;
  border-radius: 6px;
  color: var(--text-secondary, #64748b);
}

.grm-desktop-tabs__close:hover {
  background: color-mix(in srgb, var(--color-primary, #0ea5e9) 14%, transparent);
  color: var(--text-primary, #1f2937);
}

.grm-desktop-tabs__new {
  display: inline-grid;
  place-items: center;
  width: 28px;
  height: 28px;
  flex: 0 0 auto;
  padding: 0;
  border: 1px solid var(--border-color, #d7dee8);
  border-radius: 8px;
  background: var(--bg-secondary, #f3f6fa);
}

@media (prefers-reduced-motion: reduce) {
  .grm-desktop-tabs__tab,
  .grm-desktop-tabs__new {
    transition: none;
  }
}
</style>
