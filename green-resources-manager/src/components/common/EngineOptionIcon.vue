<template>
  <img v-if="imageSource && !failed" :src="imageSource" alt="" aria-hidden="true"
    width="16" height="16" @error="failed = true" />
  <AppIcon v-else name="software" decorative size="16" />
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ icon?: string | null }>()
const failed = ref(false)
// Old option definitions may still name the retired fallback. Never request it.
// Named engine marks and custom option filenames keep their existing URL behavior.
const imageSource = computed(() => props.icon && props.icon !== 'default.png'
  ? './icon/engine/' + props.icon
  : '')
watch(() => props.icon, () => { failed.value = false })
</script>
