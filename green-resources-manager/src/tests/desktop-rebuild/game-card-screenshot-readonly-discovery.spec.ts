import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { env as processEnv } from 'node:process'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createApp, defineComponent, h } from 'vue'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import i18n, { setLanguage } from '../../locales'
import MediaCard from '../../components/MediaCard.vue'
import FunCard from '../../fun-ui/data-display/Card/FunCard.vue'
import FunTag from '../../fun-ui/basic/Tag/FunTag.vue'
import { Game } from '../../configs/resources/game'
import { getGameScreenshotFolderPath } from '../../composables/game/useGameScreenshot'
import saveManager from '../../utils/SaveManager.ts'

const SYNTHETIC_DATA_DIRECTORY = 'C:/codex-owned-fixtures/save-data'
const SCREENSHOT_ROOT = `${SYNTHETIC_DATA_DIRECTORY}/Game/Screenshots`
const GAME_ID = 'owned-game-card-screenshot'
const CURRENT_TITLE = 'Current Fixture Title'
const LEGACY_TITLE = 'Previous Fixture Title'
const LEGACY_FOLDER_NAME = `${GAME_ID}_${LEGACY_TITLE}`
const CURRENT_FOLDER_NAME = `${GAME_ID}_${CURRENT_TITLE}`
const LEGACY_FOLDER_PATH = `${SCREENSHOT_ROOT}/${LEGACY_FOLDER_NAME}`
const CURRENT_FOLDER_PATH = `${SCREENSHOT_ROOT}/${CURRENT_FOLDER_NAME}`
const SCREENSHOT_LOOKUP_DELAY_MS = 100
const VUE_RENDERER_BOOTSTRAP_DELAY_MS = 3_000
const DISGUISE_SETTINGS_KEY = 'butter-manager-settings'
// Opt-in only: the main task enables this variable for one bounded source-location run.
const TIMER_DIAGNOSTIC_ENABLED = processEnv.GRM_GAME_TIMER_DIAGNOSTIC === '1'
const RendererBootstrapFixture = defineComponent({
  name: 'RendererBootstrapFixture',
  render: () => h('div', { 'data-owned-renderer-bootstrap': '' }),
})

type TimerMethod = 'setTimeout' | 'clearTimeout'
type TimerDiagnosticRecord = {
  id: number
  handle: unknown
  delay: unknown
  createdIn: string
  creationStack: string
  cancelledIn?: string
  cancellationStack?: string
}
type TimerMethodPatch = {
  surface: object
  method: TimerMethod
  descriptor: PropertyDescriptor | undefined
}

type OwnedElectronApi = ReturnType<typeof createOwnedElectronApi>
type MountedCard = {
  wrapper: VueWrapper | null
  host: HTMLElement
  mountContainer: HTMLElement | null
  root: Element | null
}
type AppearanceDomSnapshot = {
  attributes: Record<string, string | null>
  styles: Record<string, { value: string; priority: string }>
  storedTheme: string | null
}

const mountedCards: MountedCard[] = []
let electronApi: OwnedElectronApi | null = null
let previousElectronApiDescriptor: PropertyDescriptor | undefined
let previousDataDirectory = ''
let previousLocale = ''
let previousActivePinia: ReturnType<typeof getActivePinia>
let previousDisguiseSettings: string | null = null
let appearanceDomSnapshot: AppearanceDomSnapshot | null = null
let timerDiagnosticRestore: (() => void) | null = null
let timerDiagnosticPhase = 'uninstalled'
let timerDiagnosticRecords: TimerDiagnosticRecord[] = []
let nextTimerDiagnosticId = 1

function writeTimerDiagnostic(event: Record<string, unknown>): void {
  if (!TIMER_DIAGNOSTIC_ENABLED) return
  try {
    console.error(`[DEBUG-GAME-TIMER] ${JSON.stringify(event)}`)
  } catch {
    // Diagnostics must not alter timer scheduling or test behavior.
  }
}

