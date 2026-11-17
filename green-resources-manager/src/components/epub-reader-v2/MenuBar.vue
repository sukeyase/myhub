<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import AppButton from '../common/AppButton.vue'
import AppIcon from '../common/AppIcon.vue'
import i18n from '../../locales'

type Setting = 'fontSize' | 'backgroundColor'
type ReaderTheme = {
  name: string
  style: { body: { background: string } }
}

const props = withDefaults(defineProps<{
  ifTitleAndMenuShow?: boolean
  fontSizeList?: { fontSize: number }[]
  defaultFontSize?: number
  themeList?: ReaderTheme[]
  defaultTheme?: number
  fontColorList?: { name: string; color: string }[]
  defaultFontColor?: string
  bookAvailable?: boolean
}>(), {
  fontSizeList: () => [],
  themeList: () => [],
})

const emit = defineEmits<{
  getCurrentLocation: []
  setFontSize: [size: number]
  setTheme: [index: number]
  setFontColor: [color: string]
  jumpTo: [target: string | number]
}>()

const settings = ['backgroundColor', 'fontSize'] as const
const openSetting = ref<Setting | null>(null)
const toolbar = ref<HTMLElement | null>(null)
const panel = ref<HTMLElement | null>(null)
const panelId = useId()
const { t } = i18n.global
const title = computed(() => openSetting.value ? settingLabel(openSetting.value) : '')

function settingLabel(setting: Setting) {
  return t('settings.novels.' + setting)
}

function hideSetting() {
  const setting = openSetting.value
  if (!setting) return false
  const focusedInPanel = panel.value?.contains(document.activeElement)
  openSetting.value = null
  if (focusedInPanel) toolbar.value?.querySelector<HTMLButtonElement>('[data-setting="' + setting + '"]')?.focus()
  return true
}

async function toggleSetting(setting: Setting) {
  if (openSetting.value === setting) {
    hideSetting()
    return
  }

  openSetting.value = setting
  await nextTick()
  if (openSetting.value === setting) {
    const choice = panel.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
      ?? panel.value?.querySelector<HTMLButtonElement>('.epub-reader-settings__close')
    choice?.focus()
  }
}

function handleEscape(event: KeyboardEvent) {
  if (!openSetting.value) return
  event.preventDefault()
  event.stopPropagation()
  hideSetting()
}

watch(() => props.bookAvailable, () => emit('getCurrentLocation'))

function jumpTo(target: string | number) {
  emit('jumpTo', target)
}

function setFontColor(color: string) {
  emit('setFontColor', color)
}

defineExpose({ hideSetting, jumpTo, setFontColor })
</script>

<template>
  <div class="epub-reader-settings" @keydown.esc="handleEscape">
    <div ref="toolbar" class="epub-reader-settings__controls">
      <AppButton
        v-for="setting in settings"
        :key="setting"
        :type="openSetting === setting ? 'secondary' : 'tertiary'"
        class="epub-reader-settings__trigger"
        :data-setting="setting"
        :aria-label="settingLabel(setting)"
        :title="settingLabel(setting)"
        :aria-expanded="openSetting === setting"
        :aria-controls="openSetting === setting ? panelId : undefined"
        @click="toggleSetting(setting)"
      >
        <AppIcon v-if="setting === 'backgroundColor'" name="sun" decorative size="18" />
        <span v-else aria-hidden="true">Aa</span>
      </AppButton>
    </div>

    <section
      v-if="openSetting"
      :id="panelId"
      ref="panel"
      class="epub-reader-settings__panel"
      :aria-labelledby="panelId + '-title'"
    >
      <header class="epub-reader-settings__header">
        <h2 :id="panelId + '-title'">{{ title }}</h2>
        <AppButton
          type="tertiary"
          icon="close"
          class="epub-reader-settings__close"
          :aria-label="t('common.close')"
          :title="t('common.close')"
          @click="hideSetting"
        />
      </header>

      <div class="epub-reader-settings__choices">
        <template v-if="openSetting === 'fontSize'">
          <AppButton
            v-for="{ fontSize } in fontSizeList"
            :key="fontSize"
            type="secondary"
            class="epub-reader-settings__option"
            :aria-pressed="defaultFontSize === fontSize"
            @click="emit('setFontSize', fontSize)"
          >
            <span class="epub-reader-settings__preview" aria-hidden="true" :style="{ fontSize: fontSize + 'px' }">Aa</span>
            <span class="epub-reader-settings__name">{{ fontSize }} px</span>
            <AppIcon v-if="defaultFontSize === fontSize" name="check" decorative size="16" />
          </AppButton>
        </template>

        <template v-else>
          <AppButton
            v-for="(theme, index) in themeList"
            :key="theme.name"
            type="secondary"
            class="epub-reader-settings__option"
            :aria-pressed="defaultTheme === index"
            @click="emit('setTheme', index)"
          >
            <span
              class="epub-reader-settings__swatch"
              aria-hidden="true"
              :style="{ background: theme.style.body.background }"
            />
            <span class="epub-reader-settings__name">{{ theme.name }}</span>
            <AppIcon v-if="defaultTheme === index" name="check" decorative size="16" />
          </AppButton>
        </template>
      </div>
    </section>
  </div>
</template>

<style scoped>
.epub-reader-settings {
  position: relative;
  flex: none;
  border-inline-start: 1px solid var(--border-color);
  background: var(--bg-secondary);
}

.epub-reader-settings__controls {
  display: grid;
  gap: var(--spacing-xs);
  padding: var(--spacing-xs);
}

.epub-reader-settings__trigger {
  inline-size: var(--control-min-block-size, 2.75rem);
  padding: 0;
  aspect-ratio: 1;
}

.epub-reader-settings__panel {
  position: absolute;
  inset-block: 0;
  inset-inline-end: 100%;
  z-index: 11;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  inline-size: min(19rem, calc(100vi - 7rem));
  border-inline-start: 1px solid var(--border-color);
  background: var(--surface-popover-background, var(--bg-popover));
  color: var(--text-primary);
  box-shadow: var(--shadow-md);
}

.epub-reader-settings__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-xs);
  padding: var(--spacing-xs) var(--spacing-md);
  border-block-end: 1px solid var(--border-color);
}

.epub-reader-settings__header h2 {
  margin: 0;
  font-size: var(--font-size-md);
}

.epub-reader-settings__choices {
  display: grid;
  align-content: start;
  gap: var(--spacing-xs);
  padding: var(--spacing-md);
  min-block-size: 0;
  overflow-y: auto;
}

.epub-reader-settings__option {
  justify-content: flex-start;
  text-align: start;
  white-space: normal;
}

.epub-reader-settings__option[aria-pressed="true"] {
  border-color: var(--color-primary);
}

.epub-reader-settings__preview,
.epub-reader-settings__swatch {
  display: inline-grid;
  place-items: center;
  flex: none;
  inline-size: 2rem;
}

.epub-reader-settings__swatch {
  block-size: 1.5rem;
  box-sizing: border-box;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
}

.epub-reader-settings__name {
  flex: 1;
  overflow-wrap: anywhere;
}
</style>
