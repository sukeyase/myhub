<template>
  <fieldset class="novel-settings" :disabled="exitLocked">
    <section class="novel-settings__group" aria-labelledby="novel-settings-reading-title">
      <header class="novel-settings__heading">
        <span class="novel-settings__mark" aria-hidden="true"></span>
        <div class="novel-settings__heading-copy">
          <h3 id="novel-settings-reading-title">{{ $t('settings.novels.readingTitle') }}</h3>
          <p>{{ $t('settings.novels.readingDescription') }}</p>
        </div>
      </header>

      <div class="novel-settings__controls">
        <SettingSelect
          :title="$t('settings.novels.openMode')"
          :description="$t('settings.novels.openModeDescription')"
          :model-value="settings.novelDefaultOpenMode"
          :options="novelOpenModeOptions"
          @update:model-value="updateSetting('novelDefaultOpenMode', $event)"
        />

        <SettingSlider
          :title="$t('settings.novels.fontSize')"
          :description="$t('settings.novels.fontSizeDescription')"
          :model-value="settings.novelFontSize"
          :min="12"
          :max="24"
          unit="px"
          @update:model-value="updateSetting('novelFontSize', $event)"
        />

        <SettingSlider
          :title="$t('settings.novels.lineHeight')"
          :description="$t('settings.novels.lineHeightDescription')"
          :model-value="settings.novelLineHeight"
          :min="1.2"
          :max="2.5"
          :step="0.1"
          @update:model-value="updateSetting('novelLineHeight', $event)"
        />
      </div>
    </section>

    <section class="novel-settings__group novel-settings__group--page" aria-labelledby="novel-settings-page-title">
      <header class="novel-settings__heading">
        <span class="novel-settings__mark" aria-hidden="true"></span>
        <div class="novel-settings__heading-copy">
          <h3 id="novel-settings-page-title">{{ $t('settings.novels.pageTitle') }}</h3>
          <p>{{ $t('settings.novels.pageDescription') }}</p>
        </div>
      </header>

      <div class="novel-settings__controls">
        <SettingSelect
          :title="$t('settings.novels.fontFamily')"
          :description="$t('settings.novels.fontFamilyDescription')"
          :model-value="settings.novelFontFamily"
          :options="fontFamilyOptions"
          @update:model-value="updateSetting('novelFontFamily', $event)"
        />

        <SettingSelect
          :title="$t('settings.novels.colorMode')"
          :description="$t('settings.novels.colorModeDescription')"
          :model-value="readerColorMode"
          :options="readerColorModeOptions"
          @update:model-value="updateSetting('novelReaderColorMode', $event)"
        />

        <p v-if="showLegacyColorNotice" class="novel-settings__legacy-notice" role="status">
          {{ $t('settings.novels.legacyColorNotice') }}
        </p>

        <SettingColorPicker
          v-if="readerColorMode === 'custom'"
          :title="$t('settings.novels.backgroundColor')"
          :description="$t('settings.novels.backgroundColorDescription')"
          :model-value="settings.novelBackgroundColor"
          @update:model-value="updateSetting('novelBackgroundColor', $event)"
        />

        <SettingColorPicker
          v-if="readerColorMode === 'custom'"
          :title="$t('settings.novels.textColor')"
          :description="$t('settings.novels.textColorDescription')"
          :model-value="settings.novelTextColor"
          @update:model-value="updateSetting('novelTextColor', $event)"
        />

        <SettingSlider
          :title="$t('settings.novels.wordsPerPage')"
          :description="$t('settings.novels.wordsPerPageDescription')"
          :model-value="settings.novelWordsPerPage"
          :min="500"
          :max="2000"
          :unit="$t('settings.novels.characterUnit')"
          @update:model-value="updateSetting('novelWordsPerPage', $event)"
        />

        <SettingToggle
          :title="$t('settings.novels.showProgress')"
          :description="$t('settings.novels.showProgressDescription')"
          :model-value="settings.novelShowProgress"
          @update:model-value="updateSetting('novelShowProgress', $event)"
        />
      </div>
    </section>

    <div class="novel-settings__test">
      <div class="novel-settings__test-copy">
        <strong>{{ $t('settings.novels.testTitle') }}</strong>
        <span>{{ $t('settings.novels.testDescription') }}</span>
      </div>
      <button class="novel-settings__test-button" @click="testNovelSettings">
        {{ $t('settings.novels.testTitle') }}
      </button>
    </div>
  </fieldset>