function timerHandleDescription(handle: unknown): { type: string; value: string } {
  const type = typeof handle
  if ((type === 'object' && handle !== null) || type === 'function') {
    return { type, value: `<${type} handle>` }
  }
  try {
    return { type, value: String(handle) }
  } catch {
    return { type, value: '<unprintable handle>' }
  }
}

function noteTimerDiagnosticBoundary(phase: string): void {
  timerDiagnosticPhase = phase
  if (!TIMER_DIAGNOSTIC_ENABLED) return
  let timerCount: number | string
  try {
    timerCount = vi.getTimerCount()
  } catch {
    timerCount = 'unavailable'
  }
  writeTimerDiagnostic({ event: 'boundary', phase, timerCount })
}

function restoreTimerDiagnosticObserver(): void {
  const restore = timerDiagnosticRestore
  try {
    if (restore) restore()
    timerDiagnosticRestore = null
  } finally {
    timerDiagnosticRecords = []
    nextTimerDiagnosticId = 1
    timerDiagnosticPhase = 'uninstalled'
  }
}

function installTimerDiagnosticObserver(): void {
  if (!TIMER_DIAGNOSTIC_ENABLED) return
  if (timerDiagnosticRestore) throw new Error('The game timer diagnostic observer is already installed.')

  timerDiagnosticRecords = []
  nextTimerDiagnosticId = 1
  timerDiagnosticPhase = 'fixture-ready'

  const globalSurface = globalThis as object
  const windowSurface = window as object
  const sameSurface = Object.is(globalSurface, windowSurface)
  const surfaces = sameSurface ? [globalSurface] : [globalSurface, windowSurface]
  writeTimerDiagnostic({
    event: 'public-surface-relation',
    windowIsGlobalThis: sameSurface,
    setTimeoutSameFunction: Object.is(globalThis.setTimeout, window.setTimeout),
    clearTimeoutSameFunction: Object.is(globalThis.clearTimeout, window.clearTimeout),
    patchedSurfaceCount: surfaces.length,
  })

  const patches: TimerMethodPatch[] = []
  // Snapshot every surface before patching so aliases reuse one wrapper instead of wrapping a wrapper.
  const methodSnapshots: Array<TimerMethodPatch & { original: Function }> = []
  const wrapperCache = new Map<TimerMethod, Map<Function, Function>>([
    ['setTimeout', new Map()],
    ['clearTimeout', new Map()],
  ])
  const callDepth: Record<TimerMethod, number> = { setTimeout: 0, clearTimeout: 0 }

  const restorePatches = () => {
    const failures: unknown[] = []
    for (const patch of [...patches].reverse()) {
      try {
        if (patch.descriptor) Object.defineProperty(patch.surface, patch.method, patch.descriptor)
        else if (!Reflect.deleteProperty(patch.surface, patch.method)) {
          throw new Error(`Unable to remove owned ${patch.method} observer.`)
        }
        const patchIndex = patches.indexOf(patch)
        if (patchIndex >= 0) patches.splice(patchIndex, 1)
      } catch (error) {
        failures.push(error)
      }
    }
    if (failures.length > 0) throw failures[0]
  }
  timerDiagnosticRestore = restorePatches

  try {
    for (const surface of surfaces) {
      for (const method of ['setTimeout', 'clearTimeout'] as const) {
        const descriptor = Object.getOwnPropertyDescriptor(surface, method)
        const original = Reflect.get(surface, method)
        if (typeof original !== 'function') {
          throw new Error(`The public ${method} boundary is not callable.`)
        }
        if (descriptor && !descriptor.configurable && !('value' in descriptor && descriptor.writable)) {
          throw new Error(`The public ${method} boundary cannot be safely observed.`)
        }
        methodSnapshots.push({ surface, method, descriptor, original })
      }
    }

    for (const { surface, method, descriptor, original } of methodSnapshots) {
      const wrappersForMethod = wrapperCache.get(method)!
      let wrapped = wrappersForMethod.get(original)
      if (!wrapped) {
        wrapped = function (this: unknown, ...args: unknown[]): unknown {
          const isOutermostPublicCall = callDepth[method] === 0
          const stack = new Error(`[DEBUG-GAME-TIMER] ${method}`).stack ?? ''
          callDepth[method] += 1
          try {
            const result = Reflect.apply(original, this, args)
            if (isOutermostPublicCall && method === 'setTimeout') {
              const id = nextTimerDiagnosticId++
              const record: TimerDiagnosticRecord = {
                id,
                handle: result,
                delay: args.length > 1 ? args[1] : undefined,
                createdIn: timerDiagnosticPhase,
                creationStack: stack,
              }
              timerDiagnosticRecords.push(record)
              writeTimerDiagnostic({
                event: 'created',
                phase: record.createdIn,
                timerId: id,
                ...timerHandleDescription(result),
                delay: record.delay,
                stack: record.creationStack,
              })
            } else if (isOutermostPublicCall && method === 'clearTimeout') {
              const handle = args[0]
              const record = [...timerDiagnosticRecords].reverse().find(candidate =>
                Object.is(candidate.handle, handle) && candidate.cancellationStack === undefined,
              )
              if (record) {
                record.cancelledIn = timerDiagnosticPhase
                record.cancellationStack = stack
              }
              writeTimerDiagnostic({
                event: 'cancelled',
                phase: timerDiagnosticPhase,
                timerId: record?.id ?? null,
                matchedCreation: Boolean(record),
                ...timerHandleDescription(handle),
                stack,
              })
            }
            return result
          } catch (error) {
            if (isOutermostPublicCall) {
              writeTimerDiagnostic({ event: `${method}-threw`, phase: timerDiagnosticPhase, stack })
            }
            throw error
          } finally {
            callDepth[method] -= 1
          }
        }
        wrappersForMethod.set(original, wrapped)
      }

      Object.defineProperty(surface, method, {
        configurable: descriptor?.configurable ?? true,
        enumerable: descriptor?.enumerable ?? false,
        writable: 'writable' in (descriptor ?? {}) ? descriptor!.writable : true,
        value: wrapped,
      })
      patches.push({ surface, method, descriptor })
    }
  } catch (error) {
    try {
      restorePatches()
    } catch (restoreError) {
      writeTimerDiagnostic({ event: 'observer-install-rollback-threw', message: String(restoreError) })
    }
    throw error
  }
}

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

