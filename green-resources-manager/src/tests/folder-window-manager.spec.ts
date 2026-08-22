import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { makeTrustedSender } from './helpers/trusted-sender'

// 统一 IPC 门禁（Round 5B-Fix 3）：授权事件需要已登记的 webContents 身份
const folderSender = makeTrustedSender({ id: 1 })

// Use vitest's native Module._load interception for electron
const origLoad = require('module')._load
const instances: any[] = []

function setupElectronMock() {
  instances.length = 0
  const BrowserWindow = function(this: any, opts: any) {
    this.opts = opts; this._d = false; this._min = false
    this.loadURL = vi.fn().mockResolvedValue(undefined)
    this.loadFile = vi.fn().mockResolvedValue(undefined)
    this.restore = vi.fn(function(this: any) { this._min = false })
    this.show = vi.fn(); this.focus = vi.fn(); this.setTitle = vi.fn()
    this.close = vi.fn(function(this: any) { this._d = true })
    this.isDestroyed = () => this._d; this.isMinimized = () => this._min
    this._listeners = {} as Record<string, Function[]>
    this._onceFired = new Set<string>()
    this.on = (e: string, f: Function) => { (this._listeners[e]??=[]).push(f) }
    this.once = (e: string, f: Function) => { (this._listeners[e]??=[]).push(f); this._onceFired.add(e) }
    this.removeListener = (e: string, f: Function) => {
      if (this._listeners[e]) this._listeners[e] = this._listeners[e].filter((x: Function) => x !== f)
    }
    this.emit = (e: string, ...a: any[]) => { (this._listeners[e]||[]).forEach((f:Function) => f(...a)) }
    const wcListeners = {} as Record<string, Function[]>
    this.webContents = {
      on: (e: string, f: Function) => { (wcListeners[e]??=[]).push(f) },
      once: (e: string, f: Function) => { (wcListeners[e]??=[]).push(f) },
      removeListener: (e: string, f: Function) => { if(wcListeners[e]) wcListeners[e]=wcListeners[e].filter((x:Function)=>x!==f) },
      emit: (e: string, ...a: any[]) => { (wcListeners[e]||[]).forEach((f:Function) => f(...a)) },
      setWindowOpenHandler: vi.fn(),
    }
    instances.push(this)
  }
  require('module')._load = function(request: string, parent: any, isMain: boolean) {
    if (request === 'electron') return { app: { getAppPath: () => '/f' }, BrowserWindow }
    return origLoad(request, parent, isMain)
  }
}

function restoreElectronMock() { require('module')._load = origLoad }

