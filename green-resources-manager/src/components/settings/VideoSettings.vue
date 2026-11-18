<template>
  <div class="settings-section">
    <fieldset class="settings-grid" :disabled="exitLocked">
      <ResourceOpenWithSettings
        ref="openWithSettingsOwnerRef"
        :settings="settings"
        page-kind="video"
        :save-resource-open-with="saveResourceOpenWith"
      />
    </fieldset>
  </div>
</template>

<script lang="ts">
import { ref, type PropType } from 'vue'
import { useBasicSettingsExit } from '../../composables/useBasicSettingsExit'
import { useResourceOpenWithSettingsExit } from '../../composables/useResourceOpenWithSettingsExit'
import ResourceOpenWithSettings from './ResourceOpenWithSettings.vue'

type SaveResourceOpenWithCallback = (
  candidate: unknown,
  options?: { replaceInvalidRegistry?: boolean },
) => Promise<{ ok: boolean; reason?: string }>

export default {
  name: 'VideoSettings',
  components: {
    ResourceOpenWithSettings
  },
  setup() {
    const pageOwner = useBasicSettingsExit()
    const openWithSettingsOwnerRef = ref<unknown>(null)
    const composedExit = useResourceOpenWithSettingsExit(pageOwner, openWithSettingsOwnerRef)
    return { ...pageOwner, ...composedExit, openWithSettingsOwnerRef }
  },
  props: {
    settings: {
      type: Object,
      required: true
    },
    saveResourceOpenWith: {
      type: Function as PropType<SaveResourceOpenWithCallback>,
      default: undefined,
    }
  },
  emits: ['update:settings']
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