</template>

<script lang="ts">
import type { PropType } from 'vue'
import { useMediaSettingsExit } from '../../composables/useMediaSettingsExit'
import saveManager from '../../utils/SaveManager'
import notify from '../../utils/NotificationService'
import SettingToggle from './SettingToggle.vue'
import SettingSelect from './SettingSelect.vue'
import SettingSlider from './SettingSlider.vue'
import SettingColorPicker from './SettingColorPicker.vue'
import { resolveTextReaderAppearance } from '../../utils/textReaderAppearance'

export default {
  name: 'NovelSettings',
  components: {
    SettingToggle,
    SettingSelect,
    SettingSlider,
    SettingColorPicker
  },
  props: {
    settings: {
      type: Object,
      required: true
    },
    saveSettings: {
      type: Function as PropType<() => Promise<boolean>>,
      required: false
    }
  },
  emits: ['update:settings'],
  setup() { return useMediaSettingsExit() },
  computed: {
    readerColorMode(): 'theme' | 'custom' {
      const selectedMode = this.settings.novelReaderColorMode
      if (selectedMode === 'theme' || selectedMode === 'custom') return selectedMode
      const storedReaderSettings = this.settings.novel?.readerSettings
      const hasUnknownModeWithoutColors = typeof storedReaderSettings === 'object' && storedReaderSettings !== null &&
        Object.prototype.hasOwnProperty.call(storedReaderSettings, 'colorMode') &&
        storedReaderSettings.colorMode !== 'theme' && storedReaderSettings.colorMode !== 'custom' &&
        !Object.prototype.hasOwnProperty.call(storedReaderSettings, 'backgroundColor') &&
        !Object.prototype.hasOwnProperty.call(storedReaderSettings, 'textColor')
      if (hasUnknownModeWithoutColors) return 'theme'
      return resolveTextReaderAppearance(this.settings).mode
    },
    showLegacyColorNotice(): boolean {
      if (this.settings.novelReaderColorMode === 'theme' || this.settings.novelReaderColorMode === 'custom') {
        return false
      }
      const storedReaderSettings = this.settings.novel?.readerSettings
      if (
        typeof storedReaderSettings === 'object' && storedReaderSettings !== null &&
        Object.prototype.hasOwnProperty.call(storedReaderSettings, 'colorMode') &&
        storedReaderSettings.colorMode !== 'theme' && storedReaderSettings.colorMode !== 'custom' &&
        !Object.prototype.hasOwnProperty.call(storedReaderSettings, 'backgroundColor') &&
        !Object.prototype.hasOwnProperty.call(storedReaderSettings, 'textColor')
      ) return false
      const source = resolveTextReaderAppearance(this.settings).source
      return source === 'legacy-default-pair'
    },
    readerColorModeOptions() {
      return [
        { value: 'theme', label: this.$t('settings.novels.colorModeTheme') },
        { value: 'custom', label: this.$t('settings.novels.colorModeCustom') },
      ]
    },
    novelOpenModeOptions() {
      return [
        { value: 'internal', label: this.$t('settings.novels.modeInternal') },
        { value: 'external', label: this.$t('settings.novels.modeExternal') }
      ]
    },
    fontFamilyOptions() {
      return [
        { value: 'Microsoft YaHei, sans-serif', label: this.$t('settings.novels.fontYaHei') },
        { value: 'SimSun, serif', label: this.$t('settings.novels.fontSimSun') },
        { value: 'SimHei, sans-serif', label: this.$t('settings.novels.fontSimHei') },
        { value: 'KaiTi, serif', label: this.$t('settings.novels.fontKaiTi') },
        { value: 'Arial, sans-serif', label: this.$t('settings.novels.fontArial') },
        { value: 'Times New Roman, serif', label: this.$t('settings.novels.fontTimes') }
      ]
    }
  },
  methods: {
    updateSetting(key: string, value: any) {
      if (!this.acceptsSettingsInput()) return
      this.$emit('update:settings', { key, value })
    },
    
    testNovelSettings() {
      return this.runSettingsTest(async () => {
        try {
          console.log('=== 测试小说设置 ===')
          console.log('当前设置:', {
            novelDefaultOpenMode: this.settings.novelDefaultOpenMode,
            novelFontSize: this.settings.novelFontSize,
            novelLineHeight: this.settings.novelLineHeight,
            novelFontFamily: this.settings.novelFontFamily,
            novelReaderColorMode: this.settings.novelReaderColorMode,
            novelBackgroundColor: this.settings.novelBackgroundColor,
            novelTextColor: this.settings.novelTextColor,
            novelWordsPerPage: this.settings.novelWordsPerPage,
            novelShowProgress: this.settings.novelShowProgress
          })
        
          // 保存设置
          const success = await (this.saveSettings
            ? this.saveSettings()
            : saveManager.saveSettings(this.settings))
          if (success) {
            console.log('设置保存成功')
          
            // 重新加载设置验证
            const reloadedSettings = await saveManager.loadSettings()
            console.log('重新加载的设置:', reloadedSettings)
          
            if (this.isSettingsOwnerAlive()) notify.success(this.$t('settings.novels.successTitle'), this.$t('settings.novels.successDescription'))
          } else {
            if (this.isSettingsOwnerAlive()) notify.error(this.$t('settings.novels.saveFailedTitle'), this.$t('settings.novels.saveFailed'))
            return false
          }
          return true
        } catch (error: any) {
          console.error('测试设置失败:', error)
          if (this.isSettingsOwnerAlive()) alert(this.$t('settings.novels.testFailed', { error: error.message }))
          return false
        }
      })
    }
  }
}
</script>