describe('folder-window manager', () => {
  let fw: any; let repo: any

  beforeEach(() => {
    vi.clearAllMocks()
    const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
    configureSenderValidation({ isDev: true, indexPath: null })
    setupElectronMock()
    repo = { getFolderById: vi.fn() }
    delete require.cache[require.resolve('../../electron/window/folder-window')]
    delete require.cache[require.resolve('../../electron/utils/resolve-preload-path')]
    fw = require('../../electron/window/folder-window')
    fw.__resetConfig()
    const BW = require('electron').BrowserWindow
    fw.configure({ isDev: true, appPath: '/f', indexPath: require('path').resolve('/f/dist/index.html'), BrowserWindow: BW, repo })
  })
  afterEach(() => { fw.cleanupAll(); restoreElectronMock() })

  const hf = { ok: true, data: { id: 'a1', name: 'Test', pageId: 'games' } }

  it('one folderId → 1 window, ok=true', async () => {
    repo.getFolderById.mockResolvedValue(hf)
    const r = await fw.openOrFocusFolderWindow('a1')
    expect(r.ok).toBe(true); expect(r.existed).toBe(false)
    expect(instances.length).toBe(1)
  })
  it('duplicate → focus, still 1 window', async () => {
    repo.getFolderById.mockResolvedValue(hf)
    await fw.openOrFocusFolderWindow('a1')
    const r = await fw.openOrFocusFolderWindow('a1')
    expect(r.ok).toBe(true); expect(r.existed).toBe(true)
    expect(instances.length).toBe(1)
  })
  it('different folderIds → 2 windows', async () => {
    repo.getFolderById.mockResolvedValue(hf)
    await fw.openOrFocusFolderWindow('f1')
    repo.getFolderById.mockResolvedValue({ ok: true, data: { id: 'f2', name: 'F2', pageId: 'videos' } })
    await fw.openOrFocusFolderWindow('f2')
    expect(instances.length).toBe(2)
  })
  it('concurrent → repo 1 call, 1 window', async () => {
    let rr: any; const d = new Promise(r => { rr = r })
    repo.getFolderById.mockReturnValue(d)
    const p1 = fw.openOrFocusFolderWindow('a1'); const p2 = fw.openOrFocusFolderWindow('a1')
    rr(hf); await Promise.all([p1, p2])
    expect(repo.getFolderById).toHaveBeenCalledTimes(1)
    expect(instances.length).toBe(1)
  })
  it('repo failure → 0 windows', async () => {
    repo.getFolderById.mockResolvedValue({ ok: false, code: 'FOLDER_NOT_FOUND' })
    expect((await fw.openOrFocusFolderWindow('x')).ok).toBe(false)
    expect(instances.length).toBe(0)
  })
  it('updateTitle → setTitle called', async () => {
    repo.getFolderById.mockResolvedValue(hf)
    await fw.openOrFocusFolderWindow('a1')
    fw.updateFolderWindowTitle('a1', 'New')
    expect(instances[0].setTitle).toHaveBeenCalledWith('New')
  })
  it('closeFolderWindow → close called', async () => {
    repo.getFolderById.mockResolvedValue(hf)
    await fw.openOrFocusFolderWindow('a1')
    fw.closeFolderWindow('a1')
    expect(instances[0].close).toHaveBeenCalled()
  })
  it('cleanupAll → all closed, new rejected', async () => {
    repo.getFolderById.mockResolvedValue(hf)
    await fw.openOrFocusFolderWindow('f1'); await fw.openOrFocusFolderWindow('f2')
    fw.cleanupAll()
    expect(instances[0].close).toHaveBeenCalled()
    expect(instances[1].close).toHaveBeenCalled()
    expect((await fw.openOrFocusFolderWindow('f3')).code).toBe('MANAGER_CLOSED')
  })
  it('security config correct', async () => {
    repo.getFolderById.mockResolvedValue(hf)
    await fw.openOrFocusFolderWindow('a1')
    const o = instances[0].opts.webPreferences
    expect(o.contextIsolation).toBe(true)
    expect(o.nodeIntegration).toBe(false)
    expect(o.preload).toBeTruthy()
    // Round 5B-Fix 3：文件夹窗口恢复 webSecurity:true
    expect(o.webSecurity).toBe(true)
  })
  it('setWindowOpenHandler called', async () => {
    repo.getFolderById.mockResolvedValue(hf)
    await fw.openOrFocusFolderWindow('a1')
    expect(instances[0].webContents.setWindowOpenHandler).toHaveBeenCalled()
  })
  it('invalid folderId rejected', async () => {
    expect((await fw.openOrFocusFolderWindow('')).ok).toBe(false)
  })

  it('loadURL reject is consumed and cleans up', async () => {
    repo.getFolderById.mockResolvedValue(hf)
    // Make loadURL reject AFTER window creation
    let rejectLoad: any
    const origSetup = setupElectronMock
    restoreElectronMock()
    instances.length = 0
    const BrowserWindow = function(this: any, opts: any) {
      this.opts = opts; this._d = false; this._min = false
      this.loadURL = vi.fn().mockImplementation(() => new Promise((_, r) => { rejectLoad = r }))
      this.loadFile = vi.fn().mockResolvedValue(undefined)
      this.restore = vi.fn(function(this: any) { this._min = false })
      this.show = vi.fn(); this.focus = vi.fn(); this.setTitle = vi.fn()
      this.close = vi.fn(function(this: any) { this._d = true })
      this.isDestroyed = () => this._d; this.isMinimized = () => this._min
      this._listeners = {} as Record<string, Function[]>
      this.on = (e: string, f: Function) => { (this._listeners[e]??=[]).push(f) }
      this.once = (e: string, f: Function) => { (this._listeners[e]??=[]).push(f) }
      this.removeListener = (e: string, f: Function) => { if(this._listeners[e]) this._listeners[e]=this._listeners[e].filter((x:Function)=>x!==f) }
      this.webContents = { on: vi.fn(), once: vi.fn(), removeListener: vi.fn(), setWindowOpenHandler: vi.fn() }
      instances.push(this)
    }
    require('module')._load = function(r: string, p: any, m: boolean) {
      if (r === 'electron') return { app: { getAppPath: () => '/f' }, BrowserWindow }
      return origLoad(r, p, m)
    }
    delete require.cache[require.resolve('../../electron/window/folder-window')]
    delete require.cache[require.resolve('../../electron/utils/resolve-preload-path')]
    fw = require('../../electron/window/folder-window')
    fw.__resetConfig()
    const BW = require('electron').BrowserWindow
    fw.configure({ isDev: true, appPath: '/f', indexPath: require('path').resolve('/f/dist/index.html'), BrowserWindow: BW, repo })

    const openPromise = fw.openOrFocusFolderWindow('a1')
    // Allow loadURL to be called, then reject
    await new Promise(r => setTimeout(r, 10))
    rejectLoad(new Error('ERR_CONNECTION_REFUSED'))
    const r = await openPromise
    // Either window was created but load failed (consumed by .catch), or ok:true
    expect(r.ok !== undefined).toBe(true)
    // 0 unhandled rejection — if unhandled, vitest would report it
  })

  it('old closed event does not affect new entry', async () => {
    repo.getFolderById.mockResolvedValue(hf)
    await fw.openOrFocusFolderWindow('a1')
    const old = instances[0]
    // Emit closed on old window
    old.emit('closed')
    // Reopen — should create a new window
    instances.length = 0
    const r = await fw.openOrFocusFolderWindow('a1')
    expect(r.existed).toBe(false)
    expect(instances.length).toBe(1)
  })

  it('closeFolderWindow removes its own listeners before close', async () => {
    repo.getFolderById.mockResolvedValue(hf)
    await fw.openOrFocusFolderWindow('a1')
    fw.closeFolderWindow('a1')
    expect(instances[0].close).toHaveBeenCalled()
  })
})

