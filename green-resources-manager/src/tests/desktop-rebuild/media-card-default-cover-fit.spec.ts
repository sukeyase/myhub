import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h } from 'vue'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from '@vue/compiler-sfc'
import postcss, { type Rule } from 'postcss'
import { compileString } from 'sass'
import i18n, { setLanguage } from '../../locales'
import MediaCard from '../../components/MediaCard.vue'
import FunCard from '../../fun-ui/data-display/Card/FunCard.vue'
import FunTag from '../../fun-ui/basic/Tag/FunTag.vue'
import appearanceManager from '../../composables/useAppearance'
import { __resetThemeAssetsForTest } from '../../composables/themeAssets/useThemeAssets'
import { hasThemeAsset } from '../../utils/themeAssetIndex'
import { getGameScreenshotFolderPath } from '../../composables/game/useGameScreenshot'

vi.mock('../../composables/game/useGameScreenshot', () => ({
  getGameScreenshotFolderPath: vi.fn(),
}))

type ThemePack = 'a' | 'b' | 'd'
type ResourceItem = Record<string, unknown>

const mediaCardPath = resolve(process.cwd(), 'src/components/MediaCard.vue')
const mediaCardStylesPath = resolve(process.cwd(), 'src/styles/components/media-card.scss')
const scopeAttribute = '[data-myhub-media-card]'
const genericDefaultSelector = '.media-card[data-type] .media-image.media-image--default-cover img'
const baseImageSelector = '.media-image img'

type MountedTarget = {
  wrapper: VueWrapper | null
  host: HTMLElement
  mountContainer: HTMLElement | null
  root: Element | null
}

const mounted: MountedTarget[] = []

type StyleValue = { value: string; priority: string }
type AppearanceDomSnapshot = {
  attributes: Record<string, string | null>
  styles: Record<string, StyleValue>
  storedTheme: string | null
}

let appearanceDomSnapshot: AppearanceDomSnapshot | null = null

function captureAppearanceDom(): AppearanceDomSnapshot {
  const root = document.documentElement
  const attributeNames = [
    'data-theme',
    'data-theme-pack',
    'data-color-scheme',
    'data-density',
    'data-radius',
    'data-shadow',
  ]
  const styleNames = [
    '--theme-background-image',
    '--theme-character-image',
    '--color-accent',
    'color-scheme',
    'font-size',
  ]
  return {
    attributes: Object.fromEntries(attributeNames.map(name => [name, root.getAttribute(name)])),
    styles: Object.fromEntries(styleNames.map(name => [name, {
      value: root.style.getPropertyValue(name),
      priority: root.style.getPropertyPriority(name),
    }])),
    storedTheme: window.localStorage.getItem('butter-manager-theme'),
  }
}

function restoreAppearanceDom(snapshot: AppearanceDomSnapshot): void {
  const root = document.documentElement
  for (const [name, value] of Object.entries(snapshot.attributes)) {
    if (value === null) root.removeAttribute(name)
    else root.setAttribute(name, value)
  }
  for (const [name, style] of Object.entries(snapshot.styles)) {
    if (style.value === '') root.style.removeProperty(name)
    else root.style.setProperty(name, style.value, style.priority)
  }
  if (snapshot.storedTheme === null) window.localStorage.removeItem('butter-manager-theme')
  else window.localStorage.setItem('butter-manager-theme', snapshot.storedTheme)
}

function selectThemePack(themePack: ThemePack): void {
  if (!appearanceManager.applyThemeOnly(themePack)) {
    throw new Error(`Built-in theme pack was rejected: ${themePack}`)
  }
}

function makeItem(coverPath: string, extra: ResourceItem = {}): ResourceItem {
  return {
    id: 'owned-default-cover-fixture',
    name: 'Owned default-cover fixture',
    coverPath,
    resourcePath: '',
    tags: [],
    fileExists: true,
    isFavorite: false,
    ...extra,
  }
}

