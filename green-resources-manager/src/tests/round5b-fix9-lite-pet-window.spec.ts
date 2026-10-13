// @vitest-environment node
/**
 * Round 5B-Fix 9 Lite — 桌宠窗口主进程行为（仅显示）。
 *
 * 覆盖：
 *  - 显示 / 隐藏 / 关闭 IPC 正常（show-pet-window / hide-pet-window / toggle / is-visible）；
 *  - 多次打开保持单实例；
 *  - 开发 / 生产 pet.html 精确导航授权；
 *  - 外部 URL、伪造 file 页面、iframe、伪 sender 一律拒绝。
 * 全部使用内存 mock；不访问真实 SaveData。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const tw = require('../../electron/utils/trusted-webcontents')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
const { isAuthorizedSender } = require('../../electron/utils/ipc-gate')

const origLoad = require('module')._load
let instances: any[]
let showCalls: number
let hideCalls: number

function installElectronMock() {
  let nextId = 88000
  const mockBW = function (this: any, opts: any) {
    this.opts = opts
    this._destroyed = false
    this._visible = false
    this.id = ++nextId
    const listeners: Record<string, Function[]> = {}
    const onceListeners: Record<string, Function[]> = {}
    this.isDestroyed = () => this._destroyed
    this.isVisible = () => this._visible
    this.show = () => { this._visible = true; showCalls++ }
    this.hide = () => { this._visible = false; hideCalls++ }
    this.setPosition = () => {}
    this.setSize = () => {}
    this.getPosition = () => [100, 100]
    this.getSize = () => [opts.width, opts.height]
    this.loadURL = () => Promise.resolve()
    this.loadFile = () => Promise.resolve()
    this.on = (e: string, f: Function) => { (listeners[e] ??= []).push(f) }
    this.once = (e: string, f: Function) => { (onceListeners[e] ??= []).push(f) }
    this.webContents = {
      id: this.id,
      isDestroyed: () => this._destroyed,
      on: (e: string, f: Function) => { (listeners[e] ??= []).push(f) },
      setWindowOpenHandler: () => {},
      getURL: () => '',
    }
    this.emitEvent = (e: string) => {
      ;[...(listeners[e] || [])].forEach((f: Function) => f())
      ;[...(onceListeners[e] || [])].forEach((f: Function) => f())
      onceListeners[e] = []
    }
    instances.push(this)
  }
  require('module')._load = function (request: string, parent: any, isMain: boolean) {
    if (request === 'electron') {
      return {
        app: { getAppPath: () => process.cwd() },
        BrowserWindow: mockBW,
        screen: {
          getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
          getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }],
        },
      }
    }
    return origLoad(request, parent, isMain)
  }
}

beforeEach(() => {
  instances = []
  showCalls = 0
  hideCalls = 0
  tw.clearTrustedWebContents()
  configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
  installElectronMock()
  delete require.cache[require.resolve('../../electron/window/pet-window')]
})
afterEach(() => {
  require('module')._load = origLoad
  tw.clearTrustedWebContents()
})

function loadPet() {
  return require('../../electron/window/pet-window')
}

function registerIpc() {
  const handlers = new Map<string, any>()
  loadPet().registerIpcHandlers({ handle: (ch: string, fn: any) => handlers.set(ch, fn) }, true, {})
  return handlers
}

function petSender() {
  const wc = { id: 66001, isDestroyed: () => false }
  tw.registerTrustedWebContents(wc, 'pet', { type: 'pet', path: null })
  return { sender: wc, senderFrame: { parent: null, url: 'http://localhost:5173/pet.html' } }
}

describe('Round 5B-Fix 9 Lite — 显示 / 隐藏 / 关闭 IPC', () => {
  it('show-pet-window 创建并显示；hide-pet-window 隐藏；is-visible 反映状态', async () => {
    const handlers = registerIpc()
    const ev = petSender()
    const s = await handlers.get('show-pet-window')(ev)
    expect(s.success).toBe(true)
    expect(instances).toHaveLength(1)
    // 真实 Electron 在 ready-to-show 后 show 窗口
    instances[0].emitEvent('ready-to-show')
    expect(instances[0]._visible).toBe(true)

    const v1 = await handlers.get('is-pet-window-visible')(ev)
    expect(v1.visible).toBe(true)

    const h = await handlers.get('hide-pet-window')(ev)
    expect(h.success).toBe(true)
    expect(instances[0]._visible).toBe(false)

    const v2 = await handlers.get('is-pet-window-visible')(ev)
    expect(v2.visible).toBe(false)
  })

  it('toggle-pet-window 在显示 / 隐藏间切换', async () => {
    const handlers = registerIpc()
    const ev = petSender()
    await handlers.get('show-pet-window')(ev)
    instances[0].emitEvent('ready-to-show')
    expect(instances[0]._visible).toBe(true)
    await handlers.get('toggle-pet-window')(ev)
    expect(instances[0]._visible).toBe(false)
    await handlers.get('toggle-pet-window')(ev)
    expect(instances[0]._visible).toBe(true)
  })

  it('多次 show 保持单实例（不创建重复窗口）', async () => {
    const handlers = registerIpc()
    const ev = petSender()
    for (let i = 0; i < 5; i++) {
      const r = await handlers.get('show-pet-window')(ev)
      expect(r.success).toBe(true)
    }
    expect(instances).toHaveLength(1)
  })

  it('关闭（closed）后再次 show 创建新窗口；旧窗口清理不误清新实例', async () => {
    const handlers = registerIpc()
    const ev = petSender()
    await handlers.get('show-pet-window')(ev)
    const first = instances[0]
    first.emitEvent('closed')
    expect(tw.getTrustedWebContentsIds()).not.toContain(first.webContents.id)
    await handlers.get('show-pet-window')(ev)
    expect(instances).toHaveLength(2)
    instances[1].emitEvent('ready-to-show')
    expect(instances[1]._visible).toBe(true)
  })
})

describe('Round 5B-Fix 9 Lite — 开发 / 生产 pet.html 精确导航授权', () => {
  it('dev：pet 角色 + /pet.html 允许；+ / 拒绝', () => {
    configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
    const wc = { id: 66010, isDestroyed: () => false }
    tw.registerTrustedWebContents(wc, 'pet', { type: 'pet', path: null })
    expect(isAuthorizedSender({ sender: wc, senderFrame: { parent: null, url: 'http://localhost:5173/pet.html' } })).toBe(true)
    expect(isAuthorizedSender({ sender: wc, senderFrame: { parent: null, url: 'http://localhost:5173/' } })).toBe(false)
  })
  it('prod：pet 角色 + 精确 pet.html 允许；其他 file 页面拒绝', () => {
    configureSenderValidation({ isDev: false, indexPath: 'C:\\app\\dist\\index.html', pagesRoot: 'C:\\app\\dist' })
    const wc = { id: 66011, isDestroyed: () => false }
    tw.registerTrustedWebContents(wc, 'pet', { type: 'pet', path: 'C:\\app\\dist\\pet.html' })
    expect(isAuthorizedSender({ sender: wc, senderFrame: { parent: null, url: 'file:///C:/app/dist/pet.html' } })).toBe(true)
    expect(isAuthorizedSender({ sender: wc, senderFrame: { parent: null, url: 'file:///C:/app/dist/index.html' } })).toBe(false)
    expect(isAuthorizedSender({ sender: wc, senderFrame: { parent: null, url: 'file:///C:/evil/pet.html' } })).toBe(false)
  })
  it('isAllowedPetNavigation 纯函数：dev http 精确 pathname；prod file 精确路径', () => {
    const { isAllowedPetNavigation } = loadPet()
    expect(isAllowedPetNavigation('http://localhost:5173/pet.html', true, null)).toBe(true)
    expect(isAllowedPetNavigation('http://localhost:5173/', true, null)).toBe(false)
    expect(isAllowedPetNavigation('http://localhost:5173/other.html', true, null)).toBe(false)
    expect(isAllowedPetNavigation('file:///C:/app/dist/pet.html', false, 'C:\\app\\dist\\pet.html')).toBe(true)
    expect(isAllowedPetNavigation('file:///C:/app/dist/index.html', false, 'C:\\app\\dist\\pet.html')).toBe(false)
    expect(isAllowedPetNavigation('file:///C:/evil/pet.html', false, 'C:\\app\\dist\\pet.html')).toBe(false)
  })
})

describe('Round 5B-Fix 9 Lite — 外部 URL / 伪造 file / iframe / 伪 sender 拒绝', () => {
  it('pet 角色 + 外部 http / https / data → 拒绝', () => {
    configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
    const wc = { id: 66020, isDestroyed: () => false }
    tw.registerTrustedWebContents(wc, 'pet', { type: 'pet', path: null })
    expect(isAuthorizedSender({ sender: wc, senderFrame: { parent: null, url: 'http://evil.com/pet.html' } })).toBe(false)
    expect(isAuthorizedSender({ sender: wc, senderFrame: { parent: null, url: 'https://example.com/pet.html' } })).toBe(false)
    expect(isAuthorizedSender({ sender: wc, senderFrame: { parent: null, url: 'data:text/html,x' } })).toBe(false)
  })
  it('iframe（parent 非 null）→ 拒绝；同 id 伪 sender → 拒绝；注销后 → 拒绝', () => {
    configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
    const wc = { id: 66021, isDestroyed: () => false }
    tw.registerTrustedWebContents(wc, 'pet', { type: 'pet', path: null })
    expect(isAuthorizedSender({ sender: wc, senderFrame: { parent: {}, url: 'http://localhost:5173/pet.html' } })).toBe(false)
    const impostor = { id: 66021, isDestroyed: () => false }
    expect(isAuthorizedSender({ sender: impostor, senderFrame: { parent: null, url: 'http://localhost:5173/pet.html' } })).toBe(false)
    tw.unregisterTrustedWebContents(wc)
    expect(isAuthorizedSender({ sender: wc, senderFrame: { parent: null, url: 'http://localhost:5173/pet.html' } })).toBe(false)
  })
})

// Explicit Windows runtime for the existing drive-letter authorization fixtures.
// Linux native page behavior is covered separately in linux-local-pages.spec.ts.
const pagePlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!
beforeEach(() => Object.defineProperty(process, 'platform', { ...pagePlatformDescriptor, value: 'win32' }))
afterEach(() => Object.defineProperty(process, 'platform', pagePlatformDescriptor))
