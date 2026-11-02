<template>
  <fieldset class="image-settings" :disabled="exitLocked">
    <ResourceOpenWithSettings
      ref="openWithSettingsOwnerRef"
      :settings="settings"
      page-kind="image"
      :save-resource-open-with="saveResourceOpenWith"
    />

    <section class="image-settings__group" aria-labelledby="image-settings-preview-title">
      <header class="image-settings__heading">
        <span class="image-settings__mark" aria-hidden="true"></span>
        <div class="image-settings__heading-copy">
          <h3 id="image-settings-preview-title">{{ $t('settings.images.previewTitle') }}</h3>
          <p>{{ $t('settings.images.previewDescription') }}</p>
        </div>
      </header>

      <div class="image-settings__controls">
        <SettingSlider
          :title="$t('settings.images.jpegQuality')"
          :description="$t('settings.images.jpegQualityDescription')"
          :model-value="settings.image.jpegQuality"
          :min="10"
          :max="100"
          unit="%"
          @update:model-value="updateSetting('image.jpegQuality', $event)"
        />

        <SettingSlider
          :title="$t('settings.images.thumbnailSize')"
          :description="$t('settings.images.thumbnailSizeDescription')"
          :model-value="settings.image.thumbnailSize"
          :min="100"
          :max="500"
          :step="10"
          unit="px"
          @update:model-value="updateSetting('image.thumbnailSize', $event)"
        />

        <SettingSlider
          :title="$t('settings.images.cacheSize')"
          :description="$t('settings.images.cacheSizeDescription')"
          :model-value="settings.image.cacheSize"
          :min="10"
          :max="200"
          :step="10"
          unit="MB"
          @update:model-value="updateSetting('image.cacheSize', $event)"
        />

        <SettingToggle
          :title="$t('settings.images.enableThumbnails')"
          :description="$t('settings.images.enableThumbnailsDescription')"
          :model-value="settings.image.enableThumbnails"
          @update:model-value="updateSetting('image.enableThumbnails', $event)"
        />

        <SettingSlider
          :title="$t('settings.images.preloadCount')"
          :description="$t('settings.images.preloadCountDescription')"
          :model-value="settings.image.preloadCount"
          :min="1"
          :max="10"
          :unit="$t('settings.images.imageUnit')"
          @update:model-value="updateSetting('image.preloadCount', $event)"
        />

        <SettingToggle
          :title="$t('settings.images.hardwareAcceleration')"
          :description="$t('settings.images.hardwareAccelerationDescription')"
          :model-value="settings.image.hardwareAcceleration"
          @update:model-value="updateSetting('image.hardwareAcceleration', $event)"
        />
      </div>
    </section>

    <section class="image-settings__group image-settings__group--render" aria-labelledby="image-settings-render-title">
      <header class="image-settings__heading">
        <span class="image-settings__mark" aria-hidden="true"></span>
        <div class="image-settings__heading-copy">
          <h3 id="image-settings-render-title">{{ $t('settings.images.renderTitle') }}</h3>
          <p>{{ $t('settings.images.renderDescription') }}</p>
        </div>
      </header>

      <div class="image-settings__controls">
        <SettingSelect
          :title="$t('settings.images.renderQuality')"
          :description="$t('settings.images.renderQualityDescription')"
          :model-value="settings.image.renderQuality"
          :options="renderQualityOptions"
          @update:model-value="updateSetting('image.renderQuality', $event)"
        />

        <SettingSlider
          :title="$t('settings.images.detailPageSize')"
          :description="$t('settings.images.detailPageSizeDescription')"
          :model-value="settings.image.detailPageSize"
          :min="10"
          :max="100"
          :step="5"
          :unit="$t('settings.images.imageUnit')"
          @update:model-value="updateSetting('image.detailPageSize', $event)"
        />
      </div>
    </section>

    <div class="image-settings__test">
      <div class="image-settings__test-copy">
        <strong>{{ $t('settings.images.testTitle') }}</strong>
        <span>{{ $t('settings.images.testDescription') }}</span>
      </div>
      <button class="image-settings__test-button" @click="testImageSettings">
        {{ $t('settings.images.testTitle') }}
      </button>
    </div>
  </fieldset>
