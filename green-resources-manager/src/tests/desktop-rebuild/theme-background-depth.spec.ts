import { describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, nextTick, shallowRef } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import * as appearanceApi from '../../composables/useAppearance'
import appearanceManager from '../../composables/useAppearance'
import { DEFAULT_APPEARANCE, DEFAULT_BACKGROUND, resolveCharacterScenePack, type CharacterSceneContext } from '../../models/appearance'
import ThemeCharacterScene from '../../components/ThemeCharacterScene.vue'

const readActualCharacterSceneContext = appearanceApi.useCharacterSceneContext

type DecodeMode = 'deferred' | 'throw' | 'reject'
type CssSupportMode = 'supported' | 'unsupported' | 'throw'
type CapturedError = {
  target: HTMLImageElement
  listener: EventListenerOrEventListenerObject
  handlers: EventListenerOrEventListenerObject[]
}
type AnimationProbe = {
  element: Element
  keyframes: Keyframe[]
  timing: number | KeyframeAnimationOptions
  cancel: ReturnType<typeof vi.fn>
  startTime: number | null
}

const COORDINATED_IMAGE_COUNTS = { a: 9, b: 5, d: 6 } as const
const COORDINATED_PAGE_COUNTS = { a: 5, b: 1, d: 2 } as const
const COORDINATED_PAGE_FILES = {
  a: ['upper-atlas.png', 'middle-0-atlas.png', 'middle-1-atlas.png', 'left-atlas.png', 'right-atlas.png'],
  b: ['body-atlas.png'],
  d: ['upper-atlas.png', 'skirt-atlas.png'],
} as const

function transformAnimations<T extends AnimationProbe>(animations: readonly T[]): T[] {
  return animations.filter(animation => animation.keyframes.some(frame => typeof frame.transform === 'string'))
}

function capturedDomHandlers(listener: EventListenerOrEventListenerObject): EventListenerOrEventListenerObject[] {
  const value = typeof listener === 'function'
    ? (listener as EventListener & { value?: unknown }).value
    : undefined
  const candidates = Array.isArray(value) ? value : value === undefined ? [listener] : [value]
  return candidates.filter((candidate): candidate is EventListenerOrEventListenerObject =>
    typeof candidate === 'function' || !!candidate && typeof candidate === 'object' && 'handleEvent' in candidate && typeof candidate.handleEvent === 'function',
  )
}

function bundledBackgroundPath(themeId: string): string {
  const pack = themeId === 'auto' ? 'a' : themeId
  if (pack === 'd') return 'raster/widescreen-integrated-day-v3.png'
  if (pack === 'a' || pack === 'b') return 'raster/widescreen-character-day-v5.png'
  return ''
}

/** Context owned by this isolated harness, separate from the retired live projection. */
function fixtureCharacterSceneContext(themeId = 'a', overrides: Partial<CharacterSceneContext> = {}): Readonly<CharacterSceneContext> {
  return Object.freeze({
    pack: resolveCharacterScenePack(themeId), mode: 'light', available: true, enabled: true,
    ...overrides,
  })
}

function captureAppearanceEnvironment() {
  const root = document.documentElement
  const attributes = [...root.attributes].map(({ name, value }) => [name, value] as const)
  const storedTheme = localStorage.getItem('butter-manager-theme')
  return () => {
    for (const attribute of [...root.attributes]) root.removeAttribute(attribute.name)
    for (const [name, value] of attributes) root.setAttribute(name, value)
    if (storedTheme === null) localStorage.removeItem('butter-manager-theme')
    else localStorage.setItem('butter-manager-theme', storedTheme)
  }
}

function setAppearance(options: {
  themeId?: string
  material?: 'ordinary' | 'frosted'
  source?: 'theme' | 'user' | 'none'
  backgroundEnabled?: boolean
  choice?: boolean
} = {}) {
  // Exercise the real static theme/background projection. The fixture controls
  // component eligibility independently.
  const themeId = options.themeId ?? 'a'
  const source = options.source ?? 'theme'
  const result = appearanceManager.applyControlledSettings({
    appearance: {
      ...DEFAULT_APPEARANCE,
      themeId,
      surfaceMaterial: options.material ?? 'ordinary',
      characterMotionEnabled: options.choice ?? true,
      background: {
        ...DEFAULT_BACKGROUND,
        source,
        enabled: options.backgroundEnabled ?? true,
        path: source === 'user' ? '/abd-test-fixture/custom.png' : source === 'theme' ? bundledBackgroundPath(themeId) : '',
      },
    },
  })
  expect(result.ok).toBe(true)
  return result
}

