<template>
  <div v-if="state.ready" class="theme-character-scene" :data-phase="state.phase" data-ready="true" aria-hidden="true">
    <img class="theme-character-scene__plate" :src="state.phase === 'night' ? urls.night : urls.day" alt="" @error="controller?.fail()">
    <div class="theme-character-scene__light" />
    <div class="theme-character-scene__character">
      <img class="theme-character-scene__body" :src="urls.body" alt="" :style="{ transform: `scaleY(${state.pose.bodyScale})` }" @error="controller?.fail()">
      <div class="theme-character-scene__head-pivot" :style="{ transform: `translateY(${state.pose.headY / 1536 * 100}%) rotate(${state.pose.headAngle}deg)` }">
        <img class="theme-character-scene__head" :src="urls.head" alt="" @error="controller?.fail()">
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, shallowRef, watch } from 'vue'
import { useCharacterMotionEligible } from '../composables/useAppearance'
import { themeAssetToUrl } from '../utils/themeRuntime'
import { CHARACTER_SCENE_PATHS, STATIC_SCENE_POSE, createThemeCharacterScene, type SceneState } from '../utils/themeCharacterScene'
const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true })
const eligible = useCharacterMotionEligible()
const state = shallowRef<SceneState>({ ready: false, phase: 'day', pose: STATIC_SCENE_POSE })
const urls = Object.fromEntries(Object.entries(CHARACTER_SCENE_PATHS).map(([key, path]) => [key, themeAssetToUrl(path) || ''])) as Record<keyof typeof CHARACTER_SCENE_PATHS, string>
let controller: ReturnType<typeof createThemeCharacterScene> | undefined
let media: MediaQueryList | undefined
let pageActive = true
let stopWatch: (() => void) | undefined
function decodeAssets() {
  return Promise.all(Object.values(urls).map(url => {
    if (!url) return Promise.reject(new Error('Unindexed character scene asset'))
    const image = new Image(); image.src = url
    return image.decode()
  }))
}
function syncEnvironment() {
  controller?.setEnvironment({ visible: pageActive && !document.hidden, focused: document.hasFocus(), reduced: media?.matches ?? true })
}
function pageHide() { pageActive = false; syncEnvironment() }
function pageShow() { pageActive = true; syncEnvironment() }
onMounted(() => {
  media = window.matchMedia('(prefers-reduced-motion: reduce)')
  controller = createThemeCharacterScene({
    decode: decodeAssets, now: () => new Date(),
    requestFrame: callback => window.requestAnimationFrame(callback), cancelFrame: id => window.cancelAnimationFrame(id),
    setEvery: (callback, ms) => window.setInterval(callback, ms), clearEvery: id => window.clearInterval(id),
    publish: next => { state.value = next },
  })
  syncEnvironment()
  stopWatch = watch(() => eligible.value && props.active, value => controller?.setEnabled(value), { immediate: true })
  document.addEventListener('visibilitychange', syncEnvironment)
  window.addEventListener('focus', syncEnvironment)
  window.addEventListener('blur', syncEnvironment)
  window.addEventListener('pageshow', pageShow)
  window.addEventListener('pagehide', pageHide)
  media.addEventListener('change', syncEnvironment)
})
onBeforeUnmount(() => {
  stopWatch?.(); controller?.dispose()
  document.removeEventListener('visibilitychange', syncEnvironment)
  window.removeEventListener('focus', syncEnvironment)
  window.removeEventListener('blur', syncEnvironment)
  window.removeEventListener('pageshow', pageShow)
  window.removeEventListener('pagehide', pageHide)
  media?.removeEventListener('change', syncEnvironment)
})
</script>

<style>
/* Replace, never overlay, the existing integrated character scene. Vue owns readiness. */
[data-theme="d"][data-surface-material="frosted"][data-background-source="theme"] #app:has(> .theme-character-scene[data-ready="true"])::before {
  background-image: none;
}
.theme-character-scene { position: fixed; inset: 0; z-index: -2; overflow: hidden; pointer-events: none; opacity: var(--theme-background-opacity, 1); }
.theme-character-scene__plate { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.theme-character-scene__light { position: absolute; inset: 0; pointer-events: none; opacity: .12; }
.theme-character-scene__character { position: absolute; height: min(65vh, 660px); aspect-ratio: 2 / 3; bottom: 3vh; right: -7vw; filter: drop-shadow(2px 8px 5px color-mix(in srgb, var(--text-primary) 12%, transparent)); }
.theme-character-scene__body { position: absolute; width: 100%; height: 100%; object-fit: contain; transform-origin: 50% 97%; }
.theme-character-scene__head-pivot { position: absolute; inset: 0; transform-origin: 50% 19%; }
.theme-character-scene__head { position: absolute; width: 60%; height: 60%; left: 19.3%; top: .3%; object-fit: contain; }
.theme-character-scene[data-phase="dawn"] .theme-character-scene__light { background: linear-gradient(125deg, #f8cbb6, #ffe8bc 35%, #d1b5ee); }
.theme-character-scene[data-phase="dusk"] .theme-character-scene__light { background: linear-gradient(115deg, #c681b0, #ffb778 48%, #8e9ac9); }
.theme-character-scene[data-phase="night"] .theme-character-scene__character { filter: brightness(.8) saturate(.85); }
@media (max-width: 700px) { .theme-character-scene__character { height: 65vh; right: -6vw; bottom: 0; } }
@media (prefers-reduced-motion: reduce) { .theme-character-scene__body, .theme-character-scene__head-pivot { transform: none !important; } }
</style>
