// @vitest-environment node
/**
 * Round 5B-Fix 10 Lite — 主进程桌宠窗口尺寸 / 拖动边界钳制。
 *
 * 覆盖：
 *  - 活动关闭（仅显示）时 BrowserWindow 不再是 1200x700，而是紧贴角色的小窗口；
 *  - 窗口尺寸与角色区域差值处于合理范围；
 *  - clampPetWindowPosition：左/右/上/下（任务栏）/负坐标副屏/多显示器；
 *  - sanitizePetPosition：拒绝 NaN/Infinity/字符串/对象/超大值；
 *  - move-pet-window / resize-pet-window 主进程钳制（不信任 renderer）；
 *  - 重复拖动不漂移；窗口尺寸变化后回钳。
 * 全部使用内存 mock；不访问真实 SaveData。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const petLayout = require('../../shared/pet-layout.json')
const tw = require('../../electron/utils/trusted-webcontents')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')

const origLoad = require('module')._load
let createdOpts: any
let instances: any[]

// 假显示器：主屏（任务栏在底部，height=1040）+ 左侧负坐标副屏
const FAKE_DISPLAYS = [
  { workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
  { workArea: { x: -1280, y: 0, width: 1280, height: 1080 } },
]

function installElectronMock() {
  let nextId = 77000
  require('module')._load = function (request: string, parent: any, isMain: boolean) {
    if (request === 'electron') {
      const mockBW = function (this: any, opts: any) {
        createdOpts = opts
        this._destroyed = false
        this._visible = false
        this.id = ++nextId
        this._pos = [100, 100]
        this._size = [opts.width, opts.height]
        const listeners: Record<string, Function[]> = {}
        const onceListeners: Record<string, Function[]> = {}
        this.isDestroyed = () => this._destroyed
        this.isVisible = () => this._visible
        this.show = () => { this._visible = true }
        this.hide = () => { this._visible = false }
        this.setPosition = (x: number, y: number) => { this._pos = [x, y] }
        this.getPosition = () => this._pos
        this.setSize = (w: number, h: number) => { this._size = [w, h] }
        this.getSize = () => this._size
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
      return {
        app: { getAppPath: () => process.cwd() },
        BrowserWindow: mockBW,
        screen: {
          getPrimaryDisplay: () => ({ workArea: FAKE_DISPLAYS[0].workArea }),
          getAllDisplays: () => FAKE_DISPLAYS,
        },
      }
    }
    return origLoad(request, parent, isMain)
  }
}

beforeEach(() => {
  createdOpts = null
  instances = []
  tw.clearTrustedWebContents()
  configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
  installElectronMock()
  delete require.cache[require.resolve('../../electron/window/pet-window')]
})
afterEach(() => {
  require('module')._load = origLoad
  tw.clearTrustedWebContents()
})

function loadPet() { return require('../../electron/window/pet-window') }

function registerIpc() {
  const handlers = new Map<string, any>()
  loadPet().registerIpcHandlers({ handle: (ch: string, fn: any) => handlers.set(ch, fn) }, true, {})
  const wc = { id: 66031, isDestroyed: () => false }
  tw.registerTrustedWebContents(wc, 'pet', { type: 'pet', path: null })
  return { handlers, ev: { sender: wc, senderFrame: { parent: null, url: 'http://localhost:5173/pet.html' } } }
}

describe('Round 5B-Fix 10 Lite — 仅显示窗口尺寸', () => {
  it('活动关闭时 BrowserWindow 使用 lite 尺寸，不再是 1200x700', async () => {
    expect(petLayout.activityEnabled).toBe(false)
    const { createPetWindow } = loadPet()
    await createPetWindow(true)
    expect(createdOpts.width).toBe(petLayout.liteWindowWidth)
    expect(createdOpts.height).toBe(petLayout.liteWindowHeight)
    expect(createdOpts.width).toBeLessThan(1200)
    expect(createdOpts.height).toBeLessThan(700)
  })

  it('lite 窗口尺寸在建议范围（宽 380-430 / 高 420-480）', () => {
    expect(petLayout.liteWindowWidth).toBeGreaterThanOrEqual(380)
    expect(petLayout.liteWindowWidth).toBeLessThanOrEqual(430)
    expect(petLayout.liteWindowHeight).toBeGreaterThanOrEqual(420)
    expect(petLayout.liteWindowHeight).toBeLessThanOrEqual(480)
  })

  it('窗口尺寸与角色区域差值处于合理范围（每侧不超 safeMargin+topSpace）', () => {
    const maxDiffX = 2 * petLayout.safeMargin
    const maxDiffY = petLayout.safeMargin + petLayout.spriteTopSpace
    expect(petLayout.liteWindowWidth - petLayout.spriteWidth).toBeLessThanOrEqual(maxDiffX)
    expect(petLayout.liteWindowHeight - petLayout.spriteHeight).toBeLessThanOrEqual(maxDiffY)
    // 角色完整位于窗口内（水平居中、靠近底部）
    const spriteRight = petLayout.safeMargin + petLayout.spriteWidth
    const spriteTop = petLayout.safeMargin + petLayout.spriteHeight
    expect(spriteRight).toBeLessThanOrEqual(petLayout.liteWindowWidth)
    expect(spriteTop).toBeLessThanOrEqual(petLayout.liteWindowHeight)
    expect(petLayout.safeMargin).toBeGreaterThanOrEqual(10)
  })
})

describe('Round 5B-Fix 10 Lite — clampPetWindowPosition 边界钳制', () => {
  const { clampPetWindowPosition, sanitizePetPosition } = loadPet()
  const W = petLayout.liteWindowWidth // 390
  const H = petLayout.liteWindowHeight // 460

  it('左边界钳制（窗口中心在主屏、拖向左侧 → 主屏左缘 0）', () => {
    const r = clampPetWindowPosition(-100, 100, W, H, FAKE_DISPLAYS)
    expect(r.x).toBe(0)
  })
  it('右边界钳制', () => {
    const r = clampPetWindowPosition(10000, 100, W, H, FAKE_DISPLAYS)
    expect(r.x).toBe(1920 - W)
  })
  it('上边界钳制', () => {
    const r = clampPetWindowPosition(100, -5000, W, H, FAKE_DISPLAYS)
    expect(r.y).toBe(0)
  })
  it('下边界（任务栏）钳制：y 不超过工作区下缘 - 窗口高', () => {
    const r = clampPetWindowPosition(100, 10000, W, H, FAKE_DISPLAYS)
    expect(r.y).toBe(1040 - H)
  })
  it('负坐标副屏：窗口中心进入左侧副屏 → 按该副屏工作区钳制', () => {
    // x=-1000 → 中心 cx=-805（在 -1280..0 副屏内）→ 允许负坐标但不越出该屏
    const r = clampPetWindowPosition(-1000, 100, W, H, FAKE_DISPLAYS)
    expect(r.x).toBe(-1000)
    const farLeft = clampPetWindowPosition(-3000, 100, W, H, FAKE_DISPLAYS)
    expect(farLeft.x).toBe(-1280)
  })
  it('多显示器：目标远离所有屏 → 回钳到主显示器工作区', () => {
    const r = clampPetWindowPosition(5000, 5000, W, H, FAKE_DISPLAYS)
    expect(r.x).toBe(1920 - W)
    expect(r.y).toBe(1040 - H)
  })
  it('窗口大于工作区 → 锚定在工作区左上角', () => {
    const r = clampPetWindowPosition(100, 100, 5000, 3000, FAKE_DISPLAYS)
    expect(r.x).toBe(0)
    expect(r.y).toBe(0)
  })
})

describe('Round 5B-Fix 10 Lite — sanitizePetPosition 输入校验', () => {
  const { sanitizePetPosition } = loadPet()
  it('有限数字 → 安全整数', () => {
    expect(sanitizePetPosition(10, 20)).toEqual({ x: 10, y: 20 })
    expect(sanitizePetPosition(10.6, 20.4)).toEqual({ x: 11, y: 20 })
    expect(sanitizePetPosition(-100, -200)).toEqual({ x: -100, y: -200 })
  })
  it('NaN / Infinity → 拒绝', () => {
    expect(sanitizePetPosition(Number.NaN, 0)).toBeNull()
    expect(sanitizePetPosition(0, Number.POSITIVE_INFINITY)).toBeNull()
    expect(sanitizePetPosition(Number.NEGATIVE_INFINITY, 0)).toBeNull()
  })
  it('字符串 / 对象 / null / undefined → 拒绝', () => {
    expect(sanitizePetPosition('10', 20)).toBeNull()
    expect(sanitizePetPosition({ x: 10 } as never, 20)).toBeNull()
    expect(sanitizePetPosition(null as never, 20)).toBeNull()
    expect(sanitizePetPosition(undefined as never, 20)).toBeNull()
  })
  it('非安全整数 / 超大值 → 拒绝', () => {
    expect(sanitizePetPosition(Number.MAX_SAFE_INTEGER + 1, 0)).toBeNull()
    expect(sanitizePetPosition(10000001, 0)).toBeNull()
  })
})

describe('Round 5B-Fix 10 Lite — move / resize IPC 主进程钳制', () => {
  it('move-pet-window 越界位置被主进程钳制（不信任 renderer）', async () => {
    const { handlers, ev } = registerIpc()
    await handlers.get('show-pet-window')(ev)
    const win = instances[0]
    const r = await handlers.get('move-pet-window')(ev, 100000, 100000)
    expect(r.success).toBe(true)
    expect(win._pos[0]).toBe(1920 - petLayout.liteWindowWidth)
    expect(win._pos[1]).toBe(1040 - petLayout.liteWindowHeight)
  })
  it('move-pet-window 非法坐标 → 拒绝且不移动', async () => {
    const { handlers, ev } = registerIpc()
    await handlers.get('show-pet-window')(ev)
    const win = instances[0]
    const r = await handlers.get('move-pet-window')(ev, 'NaN', 5)
    expect(r.success).toBe(false)
    expect(win._pos).toEqual([100, 100])
  })
  it('重复拖动（合法位置）不产生窗口漂移', async () => {
    const { handlers, ev } = registerIpc()
    await handlers.get('show-pet-window')(ev)
    const win = instances[0]
    await handlers.get('move-pet-window')(ev, 300, 200)
    expect(win._pos).toEqual([300, 200])
    await handlers.get('move-pet-window')(ev, 320, 220)
    expect(win._pos).toEqual([320, 220])
    await handlers.get('move-pet-window')(ev, 300, 200)
    expect(win._pos).toEqual([300, 200])
  })
  it('resize-pet-window 后位置回钳到可见区域（resize 事件也回钳）', async () => {
    const { handlers, ev } = registerIpc()
    await handlers.get('show-pet-window')(ev)
    const win = instances[0]
    win._pos = [5000, 5000] // 人为移出屏幕
    win.emitEvent('resize') // 触发 resize 事件回钳
    expect(win._pos[0]).toBe(1920 - petLayout.liteWindowWidth)
    expect(win._pos[1]).toBe(1040 - petLayout.liteWindowHeight)
    const r = await handlers.get('resize-pet-window')(ev, 400, 300)
    expect(r.success).toBe(true)
    expect(win._size).toEqual([400, 300])
  })
})
