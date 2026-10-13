import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createApp, defineComponent, h, nextTick } from 'vue'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import i18n, { setLanguage } from '../../locales'
import MediaCard from '../../components/MediaCard.vue'
import FunCard from '../../fun-ui/data-display/Card/FunCard.vue'
import FunTag from '../../fun-ui/basic/Tag/FunTag.vue'
import { Game } from '../../configs/resources/game'
import saveManager from '../../utils/SaveManager.ts'

type ScreenshotListResult = { success: boolean; files: string[] }

const SYNTHETIC_DATA_DIRECTORY = 'C:/grm-owned/game-card-retarget'
const SCREENSHOT_ROOT = SYNTHETIC_DATA_DIRECTORY + '/Game/Screenshots'
const GAME_A_ID = 'owned-game-card-retarget-a'
const GAME_A_NAME = 'GameA'
const GAME_B_ID = 'owned-game-card-retarget-b'
const GAME_B_NAME = 'GameB'
const GAME_A_FOLDER_NAME = GAME_A_ID + '_' + GAME_A_NAME
const GAME_B_FOLDER_NAME = GAME_B_ID + '_' + GAME_B_NAME
const GAME_A_FOLDER_PATH = SCREENSHOT_ROOT + '/' + GAME_A_FOLDER_NAME
const GAME_B_FOLDER_PATH = SCREENSHOT_ROOT + '/' + GAME_B_FOLDER_NAME
const GAME_A_IMAGE_PATH = GAME_A_FOLDER_PATH + '/capture-a.png'
const GAME_B_IMAGE_PATH = GAME_B_FOLDER_PATH + '/capture-b.png'
const GAME_A_IMAGE_URL = 'file:///C:/grm-owned/game-card-retarget/Game/Screenshots/owned-game-card-retarget-a_GameA/capture-a.png'
const GAME_B_IMAGE_URL = 'file:///C:/grm-owned/game-card-retarget/Game/Screenshots/owned-game-card-retarget-b_GameB/capture-b.png'
const SCREENSHOT_LOOKUP_DELAY_MS = 100
const RENDERER_BOOTSTRAP_DELAY_MS = 3_000
const DISGUISE_SETTINGS_KEY = 'butter-manager-settings'

const RendererBootstrapFixture = defineComponent({
  name: 'GameCardScreenshotRendererBootstrap',
  render: () => h('div', { 'data-game-card-renderer-bootstrap': '' }),
})

type OwnedElectronApi = ReturnType<typeof createOwnedElectronApi>
type MountedCard = {
  wrapper: VueWrapper | null
  host: HTMLElement
  root: Element | null
}
type AppearanceDomSnapshot = {
  attributes: Record<string, string | null>
  styles: Record<string, { value: string; priority: string }>
  storedTheme: string | null
}

const mountedCards: MountedCard[] = []
let deferredReleases: Array<() => void> = []
let electronApi: OwnedElectronApi | null = null
let previousElectronApiDescriptor: PropertyDescriptor | undefined
let previousDataDirectory = ''
let previousLocale = ''
let previousSavedLanguage: string | null = null
let previousHtmlLanguage: string | null = null
let previousActivePinia: ReturnType<typeof getActivePinia>
let previousDisguiseSettings: string | null = null
let appearanceDomSnapshot: AppearanceDomSnapshot | null = null
let fakeTimersEnabled = false

function makeGame(id: string, name: string): Game {
  const game = new Game()
  game.id.value = id
  game.name.value = name
  game.coverPath.value = ''
  game.resourcePath.value = ''
  game.tags.value = []
  return game
}

