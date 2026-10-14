<template>
  <div class="settings-section">
    <fieldset class="settings-grid" :disabled="exitLocked">
      <SettingSelect
        title="视频播放方式"
        description="选择视频的播放方式"
        :model-value="settings.videoPlayMode"
        :options="videoPlayModeOptions"
        @update:model-value="updateSetting('videoPlayMode', $event)"
      />
    </fieldset>
  </div>
</template>

<script lang="ts">
import { useBasicSettingsExit } from '../../composables/useBasicSettingsExit'
import SettingSelect from './SettingSelect.vue'
import SettingSlider from './SettingSlider.vue'

export default {
  name: 'VideoSettings',
  setup() { return useBasicSettingsExit() },
  components: {
    SettingSelect,
    SettingSlider
  },
  props: {
    settings: {
      type: Object,
      required: true
    }
  },
  emits: ['update:settings'],
  data() {
    return {
      // Round 4C: 默认内置播放（internal 置顶），外部打开明确标注“使用系统默认程序打开”
      videoPlayModeOptions: [
        { value: 'internal', label: '在本应用新窗口中播放（默认）' },
        { value: 'external', label: '使用系统默认程序打开' }
      ]
    }
  },
  methods: {
    updateSetting(key: string, value: any) {
      if (!this.acceptsSettingsInput()) return
      this.$emit('update:settings', { key, value })
    }
  }
}
</script>

<style scoped>
.settings-section {
  border-bottom: 1px solid var(--border-color);
  padding: 30px;
  transition: border-color 0.3s ease;
}

.settings-grid {
  border: 0;
  padding: 0;
  margin: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0;
}
</style>

