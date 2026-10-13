// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

type FixtureRole = 'main' | 'folder' | 'video' | 'pet'

type IpcInvocationEvent = {
  sender: WebContentsFixture
  senderFrame: {
    parent: unknown
    url: string
  }
}

type IpcHandler = (event: IpcInvocationEvent, ...args: unknown[]) => unknown

const MAIN_PAGE_URL = 'http://localhost:5173/'
const VIDEO_PAGE_PATH = 'C:/grm-fixture/dist/video-player.html'
const VIDEO_PAGE_URL = 'file:///C:/grm-fixture/dist/video-player.html'
const PET_PAGE_PATH = 'C:/grm-fixture/dist/pet.html'
const PET_PAGE_URL = 'http://localhost:5173/pet.html'

const smokeEnvironmentNames = [
  'GRM_SMOKE_TEST',
  'GRM_ROUND23_ACCEPTANCE_HOLD_OPEN',
  'GRM_TEMP_DATA_ROOT',
  'GRM_ROUND23_ROOT_TOKEN',
  'GRM_ROUND23_RUN_ID',
]

class WebContentsFixture extends EventEmitter {
  private currentUrl: string

  constructor(
    readonly id: number,
    initialUrl: string,
    private readonly ownerIsDestroyed: () => boolean,
  ) {
    super()
    this.currentUrl = initialUrl
  }

  isDestroyed(): boolean {
    return this.ownerIsDestroyed()
  }

  getURL(): string {
    return this.currentUrl
  }

  setURL(url: string): void {
    this.currentUrl = url
  }

  setWindowOpenHandler(_handler: () => unknown): void {}

  executeJavaScript(_source: string): Promise<{ hasElectronAPI: boolean; keys: string[] }> {
    return Promise.resolve({ hasElectronAPI: true, keys: [] })
  }

  openDevTools(): void {}

  reload(): void {}

  reloadIgnoringCache(): void {}

  toggleDevTools(): void {}

  setZoomLevel(_zoomLevel: number): void {}

  getZoomLevel(): number {
    return 0
  }
}

class BrowserWindowFixture extends EventEmitter {
  readonly webContents: WebContentsFixture
  closeCalls = 0
  hideCalls = 0
  destroyCalls = 0
  closedEvents = 0
  private destroyed = false
  private minimized = false
  private maximized = false
  private fullScreen = false

  constructor(
    readonly options: Record<string, unknown>,
    readonly id: number,
    webContentsId: number,
    initialUrl: string,
    private readonly ownerMap: Map<WebContentsFixture, BrowserWindowFixture>,
    allWindows: BrowserWindowFixture[],
    allWebContents: WebContentsFixture[],
  ) {
    super()
    this.webContents = new WebContentsFixture(webContentsId, initialUrl, () => this.isDestroyed())
    this.ownerMap.set(this.webContents, this)
    allWindows.push(this)
    allWebContents.push(this.webContents)
  }

  isDestroyed(): boolean {
    return this.destroyed
  }

  isMinimized(): boolean {
    return this.minimized
  }

  isMaximized(): boolean {
    return this.maximized
  }

  isFullScreen(): boolean {
    return this.fullScreen
  }

  close(): void {
    if (this.destroyed) return
    this.closeCalls += 1
    const event = {
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true
      },
    }
    this.emit('close', event)
    if (event.defaultPrevented) return
    this.finishClose()
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyCalls += 1
    this.finishClose()
  }

  hide(): void {
    this.hideCalls += 1
  }

  show(): void {}

  focus(): void {}

  restore(): void {
    this.minimized = false
  }

  minimize(): void {
    this.minimized = true
  }

  maximize(): void {
    this.maximized = true
  }

  unmaximize(): void {
    this.maximized = false
  }

  setFullScreen(enabled: boolean): void {
    this.fullScreen = enabled
  }

  setAlwaysOnTop(_enabled: boolean): void {}

  loadURL(url: string): Promise<void> {
    this.webContents.setURL(url)
    return Promise.resolve()
  }

  loadFile(filePath: string): Promise<void> {
    this.webContents.setURL(filePath)
    return Promise.resolve()
  }

  private finishClose(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.closedEvents += 1
    this.emit('closed')
  }
}

interface BrowserWindowBoundary {
  new (options: Record<string, unknown>, initialUrl?: string): BrowserWindowFixture
  fromWebContents(webContents: WebContentsFixture): BrowserWindowFixture | null
}

