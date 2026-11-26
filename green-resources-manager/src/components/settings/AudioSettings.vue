<template>
  <fieldset class="audio-settings" :disabled="exitLocked">
    <SettingSelect
      :title="audioLabel('position')"
      :description="audioLabel('description')"
      :model-value="settings.audioPlayerLayout || 'mainbar'"
      :options="[
        { value: 'mainbar', label: audioLabel('mainbar') },
        { value: 'bottom', label: audioLabel('bottom') }
      ]"
      @update:model-value="updateSetting('audioPlayerLayout', $event)"
    />
  </fieldset>
</template>

<script lang="ts">
import { useBasicSettingsExit } from '../../composables/useBasicSettingsExit'
import i18n from '../../locales'
import { emitRendererEvent } from '../../services/rendererEventBus'
import SettingSelect from './SettingSelect.vue'

export default {
  name: 'AudioSettings',
  components: { SettingSelect },
  setup() { return useBasicSettingsExit() },
  props: {
    settings: {
      type: Object,
      required: true
    }
  },
  emits: ['update:settings'],
  methods: {
    audioLabel(key: string) { return i18n.global.t(`settings.audioPlayer.${key}`) },
    updateSetting(key: string, value: any) {
      if (!this.acceptsSettingsInput()) return
      this.$emit('update:settings', { key, value })
      if (key === 'audioPlayerLayout') {
        emitRendererEvent('audio-player-layout-changed', value === 'bottom' ? 'bottom' : 'mainbar')
      }
    }
  }
}
</script>

<style scoped>
/* Match the established settings cards; shared SettingSelect owns the control. */
.audio-settings {
  container: audio-settings / inline-size;
  box-sizing: border-box;
  min-width: 0;
  width: 100%;
  margin: 0;
  padding: 0;
  border: 0;
}
.audio-settings :deep(.setting-item) {
  box-sizing: border-box;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(8.5rem, 40%);
  align-items: center;
  gap: 0.85rem 1rem;
  min-width: 0;
  padding: 0.875rem 1rem;
  border: 1px solid var(--surface-border-color, var(--border-color));
  border-radius: var(--radius-lg);
  background: var(--surface-card-background, var(--bg-card));
  backdrop-filter: var(--surface-backdrop-filter, none);
  -webkit-backdrop-filter: var(--surface-backdrop-filter, none);
  box-shadow: var(--shadow-xs);
}
.audio-settings :deep(.setting-label) { min-width: 0; gap: 0.35rem; overflow-wrap: anywhere; }
.audio-settings :deep(.setting-title) { font-size: 0.875rem; line-height: 1.5; }
.audio-settings :deep(.setting-desc) { font-size: 0.75rem; line-height: 1.5; }
.audio-settings :deep(.setting-control) { min-width: 0; justify-content: flex-end; }
.audio-settings :deep(.setting-select) { box-sizing: border-box; width: 100%; min-width: 0; max-width: 18rem; min-height: 44px; font-size: 0.875rem; }
@container audio-settings (max-width: 420px) {
  .audio-settings :deep(.setting-item) { grid-template-columns: minmax(0, 1fr); }
  .audio-settings :deep(.setting-control) { justify-content: flex-start; }
  .audio-settings :deep(.setting-select) { max-width: none; }
}
</style>
