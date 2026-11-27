import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createApp,
  defineComponent,
  h,
  nextTick,
  onMounted,
  onUnmounted,
  type App,
  type Component,
} from 'vue'
import { createMemoryHistory } from 'vue-router'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import HelpView from '../../pages/HelpView.vue'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'
import pageConfigManager from '../../utils/PageConfigManager'
import { createAppRouter } from '../../router'
import {
  useNavigation,
  type NavigationSaveManager,
} from '../../composables/useNavigation'

type HelpLocale = 'zh-CN' | 'zh-TW' | 'en' | 'ja'
type JsonObject = Record<string, unknown>
type CleanupOwner = { label: string; cleanup: () => void }
type CleanupFailure = { label: string; error: unknown }

class OwnedCleanupAggregateError extends Error {
  readonly failures: readonly CleanupFailure[]

  constructor(failures: readonly CleanupFailure[]) {
    super(`Help contract cleanup failures:\n${failures.map(({ label, error }) => (
      `${label}: ${error instanceof Error ? error.message : String(error)}`
    )).join('\n')}`)
    this.name = 'OwnedCleanupAggregateError'
    this.failures = [...failures]
  }
}

const LOCALES: readonly HelpLocale[] = ['zh-CN', 'zh-TW', 'en', 'ja']
const GUIDE_IDS = [
  'addResource',
  'browseResources',
  'categoriesAndTags',
  'searchAndFavorites',
  'sidebarAndDisplay',
  'profileAndSettings',
] as const
type GuideId = typeof GUIDE_IDS[number]

const PRINCIPLE_IDS = ['recordSeparation', 'storageBinding', 'batchImport'] as const

const TARGETS_BY_GUIDE: Readonly<Record<GuideId, readonly string[]>> = {
  addResource: ['home'],
  browseResources: ['resource-library'],
  categoriesAndTags: ['category-center'],
  searchAndFavorites: ['search', 'favorites'],
  sidebarAndDisplay: ['settings'],
  profileAndSettings: ['users', 'settings'],
}

const SOURCE_VERSION_LABELS: Readonly<Record<HelpLocale, RegExp>> = {
  'zh-CN': /源码版本|源代码版本/,
  'zh-TW': /原始碼版本|來源碼版本|原始码版本/,
  en: /source(?: code)? version/i,
  ja: /ソースコード.*バージョン|ソース.*バージョン/,
}

const THIRD_PARTY_LICENSE_COPY: Readonly<Record<HelpLocale, RegExp>> = {
  'zh-CN': /第三方.{0,16}(?:许可|许可证)|各自.{0,12}许可证/,
  'zh-TW': /第三方.{0,16}(?:授權|許可|許可證)|各自.{0,12}(?:授權|許可)/,
  en: /third[ -]party.{0,60}\blicen[cs]e/i,
  ja: /(?:第三者|サードパーティ).{0,24}ライセンス/,
}

const APP_ROOT = process.cwd()
const HELP_JSON_PATHS: Readonly<Record<HelpLocale, string>> = {
  'zh-CN': resolve(APP_ROOT, 'src/locales/zh-CN/help.json'),
  'zh-TW': resolve(APP_ROOT, 'src/locales/zh-TW/help.json'),
  en: resolve(APP_ROOT, 'src/locales/en/help.json'),
  ja: resolve(APP_ROOT, 'src/locales/ja/help.json'),
}

let cleanupOwners: CleanupOwner[] = []
let previousLocale = 'zh-CN'
let previousStoredLanguage: string | null = null
let previousDocumentLanguage: string | null = null
let previousBodyNodes: Node[] = []
let externalSentinel: HTMLSpanElement | null = null

