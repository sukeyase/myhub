// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

type ElectronBoundaryApp = EventEmitter & {
  getAppPath: () => string
  getLocale: () => string
  quit: Mock<() => void>
}

type ElectronBoundaryState = {
  app: ElectronBoundaryApp
  events: string[]
  actions: string[]
  windows: any[]
  trays: any[]
  applicationMenu: any
}

const environmentNames = [
  'GRM_SMOKE_TEST',
  'GRM_ROUND23_ACCEPTANCE_HOLD_OPEN',
  'GRM_TEMP_DATA_ROOT',
  'GRM_ROUND23_ROOT_TOKEN',
  'GRM_ROUND23_RUN_ID',
]

function isolateSmokeEnvironment() {
  const previous = new Map<string, string | undefined>()
  for (const name of environmentNames) {
    previous.set(name, process.env[name])
    delete process.env[name]
  }
  return () => {
    for (const name of environmentNames) {
      const value = previous.get(name)
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

function materializeMenuItems(template: any[]) {
  return template.map(item => ({
    ...item,
    ...(Array.isArray(item.submenu)
      ? { submenu: { items: materializeMenuItems(item.submenu) } }
      : {}),
  }))
}

function installElectronModules() {
  const events: string[] = []
  const actions: string[] = []
  const app = new EventEmitter() as ElectronBoundaryApp
  app.getAppPath = vi.fn(() => process.cwd())
  app.getLocale = vi.fn(() => 'zh-CN')
  const state: ElectronBoundaryState = { app, events, actions, windows: [], trays: [], applicationMenu: null }

  class MockBrowserWindow extends EventEmitter {
    webContents: any
    private destroyed = false
    private visible = false
    minimized = false
    restore = vi.fn(() => { this.minimized = false })
    loadURL: any
    loadFile: any
    show: any
    hide: any
    focus: any

    constructor(public options: Record<string, unknown>) {
      super()
      const id = 730000000 + state.windows.length
      this.webContents = Object.assign(new EventEmitter(), {
        id,
        isDestroyed: () => this.isDestroyed(),
        executeJavaScript: vi.fn().mockResolvedValue({ hasElectronAPI: true, keys: [] }),
        getURL: () => 'http://localhost:5173/',
        setWindowOpenHandler: vi.fn(),
        openDevTools: vi.fn(),
        send: vi.fn(),
      })
      this.loadURL = vi.fn().mockResolvedValue(undefined)
      this.loadFile = vi.fn().mockResolvedValue(undefined)
      this.show = vi.fn(() => { this.visible = true })
      this.hide = vi.fn(() => { this.visible = false })
      this.focus = vi.fn()
      state.windows.push(this)
    }

    isDestroyed() { return this.destroyed }
    isVisible() { return this.visible }
    isMinimized() { return this.minimized }

    close() {
      if (this.destroyed) return
      events.push('close')
      const event = {
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true },
      }
      this.emit('close', event)
      if (event.defaultPrevented) return
      this.destroyed = true
      events.push('closed')
      this.emit('closed')
    }
  }

  class MockTray extends EventEmitter {
    contextMenu: any = null
    setToolTip: any
    setContextMenu: any
    displayBalloon: any
    destroy: any

    constructor(public icon: unknown) {
      super()
      this.setToolTip = vi.fn()
      this.setContextMenu = vi.fn((menu: any) => { this.contextMenu = menu })
      this.displayBalloon = vi.fn()
      this.destroy = vi.fn(() => this.removeAllListeners())
      state.trays.push(this)
    }
  }

  app.quit = vi.fn(() => {
    actions.push('app.quit')
    events.push('before-quit')
    const beforeQuit = {
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true },
    }
    app.emit('before-quit', beforeQuit)
    if (beforeQuit.defaultPrevented) {
      events.push('quit-cancelled')
      return
    }

    for (const window of [...state.windows]) {
      if (window.isDestroyed()) continue
      window.close()
      if (!window.isDestroyed()) {
        events.push('quit-cancelled')
        return
      }
    }

    events.push('will-quit')
    app.emit('will-quit')
  })

  const Menu = {
    buildFromTemplate: vi.fn((template: any[]) => ({ items: materializeMenuItems(template) })),
    setApplicationMenu: vi.fn((menu: any) => { state.applicationMenu = menu }),
  }
  const nativeImage = {
    createFromPath: vi.fn(() => ({ isEmpty: () => false })),
    createEmpty: vi.fn(() => ({ isEmpty: () => true })),
  }
  const electronApi = { app, BrowserWindow: MockBrowserWindow, Menu, Tray: MockTray, nativeImage, ipcMain: {} }

  const moduleApi = require('node:module') as { _load: Function }
  const originalLoad = moduleApi._load
  const modulePaths = [
    require.resolve('../../electron/window/main-window'),
    require.resolve('../../electron/menu/app-menu'),
    require.resolve('../../electron/tray/system-tray'),
  ]
  const originalCacheEntries = new Map(modulePaths.map(path => [path, require.cache[path]]))
  let restored = false
  const restore = () => {
    if (restored) return
    moduleApi._load = originalLoad
    for (const [path, entry] of originalCacheEntries) {
      if (entry) require.cache[path] = entry
      else delete require.cache[path]
    }
    restored = true
  }

  try {
    moduleApi._load = function (request: string, parent: unknown, isMain: boolean) {
      if (request === 'electron') return electronApi
      return originalLoad.call(this, request, parent, isMain)
    }
    for (const path of modulePaths) delete require.cache[path]

    const mainWindow = require('../../electron/window/main-window') as { createMainWindow: Function; setApplicationExitCoordinator: Function }
    const appMenu = require('../../electron/menu/app-menu') as { createMenu: Function }
    const systemTray = require('../../electron/tray/system-tray') as {
      createTray: Function
      destroyTray: Function
      getTray: Function
    }
    return { state, mainWindow, appMenu, systemTray, restore }
  } catch (error) {
    restore()
    throw error
  }
}

function getMainMenuQuitItem(menu: any) {
  const fileMenu = menu.items.find((item: any) => item.label === '文件')
  return fileMenu?.submenu?.items.find((item: any) => item.label === '退出')
}

function getTrayMenuQuitItem(menu: any) {
  return menu.items.find((item: any) => item.id === 'quit-app')
}

const trustedWebContents = require('../../electron/utils/trusted-webcontents') as {
  getTrustedWebContents: (id: number) => unknown
}

describe('主窗口关闭与应用退出合同', () => {
  let installed: ReturnType<typeof installElectronModules> | null = null
  let restoreEnvironment: (() => void) | null = null

  beforeEach(() => {
    restoreEnvironment = isolateSmokeEnvironment()
    try {
      installed = installElectronModules()
    } catch (error) {
      restoreEnvironment()
      restoreEnvironment = null
      throw error
    }
  })

  afterEach(() => {
    const active = installed
    installed = null
    try {
      if (active) {
        for (const window of active.state.windows) {
          // This emits the real registered closed listener only to release fixture-owned state.
          // Behavior assertions use BrowserWindow.close() and the app.quit() event chain above.
          if (!window.isDestroyed()) window.emit('closed')
          window.removeAllListeners()
          window.webContents.removeAllListeners()
        }
      }
    } finally {
      try {
        active?.systemTray.destroyTray()
      } finally {
        try {
          active?.restore()
        } finally {
          restoreEnvironment?.()
          restoreEnvironment = null
          vi.restoreAllMocks()
        }
      }
    }
  })

  it('普通关闭在托盘启用且存在时仍隐藏窗口并显示原有提示', () => {
    const modules = installed!
    const displayBalloon = vi.fn()
    const window = modules.mainWindow.createMainWindow(true, () => true, () => ({}), displayBalloon) as any

    window.close()

    expect(window.isDestroyed()).toBe(false)
    expect(window.hide).toHaveBeenCalledTimes(1)
    expect(displayBalloon).toHaveBeenCalledWith({
      title: 'myhub（我的仓库）',
      content: '应用已最小化到系统托盘',
    })
    expect(modules.state.app.quit).not.toHaveBeenCalled()
    expect(modules.state.events).toEqual(['close'])
  })

  it('主菜单退出经真实窗口close关闭托盘窗口，注销身份并允许后续普通关闭', () => {
    const modules = installed!
    let minimizeToTrayEnabled = true
    let tray: unknown = {}
    const displayBalloon = vi.fn()
    const firstWindow = modules.mainWindow.createMainWindow(
      true,
      () => minimizeToTrayEnabled,
      () => tray,
      displayBalloon,
    ) as any
    const firstContents = firstWindow.webContents

    modules.appMenu.createMenu(() => firstWindow)
    const quitItem = getMainMenuQuitItem(modules.state.applicationMenu)
    expect(quitItem).toBeDefined()
    expect(quitItem.accelerator).toBe(process.platform === 'darwin' ? 'Cmd+Q' : 'Ctrl+Q')

    quitItem.click()

    expect(modules.state.app.quit).toHaveBeenCalledTimes(1)
    expect(modules.state.events).toEqual(['before-quit', 'close', 'closed', 'will-quit'])
    expect(firstWindow.isDestroyed()).toBe(true)
    expect(firstWindow.hide).not.toHaveBeenCalled()
    expect(displayBalloon).not.toHaveBeenCalled()
    expect(minimizeToTrayEnabled).toBe(true)
    expect(trustedWebContents.getTrustedWebContents(firstContents.id)).toBeNull()

    const nextWindow = modules.mainWindow.createMainWindow(
      true,
      () => minimizeToTrayEnabled,
      () => tray,
      displayBalloon,
    ) as any
    expect(nextWindow).not.toBe(firstWindow)
    expect(trustedWebContents.getTrustedWebContents(nextWindow.webContents.id)).toBe(nextWindow.webContents)

    nextWindow.close()
    expect(nextWindow.isDestroyed()).toBe(false)
    expect(nextWindow.hide).toHaveBeenCalledTimes(1)
    expect(displayBalloon).toHaveBeenCalledTimes(1)
    expect(modules.state.app.quit).toHaveBeenCalledTimes(1)
    expect(modules.state.events).toEqual(['before-quit', 'close', 'closed', 'will-quit', 'close'])
    expect(trustedWebContents.getTrustedWebContents(nextWindow.webContents.id)).toBe(nextWindow.webContents)
  })

  it.each([
    { label: '托盘不存在', minimizeToTrayEnabled: true, trayExists: false },
    { label: '托盘偏好关闭', minimizeToTrayEnabled: false, trayExists: true },
  ])('$label 时未安装应用协调器的窗口保持原生关闭', ({ minimizeToTrayEnabled, trayExists }) => {
    const modules = installed!
    const displayBalloon = vi.fn()
    const window = modules.mainWindow.createMainWindow(
      true,
      () => minimizeToTrayEnabled,
      () => trayExists ? {} : null,
      displayBalloon,
    ) as any

    window.close()

    expect(window.isDestroyed()).toBe(true)
    expect(window.hide).not.toHaveBeenCalled()
    expect(displayBalloon).not.toHaveBeenCalled()
    expect(modules.state.app.quit).not.toHaveBeenCalled()
    expect(modules.state.events).toEqual(['close', 'closed'])
  })

  it('托盘菜单退出保留托盘偏好并经过正常窗口与应用退出事件', () => {
    const modules = installed!
    let minimizeToTrayEnabled = true
    let tray: any = null
    const displayBalloon = vi.fn()
    const setMinimizeToTrayEnabled = vi.fn((enabled: boolean) => {
      modules.state.actions.push(`tray-preference:${enabled}`)
      minimizeToTrayEnabled = enabled
    })
    const window = modules.mainWindow.createMainWindow(
      true,
      () => minimizeToTrayEnabled,
      () => tray,
      displayBalloon,
    ) as any

    tray = modules.systemTray.createTray(() => window)
    const quitItem = getTrayMenuQuitItem(tray.contextMenu)
    expect(quitItem).toBeDefined()

    quitItem.click()

    expect(modules.state.actions).toEqual(['app.quit'])
    expect(setMinimizeToTrayEnabled).not.toHaveBeenCalled()
    expect(minimizeToTrayEnabled).toBe(true)
    expect(modules.state.events).toEqual(['before-quit', 'close', 'closed', 'will-quit'])
    expect(window.isDestroyed()).toBe(true)
    expect(window.hide).not.toHaveBeenCalled()
    expect(displayBalloon).not.toHaveBeenCalled()
    expect(modules.systemTray.getTray()).toBe(tray)
  })

  it('托盘使用当前窗口与系统语言，一次双击只处理首次激活', () => {
    const modules = installed!
    vi.mocked(modules.state.app.getLocale).mockReturnValue('ja-JP')
    const displayBalloon = vi.fn()
    const createWindow = () => modules.mainWindow.createMainWindow(true, () => false, () => null, displayBalloon)
    const first = createWindow()
    let current = first
    const tray = modules.systemTray.createTray(() => current)
    const items = tray.contextMenu.items
    expect(items.filter((item: { id?: string }) => item.id).map((item: { label: string }) => item.label))
      .toEqual(['メインウィンドウを表示', 'トレイに最小化', '終了'])
    expect(tray.setToolTip).toHaveBeenCalledWith('myhub（我的仓库）')
    expect(modules.systemTray.createTray(() => current)).toBe(tray)
    expect(modules.state.trays).toHaveLength(1)

    first.close()
    current = createWindow()
    current.show.mockClear()
    current.focus.mockClear()
    current.minimized = true

    items.find((item: { id?: string }) => item.id === 'show-main-window').click()
    expect(current.restore).toHaveBeenCalledOnce()
    expect(current.focus).toHaveBeenCalledOnce()
    expect(first.focus).not.toHaveBeenCalled()

    items.find((item: { id?: string }) => item.id === 'hide-main-window').click()
    expect(current.isVisible()).toBe(false)

    tray.emit('click')
    tray.emit('double-click')
    expect(current.isVisible()).toBe(true)
    expect(current.show).toHaveBeenCalledTimes(2)
    expect(current.hide).toHaveBeenCalledOnce()
    tray.emit('click')
    expect(current.isVisible()).toBe(false)
  })


  it('退出意图监听由各自窗口注册和撤销，下一窗口不继承旧意图', () => {
    const modules = installed!
    const app = modules.state.app
    const appOn = vi.spyOn(app, 'on')
    const appRemoveListener = vi.spyOn(app, 'removeListener')
    let minimizeToTrayEnabled = true
    const tray = {}
    const displayBalloon = vi.fn()
    const firstWindow = modules.mainWindow.createMainWindow(
      true,
      () => minimizeToTrayEnabled,
      () => tray,
      displayBalloon,
    ) as any
    const registrations = () => appOn.mock.calls.filter(([eventName]) => eventName === 'before-quit')
    const firstRegistration = registrations()[0]
    expect(firstRegistration).toBeDefined()
    const firstListener = firstRegistration?.[1]
    expect(app.listenerCount('before-quit')).toBe(1)

    app.quit()

    expect(firstWindow.isDestroyed()).toBe(true)
    expect(appRemoveListener).toHaveBeenCalledWith('before-quit', firstListener)
    expect(app.listenerCount('before-quit')).toBe(0)

    const nextWindow = modules.mainWindow.createMainWindow(
      true,
      () => minimizeToTrayEnabled,
      () => tray,
      displayBalloon,
    ) as any
    const secondRegistrations = registrations()
    const secondListener = secondRegistrations[secondRegistrations.length - 1]?.[1]
    expect(nextWindow).not.toBe(firstWindow)
    expect(secondListener).toBeDefined()
    expect(secondListener).not.toBe(firstListener)
    expect(app.listenerCount('before-quit')).toBe(1)

    nextWindow.close()
    expect(nextWindow.isDestroyed()).toBe(false)
    expect(nextWindow.hide).toHaveBeenCalledTimes(1)
    expect(displayBalloon).toHaveBeenCalledTimes(1)
    expect(appRemoveListener).toHaveBeenCalledTimes(1)
    expect(app.listenerCount('before-quit')).toBe(1)

    minimizeToTrayEnabled = false
    nextWindow.close()
    expect(nextWindow.isDestroyed()).toBe(true)
    expect(appRemoveListener).toHaveBeenCalledWith('before-quit', secondListener)
    expect(app.listenerCount('before-quit')).toBe(0)
  })

  it('已取消的退出后普通关闭仍隐藏窗口并保留身份', () => {
    const modules = installed!
    const app = modules.state.app
    const quitBarrier = vi.fn((event: { preventDefault: () => void }) => event.preventDefault())
    app.on('before-quit', quitBarrier)

    try {
      const displayBalloon = vi.fn()
      const window = modules.mainWindow.createMainWindow(true, () => true, () => ({}), displayBalloon) as any
      const contents = window.webContents

      expect(app.listeners('before-quit')[0]).toBe(quitBarrier)
      app.quit()

      expect(quitBarrier).toHaveBeenCalledTimes(1)
      expect(modules.state.actions).toEqual(['app.quit'])
      expect(modules.state.events).toEqual(['before-quit', 'quit-cancelled'])
      expect(window.isDestroyed()).toBe(false)
      expect(window.hide).not.toHaveBeenCalled()
      expect(trustedWebContents.getTrustedWebContents(contents.id)).toBe(contents)

      window.close()

      expect(modules.state.app.quit).toHaveBeenCalledTimes(1)
      expect(modules.state.events).toEqual(['before-quit', 'quit-cancelled', 'close'])
      expect(window.isDestroyed()).toBe(false)
      expect(window.hide).toHaveBeenCalledTimes(1)
      expect(displayBalloon).toHaveBeenCalledTimes(1)
      expect(trustedWebContents.getTrustedWebContents(contents.id)).toBe(contents)
    } finally {
      app.removeListener('before-quit', quitBarrier)
    }

    expect(app.listeners('before-quit')).not.toContain(quitBarrier)
  })

  it('移除取消屏障后再次退出正常销毁窗口并撤销窗口身份与监听', () => {
    const modules = installed!
    const app = modules.state.app
    const appOn = vi.spyOn(app, 'on')
    const appRemoveListener = vi.spyOn(app, 'removeListener')
    const quitBarrier = vi.fn((event: { preventDefault: () => void }) => event.preventDefault())
    app.on('before-quit', quitBarrier)

    try {
      const displayBalloon = vi.fn()
      const window = modules.mainWindow.createMainWindow(true, () => true, () => ({}), displayBalloon) as any
      const contents = window.webContents
      const registrations = appOn.mock.calls.filter(([eventName]) => eventName === 'before-quit')
      const windowQuitListener = registrations[registrations.length - 1]?.[1]

      expect(registrations).toHaveLength(2)
      expect(windowQuitListener).toBeTypeOf('function')
      expect(app.listeners('before-quit')).toEqual([quitBarrier, windowQuitListener])

      app.quit()

      expect(quitBarrier).toHaveBeenCalledTimes(1)
      expect(modules.state.actions).toEqual(['app.quit'])
      expect(modules.state.events).toEqual(['before-quit', 'quit-cancelled'])
      expect(window.isDestroyed()).toBe(false)
      expect(window.hide).not.toHaveBeenCalled()
      expect(trustedWebContents.getTrustedWebContents(contents.id)).toBe(contents)
      expect(app.listenerCount('before-quit')).toBe(2)

      app.removeListener('before-quit', quitBarrier)
      expect(appRemoveListener).toHaveBeenCalledWith('before-quit', quitBarrier)
      expect(app.listenerCount('before-quit')).toBe(1)
      expect(app.listeners('before-quit')).toEqual([windowQuitListener])
      appRemoveListener.mockClear()

      app.quit()

      expect(modules.state.app.quit).toHaveBeenCalledTimes(2)
      expect(modules.state.actions).toEqual(['app.quit', 'app.quit'])
      expect(modules.state.events).toEqual([
        'before-quit',
        'quit-cancelled',
        'before-quit',
        'close',
        'closed',
        'will-quit',
      ])
      expect(window.isDestroyed()).toBe(true)
      expect(window.hide).not.toHaveBeenCalled()
      expect(displayBalloon).not.toHaveBeenCalled()
      expect(trustedWebContents.getTrustedWebContents(contents.id)).toBeNull()
      expect(appRemoveListener).toHaveBeenCalledTimes(1)
      expect(appRemoveListener).toHaveBeenCalledWith('before-quit', windowQuitListener)
      expect(app.listenerCount('before-quit')).toBe(0)
    } finally {
      app.removeListener('before-quit', quitBarrier)
    }

    expect(app.listeners('before-quit')).not.toContain(quitBarrier)
  })
  it('真实主窗口关闭等待准备、取消可重试，最终只销毁一次', async () => {
    const modules = installed!
    const { createApplicationExitCoordinator } = require('../../electron/services/application-exit')
    let window: any = null
    const stopServices = vi.fn(async () => ({ ok: true }))
    const coordinator = createApplicationExitCoordinator({
      getWindow: () => window,
      stopServices,
      quit: () => modules.state.app.quit(),
      notifyFailure: vi.fn(),
    })
    modules.state.app.on('before-quit', coordinator.beforeQuit)
    modules.mainWindow.setApplicationExitCoordinator(coordinator)
    window = modules.mainWindow.createMainWindow(true, () => false, () => null, vi.fn())
    const request = () => {
      const calls = window.webContents.send.mock.calls.filter((call: any[]) => call[1].phase === 'prepare')
      return calls[calls.length - 1][1]
    }
    const respond = (ok: boolean, code?: string) => coordinator.respond({ sender: window.webContents }, { ...request(), ok, code })

    window.close()
    expect(window.isDestroyed()).toBe(false)
    expect(stopServices).not.toHaveBeenCalled()
    window.close()
    expect(window.webContents.send).toHaveBeenCalledOnce()
    respond(false, 'EXIT_CANCELLED')
    expect(window.isDestroyed()).toBe(false)
    window.close()
    respond(true)
    await Promise.resolve()
    expect(window.isDestroyed()).toBe(true)
    expect(stopServices).not.toHaveBeenCalled()
    expect(modules.state.events.filter(event => event === 'closed')).toHaveLength(1)
    expect(modules.state.events.filter(event => event === 'will-quit')).toHaveLength(0)
    modules.state.app.removeListener('before-quit', coordinator.beforeQuit)
  })

})
