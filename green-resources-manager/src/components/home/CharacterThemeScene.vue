<script setup lang="ts">
import { computed } from 'vue'
import { resolveRuntimeThemeBackground } from '../../utils/themeRuntime'

const props = withDefaults(defineProps<{
  theme: 'a' | 'b' | 'd'
  scheme: 'light' | 'dark'
  variant?: 'hero' | 'preview'
}>(), { variant: 'preview' })

const sceneStyle = computed(() => {
  const url = resolveRuntimeThemeBackground(props.theme, props.scheme === 'dark')
  return url ? { '--character-scene-art': `url("${url}")` } : undefined
})
</script>

<template>
  <span
    class="character-theme-scene"
    :class="`character-theme-scene--${variant}`"
    :data-character-theme="theme"
    :data-character-scheme="scheme"
    :style="sceneStyle"
    aria-hidden="true"
  />
</template>

<style scoped>
.character-theme-scene {
  display: block;
  position: relative;
  container-type: size;
  min-width: 0;
  min-height: 0;
  pointer-events: none;
}

.character-theme-scene::before {
  content: '';
  position: absolute;
  inset: 0;
  background-image: var(--character-scene-art);
  background-repeat: no-repeat;
  background-size: max(100%, 360cqh) auto;
  background-position: 94% 54%;
  border-radius: inherit;
}

.character-theme-scene[data-character-theme='b']::before {
  background-position: 95% 56%;
}

.character-theme-scene[data-character-theme='d']::before {
  background-position: 93% 54%;
}

.character-theme-scene--hero::before {
  background-size: max(100%, 440cqh) auto;
  background-position-y: 51%;
  mask-image: linear-gradient(to right, transparent, #000 36%);
}

.character-theme-scene--hero[data-character-theme='b']::before {
  background-position-y: 46%;
}

.character-theme-scene--hero[data-character-theme='d']::before {
  background-position-y: 52%;
}

.character-theme-scene--preview {
  min-height: 3.5rem;
}
</style>