</template>

<script lang="ts">
import { ref, type PropType } from 'vue'
import { useMediaSettingsExit } from '../../composables/useMediaSettingsExit'
import { useResourceOpenWithSettingsExit } from '../../composables/useResourceOpenWithSettingsExit'
import saveManager from '../../utils/SaveManager'
import notify from '../../utils/NotificationService'
import alertService from '../../utils/AlertService.ts'
import SettingToggle from './SettingToggle.vue'
import SettingSelect from './SettingSelect.vue'
import SettingSlider from './SettingSlider.vue'
import ResourceOpenWithSettings from './ResourceOpenWithSettings.vue'

type SaveResourceOpenWithCallback = (
  candidate: unknown,
  options?: { replaceInvalidRegistry?: boolean },
) => Promise<{ ok: boolean; reason?: string }>

export default {
  name: 'ImageSettings',
  components: {
    SettingToggle,
    SettingSelect,
    SettingSlider,
    ResourceOpenWithSettings
  },
  props: {
    settings: {
      type: Object,
      required: true
    },
    saveSettings: {
      type: Function as PropType<() => Promise<boolean>>,
      required: false
    },
    saveResourceOpenWith: {
      type: Function as PropType<SaveResourceOpenWithCallback>,
      default: undefined,
    }
  },
  emits: ['update:settings'],
  setup() {
    const pageOwner = useMediaSettingsExit()
    const openWithSettingsOwnerRef = ref<unknown>(null)
    const composedExit = useResourceOpenWithSettingsExit(pageOwner, openWithSettingsOwnerRef)
    return { ...pageOwner, ...composedExit, openWithSettingsOwnerRef }
  },
  computed: {
    renderQualityOptions() {
      return [
        { value: 'high', label: this.$t('settings.images.qualityHigh') },
        { value: 'medium', label: this.$t('settings.images.qualityMedium') },
        { value: 'low', label: this.$t('settings.images.qualityLow') }
      ]
    }
  },
  methods: {
    updateSetting(key: string, value: any) {
      if (!this.acceptsSettingsInput()) return
      this.$emit('update:settings', { key, value })
    },
    
    testImageSettings() {
      return this.runSettingsTest(async () => {
        try {
          console.log('=== 测试图片设置 ===')
          console.log('当前图片设置:', {
            jpegQuality: this.settings.image.jpegQuality,
            thumbnailSize: this.settings.image.thumbnailSize,
            cacheSize: this.settings.image.cacheSize,
            enableThumbnails: this.settings.image.enableThumbnails,
            preloadCount: this.settings.image.preloadCount,
            hardwareAcceleration: this.settings.image.hardwareAcceleration,
            renderQuality: this.settings.image.renderQuality,
            detailPageSize: parseInt(this.settings.image.detailPageSize)
          })
        
          // 保存设置
          const success = await (this.saveSettings
            ? this.saveSettings()
            : saveManager.saveSettings(this.settings))
          if (success) {
            console.log('图片设置保存成功')
          
            // 重新加载设置验证
            const reloadedSettings = await saveManager.loadSettings()
            console.log('重新加载的图片设置:', {
              jpegQuality: reloadedSettings.image?.jpegQuality,
              thumbnailSize: reloadedSettings.image?.thumbnailSize,
              cacheSize: reloadedSettings.image?.cacheSize,
              enableThumbnails: reloadedSettings.image?.enableThumbnails,
              preloadCount: reloadedSettings.image?.preloadCount,
              hardwareAcceleration: reloadedSettings.image?.hardwareAcceleration,
              renderQuality: reloadedSettings.image?.renderQuality,
              detailPageSize: reloadedSettings.image?.detailPageSize
            })
          
            if (this.isSettingsOwnerAlive()) notify.success(this.$t('settings.images.successTitle'), this.$t('settings.images.successDescription'))
          } else {
            if (this.isSettingsOwnerAlive()) await alertService.error(this.$t('settings.images.saveFailed'), this.$t('settings.images.errorTitle'))
            return false
          }
          return true
        } catch (error: any) {
          console.error('测试图片设置失败:', error)
          if (this.isSettingsOwnerAlive()) await alertService.error(this.$t('settings.images.testFailed', { error: error.message }), this.$t('settings.images.errorTitle'))
          return false
        }
      })
    }
  }
}
</script>

