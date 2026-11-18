<template>
  <div v-if="state.ready && descriptor" :key="state.session" class="theme-character-scene" :data-pack="state.pack" :data-session-key="state.key" :data-session="state.session" :data-phase="state.phase" data-ready="true" aria-hidden="true" inert>
    <div class="theme-character-scene__frame">
      <div ref="far" class="theme-character-scene__layer" data-depth="far">
        <img ref="day" class="theme-character-scene__image theme-character-scene__day" :src="urls.day" :style="{ opacity: state.dayWeight }" alt="" draggable="false" v-on="{ error: renderErrorHandler }">
        <img ref="night" class="theme-character-scene__image theme-character-scene__night" :src="urls.night" :style="{ opacity: state.nightWeight }" alt="" draggable="false" v-on="{ error: renderErrorHandler }">
        <div ref="warm" class="theme-character-scene__warm" :style="{ opacity: state.warmWeight }" />
      </div>
      <div ref="middle" class="theme-character-scene__layer" data-depth="middle">
        <div ref="subject" class="theme-character-scene__subject-group" data-scene-role="subject-group" data-composite="plus-lighter-isolated" :style="subjectStyle">
          <img class="theme-character-scene__subject" data-scene-role="subject-base" :src="urls.subject" alt="" draggable="false" v-on="{ error: renderErrorHandler }">
          <div v-for="tile in renderedTiles" :key="tile.identity" class="theme-character-scene__coordinated-viewport" data-scene-role="coordinated-tile" :data-tile-id="tile.id" :style="tile.style">
            <img v-for="page in tile.pages" :key="page.identity" :ref="page.setElement" class="theme-character-scene__coordinated-page" data-scene-role="coordinated-page" :data-tile-id="tile.id" :data-page-path="page.metadata.path" :data-session="page.session" :src="page.url" :style="page.style" alt="" draggable="false" v-on="{ error: renderErrorHandler }">
          </div>
        </div>
      </div>
      <div ref="near" class="theme-character-scene__layer" data-depth="near">
        <img ref="foreground" class="theme-character-scene__image" :src="urls.foreground" :style="{ opacity: 1 - .35 * state.nightWeight }" alt="" draggable="false" v-on="{ error: renderErrorHandler }">
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, shallowRef, watch, type ComponentPublicInstance, type CSSProperties } from 'vue'
import { useCharacterSceneContext } from '../composables/useAppearance'
import { themeAssetToUrl } from '../utils/themeRuntime'
import { createThemeCharacterScene, getCharacterSceneDescriptor, sceneLightForLocalDate, type SceneState, type SceneDescriptor, type SceneLightingSample, type SceneDecodeHandle } from '../utils/themeCharacterScene'
import { validateCoordinatedCharacterLoop, coordinatedLoopAssetPaths, coordinatedPageKeyframes, type CoordinatedCharacterPage } from '../utils/coordinatedCharacterLoop'
const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true })
const context = useCharacterSceneContext()
const state = shallowRef<SceneState>({ ready: false, key: null, pack: null, session: 0, ...sceneLightForLocalDate(new Date()) })
const descriptor = computed(() => getCharacterSceneDescriptor(state.value.pack))
const urls = computed(() => {
  const paths = descriptor.value?.paths
  return {
    day: paths ? themeAssetToUrl(paths.day) || '' : '', night: paths ? themeAssetToUrl(paths.night) || '' : '',
    subject: paths ? themeAssetToUrl(paths.subject) || '' : '', foreground: paths ? themeAssetToUrl(paths.foreground) || '' : '',
  }
})
const subjectStyle = computed(() => {
  const scene = descriptor.value
  if (!scene) return {}
  const rect = scene.subjectRect, frame = scene.frame
  return { left: `${rect.x / frame.width * 100}%`, top: `${rect.y / frame.height * 100}%`, width: `${rect.width / frame.width * 100}%`, height: `${rect.height / frame.height * 100}%`, opacity: 1 - .35 * state.value.nightWeight }
})
const far = shallowRef<HTMLElement>(), middle = shallowRef<HTMLElement>(), near = shallowRef<HTMLElement>()
const day = shallowRef<HTMLElement>(), night = shallowRef<HTMLElement>(), warm = shallowRef<HTMLElement>()
const subject = shallowRef<HTMLElement>(), foreground = shallowRef<HTMLElement>()
interface RenderedPage {
  identity: string
  session: number
  metadata: CoordinatedCharacterPage
  url: string
  style: CSSProperties
  setElement: (value: Element | ComponentPublicInstance | null) => void
}
interface RenderedTile { id: string; identity: string; style: CSSProperties; pages: RenderedPage[] }
const renderedTiles = shallowRef<RenderedTile[]>([])
const pageElements = new Map<string, HTMLElement>()
let controller: ReturnType<typeof createThemeCharacterScene> | undefined
let media: MediaQueryList | undefined
let mounted = false, listening = false, pageActive = true, animationEpoch = 0, lightEpoch = 0
let driftAnimations: Animation[] = [], lightAnimations: Animation[] = []
let stopWatch: (() => void) | undefined
function ownedPageRef(identity: string, session: number): RenderedPage['setElement'] {
  let owned: HTMLElement | null = null
  return value => {
    if (value === null) {
      if (owned && pageElements.get(identity) === owned) pageElements.delete(identity)
      owned = null
      return
    }
    if (!mounted || state.value.session !== session || !state.value.ready
      || typeof HTMLElement === 'undefined' || !(value instanceof HTMLElement)) return
    owned = value
    pageElements.set(identity, value)
  }
}
// Build models only after the decode-attempt validator succeeds. Primitive
// watch sources keep page/ref identity stable through clock and light updates.
const stopPageWatch = watch([() => state.value.session, () => state.value.pack, () => state.value.ready] as const, ([session, pack, ready]) => {
  pageElements.clear()
  if (!ready || !pack) { renderedTiles.value = []; return }
  const loop = getCharacterSceneDescriptor(pack)?.coordinatedLoop
  if (!loop) { renderedTiles.value = []; return }
  const [sourceWidth, sourceHeight] = loop.sourceSize
  renderedTiles.value = loop.tiles.map(tile => {
    const identity = `${session}:${tile.id}`
    const [x, y, width, height] = tile.viewportRect
    return {
      id: tile.id, identity,
      style: { left: `${x / sourceWidth * 100}%`, top: `${y / sourceHeight * 100}%`, width: `${width / sourceWidth * 100}%`, height: `${height / sourceHeight * 100}%` },
      pages: tile.pages.map(page => {
        const pageIdentity = `${identity}:${page.path}`
        return {
          identity: pageIdentity, session, metadata: page, url: themeAssetToUrl(page.path) || '',
          style: { width: `${page.grid[0] * 100}%`, height: `${page.grid[1] * 100}%`, opacity: page.firstFrame === 0 ? 1 : 0 },
          setElement: ownedPageRef(pageIdentity, session),
        }
      }),
    }
  })
}, { immediate: true, flush: 'sync' })
// A detached A image cannot fail a new A session, even with the same pack/revision key.
const renderErrorHandler = computed(() => {
  const { key, session } = state.value
  return () => controller?.fail(key, session)
})
function cancelAnimations(animations: Animation[]) {
  const owned = animations.splice(0)
  for (const animation of owned) {
    try { animation.cancel() } catch { /* Attempt every owned cancellation. */ }
  }
}
function animationTime(): number | null {
  try {
    const time = document.timeline?.currentTime
    return typeof time === 'number' && Number.isFinite(time) ? time : null
  } catch { return null }
}
function stopMotion() {
  ++animationEpoch; ++lightEpoch
  cancelAnimations(driftAnimations); cancelAnimations(lightAnimations)
}
function startMotion(scene: SceneDescriptor) {
  const ticket = animationEpoch, session = state.value.session
  void nextTick(() => {
    const current = () => mounted && ticket === animationEpoch && state.value.ready && session === state.value.session
    if (!current()) return
    const loop = scene.coordinatedLoop
    const startTime = animationTime()
    if (!loop || startTime === null) return
    const layers = [far.value, middle.value, near.value]
    if (layers.some(layer => !layer || typeof layer.animate !== 'function')) return
    const pages = renderedTiles.value.flatMap(tile => tile.pages)
    if (pages.length !== loop.tiles.reduce((count, tile) => count + tile.pages.length, 0)
      || pages.some(page => page.session !== session || typeof pageElements.get(page.identity)?.animate !== 'function')) return
    const created: Animation[] = []
    try {
      for (const [i, depth] of (['far', 'middle', 'near'] as const).entries()) {
        const { distance, duration } = scene.motion[depth]
        const direction = i === 1 ? -1 : 1
        // Vector lengths are bounded by 2/6/12 CSS px; one shared static camera.
        created.push(layers[i]!.animate([
          { transform: 'translate(0px, 0px)' },
          { transform: `translate(${direction * distance * .8}px, ${-distance * .6}px)` },
          { transform: 'translate(0px, 0px)' },
          { transform: `translate(${-direction * distance * .8}px, ${distance * .6}px)` },
          { transform: 'translate(0px, 0px)' },
        ], { duration, iterations: Infinity, easing: 'ease-in-out' }))
      }
      for (const page of pages) {
        const keyframes = coordinatedPageKeyframes(loop, page.metadata)
        if (keyframes.length !== 97) throw new Error('Invalid coordinated page')
        created.push(pageElements.get(page.identity)!.animate(keyframes, {
          duration: loop.durationMs, iterations: Infinity, easing: 'linear', fill: 'both',
        }))
      }
      if (!current()) throw new Error('Stale scene animation setup')
      // One captured numeric timeline point for every page and all three drifts.
      for (const animation of created) {
        animation.startTime = startTime
        if (animation.startTime !== startTime) throw new Error('Animation timeline unavailable')
      }
      if (!current()) throw new Error('Stale scene animation setup')
      driftAnimations.push(...created)
    } catch {
      cancelAnimations(created)
      ++lightEpoch
      cancelAnimations(lightAnimations)
    }
  })
}
function applyLighting(sample: SceneLightingSample) {
  const ticket = ++lightEpoch, session = state.value.session
  cancelAnimations(lightAnimations)
  const apply = () => {
    if (!mounted || ticket !== lightEpoch || !state.value.ready || session !== state.value.session) return
    const { current, next } = sample
    const entries: Array<[HTMLElement | undefined, number, number]> = [
      [day.value, current.dayWeight, next.dayWeight], [night.value, current.nightWeight, next.nightWeight],
      [warm.value, current.warmWeight, next.warmWeight],
      [subject.value, 1 - .35 * current.nightWeight, 1 - .35 * next.nightWeight],
      [foreground.value, 1 - .35 * current.nightWeight, 1 - .35 * next.nightWeight],
    ]
    for (const [element, from] of entries) if (element) element.style.opacity = String(from)
    if (!sample.animate || animationTime() === null || entries.some(([element]) => !element || typeof element.animate !== 'function')) return
    try {
      for (const [element, from, to] of entries) {
        if (from === to) continue
        lightAnimations.push(element!.animate([{ opacity: from }, { opacity: to }], { duration: sample.durationMs, easing: 'linear', fill: 'forwards' }))
      }
    } catch { cancelAnimations(lightAnimations) }
  }
  // Correct existing nodes now; always defer animation ownership until Vue has
  // replaced any old keyed nodes. The template supplies new nodes' first paint.
  if (day.value) day.value.style.opacity = String(sample.current.dayWeight)
  if (night.value) night.value.style.opacity = String(sample.current.nightWeight)
  if (warm.value) warm.value.style.opacity = String(sample.current.warmWeight)
  if (subject.value) subject.value.style.opacity = String(1 - .35 * sample.current.nightWeight)
  if (foreground.value) foreground.value.style.opacity = String(1 - .35 * sample.current.nightWeight)
  void nextTick(apply)
}
function decodeAssets(scene: SceneDescriptor): SceneDecodeHandle {
  const loop = scene.coordinatedLoop
  // Called inside the driver's guarded decode attempt, never at module load or
  // while rendering partial geometry. Unsupported composition keeps old static art.
  if (!validateCoordinatedCharacterLoop(loop) || loop.pack !== scene.pack || loop.basePath !== scene.paths.subject) {
    throw new Error('Invalid coordinated character loop')
  }
  if (typeof CSS === 'undefined' || typeof CSS.supports !== 'function' || !CSS.supports('mix-blend-mode', 'plus-lighter')) {
    throw new Error('Coordinated composition unavailable')
  }
  const images: HTMLImageElement[] = []
  let released = false
  const release = () => {
    if (released) return
    released = true
    for (const image of images) { image.onload = null; image.onerror = null; image.removeAttribute('src') }
    images.length = 0
  }
  const pending: Promise<unknown>[] = []
  try {
    const paths = [...new Set([...Object.values(scene.paths), ...coordinatedLoopAssetPaths(loop)])]
    for (const path of paths) {
      const url = themeAssetToUrl(path)
      if (!url) throw new Error('Unindexed character scene asset')
      const image = new Image()
      images.push(image); image.src = url
      // Attach rejection handling immediately, including a later synchronous throw.
      pending.push(Promise.resolve().then(() => released ? undefined : image.decode()))
    }
  } catch (error) { pending.push(Promise.reject(error)) }
  const promise = Promise.all(pending)
  return { promise, release }
}
function syncEnvironment() {
  controller?.setEnvironment({ visible: pageActive && !document.hidden, focused: document.hasFocus(), reduced: media?.matches ?? true })
}
function pageHide() { pageActive = false; syncEnvironment() }
function pageShow() { pageActive = true; syncEnvironment() }
function listen() {
  if (listening) return
  listening = true
  document.addEventListener('visibilitychange', syncEnvironment)
  window.addEventListener('focus', syncEnvironment)
  window.addEventListener('blur', syncEnvironment)
  window.addEventListener('pageshow', pageShow)
  window.addEventListener('pagehide', pageHide)
  media?.addEventListener('change', syncEnvironment)
}
function unlisten() {
  if (!listening) return
  listening = false
  document.removeEventListener('visibilitychange', syncEnvironment)
  window.removeEventListener('focus', syncEnvironment)
  window.removeEventListener('blur', syncEnvironment)
  window.removeEventListener('pageshow', pageShow)
  window.removeEventListener('pagehide', pageHide)
  media?.removeEventListener('change', syncEnvironment)
}
onMounted(() => {
  mounted = true
  media = window.matchMedia('(prefers-reduced-motion: reduce)')
  controller = createThemeCharacterScene({
    decode: decodeAssets, now: () => new Date(),
    setEvery: (callback, ms) => window.setInterval(callback, ms), clearEvery: id => window.clearInterval(id),
    publish: next => { if (mounted) state.value = next }, startMotion, stopMotion, applyLighting,
  })
  stopWatch = watch(() => [context.value, props.active] as const, ([current, active]) => {
    const enabled = current.available && current.enabled && active
    if (enabled) { if (!listening) pageActive = true; listen(); syncEnvironment() }
    else unlisten()
    controller?.setContext({ ...current, enabled })
  }, { immediate: true, flush: 'sync' })
})
onBeforeUnmount(() => {
  mounted = false
  stopWatch?.(); stopPageWatch(); controller?.dispose(); unlisten(); pageElements.clear()
})
</script>