function makeGameItem(overrides: { coverPath?: string } = {}): Game {
  const item = new Game()
  item.id.value = GAME_ID
  item.name.value = CURRENT_TITLE
  item.coverPath.value = overrides.coverPath ?? ''
  item.resourcePath.value = ''
  item.tags.value = []
  return item
}

function createOwnedElectronApi() {
  return {
    listFiles: vi.fn(async (_path: string) => ({ success: true, files: [] as string[] })),
    listImageFiles: vi.fn(async (folderPath: string) => ({
      success: true,
      files: [`${folderPath}/owned-synthetic-capture.png`],
    })),
    renameFolder: vi.fn(async (_oldPath: string, _newPath: string) => ({ success: true })),
    ensureDirectory: vi.fn(async (_path: string) => ({ success: true })),
    deleteDirectory: vi.fn(async (_path: string) => ({ success: true })),
  }
}

function mountGameCard(props: Record<string, unknown> = {}): VueWrapper {
  const host = document.createElement('div')
  host.dataset.testOwner = 'game-card-screenshot-readonly-discovery'
  document.body.append(host)
  const owner: MountedCard = { wrapper: null, host, mountContainer: null, root: null }
  mountedCards.push(owner)

  const pinia = createPinia()
  setActivePinia(pinia)
  noteTimerDiagnosticBoundary('public-mount:start')
  const wrapper = mount(MediaCard, {
    props: {
      item: makeGameItem(),
      type: 'game',
      scale: 100,
      isRunning: false,
      isElectronEnvironment: true,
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
  noteTimerDiagnosticBoundary('public-mount:returned')

  owner.wrapper = wrapper
  owner.root = wrapper.element
  const mountContainer = wrapper.element.parentElement
  if (!(mountContainer instanceof HTMLElement)) {
    throw new Error('Expected the owned MediaCard mount container to be an HTMLElement')
  }
  owner.mountContainer = mountContainer
  expect(host.contains(mountContainer)).toBe(true)
  expect(mountContainer.contains(wrapper.element)).toBe(true)
  return wrapper
}

function expectNoScreenshotDirectoryMutation(api: OwnedElectronApi): void {
  expect(api.renameFolder, 'passive card loading must not rename a screenshot directory').not.toHaveBeenCalled()
  expect(api.ensureDirectory, 'passive card loading must not create or ensure a screenshot directory').not.toHaveBeenCalled()
  expect(api.deleteDirectory, 'passive card loading must not delete a screenshot directory').not.toHaveBeenCalled()
}

async function advanceMountedScreenshotLookup(): Promise<void> {
  noteTimerDiagnosticBoundary('before-100ms-advance')
  expect(vi.getTimerCount(), 'the ordinary missing-cover Game card owns one deferred screenshot lookup').toBe(1)
  await vi.advanceTimersByTimeAsync(SCREENSHOT_LOOKUP_DELAY_MS)
  await flushPromises()
  noteTimerDiagnosticBoundary('after-100ms-advance-and-promise-flush')
  expect(vi.getTimerCount(), 'the screenshot lookup timer should settle after advancing only its scheduled delay').toBe(0)
}

async function bootstrapVueRendererOnce(): Promise<void> {
  expect(vi.isFakeTimers(), 'the renderer bootstrap must preserve the original real timer clock').toBe(false)

  const host = document.createElement('div')
  host.dataset.testOwner = 'game-card-screenshot-renderer-bootstrap'
  const inner = document.createElement('div')
  host.append(inner)

  const bootstrapErrors: unknown[] = []
  let bootstrapApp: ReturnType<typeof createApp> | null = null
  let bootstrapRoot: Element | null = null
  let mountAttempted = false
  let fakeClockSetupAttempted = false
  const captureCleanupFailure = (action: () => void) => {
    try {
      action()
    } catch (error) {
      bootstrapErrors.push(error)
    }
  }

  try {
    fakeClockSetupAttempted = true
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    expect(vi.getTimerCount(), 'the independent renderer bootstrap clock must start at zero').toBe(0)

    document.body.append(host)
    bootstrapApp = createApp(RendererBootstrapFixture)
    mountAttempted = true
    bootstrapApp.mount(inner)
    bootstrapRoot = inner.firstElementChild

    expect(bootstrapRoot, 'the public bootstrap component should render inside its owned inner node').not.toBeNull()
    expect(bootstrapRoot?.getAttribute('data-owned-renderer-bootstrap')).toBe('')
    expect(host.contains(bootstrapRoot)).toBe(true)
    expect(vi.getTimerCount(), 'the first public renderer mount should create its one observed initialization timer').toBe(1)

    await vi.advanceTimersByTimeAsync(VUE_RENDERER_BOOTSTRAP_DELAY_MS)
    await flushPromises()
    expect(vi.getTimerCount(), 'the renderer initialization timer should settle after its exact observed delay').toBe(0)
  } catch (error) {
    bootstrapErrors.push(error)
  } finally {
    if (bootstrapApp && mountAttempted) captureCleanupFailure(() => bootstrapApp!.unmount())
    try {
      await flushPromises()
    } catch (error) {
      bootstrapErrors.push(error)
    }
    if (bootstrapRoot) captureCleanupFailure(() => expect(bootstrapRoot!.isConnected).toBe(false))
    captureCleanupFailure(() => expect(inner.childElementCount).toBe(0))
    captureCleanupFailure(() => expect(inner.childNodes.length).toBe(0))
    if (inner.parentElement === host) captureCleanupFailure(() => inner.remove())
    if (host.parentElement === document.body) captureCleanupFailure(() => host.remove())
    if (fakeClockSetupAttempted && vi.isFakeTimers()) {
      captureCleanupFailure(() => expect(vi.getTimerCount(), 'the renderer bootstrap must leave no timer before clock restoration').toBe(0))
      captureCleanupFailure(() => vi.useRealTimers())
    }
  }

  if (bootstrapErrors.length === 1) throw bootstrapErrors[0]
  if (bootstrapErrors.length > 1) {
    const messages = bootstrapErrors.map(error => error instanceof Error ? error.message : String(error))
    throw new Error(`The Vue renderer bootstrap or its cleanup failed: ${messages.join(' | ')}`)
  }
}

beforeEach(() => {
  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  previousDataDirectory = saveManager.dataDirectory
  previousLocale = i18n.global.locale.value
  previousActivePinia = getActivePinia()
  previousDisguiseSettings = window.localStorage.getItem(DISGUISE_SETTINGS_KEY)
  appearanceDomSnapshot = captureAppearanceDom()

  setLanguage('zh-CN')
  window.localStorage.setItem(DISGUISE_SETTINGS_KEY, JSON.stringify({ disguiseMode: false }))
  saveManager.dataDirectory = SYNTHETIC_DATA_DIRECTORY
  vi.spyOn(saveManager, 'loadSettings').mockResolvedValue({
    screenshotLocation: 'default',
    screenshotsPath: '',
  } as Awaited<ReturnType<typeof saveManager.loadSettings>>)

  electronApi = createOwnedElectronApi()
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: electronApi,
  })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  expect(vi.getTimerCount(), 'no timer should be pending before the target card is mounted').toBe(0)
  installTimerDiagnosticObserver()
  noteTimerDiagnosticBoundary('fixture-ready-before-public-mount')
})

afterEach(async () => {
  const cleanupFailures: unknown[] = []
  const cleanup = (action: () => void) => {
    try {
      action()
    } catch (error) {
      cleanupFailures.push(error)
    }
  }

  noteTimerDiagnosticBoundary('before-owned-unmount')
  for (const { wrapper, host, mountContainer, root } of mountedCards.splice(0).reverse()) {
    if (wrapper) cleanup(() => wrapper.unmount())
    if (root) cleanup(() => expect(root.isConnected).toBe(false))
    if (mountContainer) {
      cleanup(() => expect(mountContainer.childElementCount).toBe(0))
      cleanup(() => mountContainer.remove())
    }
    cleanup(() => expect(host.childElementCount).toBe(0))
    cleanup(() => host.remove())
  }
  noteTimerDiagnosticBoundary('after-owned-unmount')

  try {
    await flushPromises()
  } catch (error) {
    cleanupFailures.push(error)
  }
  noteTimerDiagnosticBoundary('after-owned-unmount-and-promise-flush')
  const pendingOwnedTimers = vi.isFakeTimers() ? vi.getTimerCount() : 0
  cleanup(() => restoreTimerDiagnosticObserver())
  cleanup(() => {
    if (previousElectronApiDescriptor) {
      Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor)
    } else {
      if (!Reflect.deleteProperty(window, 'electronAPI')) {
        throw new Error('Unable to remove the owned synthetic electronAPI property.')
      }
    }
  })
  cleanup(() => { saveManager.dataDirectory = previousDataDirectory })
  cleanup(() => setActivePinia(previousActivePinia))
  cleanup(() => setLanguage(previousLocale))
  cleanup(() => {
    if (previousDisguiseSettings === null) window.localStorage.removeItem(DISGUISE_SETTINGS_KEY)
    else window.localStorage.setItem(DISGUISE_SETTINGS_KEY, previousDisguiseSettings)
  })
  if (appearanceDomSnapshot) cleanup(() => restoreAppearanceDom(appearanceDomSnapshot!))
  cleanup(() => vi.restoreAllMocks())
  cleanup(() => vi.useRealTimers())
  cleanup(() => expect(pendingOwnedTimers, 'owned card timers must settle or be cancelled by unmount').toBe(0))

  electronApi = null
  previousDisguiseSettings = null
  appearanceDomSnapshot = null
  if (cleanupFailures.length > 0) throw cleanupFailures[0]
})