<style scoped>
.image-settings {
  margin: 0;
  padding: 0;
  border: 0;
  display: grid;
  gap: 1rem;
  width: 100%;
  min-width: 0;
  color: var(--text-primary);
}

.image-settings__group {
  position: relative;
  min-width: 0;
  padding: clamp(1rem, 2.2vw, 1.4rem);
  border: 1px solid color-mix(in srgb, var(--border-color) 82%, var(--color-primary) 18%);
  border-radius: var(--radius-xl);
  background: var(--bg-card);
}

.image-settings__group::before {
  position: absolute;
  inset: 1rem auto 1rem 0;
  width: 2px;
  border-radius: 0 2px 2px 0;
  background: linear-gradient(180deg, color-mix(in srgb, var(--color-primary) 55%, transparent), transparent);
  content: "";
  pointer-events: none;
}

.image-settings__heading {
  display: grid;
  grid-template-columns: 0.7rem minmax(0, 1fr);
  align-items: start;
  gap: 0.65rem;
  min-width: 0;
  margin-block-end: 0.2rem;
}

.image-settings__mark {
  width: 0.55rem;
  height: 0.55rem;
  margin-block-start: 0.34rem;
  border: 1px solid var(--color-primary);
  border-radius: 50%;
  background: var(--color-primary-soft);
}

.image-settings__heading-copy {
  min-width: 0;
}

.image-settings__heading h3 {
  margin: 0;
  color: var(--text-primary);
  font-size: 1rem;
  font-weight: 650;
  line-height: 1.3;
  overflow-wrap: anywhere;
}

.image-settings__heading p {
  max-width: 58ch;
  margin: 0.3rem 0 0;
  color: var(--text-secondary);
  font-size: 0.875rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.image-settings__controls {
  display: grid;
  min-width: 0;
  margin-block-start: 0.45rem;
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

.image-settings__test {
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

.image-settings__test-copy {
  display: grid;
  gap: 0.25rem;
  min-width: 0;
}

.image-settings__test-copy strong {
  color: var(--text-primary);
  font-size: 0.9rem;
  font-weight: 650;
  line-height: 1.35;
}

.image-settings__test-copy span {
  color: var(--text-secondary);
  font-size: 0.82rem;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.image-settings__test-button {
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

.image-settings__test-button:hover {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary-soft) 68%, var(--bg-card));
  transform: translateY(-1px);
}

.image-settings__test-button:active {
  transform: translateY(0);
}

.image-settings__test-button:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 3px;
}

:global([data-theme="a"] .image-settings__group) {
  border-color: color-mix(in srgb, var(--color-primary) 18%, var(--border-color));
  background: color-mix(in srgb, var(--bg-card) 84%, transparent);
  box-shadow: var(--shadow-xs);
  backdrop-filter: blur(0.55rem);
}

:global([data-theme="b"] .image-settings__group) {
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

:global([data-theme="b"] .image-settings__mark) {
  border-radius: 2px;
  transform: rotate(45deg);
}

:global([data-theme="d"] .image-settings__group) {
  border-inline-start-width: 2px;
  background: linear-gradient(135deg, color-mix(in srgb, var(--color-primary-soft) 48%, transparent), transparent 46%), var(--bg-card);
}

:global([data-theme="d"] .image-settings__group::after) {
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

:global([data-theme="d"] .image-settings__heading) {
  padding-inline-end: 1.5rem;
}

:global([data-theme="d"] .image-settings__mark) {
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

  .image-settings__test {
    align-items: stretch;
    flex-direction: column;
  }

  .image-settings__test-button {
    width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .image-settings__group,
  .image-settings__test-button,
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

  .image-settings__test-button:hover,
  .image-settings__test-button:active {
    transform: none;
  }
}
</style>