interface TrustedWebContentsApi {
  registerTrustedWebContents(
    webContents: WebContentsFixture,
    role: FixtureRole,
    pageSpec?: { type?: string; path?: string | null },
  ): boolean
  unregisterTrustedWebContents(webContents: WebContentsFixture): boolean
  getTrustedWebContents(id: number): WebContentsFixture | null
}

interface SenderValidationApi {
  configureSenderValidation(config: { isDev: boolean; indexPath?: string | null }): void
}

interface MainWindowApi {
  createMainWindow(
    isDev: boolean,
    getMinimizeToTrayEnabled?: () => boolean,
    getSystemTray?: () => unknown,
    displayBalloon?: (message: { title: string; content: string }) => void,
  ): BrowserWindowFixture
  registerIpcHandlers(ipcMain: IpcMainFixture): void
}

class ElectronAppFixture extends EventEmitter {
  quitCalls = 0
  forceExitCalls = 0

  getAppPath(): string {
    return process.cwd()
  }

  quit(): void {
    this.quitCalls += 1
  }

  exit(_exitCode?: number): void {
    this.forceExitCalls += 1
  }
}

class IpcMainFixture {
  private readonly handlers = new Map<string, IpcHandler>()

  handle(channel: string, handler: IpcHandler): void {
    if (this.handlers.has(channel)) {
      throw new Error('duplicate IPC handler registration: ' + channel)
    }
    this.handlers.set(channel, handler)
  }

  async invoke(channel: string, event: IpcInvocationEvent, ...args: unknown[]): Promise<unknown> {
    const handler = this.handlers.get(channel)
    if (!handler) throw new Error('missing IPC handler: ' + channel)
    return await handler(event, ...args)
  }

  clear(): void {
    this.handlers.clear()
  }
}

interface TestHarness {
  app: ElectronAppFixture
  BrowserWindow: BrowserWindowBoundary
  ipcMain: IpcMainFixture
  mainWindow: MainWindowApi
  trusted: TrustedWebContentsApi
  windows: BrowserWindowFixture[]
  createDetachedWebContents(id: number, url: string): WebContentsFixture
  cleanup(): void
}