<style scoped>
.novel-settings {
  margin: 0;
  padding: 0;
  border: 0;
  display: grid;
  gap: 1rem;
  width: 100%;
  min-width: 0;
  color: var(--text-primary);
}

.novel-settings__group {
  position: relative;
  min-width: 0;
  padding: clamp(1rem, 2.2vw, 1.4rem);
  border: 1px solid color-mix(in srgb, var(--border-color) 82%, var(--color-primary) 18%);
  border-radius: var(--radius-xl);
  background: var(--bg-card);
}

.novel-settings__group::before {
  position: absolute;
  inset: 1rem auto 1rem 0;
  width: 2px;
  border-radius: 0 2px 2px 0;
  background: linear-gradient(180deg, color-mix(in srgb, var(--color-primary) 55%, transparent), transparent);
  content: "";
  pointer-events: none;
}

.novel-settings__heading {
  display: grid;
  grid-template-columns: 0.7rem minmax(0, 1fr);
  align-items: start;
  gap: 0.65rem;
  min-width: 0;
  margin-block-end: 0.2rem;
}

.novel-settings__mark {
  width: 0.55rem;
  height: 0.55rem;
  margin-block-start: 0.34rem;
  border: 1px solid var(--color-primary);
  border-radius: 50%;
  background: var(--color-primary-soft);
}

.novel-settings__heading-copy {
  min-width: 0;
}

.novel-settings__heading h3 {
  margin: 0;
  color: var(--text-primary);
  font-size: 1rem;
  font-weight: 650;
  line-height: 1.3;
  overflow-wrap: anywhere;
}