function ownCleanup(label: string, cleanup: () => void): void {
  cleanupOwners.push({ label, cleanup })
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireJsonObject(value: unknown, label: string): JsonObject {
  if (!isJsonObject(value)) throw new Error(`${label} must be a JSON object`)
  return value
}

function requireString(object: JsonObject, key: string, label: string): string {
  const value = object[key]
  if (typeof value !== 'string') throw new Error(`${label}.${key} must be a string`)
  return value
}

function requireStringArray(object: JsonObject, key: string, label: string): string[] {
  const value = object[key]
  if (!Array.isArray(value) || !value.every((entry): entry is string => typeof entry === 'string')) {
    throw new Error(`${label}.${key} must be an array of strings`)
  }
  return value
}

function readHelpMessages(locale: HelpLocale): JsonObject {
  const source = readFileSync(HELP_JSON_PATHS[locale], 'utf8')
  const parsed: unknown = JSON.parse(source)
  return requireJsonObject(parsed, `help locale ${locale}`)
}

function requireGuide(messages: JsonObject, guideId: GuideId, locale: HelpLocale): JsonObject {
  const guides = requireJsonObject(messages.guides, `help locale ${locale}.guides`)
  return requireJsonObject(guides[guideId], `help locale ${locale}.guides.${guideId}`)
}

function collectStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(collectStrings)
  if (isJsonObject(value)) return Object.values(value).flatMap(collectStrings)
  return []
}

function guideDisclosures(host: HTMLElement): HTMLButtonElement[] {
  return Array.from(host.querySelectorAll<HTMLButtonElement>(
    '.grm-help-view button[aria-expanded]',
  ))
}

function guideDisclosure(host: HTMLElement, title: string): HTMLButtonElement {
  const button = guideDisclosures(host).find((candidate) => candidate.textContent?.includes(title))
  if (!button) throw new Error(`No Help guide disclosure contains its localized title: ${title}`)
  return button
}

function controlledPanel(host: HTMLElement, button: HTMLButtonElement): HTMLElement {
  const controlledIds = button.getAttribute('aria-controls')?.trim().split(/\s+/) ?? []
  expect(controlledIds).toHaveLength(1)
  const id = controlledIds[0]
  if (!id) throw new Error('A Help guide disclosure must reference one panel')
  const panel = Array.from(host.querySelectorAll<HTMLElement>('[id]')).find((candidate) => candidate.id === id)
  if (!panel) throw new Error(`The Help guide panel referenced by aria-controls is missing: ${id}`)
  return panel
}

function panelIsHidden(panel: HTMLElement): boolean {
  return Boolean(panel.hidden
    || panel.getAttribute('aria-hidden') === 'true'
    || getComputedStyle(panel).display === 'none')
}

function mountOwnedApp(root: Component, prepareApp?: (app: App) => void): { host: HTMLDivElement; app: App } {
  const host = document.createElement('div')
  host.dataset.testOwner = 'help-task-guides-contract'
  document.body.appendChild(host)
  ownCleanup('remove owned Help host', () => host.remove())

  const app = createApp(root)
  let mountAttempted = false
  ownCleanup('unmount owned Help app', () => {
    if (mountAttempted) app.unmount()
  })

  app.use(i18n)
  prepareApp?.(app)
  mountAttempted = true
  app.mount(host)
  return { host, app }
}

function installOwnedProperty(target: object, key: PropertyKey, value: unknown): void {
  const prior = Object.getOwnPropertyDescriptor(target, key)
  if (prior && prior.configurable !== true) {
    throw new Error(`Cannot install an owned in-memory test boundary for ${String(key)}`)
  }

  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: prior?.enumerable ?? false,
    writable: true,
    value,
  })

  ownCleanup(`restore ${String(key)} property descriptor`, () => {
    if (prior) Object.defineProperty(target, key, prior)
    else if (!Reflect.deleteProperty(target, key)) throw new Error(`Could not remove owned ${String(key)}`)
    expect(Object.getOwnPropertyDescriptor(target, key)).toEqual(prior)
  })
}

function snapshotStorage(storage: Storage): Array<[string, string]> {
  const entries: Array<[string, string]> = []
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key !== null) entries.push([key, storage.getItem(key) ?? ''])
  }
  return entries.sort(([left], [right]) => left.localeCompare(right))
}

function runIndependentCleanups(): void {
  const failures: CleanupFailure[] = []
  for (const owner of cleanupOwners.splice(0).reverse()) {
    try {
      owner.cleanup()
    } catch (error) {
      failures.push({ label: owner.label, error })
    }
  }
  if (failures.length > 0) {
    throw new OwnedCleanupAggregateError(failures)
  }
}