function isolateSmokeEnvironment(): () => void {
  const previous = new Map<string, string | undefined>()
  for (const name of smokeEnvironmentNames) {
    previous.set(name, process.env[name])
    delete process.env[name]
  }
  return () => {
    for (const name of smokeEnvironmentNames) {
      const value = previous.get(name)
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

function installHarness(): TestHarness {
  const restoreEnvironment = isolateSmokeEnvironment()
  const moduleApi = require('node:module') as {
    _load: (request: string, parent: unknown, isMain: boolean) => unknown
  }
  const originalLoad = moduleApi._load
  const modulePaths = [
    require.resolve('../../../electron/window/main-window'),
    require.resolve('../../../electron/utils/ipc-gate'),
    require.resolve('../../../electron/utils/trusted-webcontents'),
    require.resolve('../../../electron/utils/validate-sender-frame'),
    require.resolve('../../../electron/utils/round23-ipc-denial-observer'),
    require.resolve('../../../electron/utils/resolve-preload-path'),
    require.resolve('../../../electron/smoke/smoke-hooks'),
  ]
  type CacheEntry = NonNullable<(typeof require.cache)[string]>
  const originalCacheEntries = new Map<string, CacheEntry | undefined>()
  for (const modulePath of modulePaths) {
    originalCacheEntries.set(modulePath, require.cache[modulePath])
  }

  const windows: BrowserWindowFixture[] = []
  const webContents: WebContentsFixture[] = []
  const owners = new Map<WebContentsFixture, BrowserWindowFixture>()
  let nextWindowId = 4100
  let nextWebContentsId = 8300
  let restored = false
  const restoreModules = () => {
    if (restored) return
    moduleApi._load = originalLoad
    for (const modulePath of modulePaths) {
      const entry = originalCacheEntries.get(modulePath)
      if (entry) require.cache[modulePath] = entry
      else delete require.cache[modulePath]
    }
    restored = true
  }

  const app = new ElectronAppFixture()
  const ipcMain = new IpcMainFixture()

  class ElectronBrowserWindow extends BrowserWindowFixture {
    static fromWebContents(contents: WebContentsFixture): BrowserWindowFixture | null {
      return owners.get(contents) ?? null
    }

    constructor(options: Record<string, unknown>, initialUrl = MAIN_PAGE_URL) {
      super(
        options,
        nextWindowId++,
        nextWebContentsId++,
        initialUrl,
        owners,
        windows,
        webContents,
      )
    }
  }

  const BrowserWindow: BrowserWindowBoundary = ElectronBrowserWindow
  const electronBoundary = { app, BrowserWindow, ipcMain }

  try {
    moduleApi._load = function (this: unknown, request: string, parent: unknown, isMain: boolean) {
      if (request === 'electron') return electronBoundary
      return Reflect.apply(originalLoad, this, [request, parent, isMain])
    }
    for (const modulePath of modulePaths) delete require.cache[modulePath]

    const mainWindow = require('../../../electron/window/main-window') as MainWindowApi
    const trusted = require('../../../electron/utils/trusted-webcontents') as TrustedWebContentsApi
    const senderValidation = require('../../../electron/utils/validate-sender-frame') as SenderValidationApi
    senderValidation.configureSenderValidation({ isDev: true, indexPath: null })
    mainWindow.registerIpcHandlers(ipcMain)

    let cleaned = false
    const cleanup = () => {
      if (cleaned) return
      cleaned = true
      const cleanupErrors: unknown[] = []
      for (const window of windows) {
        try {
          if (!window.isDestroyed()) window.close()
        } catch (error) {
          cleanupErrors.push(error)
        }
      }
      for (const window of windows) {
        try {
          trusted.unregisterTrustedWebContents(window.webContents)
        } catch (error) {
          cleanupErrors.push(error)
        }
      }
      for (const contents of webContents) contents.removeAllListeners()
      for (const window of windows) window.removeAllListeners()
      app.removeAllListeners()
      ipcMain.clear()
      owners.clear()
      windows.length = 0
      webContents.length = 0
      try {
        restoreModules()
      } finally {
        restoreEnvironment()
      }
      if (cleanupErrors.length > 0) {
        throw new Error('Electron boundary fixture cleanup failed: ' + cleanupErrors.length)
      }
    }

    return {
      app,
      BrowserWindow,
      ipcMain,
      mainWindow,
      trusted,
      windows,
      createDetachedWebContents(id, url) {
        const contents = new WebContentsFixture(id, url, () => false)
        webContents.push(contents)
        return contents
      },
      cleanup,
    }
  } catch (error) {
    restoreModules()
    restoreEnvironment()
    throw error
  }
}

function topFrameEvent(sender: WebContentsFixture, url: string): IpcInvocationEvent {
  return { sender, senderFrame: { parent: null, url } }
}

function createFolderWindow(harness: TestHarness, folderId: string): BrowserWindowFixture {
  const url = MAIN_PAGE_URL + '#/folder/' + folderId
  const window = new harness.BrowserWindow({}, url)
  const registered = harness.trusted.registerTrustedWebContents(window.webContents, 'folder', {
    type: 'folder',
  })
  if (!registered) throw new Error('folder fixture trust registration failed')
  return window
}

function createMainWindow(harness: TestHarness): BrowserWindowFixture {
  return harness.mainWindow.createMainWindow(true, () => false, () => null)
}

function expectNoSecondaryCloseActions(harness: TestHarness): void {
  expect(harness.app.quitCalls).toBe(0)
  expect(harness.app.forceExitCalls).toBe(0)
  for (const window of harness.windows) {
    expect(window.hideCalls).toBe(0)
    expect(window.destroyCalls).toBe(0)
  }
}

describe('关闭按钮按真实授权 sender 关闭所属窗口', () => {
  let harness: TestHarness | null = null

  beforeEach(() => {
    harness = installHarness()
  })

  afterEach(() => {
    const active = harness
    harness = null
    active?.cleanup()
  })

  it('主窗口顶帧请求只原生关闭主窗，托盘关闭时不触碰文件夹窗或应用退出', async () => {
    const active = harness!
    const main = createMainWindow(active)
    const folderOne = createFolderWindow(active, 'folder-one')
    const folderTwo = createFolderWindow(active, 'folder-two')

    const result = await active.ipcMain.invoke('close-window', topFrameEvent(main.webContents, MAIN_PAGE_URL))

    expect(result).toBeUndefined()
    expect(main.closeCalls).toBe(1)
    expect(main.closedEvents).toBe(1)
    expect(folderOne.closeCalls).toBe(0)
    expect(folderTwo.closeCalls).toBe(0)
    expectNoSecondaryCloseActions(active)
  })

  it('合法文件夹顶帧请求关闭其自身，不采纳 renderer 提供的另一窗口 id', async () => {
    const active = harness!
    const main = createMainWindow(active)
    const folderOne = createFolderWindow(active, 'folder-one')
    const folderTwo = createFolderWindow(active, 'folder-two')

    const result = await active.ipcMain.invoke(
      'close-window',
      topFrameEvent(folderOne.webContents, folderOne.webContents.getURL()),
      { windowId: folderTwo.id },
    )

    expect(result).toBeUndefined()
    expect(folderOne.closeCalls).toBe(1)
    expect(folderOne.closedEvents).toBe(1)
    expect(folderTwo.closeCalls).toBe(0)
    expect(main.closeCalls).toBe(0)
    expect(main.isDestroyed()).toBe(false)
    expectNoSecondaryCloseActions(active)
  })

  it('固定拒绝同 id 异对象、未登记、iframe、错误页面和非允许角色', async () => {
    const active = harness!
    const main = createMainWindow(active)
    createFolderWindow(active, 'folder-one')
    createFolderWindow(active, 'folder-two')
    const unregisteredWindow = new active.BrowserWindow({}, MAIN_PAGE_URL)
    const sameIdDifferentObject = active.createDetachedWebContents(main.webContents.id, MAIN_PAGE_URL)
    const videoWindow = new active.BrowserWindow({}, VIDEO_PAGE_URL)
    const petWindow = new active.BrowserWindow({}, PET_PAGE_URL)

    if (!active.trusted.registerTrustedWebContents(videoWindow.webContents, 'video', {
      type: 'video',
      path: VIDEO_PAGE_PATH,
    })) {
      throw new Error('video fixture trust registration failed')
    }
    if (!active.trusted.registerTrustedWebContents(petWindow.webContents, 'pet', {
      type: 'pet',
      path: PET_PAGE_PATH,
    })) {
      throw new Error('pet fixture trust registration failed')
    }

    const attempts: Array<{ label: string; event: IpcInvocationEvent }> = [
      {
        label: 'same id with a different sender object',
        event: topFrameEvent(sameIdDifferentObject, MAIN_PAGE_URL),
      },
      {
        label: 'unregistered window',
        event: topFrameEvent(unregisteredWindow.webContents, MAIN_PAGE_URL),
      },
      {
        label: 'iframe sender',
        event: {
          sender: main.webContents,
          senderFrame: { parent: { frameId: 1 }, url: MAIN_PAGE_URL },
        },
      },
      {
        label: 'main identity bound to the pet page',
        event: topFrameEvent(main.webContents, PET_PAGE_URL),
      },
      {
        label: 'registered video role',
        event: topFrameEvent(videoWindow.webContents, VIDEO_PAGE_URL),
      },
      {
        label: 'registered pet role',
        event: topFrameEvent(petWindow.webContents, PET_PAGE_URL),
      },
    ]

    for (const attempt of attempts) {
      const result = await active.ipcMain.invoke('close-window', attempt.event)
      expect(result, attempt.label).toMatchObject({
        ok: false,
        code: 'UNAUTHORIZED',
        channel: 'close-window',
      })
    }

    for (const window of active.windows) {
      expect(window.closeCalls).toBe(0)
    }
    expectNoSecondaryCloseActions(active)
  })

  it('主窗正常关闭并注销后，存活文件夹窗仍只关闭自身', async () => {
    const active = harness!
    const main = createMainWindow(active)
    const mainContents = main.webContents
    const folderOne = createFolderWindow(active, 'folder-one')
    const folderTwo = createFolderWindow(active, 'folder-two')

    main.close()

    expect(main.isDestroyed()).toBe(true)
    expect(active.trusted.getTrustedWebContents(mainContents.id)).toBeNull()

    const result = await active.ipcMain.invoke(
      'close-window',
      topFrameEvent(folderOne.webContents, folderOne.webContents.getURL()),
      { windowId: folderTwo.id },
    )

    expect(result).toBeUndefined()
    expect(main.closeCalls).toBe(1)
    expect(folderOne.closeCalls).toBe(1)
    expect(folderOne.closedEvents).toBe(1)
    expect(folderTwo.closeCalls).toBe(0)
    expectNoSecondaryCloseActions(active)
  })
})

