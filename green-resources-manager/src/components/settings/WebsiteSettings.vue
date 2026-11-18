<template>
  <div class="settings-section">
    <ResourceOpenWithSettings
      ref="openWithSettingsOwnerRef"
      :settings="settings"
      page-kind="website"
      :save-resource-open-with="saveResourceOpenWith"
    />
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
  name: 'WebsiteSettings',
  components: { ResourceOpenWithSettings },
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

</style>

