<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from '../common/AppIcon.vue'
import { useLogicalIconVariant } from '../../composables/useLogicalIconVariant'
import { isIconRenderingEnabled, isCategoryIcon, resolveIconSize, PLACEHOLDER_ICON_KEY, resolveIconKey } from '../../utils/iconRegistry'
import { hasSidebarIcon, sidebarIconPaths } from './sidebarIconGeometry'

defineOptions({ name: 'SidebarThemeIcon', inheritAttrs: false })
const props = withDefaults(defineProps<{
  name?: string | number
  size?: number | string
  themeId?: string
  label?: string
  ariaLabel?: string
  decorative?: boolean
}>(), { name: '', size: 20, themeId: 'a', label: '', ariaLabel: '', decorative: false })
const selection = useLogicalIconVariant(() => props.themeId, () => props.size)
const key = computed(() => isIconRenderingEnabled() ? resolveIconKey(props.name) : PLACEHOLDER_ICON_KEY)
const paths = computed(() => hasSidebarIcon(key.value) ? sidebarIconPaths(key.value, selection.value.themePack) : null)
const label = computed(() => props.ariaLabel || props.label)
const hidden = computed(() => props.decorative || !label.value)
</script>

<template>
  <AppIcon
    v-if="isCategoryIcon(key)"
    class="sidebar-theme-icon"
    :class="`sidebar-theme-icon--${selection.themePack}`"
    :name="key"
    :data-theme-pack="selection.themePack"
    :size="resolveIconSize(size)"
    :label="label"
    :decorative="hidden"
  />
  <svg
    v-else-if="paths"
    class="sidebar-theme-icon"
    :class="`sidebar-theme-icon--${selection.themePack}`"
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    :width="selection.logicalSize"
    :height="selection.logicalSize"
    :data-icon-key="key"
    :data-theme-pack="selection.themePack"
    :data-logical-size="selection.logicalSize"
    fill="none"
    stroke="currentColor"
    :stroke-width="selection.themePack === 'b' ? 1.8 : 1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    :aria-hidden="hidden ? 'true' : undefined"
    :role="hidden ? undefined : 'img'"
    :aria-label="hidden ? undefined : label"
  >
    <path v-for="(path, index) in paths" :key="index" :d="path" />
  </svg>
  <AppIcon v-else :name="name" :size="selection.logicalSize" :label="label" :decorative="decorative" />
</template>

<style scoped>
.sidebar-theme-icon {
  display: block;
  flex: 0 0 auto;
  color: inherit;
  overflow: visible;
  pointer-events: none;
}
/* The active semantic icon follows the same accent as the navigation marker. */
:global(button[aria-current="page"] .sidebar-theme-icon) {
  color: var(--color-primary, currentColor);
}
</style>