<style>
/* Suppression is tied to the current pack's ready scene; no body style writes. */
[data-theme="a"][data-background-source="theme"] #app:has(> .theme-character-scene[data-pack="a"][data-ready="true"])::before,
[data-theme="b"][data-background-source="theme"] #app:has(> .theme-character-scene[data-pack="b"][data-ready="true"])::before,
[data-theme="d"][data-background-source="theme"] #app:has(> .theme-character-scene[data-pack="d"][data-ready="true"])::before { background-image: none; }
.theme-character-scene { position: fixed; inset: 0; z-index: -2; overflow: hidden; contain: strict; isolation: isolate; pointer-events: none; user-select: none; opacity: var(--theme-background-opacity, 1); }
/* One cover camera: right anchored, vertically centered, at least 16px overscan.
   All assets map to this rect, including the two <0.1% foreground size variants. */
.theme-character-scene__frame { position: absolute; right: -16px; top: 50%; width: max(calc(100vw + 32px), calc((100vh + 32px) * 1672 / 941)); aspect-ratio: 1672 / 941; transform: translateY(-50%); }
.theme-character-scene__layer { position: absolute; inset: 0; pointer-events: none; }
.theme-character-scene__layer[data-depth="far"] { z-index: 0; isolation: isolate; }
.theme-character-scene__layer[data-depth="middle"] { z-index: 1; }
.theme-character-scene__layer[data-depth="near"] { z-index: 2; }
.theme-character-scene__image { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: fill; }
.theme-character-scene__day, .theme-character-scene__night { mix-blend-mode: plus-lighter; }
.theme-character-scene__subject-group { position: absolute; isolation: isolate; overflow: hidden; }
.theme-character-scene__subject { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: fill; mix-blend-mode: plus-lighter; }
.theme-character-scene__coordinated-viewport { position: absolute; overflow: hidden; pointer-events: none; }
.theme-character-scene__coordinated-page { position: absolute; left: 0; top: 0; max-width: none; max-height: none; object-fit: fill; pointer-events: none; transform: translate(0%, 0%); mix-blend-mode: plus-lighter; }
.theme-character-scene__warm { position: absolute; inset: 0; background: linear-gradient(115deg, #f4ba91, transparent 75%); pointer-events: none; }
</style>