function mountCard(props: Record<string, unknown> = {}): VueWrapper {
  expect(vi.getTimerCount()).toBe(0)
  const pinia = createPinia()
  setActivePinia(pinia)
  const host = document.createElement('div')
  host.dataset.testOwner = 'media-card-default-cover-fit'
  document.body.append(host)
  const owner: MountedTarget = { wrapper: null, host, mountContainer: null, root: null }
  mounted.push(owner)

  const wrapper = mount(MediaCard, {
    props: {
      item: makeItem(''),
      type: 'novel',
      scale: 100,
      isElectronEnvironment: false,
      ...props,
    },
    global: {
      plugins: [pinia, i18n],
      components: {
        'fun-card': FunCard,
        'fun-tag': FunTag,
      },
    },
    attachTo: host,
  })
  owner.wrapper = wrapper
  const root = wrapper.element
  owner.root = root
  const mountContainer = root.parentElement
  if (!(mountContainer instanceof HTMLElement)) {
    throw new Error('Expected Vue Test Utils to create an owned mount container for the target card')
  }
  owner.mountContainer = mountContainer
  expect(mountContainer.parentElement).toBe(host)
  expect(host.childElementCount).toBe(1)
  expect(mountContainer.contains(root)).toBe(true)
  return wrapper
}

async function initializeOwnedRendererBeforeTarget(): Promise<void> {
  expect(vi.getTimerCount()).toBe(0)

  const rendererHost = document.createElement('div')
  rendererHost.dataset.testOwner = 'media-card-default-cover-fit-renderer-tool'
  document.body.append(rendererHost)
  let rendererWrapper: VueWrapper | undefined
  let rendererContainer: HTMLElement | null = null
  let rendererUnmounted = false
  let fixtureTimerCount: number | null = null

  try {
    const fixture = mount(defineComponent({ render: () => h('div') }), { attachTo: rendererHost })
    rendererWrapper = fixture
    const fixtureRoot = fixture.element
    fixtureTimerCount = vi.getTimerCount()
    expect([0, 1]).toContain(fixtureTimerCount)

    const mountContainer = fixtureRoot.parentElement
    if (!(mountContainer instanceof HTMLElement)) {
      throw new Error('Expected the renderer fixture to be attached to an owned HTMLElement')
    }
    rendererContainer = mountContainer
    expect(rendererHost.contains(mountContainer)).toBe(true)
    expect(mountContainer.contains(fixtureRoot)).toBe(true)
    expect(mountContainer.childElementCount).toBe(1)

    rendererUnmounted = true
    fixture.unmount()
    expect(fixtureRoot.isConnected).toBe(false)
    expect(mountContainer.contains(fixtureRoot)).toBe(false)
    expect(mountContainer.childElementCount).toBe(0)
    expect(vi.getTimerCount()).toBe(fixtureTimerCount)

    if (fixtureTimerCount === 1) await vi.advanceTimersByTimeAsync(3_000)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    try {
      if (rendererWrapper && !rendererUnmounted) {
        rendererUnmounted = true
        rendererWrapper.unmount()
      }
    } finally {
      try {
        rendererContainer?.remove()
      } finally {
        try {
          rendererHost.remove()
        } finally {
          if (fixtureTimerCount === 1 && vi.isFakeTimers() && vi.getTimerCount() === 1) {
            await vi.advanceTimersByTimeAsync(3_000)
          }
        }
      }
    }
  }

  expect(vi.getTimerCount()).toBe(0)
}

function compileObjectFitRules(): Rule[] {
  const source = readFileSync(mediaCardPath, 'utf8')
  const parsed = parse(source, { filename: mediaCardPath })
  expect(parsed.errors).toEqual([])
  expect(source).toContain("import '../styles/components/media-card.scss'")
  const styleSource = readFileSync(mediaCardStylesPath, 'utf8')
  expect(styleSource).toContain('[data-myhub-media-card]')
  const compiled = compileString(styleSource, { url: new URL('file:///' + mediaCardStylesPath.replace(/\\/g, '/')) })

  const rules: Rule[] = []
  postcss.parse(compiled.css).walkRules(rule => {
    let appliesObjectFit = false
    rule.walkDecls('object-fit', () => {
      appliesObjectFit = true
    })
    if (appliesObjectFit) rules.push(rule)
  })
  return rules
}