function createOwnedElectronApi() {
  return {
    listFiles: vi.fn(async (_path: string): Promise<ScreenshotListResult> => ({
      success: true,
      files: [GAME_A_FOLDER_NAME, GAME_B_FOLDER_NAME],
    })),
    listImageFiles: vi.fn(async (folderPath: string): Promise<ScreenshotListResult> => ({
      success: true,
      files: folderPath === GAME_A_FOLDER_PATH
        ? [GAME_A_IMAGE_PATH]
        : folderPath === GAME_B_FOLDER_PATH
          ? [GAME_B_IMAGE_PATH]
          : [],
    })),
    renameFolder: vi.fn(async (_oldPath: string, _newPath: string) => ({ success: true })),
    ensureDirectory: vi.fn(async (_path: string) => ({ success: true })),
    deleteDirectory: vi.fn(async (_path: string) => ({ success: true })),
  }
}

function createDeferred<T>(fallback: T) {
  let resolvePromise!: (value: T) => void
  let settled = false
  const promise = new Promise<T>((resolve) => {
    resolvePromise = (value: T) => {
      if (settled) return
      settled = true
      resolve(value)
    }
  })
  deferredReleases.push(() => resolvePromise(fallback))
  return {
    promise,
    resolve: (value: T) => resolvePromise(value),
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

function mountGameCard(item: Game): VueWrapper {
  const host = document.createElement('div')
  host.dataset.testOwner = 'game-card-screenshot-retarget-stage-a'
  document.body.append(host)
  const owner: MountedCard = { wrapper: null, host, root: null }
  mountedCards.push(owner)

  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(MediaCard, {
    props: {
      item,
      type: 'game',
      scale: 100,
      isRunning: false,
      isElectronEnvironment: true,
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
  owner.root = wrapper.element
  expect(host.contains(wrapper.element)).toBe(true)
  return wrapper
}

function expectCoverSource(wrapper: VueWrapper, expectedUrl: string): void {
  const image = wrapper.find('.media-image > img')
  expect(image.exists(), 'the public MediaCard cover image should be rendered').toBe(true)
  expect(image.attributes('src')).toBe(expectedUrl)
}

function expectScreenshotReadsAreReadOnly(api: OwnedElectronApi): void {
  expect(api.renameFolder, 'passive screenshot lookup must not rename a directory').not.toHaveBeenCalled()
  expect(api.ensureDirectory, 'passive screenshot lookup must not create a directory').not.toHaveBeenCalled()
  expect(api.deleteDirectory, 'passive screenshot lookup must not delete a directory').not.toHaveBeenCalled()
}

async function drainCardEffects(): Promise<void> {
  await flushPromises()
  await nextTick()
  await flushPromises()
  await nextTick()
}

async function advanceScreenshotLookup(): Promise<void> {
  await vi.advanceTimersByTimeAsync(SCREENSHOT_LOOKUP_DELAY_MS)
  await drainCardEffects()
}

beforeAll(async () => {
  expect(vi.isFakeTimers(), 'the renderer bootstrap starts on the real clock').toBe(false)
  const host = document.createElement('div')
  const mountTarget = document.createElement('div')
  host.append(mountTarget)
  document.body.append(host)
  let app: ReturnType<typeof createApp> | null = null
  let root: Element | null = null
  let clockEnabled = false

  try {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    clockEnabled = true
    expect(vi.getTimerCount()).toBe(0)
    app = createApp(RendererBootstrapFixture)
    app.mount(mountTarget)
    root = mountTarget.firstElementChild
    expect(root, 'the independent public renderer bootstrap should mount').not.toBeNull()
    expect(vi.getTimerCount(), 'the existing first-render initialization timer is separate from card lookup').toBe(1)
    await vi.advanceTimersByTimeAsync(RENDERER_BOOTSTRAP_DELAY_MS)
    await drainCardEffects()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    const cleanupFailures: unknown[] = []
    try {
      if (app) app.unmount()
    } catch (error) {
      cleanupFailures.push(error)
    }
    try {
      await flushPromises()
    } catch (error) {
      cleanupFailures.push(error)
    }
    if (root) {
      try {
        expect(root.isConnected).toBe(false)
      } catch (error) {
        cleanupFailures.push(error)
      }
    }
    try {
      host.remove()
    } catch (error) {
      cleanupFailures.push(error)
    }
    if (clockEnabled && vi.isFakeTimers()) {
      try {
        expect(vi.getTimerCount(), 'the bootstrap must leave no owned timer').toBe(0)
      } catch (error) {
        cleanupFailures.push(error)
      }
      try {
        vi.useRealTimers()
      } catch (error) {
        cleanupFailures.push(error)
      }
    }
    if (cleanupFailures.length > 0) throw cleanupFailures[0]
  }
})

beforeEach(() => {
  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  previousDataDirectory = saveManager.dataDirectory
  previousLocale = i18n.global.locale.value
  previousSavedLanguage = window.localStorage.getItem('app-language')
  previousHtmlLanguage = document.documentElement.getAttribute('lang')
  previousActivePinia = getActivePinia()
  previousDisguiseSettings = window.localStorage.getItem(DISGUISE_SETTINGS_KEY)
  appearanceDomSnapshot = captureAppearanceDom()
  deferredReleases = []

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
  fakeTimersEnabled = true
  expect(vi.getTimerCount(), 'the owned card clock starts without pending timers').toBe(0)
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

  for (const { wrapper, host, root } of mountedCards.splice(0).reverse()) {
    if (wrapper) cleanup(() => wrapper.unmount())
    if (root) cleanup(() => expect(root!.isConnected).toBe(false))
    cleanup(() => host.remove())
  }
  for (const release of deferredReleases) cleanup(release)
  try {
    await drainCardEffects()
  } catch (error) {
    cleanupFailures.push(error)
  }

  if (fakeTimersEnabled && vi.isFakeTimers()) {
    cleanup(() => expect(vi.getTimerCount(), 'owned card timers must be settled or cancelled on teardown').toBe(0))
    cleanup(() => vi.useRealTimers())
  }
  if (previousElectronApiDescriptor) {
    cleanup(() => Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor))
  } else {
    cleanup(() => {
      if (!Reflect.deleteProperty(window, 'electronAPI')) {
        throw new Error('Unable to remove the owned synthetic electronAPI property.')
      }
    })
  }
  cleanup(() => { saveManager.dataDirectory = previousDataDirectory })
  cleanup(() => setActivePinia(previousActivePinia))
  cleanup(() => setLanguage(previousLocale))
  cleanup(() => {
    if (previousSavedLanguage === null) window.localStorage.removeItem('app-language')
    else window.localStorage.setItem('app-language', previousSavedLanguage)
    if (previousHtmlLanguage === null) document.documentElement.removeAttribute('lang')
    else document.documentElement.setAttribute('lang', previousHtmlLanguage)
  })
  cleanup(() => {
    if (previousDisguiseSettings === null) window.localStorage.removeItem(DISGUISE_SETTINGS_KEY)
    else window.localStorage.setItem(DISGUISE_SETTINGS_KEY, previousDisguiseSettings)
  })
  if (appearanceDomSnapshot) cleanup(() => restoreAppearanceDom(appearanceDomSnapshot!))
  cleanup(() => vi.restoreAllMocks())

  electronApi = null
  deferredReleases = []
  previousDisguiseSettings = null
  previousSavedLanguage = null
  previousHtmlLanguage = null
  appearanceDomSnapshot = null
  fakeTimersEnabled = false
  if (cleanupFailures.length > 0) throw cleanupFailures[0]
})

describe('MediaCard retargets screenshot covers with the current Game resource', () => {
  it('renders the active Game screenshot after the ordinary read-only lookup', async () => {
    const api = electronApi!
    const wrapper = mountGameCard(makeGame(GAME_A_ID, GAME_A_NAME))

    await advanceScreenshotLookup()

    expect(saveManager.loadSettings).toHaveBeenCalledTimes(1)
    expect(api.listFiles).toHaveBeenCalledTimes(1)
    expect(api.listFiles).toHaveBeenCalledWith(SCREENSHOT_ROOT)
    expect(api.listImageFiles).toHaveBeenCalledTimes(1)
    expect(api.listImageFiles).toHaveBeenCalledWith(GAME_A_FOLDER_PATH)
    expectCoverSource(wrapper, GAME_A_IMAGE_URL)
    expectScreenshotReadsAreReadOnly(api)
  })

  it('requests and renders GameB after the same mounted card receives GameB through setProps', async () => {
    const api = electronApi!
    const wrapper = mountGameCard(makeGame(GAME_A_ID, GAME_A_NAME))

    await advanceScreenshotLookup()
    expectCoverSource(wrapper, GAME_A_IMAGE_URL)

    await wrapper.setProps({ item: makeGame(GAME_B_ID, GAME_B_NAME) })
    await advanceScreenshotLookup()

    expect(api.listFiles).toHaveBeenCalledTimes(2)
    expect(api.listFiles).toHaveBeenNthCalledWith(2, SCREENSHOT_ROOT)
    expect(api.listImageFiles).toHaveBeenCalledTimes(2)
    expect(api.listImageFiles).toHaveBeenNthCalledWith(2, GAME_B_FOLDER_PATH)
    expectCoverSource(wrapper, GAME_B_IMAGE_URL)
    expectScreenshotReadsAreReadOnly(api)
  })

  it('does not publish a held GameA image after the same card is retargeted to GameB', async () => {
    const api = electronApi!
    const heldGameAImage = createDeferred<ScreenshotListResult>({ success: true, files: [] })
    const heldGameBImage = createDeferred<ScreenshotListResult>({ success: true, files: [] })
    api.listImageFiles.mockImplementation(async (folderPath: string) => {
      if (folderPath === GAME_A_FOLDER_PATH) return heldGameAImage.promise
      if (folderPath === GAME_B_FOLDER_PATH) return heldGameBImage.promise
      return { success: true, files: [] }
    })
    const wrapper = mountGameCard(makeGame(GAME_A_ID, GAME_A_NAME))

    await advanceScreenshotLookup()
    expect(api.listImageFiles).toHaveBeenCalledWith(GAME_A_FOLDER_PATH)

    await wrapper.setProps({ item: makeGame(GAME_B_ID, GAME_B_NAME) })
    await advanceScreenshotLookup()
    heldGameAImage.resolve({ success: true, files: [GAME_A_IMAGE_PATH] })
    await drainCardEffects()

    expect(wrapper.find('.media-image > img').attributes('src')).not.toBe(GAME_A_IMAGE_URL)
    expectScreenshotReadsAreReadOnly(api)
  })

  it('drops a held GameA folder result while an independent GameB lookup renders its cover', async () => {
    const api = electronApi!
    const heldGameAFolders = createDeferred<ScreenshotListResult>({ success: true, files: [] })
    let listFilesRequestCount = 0
    api.listFiles.mockImplementation(async (_path: string) => {
      listFilesRequestCount += 1
      if (listFilesRequestCount === 1) return heldGameAFolders.promise
      return { success: true, files: [GAME_A_FOLDER_NAME, GAME_B_FOLDER_NAME] }
    })
    const wrapper = mountGameCard(makeGame(GAME_A_ID, GAME_A_NAME))

    await advanceScreenshotLookup()
    expect(api.listFiles).toHaveBeenCalledTimes(1)
    expect(api.listFiles).toHaveBeenCalledWith(SCREENSHOT_ROOT)

    await wrapper.setProps({ item: makeGame(GAME_B_ID, GAME_B_NAME) })
    await advanceScreenshotLookup()
    expect(api.listFiles).toHaveBeenCalledTimes(2)
    expect(api.listImageFiles).toHaveBeenCalledWith(GAME_B_FOLDER_PATH)
    expectCoverSource(wrapper, GAME_B_IMAGE_URL)

    heldGameAFolders.resolve({ success: true, files: [GAME_A_FOLDER_NAME] })
    await drainCardEffects()

    expect(api.listImageFiles).not.toHaveBeenCalledWith(GAME_A_FOLDER_PATH)
    expectCoverSource(wrapper, GAME_B_IMAGE_URL)
    expectScreenshotReadsAreReadOnly(api)
  })
})