describe('Game card screenshot directory reads are passive', () => {
  beforeAll(async () => {
    await bootstrapVueRendererOnce()
  })

  it('reads a same-ID legacy-named directory without renaming it during ordinary card mount', async () => {
    const api = electronApi!
    api.listFiles.mockResolvedValue({ success: true, files: [LEGACY_FOLDER_NAME] })
    mountGameCard()

    await advanceMountedScreenshotLookup()

    expect(api.listFiles).toHaveBeenCalledTimes(1)
    expect(api.listFiles).toHaveBeenCalledWith(SCREENSHOT_ROOT)
    expectNoScreenshotDirectoryMutation(api)
    expect(api.listImageFiles).toHaveBeenCalledWith(LEGACY_FOLDER_PATH)
  })

  it('reads a directory whose name already matches the current Game title without mutation', async () => {
    const api = electronApi!
    api.listFiles.mockResolvedValue({ success: true, files: [CURRENT_FOLDER_NAME] })
    mountGameCard()

    await advanceMountedScreenshotLookup()

    expect(api.listFiles).toHaveBeenCalledTimes(1)
    expect(api.listFiles).toHaveBeenCalledWith(SCREENSHOT_ROOT)
    expectNoScreenshotDirectoryMutation(api)
    expect(api.listImageFiles).toHaveBeenCalledWith(CURRENT_FOLDER_PATH)
  })

  it('does not discover a screenshot directory when the Game already has an explicit coverPath', () => {
    const api = electronApi!
    mountGameCard({ item: makeGameItem({ coverPath: 'file:///owned-fixture/explicit-cover.png' }) })

    expect(saveManager.loadSettings).not.toHaveBeenCalled()
    expect(api.listFiles).not.toHaveBeenCalled()
    expect(api.listImageFiles).not.toHaveBeenCalled()
    expectNoScreenshotDirectoryMutation(api)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not discover or mutate screenshot directories for an aggregate read-only Game card', () => {
    const api = electronApi!
    mountGameCard({ aggregateReadOnly: true })

    expect(saveManager.loadSettings).not.toHaveBeenCalled()
    expect(api.listFiles).not.toHaveBeenCalled()
    expect(api.listImageFiles).not.toHaveBeenCalled()
    expectNoScreenshotDirectoryMutation(api)
    expect(vi.getTimerCount()).toBe(0)
  })

  describe('read-only screenshot folder lookup', () => {
    it('returns an existing legacy-named folder without renaming it', async () => {
      const api = electronApi!
      api.listFiles.mockResolvedValue({ success: true, files: [LEGACY_FOLDER_NAME] })

      await expect(getGameScreenshotFolderPath(GAME_ID, CURRENT_TITLE, true, { readOnly: true }))
        .resolves.toBe(LEGACY_FOLDER_PATH)

      expect(api.listFiles).toHaveBeenCalledWith(SCREENSHOT_ROOT)
      expectNoScreenshotDirectoryMutation(api)
    })

    it('returns the matching current-name folder without mutation', async () => {
      const api = electronApi!
      api.listFiles.mockResolvedValue({ success: true, files: [CURRENT_FOLDER_NAME] })

      await expect(getGameScreenshotFolderPath(GAME_ID, CURRENT_TITLE, true, { readOnly: true }))
        .resolves.toBe(CURRENT_FOLDER_PATH)

      expect(api.listFiles).toHaveBeenCalledWith(SCREENSHOT_ROOT)
      expectNoScreenshotDirectoryMutation(api)
    })

    it('uses the expected path when the successful folder listing is empty', async () => {
      const api = electronApi!
      api.listFiles.mockResolvedValue({ success: true, files: [] })

      await expect(getGameScreenshotFolderPath(GAME_ID, CURRENT_TITLE, true, { readOnly: true }))
        .resolves.toBe(CURRENT_FOLDER_PATH)

      expect(api.listFiles).toHaveBeenCalledWith(SCREENSHOT_ROOT)
      expectNoScreenshotDirectoryMutation(api)
    })

    it('uses the expected path when folder listing reports failure', async () => {
      const api = electronApi!
      api.listFiles.mockResolvedValue({ success: false, files: [] })

      await expect(getGameScreenshotFolderPath(GAME_ID, CURRENT_TITLE, true, { readOnly: true }))
        .resolves.toBe(CURRENT_FOLDER_PATH)

      expect(api.listFiles).toHaveBeenCalledWith(SCREENSHOT_ROOT)
      expectNoScreenshotDirectoryMutation(api)
    })

    it('uses the expected path when folder listing throws', async () => {
      const api = electronApi!
      api.listFiles.mockRejectedValueOnce(new Error('synthetic listFiles failure'))

      await expect(getGameScreenshotFolderPath(GAME_ID, CURRENT_TITLE, true, { readOnly: true }))
        .resolves.toBe(CURRENT_FOLDER_PATH)

      expect(api.listFiles).toHaveBeenCalledWith(SCREENSHOT_ROOT)
      expectNoScreenshotDirectoryMutation(api)
    })

    it('returns the existing legacy path without requiring a rename API', async () => {
      const api = electronApi!
      const renameFolder = api.renameFolder
      api.listFiles.mockResolvedValue({ success: true, files: [LEGACY_FOLDER_NAME] })
      expect(Reflect.deleteProperty(api, 'renameFolder')).toBe(true)

      await expect(getGameScreenshotFolderPath(GAME_ID, CURRENT_TITLE, true, { readOnly: true }))
        .resolves.toBe(LEGACY_FOLDER_PATH)

      expect(api.listFiles).toHaveBeenCalledWith(SCREENSHOT_ROOT)
      expect(renameFolder).not.toHaveBeenCalled()
      expect(api.ensureDirectory).not.toHaveBeenCalled()
      expect(api.deleteDirectory).not.toHaveBeenCalled()
    })

    it('preserves the default legacy fallback when the rename API is unavailable', async () => {
      const api = electronApi!
      const renameFolder = api.renameFolder
      api.listFiles.mockResolvedValue({ success: true, files: [LEGACY_FOLDER_NAME] })
      expect(Reflect.deleteProperty(api, 'renameFolder')).toBe(true)

      await expect(getGameScreenshotFolderPath(GAME_ID, CURRENT_TITLE, true))
        .resolves.toBe(LEGACY_FOLDER_PATH)

      expect(api.listFiles).toHaveBeenCalledWith(SCREENSHOT_ROOT)
      expect(renameFolder).not.toHaveBeenCalled()
      expect(api.ensureDirectory).not.toHaveBeenCalled()
      expect(api.deleteDirectory).not.toHaveBeenCalled()
    })
  })

  it('preserves the explicit legacy helper rename behavior for a same-ID old-title directory', async () => {
    const api = electronApi!
    api.listFiles.mockResolvedValue({ success: true, files: [LEGACY_FOLDER_NAME] })

    await expect(getGameScreenshotFolderPath(GAME_ID, CURRENT_TITLE, true)).resolves.toBe(CURRENT_FOLDER_PATH)

    expect(saveManager.loadSettings).toHaveBeenCalledTimes(1)
    expect(api.listFiles).toHaveBeenCalledWith(SCREENSHOT_ROOT)
    expect(api.renameFolder).toHaveBeenCalledTimes(1)
    expect(api.renameFolder).toHaveBeenCalledWith(LEGACY_FOLDER_PATH, CURRENT_FOLDER_PATH)
    expect(api.ensureDirectory).not.toHaveBeenCalled()
    expect(api.deleteDirectory).not.toHaveBeenCalled()
  })
})