function stripScopeAttribute(selector: string): string {
  return selector.split(scopeAttribute).join('').replace(/\s+/g, ' ').trim()
}

function findCompiledSelector(rules: Rule[], selector: string): { rule: Rule; selector: string } {
  const matches = rules.flatMap(rule => rule.selector.split(',')
    .map(part => part.trim())
    .filter(part => stripScopeAttribute(part) === selector)
    .map(part => ({ rule, selector: part })))
  expect(matches, `compiled scoped MediaCard selector: ${selector}`).toHaveLength(1)
  return matches[0]!
}

function declaration(rule: Rule, property: string): string {
  const values: string[] = []
  rule.walkDecls(property, item => {
    values.push(item.value)
  })
  expect(values, `${rule.selector} ${property}`).toHaveLength(1)
  return values[0]!
}

function specificity(selector: string): [number, number, number] {
  const ids = selector.match(/#[\w-]+/g)?.length ?? 0
  const classes = selector.match(/\.[\w-]+/g)?.length ?? 0
  const attributes = selector.match(/\[[^\]]+\]/g)?.length ?? 0
  const pseudoClasses = selector.replace(/:not\(/g, '(').match(/:(?!:)[\w-]+/g)?.length ?? 0
  const elements = selector.match(/(?:^|\s|>)([a-z][\w-]*)/gi)?.length ?? 0
  return [ids, classes + attributes + pseudoClasses, elements]
}

function compareSpecificity(left: string, right: string): number {
  const leftValues = specificity(left)
  const rightValues = specificity(right)
  for (let index = 0; index < leftValues.length; index += 1) {
    if (leftValues[index] !== rightValues[index]) return leftValues[index]! - rightValues[index]!
  }
  return 0
}

function cascadeWinner(rules: Rule[], selectors: string[]): { rule: Rule; selector: string } {
  const candidates = selectors.map(selector => findCompiledSelector(rules, selector))
  return candidates.reduce((winner, candidate) => {
    const difference = compareSpecificity(candidate.selector, winner.selector)
    if (difference > 0
      || (difference === 0 && rules.indexOf(candidate.rule) > rules.indexOf(winner.rule))) {
      return candidate
    }
    return winner
  })
}

beforeEach(async () => {
  appearanceDomSnapshot = captureAppearanceDom()
  setLanguage('zh-CN')
  vi.useFakeTimers()
  vi.mocked(getGameScreenshotFolderPath).mockReset()
  appearanceManager.__resetForTest()
  __resetThemeAssetsForTest()
  await initializeOwnedRendererBeforeTarget()
  selectThemePack('a')
})

afterEach(() => {
  const cleanupFailures: unknown[] = []
  const cleanup = (action: () => void) => {
    try {
      action()
    } catch (error) {
      cleanupFailures.push(error)
    }
  }

  for (const { wrapper, host, mountContainer, root } of mounted.splice(0).reverse()) {
    if (wrapper) cleanup(() => wrapper.unmount())
    if (root) {
      cleanup(() => expect(root.isConnected).toBe(false))
      if (mountContainer) cleanup(() => expect(mountContainer.contains(root)).toBe(false))
    }
    if (mountContainer) {
      cleanup(() => expect(mountContainer.childElementCount).toBe(0))
      cleanup(() => {
        if (mountContainer.parentElement !== host) {
          throw new Error('Owned Vue Test Utils mount container was detached from its recorded host')
        }
        mountContainer.remove()
      })
    }
    cleanup(() => expect(host.childElementCount).toBe(0))
    cleanup(() => host.remove())
  }
  const pendingOwnedTimers = vi.isFakeTimers() ? vi.getTimerCount() : 0
  cleanup(() => vi.useRealTimers())
  cleanup(() => appearanceManager.__resetForTest())
  cleanup(() => __resetThemeAssetsForTest())
  if (appearanceDomSnapshot) cleanup(() => restoreAppearanceDom(appearanceDomSnapshot!))
  cleanup(() => setLanguage('zh-CN'))
  cleanup(() => vi.unstubAllGlobals())
  cleanup(() => vi.restoreAllMocks())
  cleanup(() => expect(pendingOwnedTimers).toBe(0))
  appearanceDomSnapshot = null

  if (cleanupFailures.length > 0) throw cleanupFailures[0]
})

describe('MediaCard default cover fit', () => {
  it.each((['a', 'b', 'd'] as const).flatMap(themePack => (['novel', 'video'] as const)
    .map(type => [themePack, type] as const)))('%s theme %s default uses its trusted full-cover asset on an ordinary card', (themePack, type) => {
    selectThemePack(themePack)
    const wrapper = mountCard({ item: makeItem(''), type })
    const mediaImage = wrapper.find('.media-image')
    const imagePath = wrapper.find('.media-image img').attributes('src')!

    expect(mediaImage.classes()).toContain('media-image--default-cover')
    expect(imagePath).toBe(`themes/${themePack}/covers/${type}.svg`)
    expect(hasThemeAsset(imagePath)).toBe(true)
    expect(existsSync(resolve(process.cwd(), 'public', imagePath))).toBe(true)
    expect(getGameScreenshotFolderPath).not.toHaveBeenCalled()
  })

  it('does not mark a real cover while it is pending or after its image error event', async () => {
    const realCover = 'file:///owned-fixture-real-cover.png'
    const wrapper = mountCard({ item: makeItem(realCover), type: 'novel' })
    const image = wrapper.find('.media-image img')

    expect(image.attributes('src')).toBe(realCover)
    expect(wrapper.find('.media-image').classes()).not.toContain('media-image--default-cover')

    await image.trigger('error')
    expect(wrapper.find('.media-image').classes()).not.toContain('media-image--default-cover')
  })

  it('updates the default marker only when the public item source changes empty → real → empty', async () => {
    const wrapper = mountCard({ item: makeItem(''), type: 'novel' })
    const mediaImage = wrapper.find('.media-image')
    expect(mediaImage.classes()).toContain('media-image--default-cover')

    await wrapper.setProps({ item: makeItem('file:///owned-fixture-real-cover.png') })
    expect(mediaImage.classes()).not.toContain('media-image--default-cover')

    await wrapper.setProps({ item: makeItem('') })
    expect(mediaImage.classes()).toContain('media-image--default-cover')
  })

  it.each([
    ['resource-library', { resourceLibraryPresentation: true }],
    ['aggregate-readonly', { aggregateReadOnly: true }],
  ] as const)('%s keeps its prior empty-source marker and real-source behavior', (_mode, modeProps) => {
    const empty = mountCard({ item: makeItem(''), type: 'video', ...modeProps })
    const real = mountCard({
      item: makeItem('file:///owned-fixture-real-cover.png'),
      type: 'video',
      ...modeProps,
    })

    expect(empty.find('.media-image').classes()).toContain('media-image--default-cover')
    expect(real.find('.media-image').classes()).not.toContain('media-image--default-cover')
  })

  it('applies the selected fit to real grid and masonry covers and keeps fallback art contained', () => {
    const rules = compileObjectFitRules()
    const card = document.createElement('div')
    card.setAttribute('data-myhub-media-card', '')
    card.setAttribute('data-type', 'video')
    card.innerHTML = '<div class="media-image"><img></div>'
    const image = card.querySelector('img')!
    const mediaImage = image.parentElement!
    const fitAtImage = () => {
      const matching = rules.flatMap(rule => rule.selectors
        .filter(selector => image.matches(selector))
        .map(stripScopeAttribute))
      const value = declaration(cascadeWinner(rules, matching).rule, 'object-fit')
      return value === 'var(--masonry-cover-fit, cover)' ? card.dataset.libraryCoverFit : value
    }

    for (const classes of ['media-card', 'media-card media-card--aggregate-readonly media-card--masonry']) {
      card.className = classes
      for (const fit of ['cover', 'contain']) {
        card.dataset.libraryCoverFit = fit
        expect(fitAtImage()).toBe(fit)
        mediaImage.classList.add('media-image--default-cover')
        expect(fitAtImage()).toBe('contain')
        mediaImage.classList.remove('media-image--default-cover')
        image.setAttribute('data-cover-fallback-step', '1')
        expect(fitAtImage()).toBe('contain')
        image.removeAttribute('data-cover-fallback-step')
      }
    }
  })

  it('root-scoped CSS lets only the default marker override typed cover rules', () => {
    const rules = compileObjectFitRules()
    const genericDefault = findCompiledSelector(rules, genericDefaultSelector)
    expect(declaration(genericDefault.rule, 'object-fit')).toBe('contain')

    for (const type of ['video', 'novel'] as const) {
      const typedSelector = `.media-card[data-type=${type}] .media-image img`
      const defaultWinner = cascadeWinner(rules, [baseImageSelector, typedSelector, genericDefaultSelector])
      expect(declaration(defaultWinner.rule, 'object-fit')).toBe('contain')
      expect(stripScopeAttribute(defaultWinner.selector)).toBe(genericDefaultSelector)
      expect(compareSpecificity(genericDefault.selector, findCompiledSelector(rules, typedSelector).selector)).toBeGreaterThan(0)

      const realSourceWinner = cascadeWinner(rules, [baseImageSelector, typedSelector])
      expect(declaration(realSourceWinner.rule, 'object-fit')).toBe('cover')

      const resourceLibrarySelector = '.media-card.media-card--resource-library[data-type] .media-image img'
      const resourceLibraryWinner = cascadeWinner(rules, [baseImageSelector, typedSelector, resourceLibrarySelector])
      expect(declaration(resourceLibraryWinner.rule, 'object-fit')).toContain('contain')
      expect(stripScopeAttribute(resourceLibraryWinner.selector)).toBe(resourceLibrarySelector)

      const quietAggregateSelector = '.media-card.media-card--aggregate-readonly.media-card--resource-library[data-type] .media-image img'
      const quietAggregateWinner = cascadeWinner(rules, [baseImageSelector, typedSelector, quietAggregateSelector])
      expect(declaration(quietAggregateWinner.rule, 'object-fit')).toContain('contain')
      expect(stripScopeAttribute(quietAggregateWinner.selector)).toBe(quietAggregateSelector)

      for (const [modeClass, exactDefaultSelector] of [
        ['media-card--resource-library', `.media-card[data-type].media-card--resource-library .media-image.media-image--default-cover img`],
        ['media-card--aggregate-readonly', `.media-card[data-type].media-card--aggregate-readonly .media-image.media-image--default-cover img`],
      ] as const) {
        const modeSelector = modeClass === 'media-card--resource-library'
          ? resourceLibrarySelector
          : '.media-card--aggregate-readonly .media-image img'
        const retainedDefault = findCompiledSelector(rules, exactDefaultSelector)
        expect(declaration(retainedDefault.rule, 'object-fit')).toBe('contain')

        const modeDefaultWinner = cascadeWinner(rules, [
          baseImageSelector,
          typedSelector,
          modeSelector,
          genericDefaultSelector,
          exactDefaultSelector,
        ])
        expect(declaration(modeDefaultWinner.rule, 'object-fit')).toBe('contain')
        expect(stripScopeAttribute(modeDefaultWinner.selector)).toBe(exactDefaultSelector)
      }
    }
  })
})
