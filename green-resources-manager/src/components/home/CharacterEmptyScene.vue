<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import CharacterThemeScene from './CharacterThemeScene.vue'
import { useCharacterSceneContext } from '../../composables/useAppearance'
import { isDisguiseModeEnabled } from '../../utils/disguiseMode'

defineProps<{ variant: 'favorites' | 'search' }>()

const scene = useCharacterSceneContext()
const disguiseMode = ref(isDisguiseModeEnabled())

function syncDisguiseMode() {
  disguiseMode.value = isDisguiseModeEnabled()
}

onMounted(() => window.addEventListener('disguise-mode-changed', syncDisguiseMode))
onUnmounted(() => window.removeEventListener('disguise-mode-changed', syncDisguiseMode))
</script>

<template>
  <div class="character-empty-scene" :class="`character-empty-scene--${variant}`">
    <slot />
    <CharacterThemeScene
      v-if="scene.pack && !disguiseMode"
      :theme="scene.pack"
      :scheme="scene.mode"
      variant="hero"
      class="character-empty-scene__portrait"
    />
  </div>
</template>

<style scoped>
.character-empty-scene {
  container-type: inline-size;
  position: relative;
  isolation: isolate;
}

.character-empty-scene__portrait {
  display: none;
}

.character-empty-scene :deep(.app-state-block__title) {
  color: var(--text-primary);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
}

.character-empty-scene :deep(.app-state-block__desc) {
  color: var(--text-secondary);
  font-size: var(--font-size-base);
}

.character-empty-scene--favorites :deep(.app-state-block) {
  align-items: flex-start;
  padding-inline-start: 0;
  text-align: start;
}

:global([data-background-source="theme"] .character-empty-scene:has(.character-empty-scene__portrait) :is(.app-state-block__illustration, .app-state-block__icon)) {
  display: none;
}

@container (min-width: 27rem) {
  :global([data-background-source="theme"] .character-empty-scene:has(.character-empty-scene__portrait) .app-state-block) {
    align-items: flex-start;
    min-height: 11rem;
    padding-inline-end: calc(40% + 1rem);
    text-align: start;
  }

  :global([data-background-source="theme"] .character-empty-scene__portrait) {
    display: block;
    position: absolute;
    z-index: -1;
    inset: 0 0 0 auto;
    width: 40%;
    overflow: hidden;
    border-radius: 0 var(--radius-md) var(--radius-md) 0;
  }

  :global([data-background-source="theme"] .character-empty-scene--favorites .app-state-block) {
    min-height: 15rem;
  }
}
</style>