beforeEach(() => {
  cleanupOwners = []
  previousLocale = getCurrentLanguage()
  previousStoredLanguage = localStorage.getItem('app-language')
  previousDocumentLanguage = document.documentElement.getAttribute('lang')
  previousBodyNodes = Array.from(document.body.childNodes)

  ownCleanup('restore stored application language', () => {
    if (previousStoredLanguage === null) localStorage.removeItem('app-language')
    else localStorage.setItem('app-language', previousStoredLanguage)
  })
  ownCleanup('restore document language attribute', () => {
    if (previousDocumentLanguage === null) document.documentElement.removeAttribute('lang')
    else document.documentElement.setAttribute('lang', previousDocumentLanguage)
  })
  ownCleanup('restore i18n locale', () => setLanguage(previousLocale))

  externalSentinel = document.createElement('span')
  externalSentinel.textContent = 'help contract external DOM sentinel'
  document.body.appendChild(externalSentinel)
  ownCleanup('preserve unrelated body nodes', () => {
    try {
      expect(previousBodyNodes.every((node) => node.parentNode === document.body)).toBe(true)
      expect(externalSentinel?.parentNode).toBe(document.body)
      expect(externalSentinel?.textContent).toBe('help contract external DOM sentinel')
    } finally {
      externalSentinel?.remove()
      externalSentinel = null
    }
  })

  setLanguage('zh-CN')
})

afterEach(runIndependentCleanups)

async function mountHelpNavigationHarness() {
  const emittedTargets: string[] = []
  const routeChangedNames: string[] = []
  const networkCalls: string[] = []
  const externalOpenCalls: string[] = []
  const electronApiCalls: string[] = []
  let dispatchNavigation = (_target: string): Promise<void> => Promise.resolve()
  let navigationInFlight: Promise<void> = Promise.resolve()

  const hostComponent = defineComponent({
    name: 'HelpNavigationContractHost',
    setup() {
      return () => h(HelpView, {
        onNavigate: (target: string) => {
          emittedTargets.push(target)
          navigationInFlight = dispatchNavigation(target)
        },
      })
    },
  })

  for (const target of new Set<object>([window, globalThis])) {
    installOwnedProperty(target, 'fetch', (...args: unknown[]) => {
      networkCalls.push(String(args[0] ?? ''))
      return Promise.resolve(undefined)
    })
  }
  installOwnedProperty(window, 'open', (...args: unknown[]) => {
    externalOpenCalls.push(String(args[0] ?? ''))
    return null
  })
  installOwnedProperty(window, 'electronAPI', new Proxy({}, {
    get(_target, property: string | symbol) {
      if (property === 'then') return undefined
      return (..._args: unknown[]) => {
        electronApiCalls.push(String(property))
        return Promise.resolve({ success: false })
      }
    },
    set(_target, property: string | symbol) {
      electronApiCalls.push(`set:${String(property)}`)
      return true
    },
  }))

  const onRouteChanged = (event: Event): void => {
    const detail = (event as CustomEvent<{ routeName?: unknown }>).detail
    if (typeof detail?.routeName === 'string') routeChangedNames.push(detail.routeName)
  }
  window.addEventListener('route-changed', onRouteChanged)
  ownCleanup('remove owned route-changed listener', () => {
    window.removeEventListener('route-changed', onRouteChanged)
  })

  const getPagesSpy = vi.spyOn(pageConfigManager, 'getPages').mockResolvedValue([])
  ownCleanup('restore dynamic page lookup spy', () => getPagesSpy.mockRestore())

  // This host wires Help's public navigate event to the production composable; it does not mount App.vue.
  const { host } = mountOwnedApp(hostComponent)
  const history = createMemoryHistory()
  ownCleanup('destroy owned memory history', () => history.destroy())
  const router = await createAppRouter(history)
  const loadSettings = vi.fn(async () => null)
  const saveSettings = vi.fn(async (_settings: Parameters<NavigationSaveManager['saveSettings']>[0]) => true)
  const saveManager: NavigationSaveManager = { loadSettings, saveSettings }
  const navigation = useNavigation({
    router,
    getRoute: () => router.currentRoute.value,
    saveManager,
    getHiddenViewIds: () => [],
    getValidViewIds: () => [],
  })
  dispatchNavigation = (target: string) => navigation.navigateTo(target)

  return {
    host,
    router,
    emittedTargets,
    routeChangedNames,
    networkCalls,
    externalOpenCalls,
    electronApiCalls,
    getPagesSpy,
    loadSettings,
    saveSettings,
    getNavigationPromise: () => navigationInFlight,
  }
}

