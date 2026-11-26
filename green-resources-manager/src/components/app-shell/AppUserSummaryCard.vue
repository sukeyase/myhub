<template>
  <div class="grm-desktop-user-summary" :data-theme-pack="props.themeId">
    <button
      v-for="item in orderedFooterNavItems"
      :key="item.id"
      type="button"
      :data-view-id="item.id"
      :class="['grm-desktop-user-summary__item', { 'grm-desktop-user-summary__item--active': item.isActive }]"
      :aria-current="item.isActive ? 'page' : undefined"
      :aria-label="item.label"
      :title="item.label"
      @click="$emit('navigate', item.id)"
    >
      <span class="grm-desktop-user-summary__icon">
        <img
          v-if="item.id === 'users' && savedAvatarDataUrl"
          class="grm-desktop-user-summary__avatar"
          :src="savedAvatarDataUrl"
          width="24"
          height="24"
          alt=""
          aria-hidden="true"
          draggable="false"
          @error="handleAvatarImageError"
        >
        <AdaptiveThemeIcon
          v-else
          :name="item.icon"
          :theme-id="props.themeId"
          decorative
          size="20"
        />
      </span>
      <span class="grm-desktop-user-summary__text">{{ item.label }}</span>
    </button>
    <span class="grm-desktop-user-summary__sr-only">版本 v{{ props.version }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AdaptiveThemeIcon from '../theme-icons/SidebarThemeIcon.vue'
import saveManager from '../../utils/SaveManager.ts'
import type { SidebarFooterItem } from './types'
import { onRendererEvent } from '../../services/rendererEventBus'

/** 只渲染真实 footer 导航与版本，不伪造容量、等级、用户名或主题统计。 */
const props = defineProps<{
  footerNavItems: readonly SidebarFooterItem[]
  version: string
  themeId: string
}>()

const orderedFooterNavItems = computed(() => {
  const settings: SidebarFooterItem[] = []
  const users: SidebarFooterItem[] = []
  const otherItems: SidebarFooterItem[] = []

  for (const item of props.footerNavItems) {
    if (item.id === 'settings') settings.push(item)
    else if (item.id === 'users') users.push(item)
    else otherItems.push(item)
  }

  return [...settings, ...otherItems, ...users]
})

const savedAvatarDataUrl = ref('')
const hasUsersEntry = computed(() => props.footerNavItems.some((item) => item.id === 'users'))
let isConsumerActive = true
let reloadGeneration = 0
let unsubscribeUserProfileSaved: (() => void) | null = null

async function reloadSavedAvatar(): Promise<void> {
  if (!isConsumerActive || !hasUsersEntry.value) return
  const generation = ++reloadGeneration

  try {
    const profile = await saveManager.loadUserProfile({ rejectOnReadFailure: true })
    if (!isConsumerActive || generation !== reloadGeneration) return
    savedAvatarDataUrl.value = typeof profile?.avatarDataUrl === 'string'
      ? profile.avatarDataUrl
      : ''
  } catch {
    // Retain the last successful value; SaveManager records the read failure.
  }
}

function handleUserProfileSaved(): void {
  void reloadSavedAvatar()
}

function handleAvatarImageError(event: Event): void {
  const failedSource = (event.currentTarget as HTMLImageElement | null)?.getAttribute('src')
  if (!failedSource || failedSource !== savedAvatarDataUrl.value) return
  savedAvatarDataUrl.value = ''
}

watch(hasUsersEntry, (hasUsers) => {
  if (hasUsers) void reloadSavedAvatar()
})

onMounted(() => {
  unsubscribeUserProfileSaved = onRendererEvent('grm:user-profile-saved', handleUserProfileSaved)
  if (hasUsersEntry.value) void reloadSavedAvatar()
})

onBeforeUnmount(() => {
  isConsumerActive = false
  reloadGeneration += 1
  unsubscribeUserProfileSaved?.()
  unsubscribeUserProfileSaved = null
})

defineEmits<{
  navigate: [viewId: string]
}>()
</script>

<style scoped>
.grm-desktop-user-summary {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  width: 56px;
  min-width: 0;
  box-sizing: border-box;
  padding: 6px 8px 10px;
  border-top: 1px solid var(--border-color, #d7dee8);
  background: var(--bg-card, #ffffff);
}

.grm-desktop-user-summary__item {
  display: grid;
  flex: 0 0 40px;
  place-items: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--text-primary, #1f2937);
  font: inherit;
  text-align: start;
  cursor: pointer;
  transition: background-color 0.16s ease, border-color 0.16s ease;
}

.grm-desktop-user-summary__item:hover,
.grm-desktop-user-summary__item:focus-visible,
.grm-desktop-user-summary__item--active {
  border-color: var(--border-color, #d7dee8);
  background: var(--bg-hover, var(--bg-input-hover, #eef3f8));
}

.grm-desktop-user-summary__item:focus-visible {
  outline: 2px solid var(--color-primary, #7dd3fc);
  outline-offset: 2px;
}

.grm-desktop-user-summary__icon {
  display: inline-grid;
  place-items: center;
  width: 24px;
  height: 24px;
}

.grm-desktop-user-summary__avatar {
  display: block;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  object-fit: cover;
}

.grm-desktop-user-summary__text {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  clip-path: inset(50%);
}

.grm-desktop-user-summary__sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  clip-path: inset(50%);
}

@media (prefers-reduced-motion: reduce) {
  .grm-desktop-user-summary__item {
    transition: none;
  }
}
</style>