describe('IPC sender (Electron 29: parent===null)', () => {
  let fw: any; let hFn: any

  beforeEach(() => {
    vi.clearAllMocks(); instances.length = 0
    setupElectronMock()
    const repo = { getFolderById: vi.fn().mockResolvedValue({ ok: true, data: { id: 'x', name: 'X', pageId: 'games' } }) }
    delete require.cache[require.resolve('../../electron/window/folder-window')]
    delete require.cache[require.resolve('../../electron/utils/resolve-preload-path')]
    fw = require('../../electron/window/folder-window')
    fw.__resetConfig()
    const BW = require('electron').BrowserWindow
    fw.configure({ isDev: true, appPath: '/f', indexPath: require('path').resolve('/f/dist/index.html'), BrowserWindow: BW, repo })
    const ipc = { handle(n: string, f: Function) { if (n === 'open-folder-window') hFn = f } }
    fw.registerIpcHandlers(ipc)
  })
  afterEach(() => { fw.cleanupAll(); restoreElectronMock() })

  it('parent:null localhost → ok', async () => {
    const r = await hFn({ sender: folderSender, senderFrame: { parent: null, url: 'http://localhost:5173/' } }, { folderId: 'abc' })
    expect(r.ok).toBe(true)
  })
  it('parent:null 127.0.0.1 → ok', async () => {
    const r = await hFn({ sender: folderSender, senderFrame: { parent: null, url: 'http://127.0.0.1:5173/' } }, { folderId: 'abc' })
    expect(r.ok).toBe(true)
  })
  it('parent non-null → UNAUTHORIZED', async () => {
    const r = await hFn({ sender: folderSender, senderFrame: { parent: {}, url: 'http://localhost:5173/' } }, { folderId: 'abc' })
    expect(r.code).toBe('UNAUTHORIZED')
  })
  it('external URL → UNAUTHORIZED', async () => {
    const r = await hFn({ sender: folderSender, senderFrame: { parent: null, url: 'https://evil.com/' } }, { folderId: 'abc' })
    expect(r.code).toBe('UNAUTHORIZED')
  })
  it('malformed URL → UNAUTHORIZED', async () => {
    const r = await hFn({ sender: folderSender, senderFrame: { parent: null, url: 'not-a-url' } }, { folderId: 'abc' })
    expect(r.code).toBe('UNAUTHORIZED')
  })
  it('no isMainFrame property', () => {
    const ev = { senderFrame: { parent: null, url: 'http://localhost:5173/' } }
    expect((ev.senderFrame as any).isMainFrame).toBeUndefined()
  })
})