.novel-settings__heading p {
  max-width: 58ch;
  margin: 0.3rem 0 0;
  color: var(--text-secondary);
  font-size: 0.875rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.novel-settings__controls {
  display: grid;
  min-width: 0;
  margin-block-start: 0.45rem;
}

.novel-settings__legacy-notice {
  margin: 0;
  padding: 0.75rem 0.9rem;
  border-inline-start: 2px solid var(--color-primary);
  background: var(--bg-card);
  color: var(--text-secondary);
  font-size: 0.82rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

:deep(.setting-item) {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(10.5rem, 14rem);
  align-items: center;
  gap: 0.65rem 1.25rem;
  min-width: 0;
  padding: 0.9rem 0;
  border-bottom: 1px solid color-mix(in srgb, var(--border-color) 76%, transparent);
  transition: border-color 160ms ease;
}

:deep(.setting-item:last-child) {
  border-bottom: 0;
}

:deep(.setting-label) {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  min-width: 0;
  overflow-wrap: anywhere;
}

:deep(.setting-title) {
  color: var(--text-primary);
  font-size: 0.95rem;
  font-weight: 650;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

:deep(.setting-desc) {
  max-width: 58ch;
  color: var(--text-secondary);
  font-size: 0.82rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

:deep(.setting-control) {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 0.6rem;
  min-width: 0;
  max-width: 100%;
}

:deep(.setting-control > *) {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
}

:deep(.fun-slider) {
  display: flex;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  gap: 0.5rem;
}

:deep(.fun-slider__input) {
  box-sizing: border-box;
  flex: 1 1 auto;
  width: 100%;
  min-width: 3.5rem;
  max-width: 10rem;
  margin: 0;
  accent-color: var(--color-primary);
}

:deep(.fun-slider__input:focus-visible) {
  outline: 2px solid var(--color-primary);
  outline-offset: 4px;
  border-radius: var(--radius-pill);
}

:deep(.fun-slider__value) {
  flex: 0 0 auto;
  min-width: 2.75rem;
  color: var(--text-secondary);
  font-size: 0.82rem;
  line-height: 1.3;
  text-align: end;
}

:deep(.fun-switch) {
  box-sizing: border-box;
  flex: 0 0 52px;
  width: 52px;
  height: 44px;
}

:deep(.fun-switch__slider) {
  top: 10px;
  bottom: 10px;
  border-radius: var(--radius-pill);
  background: var(--bg-popover);
}

:deep(.fun-switch__slider::before) {
  background: var(--bg-card);
}

:deep(.fun-switch input:checked + .fun-switch__slider) {
  background: var(--color-primary);
}

:deep(.fun-switch input:focus-visible + .fun-switch__slider) {
  outline: 2px solid var(--color-primary);
  outline-offset: 3px;
}

:deep(.setting-select) {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  min-height: 44px;
  padding: 0.55rem 0.75rem;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
  color: var(--text-primary);
  font: inherit;
  line-height: 1.35;
}

:deep(.color-input) {
  box-sizing: border-box;
  flex: 0 0 44px;
  width: 44px;
  height: 44px;
  padding: 3px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-card);
}

:deep(.setting-select:focus-visible),
:deep(.color-input:focus-visible) {
  border-color: var(--color-primary);
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
  box-shadow: none;
}

.novel-settings__test {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 0.8rem 1.25rem;
  min-width: 0;
  padding: 0.9rem 1rem;
  border: 1px dashed color-mix(in srgb, var(--border-color) 76%, var(--color-primary) 24%);
  border-radius: var(--radius-lg);
  background: color-mix(in srgb, var(--bg-card) 72%, var(--bg-page));
}

.novel-settings__test-copy {
  display: grid;
  gap: 0.25rem;
  min-width: 0;
}

.novel-settings__test-copy strong {
  color: var(--text-primary);
  font-size: 0.9rem;
  font-weight: 650;
  line-height: 1.35;
}

.novel-settings__test-copy span {
  color: var(--text-secondary);
  font-size: 0.82rem;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.novel-settings__test-button {
  box-sizing: border-box;
  min-width: 7rem;
  min-height: 44px;
  padding: 0.65rem 1rem;
  border: 1px solid color-mix(in srgb, var(--border-color) 58%, var(--color-primary) 42%);
  border-radius: var(--radius-lg);
  background: var(--bg-popover);
  color: var(--text-primary);
  font: inherit;
  font-size: 0.9rem;
  font-weight: 650;
  line-height: 1.2;
  cursor: pointer;
  transition: background-color 160ms ease, border-color 160ms ease, transform 160ms ease;
}

.novel-settings__test-button:hover {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary-soft) 68%, var(--bg-card));
  transform: translateY(-1px);
}

.novel-settings__test-button:active {
  transform: translateY(0);
}

.novel-settings__test-button:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 3px;
}

:global([data-theme="a"] .novel-settings__group) {
  border-color: color-mix(in srgb, var(--color-primary) 18%, var(--border-color));
  background: color-mix(in srgb, var(--bg-card) 84%, transparent);
  box-shadow: var(--shadow-xs);
  backdrop-filter: blur(0.55rem);
}

:global([data-theme="b"] .novel-settings__group) {
  border-radius: var(--radius-lg);
  background-color: var(--bg-card);
  background-image: repeating-linear-gradient(
    180deg,
    transparent 0,
    transparent 0.6rem,
    color-mix(in srgb, var(--color-primary) 2%, transparent) 0.6rem,
    color-mix(in srgb, var(--color-primary) 2%, transparent) 0.67rem
  );
  box-shadow: none;
}

:global([data-theme="b"] .novel-settings__mark) {
  border-radius: 2px;
  transform: rotate(45deg);
}

:global([data-theme="d"] .novel-settings__group) {
  border-inline-start-width: 2px;
  background: linear-gradient(135deg, color-mix(in srgb, var(--color-primary-soft) 48%, transparent), transparent 46%), var(--bg-card);
}

:global([data-theme="d"] .novel-settings__group::after) {
  position: absolute;
  inset: 1rem 1rem auto auto;
  width: 0.9rem;
  height: 0.36rem;
  border-radius: 85% 20% 85% 20%;
  background: color-mix(in srgb, var(--color-accent) 62%, transparent);
  content: "";
  opacity: 0.55;
  pointer-events: none;
  transform: rotate(28deg);
}

:global([data-theme="d"] .novel-settings__heading) {
  padding-inline-end: 1.5rem;
}

:global([data-theme="d"] .novel-settings__mark) {
  border-color: transparent;
  border-radius: 85% 20% 85% 20%;
  background: color-mix(in srgb, var(--color-accent) 62%, var(--color-primary-soft));
  transform: rotate(28deg);
}

@media (max-width: 560px) {
  :deep(.setting-item) {
    grid-template-columns: minmax(0, 1fr);
    gap: 0.55rem;
    align-items: start;
  }

  :deep(.setting-control) {
    justify-content: flex-start;
    width: 100%;
  }

  :deep(.setting-select) {
    width: min(100%, 24rem);
  }

  :deep(.fun-slider) {
    width: min(100%, 24rem);
  }

  .novel-settings__test {
    align-items: stretch;
    flex-direction: column;
  }

  .novel-settings__test-button {
    width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .novel-settings__group,
  .novel-settings__test-button,
  :deep(.setting-item),
  :deep(.setting-title),
  :deep(.setting-desc),
  :deep(.setting-select),
  :deep(.color-input),
  :deep(.fun-switch__slider),
  :deep(.fun-switch__slider::before),
  :deep(.fun-slider__input::-webkit-slider-thumb),
  :deep(.fun-slider__input::-moz-range-thumb) {
    transition: none;
  }

  :deep(.fun-slider__input::-webkit-slider-thumb:hover),
  :deep(.fun-slider__input::-moz-range-thumb:hover) {
    transform: none;
  }

  .novel-settings__test-button:hover,
  .novel-settings__test-button:active {
    transform: none;
  }
}
</style>