async function fixture(options: {
  decode?: DecodeMode
  decodeFailureAt?: number
  waapi?: boolean
  cssSupports?: CssSupportMode
  timelineTime?: number | null
  throwAnimationAt?: number
  throwStartTimeAt?: number
  appearance?: Parameters<typeof setAppearance>[0]
  sceneContext?: Partial<CharacterSceneContext>
} = {}) {
  let id = 0
  let focused = true
  let hidden = false
  let reduced = false
  let systemDark = false
  const timers = new Map<number, () => void>()
  const mediaListeners = new Map<string, Set<(event: MediaQueryListEvent) => void>>()
  const documentListeners: { type: string; listener: EventListenerOrEventListenerObject }[] = []
  const windowListeners: { type: string; listener: EventListenerOrEventListenerObject }[] = []
  const pending: { resolve: () => void; reject: () => void }[] = []
  const images: { src: string; decode: () => Promise<void> }[] = []
  const requestedPaths: string[] = []
  const animations: AnimationProbe[] = []
  const capturedErrors: CapturedError[] = []
  const documentRemovedListeners: { type: string; listener: EventListenerOrEventListenerObject }[] = []
  const windowRemovedListeners: { type: string; listener: EventListenerOrEventListenerObject }[] = []
  let decodeCalls = 0
  let pageAnimateCalls = 0
  let startTimeSetCalls = 0
  const sceneContextState = shallowRef<Readonly<CharacterSceneContext>>(
    fixtureCharacterSceneContext(options.appearance?.themeId ?? 'a', options.sceneContext),
  )
  const sceneContextView = computed(() => sceneContextState.value)
  const cssSupports = vi.fn((property: string, value: string) => {
    if (options.cssSupports === 'throw') throw new Error('plus-lighter support unavailable')
    return options.cssSupports !== 'unsupported' && property === 'mix-blend-mode' && value === 'plus-lighter'
  })
  const originalAdd = EventTarget.prototype.addEventListener
  const originalRemove = EventTarget.prototype.removeEventListener
  const originalImageAdd = HTMLImageElement.prototype.addEventListener
  const originalAnimate = Object.getOwnPropertyDescriptor(Element.prototype, 'animate')
  const originalTimeline = Object.getOwnPropertyDescriptor(document, 'timeline')
  const restoreAppearanceEnvironment = captureAppearanceEnvironment()
  let wrapper: ReturnType<typeof mount> | null = null
  let closed = false
  let animateInstalled = false

  class ControlledImage {
    private currentSrc = ''
    get src() { return this.currentSrc }
    set src(value: string) {
      this.currentSrc = value
      if (value) requestedPaths.push(value)
    }
    onload: ((event: Event) => void) | null = null
    onerror: ((event: Event) => void) | null = null
    constructor() { images.push(this) }
    removeAttribute(name: string) { if (name === 'src') this.src = '' }
    decode() {
      const callIndex = decodeCalls++
      const shouldFail = options.decode !== undefined && (options.decodeFailureAt === undefined || options.decodeFailureAt === callIndex)
      if (shouldFail && options.decode === 'throw') throw new Error('synchronous image decode failure')
      if (shouldFail && options.decode === 'reject') return Promise.reject(new Error('image decode rejection'))
      return new Promise<void>((resolve, reject) => pending.push({ resolve, reject }))
    }
  }

  const clicks = vi.fn()
  const updated = vi.fn()
  const Host = defineComponent({
    props: { active: { type: Boolean, default: true } },
    components: { ThemeCharacterScene },
    setup: () => ({ clicks }),
    template: `<div class="depth-host" style="display:grid;grid-template-columns:80px 1fr;padding:12px">
      <ThemeCharacterScene :active="active" />
      <main class="depth-content" style="overflow:auto;font-size:16px"><button @click="clicks">Resource</button></main>
    </div>`,
  })

  const cleanup = async (assertCleanup: boolean) => {
    if (closed) return
    closed = true
    try {
      wrapper?.unmount()
      pending.forEach(item => item.resolve())
      await flushPromises()
      appearanceManager.__resetForTest()
      if (assertCleanup) {
        expect(timers.size).toBe(0)
        expect(images.every(image => image.src === '')).toBe(true)
        expect(animations.every(animation => animation.cancel.mock.calls.length > 0)).toBe(true)
        expect([...mediaListeners.values()].reduce((sum, listeners) => sum + listeners.size, 0)).toBe(0)
        for (const listener of documentListeners) expect(documentRemovedListeners).toContainEqual(listener)
        for (const listener of windowListeners) expect(windowRemovedListeners).toContainEqual(listener)
      }
    } finally {
      if (originalTimeline) Object.defineProperty(document, 'timeline', originalTimeline)
      else Reflect.deleteProperty(document, 'timeline')
      if (animateInstalled) {
        if (originalAnimate) Object.defineProperty(Element.prototype, 'animate', originalAnimate)
        else delete (Element.prototype as Partial<Element>).animate
      }
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
      restoreAppearanceEnvironment()
    }
  }

  try {
    appearanceManager.__resetForTest()
    vi.spyOn(window, 'matchMedia').mockImplementation(query => {
      const listeners = mediaListeners.get(query) ?? new Set<(event: MediaQueryListEvent) => void>()
      mediaListeners.set(query, listeners)
      return {
        media: query,
        get matches() {
          return query.includes('reduced-motion') ? reduced : query.includes('prefers-color-scheme: dark') ? systemDark : false
        },
        addEventListener: (_name: string, listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
        removeEventListener: (_name: string, listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
      } as unknown as MediaQueryList
    })
    setAppearance(options.appearance)
    vi.spyOn(appearanceApi, 'useCharacterSceneContext').mockReturnValue(sceneContextView)
    vi.stubGlobal('Image', ControlledImage)
    vi.stubGlobal('CSS', { supports: cssSupports } as unknown as typeof CSS)
    Object.defineProperty(document, 'timeline', {
      configurable: true,
      get: () => options.timelineTime === null ? null : { currentTime: options.timelineTime ?? 0 },
    })
    vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
    vi.spyOn(window, 'setInterval').mockImplementation((callback) => {
      timers.set(++id, callback as () => void)
      return id as unknown as ReturnType<typeof window.setInterval>
    })
    vi.spyOn(window, 'clearInterval').mockImplementation(key => { timers.delete(Number(key)) })
    vi.spyOn(EventTarget.prototype, 'addEventListener').mockImplementation(function (type, listener, eventOptions) {
      if (listener && this === document && type === 'visibilitychange') documentListeners.push({ type, listener })
      if (listener && this === window && ['focus', 'blur', 'pageshow', 'pagehide'].includes(type)) windowListeners.push({ type, listener })
      return originalAdd.call(this, type, listener, eventOptions)
    })
    vi.spyOn(HTMLImageElement.prototype, 'addEventListener').mockImplementation(function (type, listener, eventOptions) {
      if (type === 'error' && listener) capturedErrors.push({ target: this, listener, handlers: capturedDomHandlers(listener) })
      return originalImageAdd.call(this, type, listener, eventOptions)
    })
    vi.spyOn(EventTarget.prototype, 'removeEventListener').mockImplementation(function (type, listener, eventOptions) {
      if (listener && this === document && type === 'visibilitychange') documentRemovedListeners.push({ type, listener })
      if (listener && this === window && ['focus', 'blur', 'pageshow', 'pagehide'].includes(type)) windowRemovedListeners.push({ type, listener })
      return originalRemove.call(this, type, listener, eventOptions)
    })
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: options.waapi === false ? undefined : function (this: Element, keyframes: Keyframe[] = [], timing: number | KeyframeAnimationOptions = {}) {
        if (this.getAttribute('data-scene-role') === 'coordinated-page'
          && options.throwAnimationAt === ++pageAnimateCalls) throw new Error('controlled animation creation failure')
        const cancel = vi.fn()
        const probe: AnimationProbe = { element: this, keyframes, timing, cancel, startTime: null }
        const handle = {
          cancel,
          finished: Promise.resolve(undefined as unknown as Animation),
          playState: 'running' as AnimationPlayState,
          get startTime() { return probe.startTime },
          set startTime(value: Animation['startTime']) {
            if (options.throwStartTimeAt === ++startTimeSetCalls) throw new Error('controlled startTime assignment failure')
            if (typeof value === 'number') {
              probe.startTime = value
              return
            }
            if (value === null) {
              probe.startTime = null
              return
            }
            throw new Error('unexpected nonnumeric startTime')
          },
        }
        animations.push(probe)
        return handle as unknown as Animation
      },
    })
    animateInstalled = true
    wrapper = mount(Host, {
      global: { mixins: [{ updated() { if (this.$el instanceof Element && this.$el.classList.contains('theme-character-scene')) updated() } }] },
    })
  } catch (error) {
    await cleanup(false)
    throw error
  }

  return {
    wrapper: wrapper!, timers, mediaListeners, pending, images, requestedPaths, animations, capturedErrors, clicks, updated, cssSupports,
    get decodeCalls() { return decodeCalls },
    async ready(from = 0) {
      await flushPromises()
      pending.slice(from).forEach(item => item.resolve())
      await flushPromises()
    },
    resolve(from: number, count: number) { pending.slice(from, from + count).forEach(item => item.resolve()) },
    async setActive(value: boolean) { await wrapper!.setProps({ active: value }) },
    setControlledSceneContext(themeId: string, overrides: Partial<CharacterSceneContext> = {}) {
      sceneContextState.value = fixtureCharacterSceneContext(themeId, overrides)
    },
    tick() { [...timers.values()].forEach(callback => callback()) },
    focus(value: boolean) { focused = value; window.dispatchEvent(new Event(value ? 'focus' : 'blur')) },
    visibility(value: boolean) { hidden = !value; document.dispatchEvent(new Event('visibilitychange')) },
    page(value: boolean) { window.dispatchEvent(new Event(value ? 'pageshow' : 'pagehide')) },
    reduce(value: boolean) {
      reduced = value
      for (const [query, listeners] of mediaListeners) {
        if (query.includes('reduced-motion')) [...listeners].forEach(listener => listener({ matches: value } as MediaQueryListEvent))
      }
    },
    changeSystem(value: boolean) {
      systemDark = value
      for (const [query, listeners] of mediaListeners) {
        if (query.includes('prefers-color-scheme')) [...listeners].forEach(listener => listener({ matches: value } as MediaQueryListEvent))
      }
    },
    findError(image: HTMLImageElement) { return capturedErrors.find(item => item.target === image) },
    close() { return cleanup(true) },
  }
}