describe('Help task guides public contract', () => {
  // These public Vue probes verify fixture cleanup mechanics; they make no claim about Help throwing.
  it('cleans an owned app and host after a mounted hook throws', async () => {
    const mountedError = new Error('owned onMounted probe failure')
    const observedErrors: unknown[] = []
    let unmounted = false
    const probe = defineComponent({
      name: 'HelpContractMountedThrowProbe',
      setup() {
        onMounted(() => { throw mountedError })
        onUnmounted(() => { unmounted = true })
        return () => h('div', 'owned lifecycle probe')
      },
    })

    const { host } = mountOwnedApp(probe, (app) => {
      app.config.errorHandler = (error) => { observedErrors.push(error) }
    })
    const ownedHost = host
    const unrelatedBodyNodes = [...previousBodyNodes]
    const sentinel = externalSentinel
    await nextTick()
    expect(observedErrors).toContain(mountedError)

    runIndependentCleanups()

    expect(unmounted).toBe(true)
    expect(ownedHost.parentNode).toBeNull()
    expect(unrelatedBodyNodes.every((node) => node.parentNode === document.body)).toBe(true)
    expect(sentinel?.parentNode).toBeNull()
  })

  it('continues independent cleanup after one owned cleanup throws and preserves the original error', () => {
    let unmounted = false
    const probe = defineComponent({
      name: 'HelpContractCleanupProbe',
      setup() {
        onUnmounted(() => { unmounted = true })
        return () => h('div', 'owned cleanup probe')
      },
    })
    const { host } = mountOwnedApp(probe)
    const ownedHost = host

    const property = '__helpContractStage1BCleanupProbe__'
    const priorDescriptor = Object.getOwnPropertyDescriptor(window, property)
    installOwnedProperty(window, property, { owner: 'stage1b-probe' })
    const installedDescriptor = Object.getOwnPropertyDescriptor(window, property)

    const history = createMemoryHistory()
    ownCleanup('destroy owned cleanup-probe history', () => history.destroy())
    history.push('/stage1b-cleanup-probe')
    expect(history.location).toBe('/stage1b-cleanup-probe')

    setLanguage('ja')
    localStorage.setItem('app-language', 'stage1b-probe')
    document.documentElement.setAttribute('lang', 'stage1b-probe')

    const originalFailure = new Error('intentional owned cleanup probe failure')
    ownCleanup('intentional throwing cleanup probe', () => { throw originalFailure })

    let aggregateFailure: unknown
    try {
      runIndependentCleanups()
    } catch (error) {
      aggregateFailure = error
    }

    expect(aggregateFailure).toBeInstanceOf(OwnedCleanupAggregateError)
    if (!(aggregateFailure instanceof OwnedCleanupAggregateError)) {
      throw new Error('The owned cleanup failure was not returned in the final aggregate')
    }
    expect(aggregateFailure.failures).toHaveLength(1)
    expect(aggregateFailure.failures[0]?.error).toBe(originalFailure)
    expect(unmounted).toBe(true)
    expect(ownedHost.parentNode).toBeNull()
    expect(Object.getOwnPropertyDescriptor(window, property)).toEqual(priorDescriptor)
    expect(installedDescriptor).not.toEqual(priorDescriptor)
    expect(getCurrentLanguage()).toBe(previousLocale)
    expect(localStorage.getItem('app-language')).toBe(previousStoredLanguage)
    expect(document.documentElement.getAttribute('lang')).toBe(previousDocumentLanguage)
    expect(history.location).toBe('')
    expect(previousBodyNodes.every((node) => node.parentNode === document.body)).toBe(true)
    expect(externalSentinel).toBeNull()
  })

  it('mounts the public Help page without requiring a router', async () => {
    const { host } = mountOwnedApp(HelpView)
    await nextTick()
    expect(host.querySelector('.grm-help-view')).not.toBeNull()
  })

  it.each(LOCALES)('%s shows six localized, usable task guides and the original safety rules', async (locale) => {
    const messages = readHelpMessages(locale)
    const principleMessages = requireJsonObject(messages.principles, `help locale ${locale}.principles`)
    const { host } = mountOwnedApp(HelpView)
    setLanguage(locale)
    await nextTick()

    expect(document.documentElement.getAttribute('lang')).toBe(locale)
    const disclosures = guideDisclosures(host)
    expect(disclosures).toHaveLength(GUIDE_IDS.length)

    for (const guideId of GUIDE_IDS) {
      const guide = requireGuide(messages, guideId, locale)
      const title = requireString(guide, 'title', `${locale}.guides.${guideId}`)
      const steps = requireStringArray(guide, 'steps', `${locale}.guides.${guideId}`)
      expect(title.trim().length).toBeGreaterThan(0)
      expect(steps.length).toBeGreaterThan(0)
      expect(title).not.toMatch(/^help\./i)
      expect(steps.every((step) => step.trim().length > 0 && !/^help\./i.test(step))).toBe(true)

      const disclosure = guideDisclosure(host, title)
      expect(disclosure.getAttribute('aria-expanded')).toBe('false')
      const panel = controlledPanel(host, disclosure)
      disclosure.click()
      await nextTick()
      expect(disclosure.getAttribute('aria-expanded')).toBe('true')
      expect(panelIsHidden(panel)).toBe(false)
      for (const step of steps) expect(panel.textContent).toContain(step)
    }

    expect(guideDisclosures(host).every((button) => button.getAttribute('aria-controls'))).toBe(true)
    expect(new Set(guideDisclosures(host).map((button) => button.getAttribute('aria-controls'))).size)
      .toBe(GUIDE_IDS.length)

    for (const principleId of PRINCIPLE_IDS) {
      const principle = requireJsonObject(
        principleMessages[principleId],
        `help locale ${locale}.principles.${principleId}`,
      )
      expect(host.textContent).toContain(requireString(principle, 'title', `${locale}.principles.${principleId}`))
      expect(host.textContent).toContain(requireString(principle, 'body', `${locale}.principles.${principleId}`))
    }
  })

  it('keeps guide ids and fields aligned with real, non-empty copy in all four help JSON files', () => {
    const baseline = readHelpMessages('zh-CN')
    const baselineGuides = requireJsonObject(baseline.guides, 'help locale zh-CN.guides')

    for (const locale of LOCALES) {
      const messages = readHelpMessages(locale)
      const guides = requireJsonObject(messages.guides, `help locale ${locale}.guides`)
      expect(Object.keys(guides)).toEqual(GUIDE_IDS)

      for (const guideId of GUIDE_IDS) {
        const guide = requireJsonObject(guides[guideId], `help locale ${locale}.guides.${guideId}`)
        const baselineGuide = requireJsonObject(
          baselineGuides[guideId],
          `help locale zh-CN.guides.${guideId}`,
        )
        expect(Object.keys(guide).sort()).toEqual(Object.keys(baselineGuide).sort())
        expect(collectStrings(guide).every((copy) => copy.trim().length > 0)).toBe(true)
        expect(collectStrings(guide).some((copy) => /^help\./i.test(copy))).toBe(false)
        if (locale !== 'zh-CN') {
          expect(requireString(guide, 'title', `${locale}.guides.${guideId}`))
            .not.toBe(requireString(baselineGuide, 'title', `zh-CN.guides.${guideId}`))
          expect(JSON.stringify(requireStringArray(guide, 'steps', `${locale}.guides.${guideId}`)))
            .not.toBe(JSON.stringify(requireStringArray(baselineGuide, 'steps', `zh-CN.guides.${guideId}`)))
        }
      }
    }
  })

  it('associates each independent disclosure with its own collapsed and expanded panel', async () => {
    const { host } = mountOwnedApp(HelpView)
    const disclosures = guideDisclosures(host)
    expect(disclosures).toHaveLength(GUIDE_IDS.length)

    const first = disclosures[0]
    const second = disclosures[1]
    if (!first || !second) throw new Error('The six Help disclosures must include at least two items')
    const firstPanel = controlledPanel(host, first)
    const secondPanel = controlledPanel(host, second)
    expect(firstPanel).not.toBe(secondPanel)
    expect(first.getAttribute('aria-expanded')).toBe('false')
    expect(second.getAttribute('aria-expanded')).toBe('false')
    expect(panelIsHidden(firstPanel)).toBe(true)
    expect(panelIsHidden(secondPanel)).toBe(true)

    first.click()
    await nextTick()
    expect(first.getAttribute('aria-expanded')).toBe('true')
    expect(panelIsHidden(firstPanel)).toBe(false)
    expect(second.getAttribute('aria-expanded')).toBe('false')
    expect(panelIsHidden(secondPanel)).toBe(true)

    second.click()
    await nextTick()
    expect(first.getAttribute('aria-expanded')).toBe('true')
    expect(second.getAttribute('aria-expanded')).toBe('true')
    expect(panelIsHidden(firstPanel)).toBe(false)
    expect(panelIsHidden(secondPanel)).toBe(false)

    first.click()
    await nextTick()
    expect(first.getAttribute('aria-expanded')).toBe('false')
    expect(panelIsHidden(firstPanel)).toBe(true)
    expect(second.getAttribute('aria-expanded')).toBe('true')
    expect(panelIsHidden(secondPanel)).toBe(false)
  })

  it.each(LOCALES)('%s identifies the source version and project and third-party licenses honestly', async (locale) => {
    const packageJsonSource = readFileSync(resolve(APP_ROOT, 'package.json'), 'utf8')
    const parsedPackage: unknown = JSON.parse(packageJsonSource)
    const packageJson = requireJsonObject(
      parsedPackage,
      'green-resources-manager/package.json',
    )
    const version = requireString(packageJson, 'version', 'green-resources-manager/package.json')
    const licenseText = readFileSync(resolve(APP_ROOT, '..', 'LICENSE'), 'utf8')
    const licenseHeader = licenseText.split(/\r?\n/, 1)[0]?.trim() ?? ''
    expect(licenseHeader).toBe('MIT License')

    const { host } = mountOwnedApp(HelpView)
    setLanguage(locale)
    await nextTick()
    const copy = host.textContent ?? ''
    expect(copy).toContain(version)
    expect(copy).toMatch(SOURCE_VERSION_LABELS[locale])
    expect(copy).toContain(licenseHeader.replace(/\s+License$/, ''))
    expect(copy).toMatch(THIRD_PARTY_LICENSE_COPY[locale])
    expect(copy).not.toMatch(/20\d{2}(?:[-/.年]\d{1,2}[-/.月]\d{1,2}日?)/)
  })

  it('routes every guide action through the real navigation composable and memory router without writes', async () => {
    const fixture = await mountHelpNavigationHarness()
    const messages = readHelpMessages('zh-CN')
    const storageBeforeNavigation = snapshotStorage(localStorage)
    const locationBeforeNavigation = window.location.href
    const expectedTargets = GUIDE_IDS.flatMap((guideId) => TARGETS_BY_GUIDE[guideId])

    for (const guideId of GUIDE_IDS) {
      const guide = requireGuide(messages, guideId, 'zh-CN')
      const title = requireString(guide, 'title', `zh-CN.guides.${guideId}`)
      const disclosure = guideDisclosure(fixture.host, title)
      if (disclosure.getAttribute('aria-expanded') !== 'true') {
        disclosure.click()
        await nextTick()
      }
      const panel = controlledPanel(fixture.host, disclosure)
      const actions = Array.from(panel.querySelectorAll<HTMLButtonElement>('button'))
      const targets = TARGETS_BY_GUIDE[guideId]
      expect(actions).toHaveLength(targets.length)

      for (let actionIndex = 0; actionIndex < targets.length; actionIndex += 1) {
        const target = targets[actionIndex]
        const action = actions[actionIndex]
        if (!target || !action) throw new Error(`Missing Help navigation action for ${guideId}[${actionIndex}]`)
        const priorTargetCount = fixture.emittedTargets.length
        action.click()
        await nextTick()
        await fixture.getNavigationPromise()
        await nextTick()

        expect(fixture.emittedTargets.slice(priorTargetCount)).toEqual([target])
        // This Help-only fixture does not mount UserView, so it observes the named parent route.
        expect(fixture.router.currentRoute.value.name).toBe(target)
        expect(fixture.host.querySelector('.grm-help-view')).not.toBeNull()
        expect(snapshotStorage(localStorage)).toEqual(storageBeforeNavigation)
        expect(fixture.loadSettings).not.toHaveBeenCalled()
        expect(fixture.saveSettings).not.toHaveBeenCalled()
      }
    }

    const expectedRouteEvents = expectedTargets
      .filter((target) => target !== 'home')
    expect(fixture.emittedTargets).toEqual(expectedTargets)
    expect(fixture.routeChangedNames).toEqual(expectedRouteEvents)
    expect(fixture.getPagesSpy).toHaveBeenCalledTimes(1)
    expect(fixture.networkCalls).toEqual([])
    expect(fixture.externalOpenCalls).toEqual([])
    expect(fixture.electronApiCalls).toEqual([])
    expect(window.location.href).toBe(locationBeforeNavigation)
  })
})
