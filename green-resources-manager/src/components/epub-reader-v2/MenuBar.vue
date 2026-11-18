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
/* Horizontal bottom toolbar; its popup stays inside the measured book frame. */
.epub-reader-settings {
  position: relative;
  z-index: 2;
  flex: 0 0 auto;
  min-inline-size: 0;
  background: var(--surface-chrome-background, var(--bg-secondary));
  color: var(--text-primary);
  font-family: var(--font-family-base);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
}
.epub-reader-settings__controls {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  padding: 4px 12px;
}
.epub-reader-settings__trigger {
  flex: 0 0 auto;
  inline-size: var(--control-min-block-size, 2.75rem);
  min-inline-size: var(--control-min-block-size, 2.75rem);
  block-size: var(--control-min-block-size, 2.75rem);
  min-block-size: var(--control-min-block-size, 2.75rem);
  padding: 0;
}
.epub-reader-settings__panel {
  position: absolute;
  inset-block-start: auto;
  inset-block-end: calc(100% + 8px);
  inset-inline-start: auto;
  inset-inline-end: 8px;
  z-index: 11;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  inline-size: min(20rem, calc(100% - 16px));
  max-block-size: min(23rem, calc(100cqb - var(--control-min-block-size, 2.75rem) - 28px));
  min-block-size: 0;
  overflow: hidden;
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-lg);
  background: var(--surface-popover-background, var(--bg-popover));
  background-image: var(--surface-sheet-highlight, none);
  color: var(--text-primary);
  box-shadow: var(--surface-sheet-shadow, var(--shadow-md));
  backdrop-filter: var(--surface-sheet-filter, none);
  -webkit-backdrop-filter: var(--surface-sheet-filter, none);
}
.epub-reader-settings__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: 0 0 auto;
  gap: 8px;
  padding: 4px 8px 4px 12px;
  border-block-end: 1px solid var(--surface-border-color, var(--border-color));
}
.epub-reader-settings__header h2 {
  min-inline-size: 0;
  margin: 0;
  overflow-wrap: anywhere;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  line-height: 1.35;
}
.epub-reader-settings__close { flex: 0 0 auto; }
.epub-reader-settings__choices {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-content: start;
  flex: 1 1 auto;
  gap: 8px;
  min-block-size: 0;
  padding: 12px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}
.epub-reader-settings__option {
  justify-content: flex-start;
  gap: 8px;
  min-inline-size: 0;
  text-align: start;
  white-space: normal;
}
.epub-reader-settings__option[aria-pressed="true"] { border-color: var(--color-primary); }
.epub-reader-settings__trigger:focus-visible,
.epub-reader-settings__close:focus-visible,
.epub-reader-settings__option:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.epub-reader-settings__preview,
.epub-reader-settings__swatch { display: inline-grid; place-items: center; flex: 0 0 auto; inline-size: 2rem; }
.epub-reader-settings__swatch { block-size: 1.5rem; box-sizing: border-box; border: 1px solid var(--border-color); border-radius: var(--radius-sm); }
.epub-reader-settings__name { flex: 1 1 auto; min-inline-size: 0; overflow-wrap: anywhere; }
@container epub-reader (max-width: 21rem) {
  .epub-reader-settings__choices { grid-template-columns: minmax(0, 1fr); }
}
</style>
