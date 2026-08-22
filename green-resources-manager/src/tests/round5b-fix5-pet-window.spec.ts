// @vitest-environment node
/**
 * Round 5B-Fix 5 — 宠物窗口失败路径 / 生命周期 cleanup 定向测试。
 *
 * mock electron（BrowserWindow / app / screen）调用真实 createPetWindow，覆盖：
 *  - dev loadURL rejection → cleanup（注销 + 清引用 + 销毁失败窗口）；
 *  - prod loadFile rejection → cleanup；
 *  - 生产找不到 pet.html → 不创建不登记窗口，直接抛错；
 *  - closed + destroyed 重复触发 → cleanup 仅执行一次；
 *  - 失败后重新创建新窗口；
 *  - 旧窗口晚到回调 / 旧 cleanup 不得清理新窗口。
 * 全部使用内存 mock / 临时状态，不访问真实 SaveData / database.db。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

interface PetWindowControls {
  loadURL: (url: string, win: any) => Promise<unknown>
  loadFile: (path: string, win: any) => Promise<unknown>
  hidePetHtml: boolean
}

const origLoad = require('module')._load
let controls: PetWindowControls = { loadURL: async () => {}, loadFile: async () => {}, hidePetHtml: false }
let mockBW: any
let instances: any[]

function installElectronMock(): void {
  require('module')._load = function (request: string, parent: any, isMain: boolean) {
    if (request === 'electron') {
      let nextId = 88000
      mockBW = function (this: any, opts: any) {
        this.opts = opts
        this._destroyed = false
        this._shown = false
        this._visible = false
        this.id = ++nextId
        const listeners: Record<string, Function[]> = {}
        const onceListeners: Record<string, Function[]> = {}
        this._listeners = listeners
        this._onceListeners = onceListeners
        this.webContents = {
          id: this.id,
          isDestroyed: () => this._destroyed,
          on: (e: string, f: Function) => { (listeners[e] ??= []).push(f) },
          setWindowOpenHandler: () => {},
          getURL: () => '',
        }
        this.isDestroyed = () => this._destroyed
        this.destroy = () => {
          if (this._destroyed) return
          this._destroyed = true
          this._emit('destroyed')
        }
        this.close = () => this._emit('closed')
        this.show = () => { this._shown = true; this._visible = true }
        this.hide = () => { this._visible = false }
        this.isVisible = () => this._visible
        this.setPosition = () => {}
        this.setSize = () => {}
        this.loadURL = (url: string) => controls.loadURL(url, this)
        this.loadFile = (p: string) => controls.loadFile(p, this)
        this.on = (e: string, f: Function) => { (listeners[e] ??= []).push(f) }
        this.once = (e: string, f: Function) => { (onceListeners[e] ??= []).push(f) }
        this._emit = (e: string) => {
          ;[...(listeners[e] || [])].forEach((f: Function) => f())
          ;[...(onceListeners[e] || [])].forEach((f: Function) => f())
          onceListeners[e] = []
        }
        this.emitEvent = (e: string) => this._emit(e)
        instances.push(this)
      }
      return {
        app: { getAppPath: () => process.cwd() },
        BrowserWindow: mockBW,
        screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }) },
      }
    }
    if (request === 'fs') {
      const realFs = origLoad(request, parent, isMain)
      if (!controls.hidePetHtml) return realFs
      // 模拟生产找不到 pet.html：existsSync 对 pet.html 一律 false
      return {
        ...realFs,
        existsSync: (p: string) => !String(p).toLowerCase().endsWith('pet.html'),
      }
    }
    return origLoad(request, parent, isMain)
  }
}

function loadPetWindowModule(): any {
  delete require.cache[require.resolve('../../electron/window/pet-window')]
  delete require.cache[require.resolve('../../electron/utils/validate-sender-frame')]
  delete require.cache[require.resolve('../../electron/utils/file-utils')]
  return require('../../electron/window/pet-window')
}

let tw: any

beforeEach(() => {
  tw = require('../../electron/utils/trusted-webcontents')
  tw.clearTrustedWebContents()
  controls = { loadURL: async () => {}, loadFile: async () => {}, hidePetHtml: false }
  instances = []
  installElectronMock()
})
afterEach(() => {
  require('module')._load = origLoad
  tw.clearTrustedWebContents()
  instances = []
})

describe('Round 5B-Fix 5 — 宠物窗口失败路径', () => {
  it('dev loadURL rejection → cleanup（注销 + 清引用 + 销毁失败窗口）', async () => {
    controls.loadURL = async () => { throw new Error('dev server refused') }
    const { createPetWindow } = loadPetWindowModule()
    await expect(createPetWindow(true)).rejects.toThrow(/无法加载桌宠页面/)
    expect(tw.getTrustedWebContentsIds()).toEqual([])
    // petWindow 已清除，不遗留引用
    const { getPetWindow } = loadPetWindowModule()
    expect(getPetWindow()).toBeNull()
    // 失败窗口已销毁
    expect(instances.length).toBe(1)
    expect(instances[0]._destroyed).toBe(true)
  })

  it('prod loadFile rejection → cleanup', async () => {
    controls.loadFile = async () => { throw new Error('loadFile ENOENT') }
    const { createPetWindow } = loadPetWindowModule()
    await expect(createPetWindow(false)).rejects.toThrow(/无法加载桌宠页面/)
    expect(tw.getTrustedWebContentsIds()).toEqual([])
    expect(instances[0]._destroyed).toBe(true)
  })

  it('生产找不到 pet.html → 不创建不登记窗口，直接抛错', async () => {
    controls.hidePetHtml = true
    const { createPetWindow } = loadPetWindowModule()
    await expect(createPetWindow(false)).rejects.toThrow(/找不到 pet\.html/)
    // 未创建窗口、未登记任何可信身份
    expect(instances.length).toBe(0)
    expect(tw.getTrustedWebContentsIds()).toEqual([])
  })

  it('closed + destroyed 重复触发 → cleanup 仅执行一次', async () => {
    const { createPetWindow } = loadPetWindowModule()
    const win = await createPetWindow(true)
    const wcId = win.webContents.id
    expect(tw.getTrustedRole(win.webContents)).toBe('pet')
    win.emitEvent('closed')
    win.emitEvent('destroyed')
    win.emitEvent('closed')
    // 已注销、petWindow 已清空、销毁只发生一次（destroyed 标志不再变化）
    expect(tw.getTrustedRole(win.webContents)).toBeNull()
    const { getPetWindow } = loadPetWindowModule()
    expect(getPetWindow()).toBeNull()
    expect(win._destroyed).toBe(true)
  })

  it('失败后重新创建新窗口 → 新窗口正常登记、旧身份不残留', async () => {
    const { createPetWindow, getPetWindow } = loadPetWindowModule()
    controls.loadURL = async () => { throw new Error('first attempt failed') }
    await expect(createPetWindow(true)).rejects.toThrow()
    expect(tw.getTrustedWebContentsIds()).toEqual([])

    controls.loadURL = async () => {}
    const win2 = await createPetWindow(true)
    expect(getPetWindow()).toBe(win2)
    expect(tw.getTrustedRole(win2.webContents)).toBe('pet')
    // 旧失败窗口已销毁，不影响新窗口
    expect(instances[0]._destroyed).toBe(true)
    expect(instances[1]._destroyed).toBe(false)
  })

  it('旧窗口晚到回调 / 旧 cleanup 不得清理新窗口', async () => {
    const { createPetWindow, getPetWindow } = loadPetWindowModule()
    const winA = await createPetWindow(true)
    const aId = winA.webContents.id
    // 模拟 A 已"死亡"，触发创建新窗口 B（A 的 cleanup 从未执行）
    winA._destroyed = true
    const winB = await createPetWindow(true)
    expect(getPetWindow()).toBe(winB)
    expect(tw.getTrustedRole(winB.webContents)).toBe('pet')
    // A 仍处于登记状态（其 cleanup 未触发），但 A 已不指向全局
    expect(tw.getTrustedRole(winA.webContents)).toBe('pet')

    // A 的晚到 ready-to-show 回调：不得操作新窗口 B
    winA._onceListeners['ready-to-show'].forEach((f: Function) => f())
    expect(winB._shown).toBe(false)

    // A 的 closed 晚到：cleanup(A) 不得清除全局 petWindow（现为 B）
    winA.emitEvent('closed')
    expect(getPetWindow()).toBe(winB)
    expect(tw.getTrustedRole(winB.webContents)).toBe('pet')
    expect(tw.getTrustedRole(winA.webContents)).toBeNull()
    // A 的 destroyed 再次触发：仍只清理 A 自己
    winA.emitEvent('destroyed')
    expect(getPetWindow()).toBe(winB)
    void aId
  })
})