function invokeCapturedImageErrorListener(captured: CapturedError) {
  const event = new Event('error')
  for (const handler of captured.handlers) {
    if (typeof handler === 'function') handler.call(captured.target, event)
    else handler.handleEvent(event)
  }
}

type SceneHarness = Awaited<ReturnType<typeof fixture>>

function coordinatedPageAnimations(h: SceneHarness): AnimationProbe[] {
  return h.animations.filter(animation => animation.element.getAttribute('data-scene-role') === 'coordinated-page')
}

function sceneMotionAnimations(h: SceneHarness): AnimationProbe[] {
  return h.animations.filter(animation => {
    const depth = animation.element.getAttribute('data-depth')
    return depth === 'far' || depth === 'middle' || depth === 'near'
      || animation.element.getAttribute('data-scene-role') === 'coordinated-page'
  })
}

describe('Frozen A/B/D scene component isolation and layered depth', () => {
  it('waits for all A pages and keeps the three decorative depths outside content layout and input', async () => {
    const h = await fixture()
    try {
      const content = h.wrapper.get('.depth-content').element.outerHTML
      const hostStyle = h.wrapper.attributes('style')
      await flushPromises()
      expect(h.cssSupports).toHaveBeenCalledWith('mix-blend-mode', 'plus-lighter')
      expect(h.images).toHaveLength(COORDINATED_IMAGE_COUNTS.a)
      const requestedPaths = h.images.map(image => image.src)
      expect(requestedPaths[0]).toContain('far-day-v2.png')
      expect(requestedPaths[1]).toContain('far-night-v2.png')
      expect(requestedPaths[2]).toContain('/motion/coordinated-v1/base.png')
      expect(requestedPaths[3]).toContain('foreground-v2.png')
      expect(requestedPaths.slice(4)).toEqual(expect.arrayContaining([
        expect.stringContaining('/motion/coordinated-v1/upper-atlas.png'),
        expect.stringContaining('/motion/coordinated-v1/middle-0-atlas.png'),
        expect.stringContaining('/motion/coordinated-v1/middle-1-atlas.png'),
        expect.stringContaining('/motion/coordinated-v1/left-atlas.png'),
        expect.stringContaining('/motion/coordinated-v1/right-atlas.png'),
      ]))
      expect(h.pending).toHaveLength(COORDINATED_IMAGE_COUNTS.a)
      expect(h.timers.size).toBe(0)
      expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)
      h.resolve(0, COORDINATED_IMAGE_COUNTS.a - 1)
      await flushPromises()
      expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)

      h.resolve(COORDINATED_IMAGE_COUNTS.a - 1, 1)
      await flushPromises()
      await nextTick()
      const scene = h.wrapper.get('.theme-character-scene')
      expect(scene.attributes()).toMatchObject({ 'data-pack': 'a', 'data-ready': 'true' })
      expect(scene.attributes('data-session-key')).toBeTruthy()
      expect(scene.attributes('aria-hidden')).toBe('true')
      expect(scene.attributes()).toHaveProperty('inert')
      expect(scene.findAll('[data-depth]').map(layer => layer.attributes('data-depth'))).toEqual(['far', 'middle', 'near'])
      expect(scene.findAll('[data-depth="far"] img')).toHaveLength(2)
      expect(scene.findAll('img')).toHaveLength(COORDINATED_IMAGE_COUNTS.a)
      expect(scene.findAll('img').map(image => image.attributes('src')).join('\n')).toMatch(/far-day-v2\.png/)
      expect(scene.findAll('img').map(image => image.attributes('src')).join('\n')).toMatch(/far-night-v2\.png/)
      expect(scene.findAll('img').map(image => image.attributes('src')).join('\n')).toMatch(/coordinated-v1\/base\.png/)
      expect(scene.findAll('img').map(image => image.attributes('src')).join('\n')).toMatch(/foreground-v2\.png/)
      expect(scene.findAll('img').map(image => image.attributes('src')).join('\n')).toMatch(/coordinated-v1\/upper-atlas\.png/)
      expect(scene.findAll('img').map(image => image.attributes('src')).join('\n')).not.toMatch(/hair-atlas-v1\.png|local-atlas-v1\.png/)
      const subjectGroup = scene.get('[data-scene-role="subject-group"]')
      const subjectBase = scene.get('[data-scene-role="subject-base"]')
      const tiles = scene.findAll('[data-scene-role="coordinated-tile"]')
      const pages = scene.findAll('[data-scene-role="coordinated-page"]')
      expect(subjectGroup.classes()).toContain('theme-character-scene__subject-group')
      expect(subjectBase.classes()).toContain('theme-character-scene__subject')
      expect(tiles).toHaveLength(4)
      expect(pages).toHaveLength(COORDINATED_PAGE_COUNTS.a)
      expect(subjectGroup.element.contains(subjectBase.element)).toBe(true)
      expect(tiles.every(tile => subjectGroup.element.contains(tile.element))).toBe(true)
      expect(subjectBase.attributes('src')).toMatch(/coordinated-v1\/base\.png/)
      expect(pages.map(page => page.attributes('data-page-path'))).toEqual([
        'themes/a/motion/coordinated-v1/upper-atlas.png',
        'themes/a/motion/coordinated-v1/middle-0-atlas.png',
        'themes/a/motion/coordinated-v1/middle-1-atlas.png',
        'themes/a/motion/coordinated-v1/left-atlas.png',
        'themes/a/motion/coordinated-v1/right-atlas.png',
      ])
      for (const tile of tiles) {
        const visiblePages = tile.findAll('[data-scene-role="coordinated-page"]')
          .filter(page => (page.element as HTMLImageElement).style.opacity === '1')
        expect(visiblePages, tile.attributes('data-tile-id')).toHaveLength(1)
      }
      const middlePages = pages.filter(page => page.attributes('data-tile-id') === 'middle')
      expect(middlePages).toHaveLength(2)
      const middle0 = coordinatedPageAnimations(h).find(animation => animation.element.getAttribute('data-page-path')?.endsWith('middle-0-atlas.png'))
      const middle1 = coordinatedPageAnimations(h).find(animation => animation.element.getAttribute('data-page-path')?.endsWith('middle-1-atlas.png'))
      expect(middle0?.keyframes).toHaveLength(97)
      expect(middle1?.keyframes).toHaveLength(97)
      expect(middle0?.keyframes[47]).toMatchObject({ offset: 47 / 96, opacity: 1, transform: 'translate(-75%, -91.66666666666667%)' })
      expect(middle0?.keyframes[48]).toMatchObject({ opacity: 0, transform: 'translate(0%, 0%)' })
      expect(middle0?.keyframes[95]).toMatchObject({ opacity: 0, transform: 'translate(0%, 0%)' })
      expect(middle1?.keyframes[47]).toMatchObject({ opacity: 0, transform: 'translate(0%, 0%)' })
      expect(middle1?.keyframes[48]).toMatchObject({ offset: 48 / 96, opacity: 1, transform: 'translate(0%, 0%)' })
      expect(middle1?.keyframes[95]).toMatchObject({ opacity: 1, transform: 'translate(-75%, -91.66666666666667%)' })
      expect(middle0?.keyframes[96]).toMatchObject({ offset: 1, opacity: 1, transform: 'translate(0%, 0%)' })
      expect(middle1?.keyframes[96]).toMatchObject({ offset: 1, opacity: 0, transform: 'translate(0%, 0%)' })
      for (const tile of tiles) {
        const tileId = tile.attributes('data-tile-id')
        const tilePages = coordinatedPageAnimations(h).filter(animation => animation.element.getAttribute('data-tile-id') === tileId)
        for (let frame = 0; frame <= 96; frame++) {
          expect(tilePages.filter(animation => animation.keyframes[frame]?.opacity === 1), `${tileId} frame ${frame}`).toHaveLength(1)
        }
      }
      const atlasStyle = (pages[0]!.element as HTMLImageElement).style
      const groupStyle = (subjectGroup.element as HTMLElement).style
      expect(atlasStyle.width).toBe('800%')
      expect(atlasStyle.height).toBe('1200%')
      expect(groupStyle.opacity).not.toBe('')
      expect((subjectBase.element as HTMLImageElement).style.opacity).toBe('')
      expect(atlasStyle.opacity).toBe('1')
      for (const image of scene.findAll('img')) {
        expect(image.attributes('draggable')).toBe('false')
        expect(image.attributes('alt')).toBe('')
      }
      expect(scene.findAll('button,input,a,select,[tabindex]')).toHaveLength(0)
      expect(h.wrapper.get('.depth-content').element.outerHTML).toBe(content)
      expect(h.wrapper.attributes('style')).toBe(hostStyle)
      await h.wrapper.get('button').trigger('click')
      expect(h.clicks).toHaveBeenCalledTimes(1)
      await nextTick()
      const motion = sceneMotionAnimations(h)
      const motionDurations = motion.map(animation => typeof animation.timing === 'number' ? animation.timing : animation.timing.duration)
      for (const duration of [24_000, 20_000, 18_000]) expect(motionDurations).toContain(duration)
      expect(motionDurations.filter(duration => duration === 8000)).toHaveLength(COORDINATED_PAGE_COUNTS.a)
      expect(coordinatedPageAnimations(h).every(animation => animation.timing !== undefined && typeof animation.timing !== 'number'
        && animation.timing.duration === 8000 && animation.timing.iterations === Infinity
        && animation.timing.easing === 'linear' && animation.timing.fill === 'both')).toBe(true)
      expect(motion).toHaveLength(3 + COORDINATED_PAGE_COUNTS.a)
      expect(motion.map(animation => animation.startTime)).toEqual(Array(3 + COORDINATED_PAGE_COUNTS.a).fill(0))
      expect(transformAnimations(h.animations)).toHaveLength(3 + COORDINATED_PAGE_COUNTS.a)

      const source = readFileSync('src/components/ThemeCharacterScene.vue', 'utf8')
      const styles = source.split('<style')[1].split('</style>')[0]
      const pageTemplate = source.match(/<img v-for="page in tile\.pages"[^>]+>/)?.[0] ?? ''
      expect(pageTemplate).toContain('v-on="{ error: renderErrorHandler }"')
      expect(pageTemplate).not.toContain('@error')
      const root = styles.match(/\.theme-character-scene\s*\{([^}]+)\}/)![1]
      for (const declaration of ['position: fixed', 'inset: 0', 'pointer-events: none', 'contain: strict', 'overflow: hidden']) expect(root).toContain(declaration)
      expect(root).not.toMatch(/(?:padding|margin|grid|font-size|width|height)\s*:/)
      expect(styles).toContain('right: -16px')
      expect(styles).toContain('aspect-ratio: 1672 / 941')
      expect(styles).toContain('object-fit: fill')
      expect(styles).toContain('transform: translate(0%, 0%)')
      expect(source).not.toContain('requestAnimationFrame')
      expect(styles).not.toMatch(/transition\s*:\s*all|will-change|@keyframes/)
      expect(styles).toMatch(/#app:has\(>\s*\.theme-character-scene\[data-pack="[abd]"\]\[data-ready="true"\]\)::before/)
      expect(source).not.toMatch(/pointermove|mousemove/)
    } finally { await h.close() }
  })

  it.each([
    ['b', 'body', 32.5, 2.5925925925925926, 33.88888888888889, 46.48148148148148, 6000],
    ['d', 'upper', 32.77777777777778, 1.1111111111111112, 36.11111111111111, 37.03703703703704, 8000],
    ['d', 'skirt', 31.666666666666664, 40, 12.777777777777779, 18.333333333333332, 8000],
  ] as const)('%s waits for its %s coordinated tile and keeps its atlas in the declared viewport', async (pack, tileId, left, top, width, height, duration) => {
    const h = await fixture({ timelineTime: 125.5, appearance: { themeId: pack } })
    try {
      const content = h.wrapper.get('.depth-content').element.outerHTML
      await flushPromises()
      expect(h.images).toHaveLength(COORDINATED_IMAGE_COUNTS[pack])
      const requestedPaths = h.images.map(image => image.src).join('\n')
      expect(requestedPaths).toContain('/themes/' + pack + '/motion/far-day-v2.png')
      expect(requestedPaths).toContain('/themes/' + pack + '/motion/far-night-v2.png')
      expect(requestedPaths).toContain('/themes/' + pack + '/motion/coordinated-v1/base.png')
      expect(requestedPaths).toContain('/themes/' + pack + '/motion/foreground-v2.png')
      expect(requestedPaths).toContain('/themes/' + pack + '/motion/coordinated-v1/')
      expect(h.pending).toHaveLength(COORDINATED_IMAGE_COUNTS[pack])
      expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)

      h.resolve(0, COORDINATED_IMAGE_COUNTS[pack] - 1)
      await flushPromises()
      expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)

      h.resolve(COORDINATED_IMAGE_COUNTS[pack] - 1, 1)
      await flushPromises()
      await nextTick()
      const scene = h.wrapper.get('.theme-character-scene')
      expect(scene.attributes()).toMatchObject({ 'data-pack': pack, 'data-ready': 'true' })
      expect(scene.findAll('img')).toHaveLength(COORDINATED_IMAGE_COUNTS[pack])
      const subjectGroup = scene.get('[data-scene-role="subject-group"]')
      const subjectBase = scene.get('[data-scene-role="subject-base"]')
      const tile = scene.findAll('[data-scene-role="coordinated-tile"]')
        .find(item => item.attributes('data-tile-id') === tileId)!
      const viewport = tile
      const atlas = tile.get('[data-scene-role="coordinated-page"]')
      const viewportStyle = (viewport.element as HTMLElement).style
      const atlasStyle = (atlas.element as HTMLImageElement).style
      expect(Number.parseFloat(viewportStyle.left)).toBeCloseTo(left, 8)
      expect(Number.parseFloat(viewportStyle.top)).toBeCloseTo(top, 8)
      expect(Number.parseFloat(viewportStyle.width)).toBeCloseTo(width, 8)
      expect(Number.parseFloat(viewportStyle.height)).toBeCloseTo(height, 8)
      expect(atlasStyle.width).toBe('1200%')
      expect(atlasStyle.height).toBe('800%')
      expect((subjectGroup.element as HTMLElement).style.opacity).not.toBe('')
      expect((subjectBase.element as HTMLImageElement).style.opacity).toBe('')
      expect(atlasStyle.opacity).toBe('1')
      expect(scene.findAll('[data-depth]')).toHaveLength(3)
      expect(scene.findAll('[data-scene-role="coordinated-page"]')).toHaveLength(COORDINATED_PAGE_COUNTS[pack])
      expect(h.wrapper.get('.depth-content').element.outerHTML).toBe(content)

      const source = readFileSync('src/components/ThemeCharacterScene.vue', 'utf8')
      const viewportRule = source.match(/\.theme-character-scene__coordinated-viewport\s*\{([^}]+)\}/)?.[1] ?? ''
      expect(viewportRule).toContain('position: absolute')
      expect(viewportRule).toContain('overflow: hidden')

      const atlasAnimation = coordinatedPageAnimations(h).find(animation => animation.element === atlas.element)
      expect(atlasAnimation).toBeDefined()
      expect(atlasAnimation?.timing).toMatchObject({ duration, iterations: Infinity })
      expect(coordinatedPageAnimations(h)).toHaveLength(COORDINATED_PAGE_COUNTS[pack])
      expect(sceneMotionAnimations(h)).toHaveLength(3 + COORDINATED_PAGE_COUNTS[pack])
      expect(sceneMotionAnimations(h).map(animation => animation.startTime))
        .toEqual(Array(3 + COORDINATED_PAGE_COUNTS[pack]).fill(125.5))
      expect(transformAnimations(h.animations)).toHaveLength(3 + COORDINATED_PAGE_COUNTS[pack])
      expect(h.animations.some(animation => animation.element === viewport.element)).toBe(false)

      h.focus(false)
      expect(atlasAnimation?.cancel).toHaveBeenCalledTimes(1)
      expect(sceneMotionAnimations(h).every(animation => animation.cancel.mock.calls.length > 0)).toBe(true)
      expect(h.timers.size).toBe(0)
    } finally { await h.close() }
  })

  it.each([
    ['a', 'WAAPI is unavailable', false, false], ['a', 'reduced motion is enabled', true, true],
    ['b', 'WAAPI is unavailable', false, false], ['b', 'reduced motion is enabled', true, true],
    ['d', 'WAAPI is unavailable', false, false], ['d', 'reduced motion is enabled', true, true],
  ] as const)('keeps %s base and coordinated pages together at frame zero when %s', async (pack, _reason, waapi, reduced) => {
    const h = await fixture({ waapi, appearance: { themeId: pack } })
    try {
      h.reduce(reduced)
      await h.ready()
      await nextTick()
      const scene = h.wrapper.get('.theme-character-scene')
      expect(scene.attributes()).toMatchObject({ 'data-pack': pack, 'data-ready': 'true' })
      expect(scene.findAll('[data-depth]')).toHaveLength(3)
      expect(scene.findAll('img')).toHaveLength(COORDINATED_IMAGE_COUNTS[pack])
      expect(scene.get('[data-scene-role="subject-group"]').find('[data-scene-role="subject-base"]').exists()).toBe(true)
      expect(scene.findAll('[data-scene-role="coordinated-page"]')).toHaveLength(COORDINATED_PAGE_COUNTS[pack])
      for (const tile of scene.findAll('[data-scene-role="coordinated-tile"]')) {
        expect(tile.findAll('[data-scene-role="coordinated-page"]')
          .filter(page => (page.element as HTMLImageElement).style.opacity === '1')).toHaveLength(1)
      }
      expect(scene.get('[data-scene-role="subject-group"]').element.getAttribute('style')).toContain('opacity:')
      expect(h.animations).toHaveLength(0)
      expect(h.timers.size).toBe(1)
      h.reduce(false)
      await nextTick()
      expect(transformAnimations(h.animations)).toHaveLength(waapi ? 3 + COORDINATED_PAGE_COUNTS[pack] : 0)
      if (waapi) {
        const duration = pack === 'b' ? 6000 : 8000
        expect(coordinatedPageAnimations(h)).toHaveLength(COORDINATED_PAGE_COUNTS[pack])
        expect(coordinatedPageAnimations(h).every(animation => (typeof animation.timing === 'number' ? animation.timing : animation.timing.duration) === duration)).toBe(true)
      }
      expect(h.wrapper.get('.theme-character-scene').attributes('data-ready')).toBe('true')
    } finally { await h.close() }
  })

  it.each([
    ['a', 2], ['b', 1], ['d', 2],
  ] as const)('keeps %s at frame zero and cancels every created handle when page animation %i throws', async (pack, throwAtPage) => {
    const h = await fixture({ throwAnimationAt: throwAtPage, appearance: { themeId: pack } })
    try {
      await h.ready()
      await nextTick()
      const scene = h.wrapper.get('.theme-character-scene')
      const subjectGroup = scene.get('[data-scene-role="subject-group"]')
      expect(scene.attributes()).toMatchObject({ 'data-pack': pack, 'data-ready': 'true' })
      expect(scene.findAll('img')).toHaveLength(COORDINATED_IMAGE_COUNTS[pack])
      expect(subjectGroup.find('[data-scene-role="subject-base"]').exists()).toBe(true)
      expect(scene.findAll('[data-scene-role="coordinated-page"]')).toHaveLength(COORDINATED_PAGE_COUNTS[pack])
      for (const tile of scene.findAll('[data-scene-role="coordinated-tile"]')) {
        expect(tile.findAll('[data-scene-role="coordinated-page"]')
          .filter(page => (page.element as HTMLImageElement).style.opacity === '1')).toHaveLength(1)
      }
      expect(coordinatedPageAnimations(h)).toHaveLength(throwAtPage - 1)
      expect(sceneMotionAnimations(h)).toHaveLength(3 + throwAtPage - 1)
      expect(sceneMotionAnimations(h).every(animation => animation.cancel.mock.calls.length > 0)).toBe(true)
      expect(h.timers.size).toBe(1)
    } finally { await h.close() }
  })

  it.each(['a', 'b', 'd'] as const)('keeps a complete static %s frame and cancels all handles when startTime assignment fails', async pack => {
    const h = await fixture({ throwStartTimeAt: 4, appearance: { themeId: pack } })
    try {
      await h.ready()
      await nextTick()
      const scene = h.wrapper.get('.theme-character-scene')
      expect(scene.attributes()).toMatchObject({ 'data-pack': pack, 'data-ready': 'true' })
      expect(scene.findAll('img')).toHaveLength(COORDINATED_IMAGE_COUNTS[pack])
      expect(coordinatedPageAnimations(h)).toHaveLength(COORDINATED_PAGE_COUNTS[pack])
      expect(sceneMotionAnimations(h)).toHaveLength(3 + COORDINATED_PAGE_COUNTS[pack])
      expect(sceneMotionAnimations(h).every(animation => animation.cancel.mock.calls.length > 0)).toBe(true)
      for (const tile of scene.findAll('[data-scene-role="coordinated-tile"]')) {
        expect(tile.findAll('[data-scene-role="coordinated-page"]')
          .filter(page => (page.element as HTMLImageElement).style.opacity === '1')).toHaveLength(1)
      }
      expect(h.timers.size).toBe(1)
    } finally { await h.close() }
  })

  it.each(['a', 'b', 'd'] as const)('keeps %s on its complete first frame when document.timeline is null', async pack => {
    const h = await fixture({ timelineTime: null, appearance: { themeId: pack } })
    try {
      await h.ready()
      await nextTick()
      const scene = h.wrapper.get('.theme-character-scene')
      expect(scene.attributes()).toMatchObject({ 'data-pack': pack, 'data-ready': 'true' })
      expect(scene.findAll('img')).toHaveLength(COORDINATED_IMAGE_COUNTS[pack])
      expect(sceneMotionAnimations(h)).toHaveLength(0)
      for (const tile of scene.findAll('[data-scene-role="coordinated-tile"]')) {
        expect(tile.findAll('[data-scene-role="coordinated-page"]')
          .filter(page => (page.element as HTMLImageElement).style.opacity === '1')).toHaveLength(1)
      }
      expect(h.timers.size).toBe(1)
    } finally { await h.close() }
  })

  it.each(['unsupported', 'throw'] as const)('does not publish a partial subject when CSS.supports %s', async cssSupports => {
    const h = await fixture({ cssSupports })
    try {
      await flushPromises()
      expect(h.cssSupports).toHaveBeenCalledWith('mix-blend-mode', 'plus-lighter')
      expect(h.images).toHaveLength(0)
      expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)
      expect(h.timers.size).toBe(0)
      expect(h.animations).toHaveLength(0)
      await h.wrapper.get('button').trigger('click')
      expect(h.clicks).toHaveBeenCalledTimes(1)
    } finally { await h.close() }
  })

  it.each(['a', 'b', 'd'] as const)('releases an active %s scene when active=false and creates a fresh same-pack session when reactivated', async pack => {
    const h = await fixture({ appearance: { themeId: pack } })
    try {
      await h.ready()
      const firstSession = h.wrapper.get('.theme-character-scene').attributes('data-session')
      await h.setActive(false)
      expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)
      expect(h.timers.size).toBe(0)
      expect(h.images).toHaveLength(COORDINATED_IMAGE_COUNTS[pack])
      expect(h.images.every(image => image.src === '')).toBe(true)
      expect(h.animations.every(animation => animation.cancel.mock.calls.length > 0)).toBe(true)

      await h.setActive(true)
      await flushPromises()
      expect(h.images).toHaveLength(COORDINATED_IMAGE_COUNTS[pack] * 2)
      h.resolve(COORDINATED_IMAGE_COUNTS[pack], COORDINATED_IMAGE_COUNTS[pack])
      await flushPromises()
      const reopened = h.wrapper.get('.theme-character-scene')
      expect(reopened.attributes('data-pack')).toBe(pack)
      expect(reopened.attributes('data-ready')).toBe('true')
      expect(reopened.attributes('data-session')).not.toBe(firstSession)
      expect(h.timers.size).toBe(1)
    } finally { await h.close() }
  })

  it.each([
    ['a', 'resolve'], ['a', 'reject'], ['b', 'resolve'], ['b', 'reject'], ['d', 'resolve'], ['d', 'reject'],
  ] as const)('%s ignores a late atlas decode %s from its old same-key session', async (pack, outcome) => {
    const h = await fixture({ appearance: { themeId: pack } })
    const imageCount = COORDINATED_IMAGE_COUNTS[pack]
    try {
      await flushPromises()
      expect(h.images).toHaveLength(imageCount)
      expect(h.pending).toHaveLength(imageCount)
      await h.setActive(false)
      expect(h.images.slice(0, imageCount).every(image => image.src === '')).toBe(true)
      expect(h.timers.size).toBe(0)

      await h.setActive(true)
      await flushPromises()
      expect(h.images).toHaveLength(imageCount * 2)
      expect(h.pending).toHaveLength(imageCount * 2)

      h.resolve(0, imageCount - 1)
      if (outcome === 'resolve') h.resolve(imageCount - 1, 1)
      else h.pending[imageCount - 1]!.reject()
      await flushPromises()
      expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)
      expect(h.timers.size).toBe(0)
      expect(h.animations).toHaveLength(0)

      h.resolve(imageCount, imageCount)
      await flushPromises()
      expect(h.wrapper.get('.theme-character-scene').attributes()).toMatchObject({ 'data-pack': pack, 'data-ready': 'true' })
      expect(h.timers.size).toBe(1)
      expect(transformAnimations(h.animations)).toHaveLength(3 + COORDINATED_PAGE_COUNTS[pack])
    } finally { await h.close() }
  })

  it.each(['a', 'b', 'd'] as const)('pauses %s for hidden, blur, pagehide, and reduced motion; stale timers cannot mutate a resumed scene', async pack => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(2026, 0, 2, 12))
      const h = await fixture({ appearance: { themeId: pack } })
      try {
        await h.ready()
        expect(h.timers.size).toBe(1)
        const staleTimer = [...h.timers.values()][0]

        h.visibility(false)
        await nextTick()
        expect(h.timers.size).toBe(0)
        expect(h.animations.every(animation => animation.cancel.mock.calls.length > 0)).toBe(true)
        const pausedBaseline = h.wrapper.get('.theme-character-scene').element.outerHTML
        expect(h.wrapper.get('.theme-character-scene').attributes('data-phase')).toBe('day')

        vi.setSystemTime(new Date(2026, 0, 2, 18, 30))
        h.visibility(true)
        await nextTick()
        expect(h.wrapper.get('.theme-character-scene').attributes('data-phase')).toBe('dusk')
        expect(h.timers.size).toBe(1)
        const resumedBaseline = h.wrapper.get('.theme-character-scene').element.outerHTML
        expect(resumedBaseline).not.toBe(pausedBaseline)
        vi.setSystemTime(new Date(2026, 0, 2, 19, 0))
        staleTimer()
        await nextTick()
        expect(h.wrapper.get('.theme-character-scene').element.outerHTML).toBe(resumedBaseline)

        h.focus(false)
        expect(h.timers.size).toBe(0)
        expect(h.animations.every(animation => animation.cancel.mock.calls.length > 0)).toBe(true)
        h.focus(true)
        expect(h.timers.size).toBe(1)

        h.page(false)
        expect(h.timers.size).toBe(0)
        expect(h.animations.every(animation => animation.cancel.mock.calls.length > 0)).toBe(true)
        h.page(true)
        expect(h.timers.size).toBe(1)

        const priorMotion = sceneMotionAnimations(h)
        h.reduce(true)
        expect(h.timers.size).toBe(1)
        expect(priorMotion.every(animation => animation.cancel.mock.calls.length > 0)).toBe(true)
        const motionBaseline = sceneMotionAnimations(h).length
        h.reduce(false)
        await nextTick()
        expect(h.timers.size).toBe(1)
        const motionAfterResume = sceneMotionAnimations(h)
        const resumedGroupSize = 3 + COORDINATED_PAGE_COUNTS[pack]
        expect(motionAfterResume).toHaveLength(motionBaseline + resumedGroupSize)
        expect(motionAfterResume.slice(0, motionBaseline)
          .every(animation => animation.cancel.mock.calls.length > 0)).toBe(true)
        const resumedGroup = motionAfterResume.slice(motionBaseline)
        expect(resumedGroup).toHaveLength(resumedGroupSize)
        expect(resumedGroup.every(animation => animation.cancel.mock.calls.length === 0)).toBe(true)
        const activeMotion = motionAfterResume.filter(animation => animation.cancel.mock.calls.length === 0)
        expect(activeMotion).toHaveLength(resumedGroupSize)
        resumedGroup.forEach((animation, index) => expect(activeMotion[index]).toBe(animation))
        h.focus(true)
        h.focus(true)
        expect(sceneMotionAnimations(h)).toHaveLength(motionAfterResume.length)
        expect(sceneMotionAnimations(h).filter(animation => animation.cancel.mock.calls.length === 0))
          .toHaveLength(resumedGroupSize)

        await h.close()
        expect(h.timers.size).toBe(0)
      } finally { await h.close() }
    } finally { vi.useRealTimers() }
  })

  it.each([
    ['a', 'far-day-v2.png'], ['a', 'upper-atlas.png'],
    ['b', 'body-atlas.png'], ['d', 'skirt-atlas.png'],
  ] as const)('ignores captured old %s %s image errors after same-pack reopen, but falls back for the current image', async (pack, oldImageFile) => {
    const h = await fixture({ appearance: { themeId: pack } })
    const imageCount = COORDINATED_IMAGE_COUNTS[pack]
    try {
      await h.ready()
      const oldScene = h.wrapper.get('.theme-character-scene').element
      const oldSession = h.wrapper.get('.theme-character-scene').attributes('data-session')
      const oldKey = h.wrapper.get('.theme-character-scene').attributes('data-session-key')
      const oldImage = h.wrapper.findAll('.theme-character-scene img')
        .find(image => image.attributes('src').includes(oldImageFile))!.element as HTMLImageElement
      const oldError = h.findError(oldImage)
      expect(oldError).toBeDefined()
      expect(oldError!.target).toBe(oldImage)
      expect(oldError!.handlers.length).toBeGreaterThan(0)

      setAppearance({ themeId: pack, choice: false })
      h.setControlledSceneContext(pack, { enabled: false })
      await nextTick()
      expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)
      expect(h.images.slice(0, imageCount).every(image => image.src === '')).toBe(true)
      setAppearance({ themeId: pack, choice: true })
      h.setControlledSceneContext(pack, { enabled: true })
      await flushPromises()
      expect(h.images).toHaveLength(imageCount * 2)
      h.resolve(imageCount, imageCount)
      await flushPromises()
      const current = h.wrapper.get('.theme-character-scene')
      expect(current.element).not.toBe(oldScene)
      expect(current.attributes('data-pack')).toBe(pack)
      expect(current.attributes('data-ready')).toBe('true')
      expect(current.attributes('data-session')).not.toBe(oldSession)
      expect(current.attributes('data-session-key')).toBe(oldKey)
      expect(h.timers.size).toBe(1)

      invokeCapturedImageErrorListener(oldError!)
      await nextTick()
      expect(h.wrapper.get('.theme-character-scene').attributes('data-session')).toBe(current.attributes('data-session'))
      expect(h.wrapper.get('.theme-character-scene').attributes('data-ready')).toBe('true')
      expect(h.timers.size).toBe(1)

      const currentImage = h.wrapper.findAll('.theme-character-scene img')
        .find(image => image.attributes('src').includes(oldImageFile))!.element as HTMLImageElement
      const currentError = h.findError(currentImage)
      expect(currentError).toBeDefined()
      expect(currentError!.target).toBe(currentImage)
      expect(currentError!.handlers.length).toBeGreaterThan(0)
      currentImage.dispatchEvent(new Event('error'))
      await nextTick()
      expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)
      expect(h.timers.size).toBe(0)
      expect(h.animations.every(animation => animation.cancel.mock.calls.length > 0)).toBe(true)
    } finally { await h.close() }
  })

  it('ignores an old A atlas error and B completion after the controlled scene context switches A to B to A', async () => {
    const h = await fixture()
    const aCount = COORDINATED_IMAGE_COUNTS.a
    const bCount = COORDINATED_IMAGE_COUNTS.b
    try {
      await h.ready()
      const first = h.wrapper.get('.theme-character-scene')
      const firstSession = first.attributes('data-session')
      const oldAtlas = first.findAll('[data-scene-role="coordinated-page"]')
        .find(image => image.attributes('src').includes('upper-atlas.png'))!.element as HTMLImageElement
      const oldAtlasError = h.findError(oldAtlas)
      expect(oldAtlasError).toBeDefined()

      setAppearance({ themeId: 'b' })
      h.setControlledSceneContext('b')
      await flushPromises()
      expect(h.images).toHaveLength(aCount + bCount)
      expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)
      expect(h.timers.size).toBe(0)

      setAppearance({ themeId: 'a' })
      h.setControlledSceneContext('a')
      await flushPromises()
      expect(h.images).toHaveLength(aCount + bCount + aCount)
      expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)

      h.resolve(aCount, bCount)
      await flushPromises()
      expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)
      h.resolve(aCount + bCount, aCount)
      await flushPromises()
      await nextTick()
      const current = h.wrapper.get('.theme-character-scene')
      expect(current.attributes()).toMatchObject({ 'data-pack': 'a', 'data-ready': 'true' })
      expect(current.attributes('data-session')).not.toBe(firstSession)

      invokeCapturedImageErrorListener(oldAtlasError!)
      await nextTick()
      expect(h.wrapper.get('.theme-character-scene').attributes('data-session')).toBe(current.attributes('data-session'))
      expect(h.wrapper.get('.theme-character-scene').attributes('data-ready')).toBe('true')
      expect(h.timers.size).toBe(1)
    } finally { await h.close() }
  })

  it.each([['b', 'd'], ['d', 'b']] as const)('ignores a captured old %s atlas error after the controlled context switches to %s', async (oldPack, newPack) => {
    const h = await fixture({ appearance: { themeId: oldPack } })
    const oldCount = COORDINATED_IMAGE_COUNTS[oldPack]
    const newCount = COORDINATED_IMAGE_COUNTS[newPack]
    try {
      await h.ready()
      const oldAtlas = h.wrapper.findAll('[data-scene-role="coordinated-page"]')
        .find(image => image.attributes('src').includes('/coordinated-v1/'))!.element as HTMLImageElement
      const oldError = h.findError(oldAtlas)
      expect(oldError).toBeDefined()

      setAppearance({ themeId: newPack })
      h.setControlledSceneContext(newPack)
      await flushPromises()
      expect(h.images).toHaveLength(oldCount + newCount)
      expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)
      h.resolve(oldCount, newCount)
      await flushPromises()
      const current = h.wrapper.get('.theme-character-scene')
      expect(current.attributes()).toMatchObject({ 'data-pack': newPack, 'data-ready': 'true' })
      const currentSession = current.attributes('data-session')

      invokeCapturedImageErrorListener(oldError!)
      await nextTick()
      expect(h.wrapper.get('.theme-character-scene').attributes()).toMatchObject({ 'data-pack': newPack, 'data-ready': 'true', 'data-session': currentSession })
      expect(h.timers.size).toBe(1)
    } finally { await h.close() }
  })

  it.each(['a', 'b', 'd'] as const)('%s does not decode or restart coordinated motion for material, system mode, or clock updates', async pack => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(2026, 0, 2, 12))
      const h = await fixture({ appearance: { themeId: pack } })
      try {
        await h.ready()
        const scene = h.wrapper.get('.theme-character-scene').element
        const session = h.wrapper.get('.theme-character-scene').attributes('data-session')
        const originalMotion = sceneMotionAnimations(h)
        expect(originalMotion).toHaveLength(3 + COORDINATED_PAGE_COUNTS[pack])
        expect(coordinatedPageAnimations(h)).toHaveLength(COORDINATED_PAGE_COUNTS[pack])
        expect(h.images).toHaveLength(COORDINATED_IMAGE_COUNTS[pack])
        h.changeSystem(true)
        h.setControlledSceneContext(pack, { mode: 'dark' })
        setAppearance({ themeId: pack, material: 'frosted' })
        await nextTick()
        vi.setSystemTime(new Date(2026, 0, 2, 18, 30))
        h.tick()
        await nextTick()
        expect(h.decodeCalls).toBe(COORDINATED_IMAGE_COUNTS[pack])
        expect(h.images).toHaveLength(COORDINATED_IMAGE_COUNTS[pack])
        const currentMotion = sceneMotionAnimations(h)
        expect(currentMotion).toHaveLength(originalMotion.length)
        originalMotion.forEach((animation, index) => expect(currentMotion[index]).toBe(animation))
        expect(h.wrapper.get('.theme-character-scene').element).toBe(scene)
        expect(h.wrapper.get('.theme-character-scene').attributes('data-session')).toBe(session)
        expect(h.wrapper.get('.theme-character-scene').findAll('[data-depth="far"] img')).toHaveLength(2)
        expect(document.documentElement.getAttribute('data-color-scheme')).toBe('dark')
        expect(appearanceManager.getAppearance()?.themeId).toBe(pack)
      } finally { await h.close() }
    } finally { vi.useRealTimers() }
  })

  it.each(['throw', 'reject'] as const)('keeps the static fallback after image decode %s and does not retry on focus', async failure => {
    const h = await fixture({ decode: failure })
    try {
      await flushPromises()
      expect(h.decodeCalls).toBeGreaterThan(0)
      expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)
      expect(h.timers.size).toBe(0)
      const calls = h.decodeCalls
      h.focus(false)
      h.focus(true)
      await flushPromises()
      expect(h.decodeCalls).toBe(calls)
      expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)
    } finally { await h.close() }
  })

  it.each(['a', 'b', 'd'] as const)('fails closed on every %s page when decode throws or rejects', async pack => {
    for (const [pageIndex, pageFile] of COORDINATED_PAGE_FILES[pack].entries()) {
      for (const failure of ['throw', 'reject'] as const) {
        const decodeIndex = 4 + pageIndex
        const h = await fixture({ decode: failure, decodeFailureAt: decodeIndex, appearance: { themeId: pack } })
        try {
          await flushPromises()
          expect(h.requestedPaths[decodeIndex]).toContain('/coordinated-v1/' + pageFile)
          expect(h.images).toHaveLength(COORDINATED_IMAGE_COUNTS[pack])
          expect(h.decodeCalls).toBe(COORDINATED_IMAGE_COUNTS[pack])
          expect(h.pending).toHaveLength(COORDINATED_IMAGE_COUNTS[pack] - 1)
          expect(h.images.every(image => image.src === '')).toBe(true)
          expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)
          expect(h.timers.size).toBe(0)
          expect(h.animations).toHaveLength(0)
          const calls = h.decodeCalls
          h.focus(false)
          h.focus(true)
          await flushPromises()
          expect(h.decodeCalls).toBe(calls)
          expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)
        } finally { await h.close() }
      }
    }
  })

  it.each(['a', 'b', 'd'] as const)('keeps %s unready while each coordinated page is independently pending', async pack => {
    const imageCount = COORDINATED_IMAGE_COUNTS[pack]
    for (const [pageIndex, pageFile] of COORDINATED_PAGE_FILES[pack].entries()) {
      const decodeIndex = 4 + pageIndex
      const h = await fixture({ appearance: { themeId: pack } })
      try {
        await flushPromises()
        expect(h.requestedPaths[decodeIndex]).toContain('/coordinated-v1/' + pageFile)
        expect(h.pending).toHaveLength(imageCount)
        h.resolve(0, decodeIndex)
        h.resolve(decodeIndex + 1, imageCount - decodeIndex - 1)
        await flushPromises()
        expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)
        expect(h.timers.size).toBe(0)

        h.resolve(decodeIndex, 1)
        await flushPromises()
        await nextTick()
        const scene = h.wrapper.get('.theme-character-scene')
        expect(scene.attributes()).toMatchObject({ 'data-pack': pack, 'data-ready': 'true' })
        expect(scene.findAll('[data-scene-role="coordinated-page"]')).toHaveLength(COORDINATED_PAGE_COUNTS[pack])
      } finally { await h.close() }
    }
  })

  it.each([
    ['a', 'far-day-v2.png'], ['a', 'far-night-v2.png'], ['a', 'base.png'], ['a', 'foreground-v2.png'],
    ['a', 'upper-atlas.png'], ['a', 'middle-0-atlas.png'], ['a', 'middle-1-atlas.png'], ['a', 'left-atlas.png'], ['a', 'right-atlas.png'],
    ['b', 'body-atlas.png'], ['d', 'upper-atlas.png'], ['d', 'skirt-atlas.png'],
  ] as const)('falls back when the current %s %s image reports a render error', async (pack, file) => {
    const h = await fixture({ appearance: { themeId: pack } })
    try {
      await h.ready()
      const target = h.wrapper.findAll('.theme-character-scene img').find(image => image.attributes('src').includes(file))
      expect(target, file).toBeDefined()
      await target!.trigger('error')
      expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)
      expect(h.timers.size).toBe(0)
      expect(h.animations.every(animation => animation.cancel.mock.calls.length > 0)).toBe(true)
      const calls = h.decodeCalls
      h.focus(false)
      h.focus(true)
      await flushPromises()
      expect(h.decodeCalls).toBe(calls)
    } finally { await h.close() }
  })

  it('keeps the real scene projection disabled while the isolated context is unavailable', async () => {
    const h = await fixture({
      appearance: { source: 'user', choice: true },
      sceneContext: { available: false, enabled: false },
    })
    try {
      await flushPromises()
      expect(document.documentElement.getAttribute('data-background-source')).toBe('user')
      expect(readActualCharacterSceneContext().value).toMatchObject({ pack: 'a', available: false, enabled: false })
      expect(h.decodeCalls).toBe(0)
      expect(h.wrapper.find('.theme-character-scene').exists()).toBe(false)
      expect(h.timers.size).toBe(0)
    } finally { await h.close() }
  })
})
