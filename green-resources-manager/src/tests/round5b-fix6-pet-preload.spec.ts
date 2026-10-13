// @vitest-environment node
/**
 * Round 5B-Fix 6 — 桌宠窗口最小 preload 契约与窗口接线定向测试。
 *
 * 覆盖：
 *  - pet-preload.js 真实存在、basename 为 pet-preload.js、不等于主窗口 preload；
 *  - pet-preload 暴露真实宠物页面源码调用链所需的 7 个白名单 API；
 *  - pet-preload 明确禁止高风险通道（删除 / SQLite / 外部程序 / 通用 invoke 包装器）；
 *  - API 对象 Object.freeze；输入基础类型与数值范围校验（savePetData 0-100、
 *    movePetWindow 坐标有限数字、setPetWindowZoom 钳制 -3..3）；
 *  - mock BrowserWindow 断言 webPreferences.preload 指向 pet-preload.js；
 *  - pet-preload 文件缺失 → 创建 BrowserWindow 前 fail-closed（未创建、未登记）。
 * 全部使用内存 mock / 临时目录，不访问真实 SaveData / database.db。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const PET_PRELOAD = join(process.cwd(), 'electron', 'preload', 'pet-preload.js')
const MAIN_PRELOAD = join(process.cwd(), 'electron', 'preload.js')

describe('Round 5B-Fix 6 — pet-preload 文件契约', () => {
  it('pet-preload.js 真实存在且 basename 为 pet-preload.js（不同于主窗口 preload）', () => {
    expect(existsSync(PET_PRELOAD)).toBe(true)
    expect(basename(PET_PRELOAD)).toBe('pet-preload.js')
    expect(PET_PRELOAD).not.toBe(MAIN_PRELOAD)
    expect(basename(MAIN_PRELOAD)).toBe('preload.js')
  })

  it('pet-preload 源码不包含高风险通道 / 通用 ipcRenderer 包装器', () => {
    const src = readFileSync(PET_PRELOAD, 'utf8')
    // 高风险通道名
    for (const bad of [
      "'delete-file'", "'delete-directory'", "'sqlite-'", "'folder-delete'",
      "'category-delete'", "'media-group-dissolve'", "'open-external'", "'open-folder'",
      "'show-notification'", "'launch-game'", "'extract-archive'", "'get-pet-games-data'",
    ]) {
      expect(src, `禁止出现 ${bad}`).not.toContain(bad)
    }
    // 不得暴露通用 ipcRenderer.send / on 或任意 invoke 包装器
    expect(src).not.toMatch(/ipcRenderer\.(send|on)\(/)
    expect(src).not.toMatch(/invoke:\s*ipcRenderer/)
    expect(src).not.toMatch(/ipcRenderer\.invoke\('(?!get-pet-data|save-pet-data|get-pet-resource-counts|get-pet-window-position|move-pet-window|get-pet-window-zoom|set-pet-window-zoom)/)
  })
})

describe('Round 5B-Fix 6 — pet-preload 运行时 API 白名单', () => {
  const origLoad = require('module')._load
  let exposed: any = null
  let invoked: Array<Array<unknown>> = []

  beforeEach(() => {
    exposed = null
    invoked = []
    require('module')._load = function (request: string, parent: any, isMain: boolean) {
      if (request === 'electron') {
        return {
          contextBridge: {
            exposeInMainWorld: (name: string, api: any) => { exposed = api },
          },
          ipcRenderer: {
            invoke: (...args: unknown[]) => { invoked.push(args); return Promise.resolve({ ok: true }) },
          },
        }
      }
      return origLoad(request, parent, isMain)
    }
    delete require.cache[require.resolve('../../electron/preload/pet-preload')]
    require('../../electron/preload/pet-preload')
  })
  afterEach(() => { require('module')._load = origLoad })

  it('暴露 7 个真实宠物页面所需白名单 API（Fix 7：getPetGamesData 已移除，改为 getPetResourceCounts）', () => {
    expect(exposed).toBeTruthy()
    const keys = Object.keys(exposed).sort()
    expect(keys).toEqual([
      'getPetData', 'getPetResourceCounts', 'getPetWindowPosition', 'getPetWindowZoom',
      'movePetWindow', 'savePetData', 'setPetWindowZoom',
    ].sort())
  })

  it('不暴露删除 / SQLite / 外部程序 / 通用通道（含废弃 getPetGamesData）', () => {
    for (const bad of ['deleteFile', 'deleteDirectory', 'sqliteGetPageData', 'openExternal', 'openFolder', 'showNotification', 'getAppVersion', 'getPetGamesData']) {
      expect(exposed[bad], `不得暴露 ${bad}`).toBeUndefined()
    }
  })

  it('API 对象整体 Object.freeze', () => {
    expect(Object.isFrozen(exposed)).toBe(true)
  })

  it('getPetData / getPetResourceCounts / getPetWindowPosition / getPetWindowZoom 调用正确通道', async () => {
    await exposed.getPetData()
    await exposed.getPetResourceCounts()
    await exposed.getPetWindowPosition()
    await exposed.getPetWindowZoom()
    expect(invoked.map(i => i[0])).toEqual([
      'get-pet-data', 'get-pet-resource-counts', 'get-pet-window-position', 'get-pet-window-zoom',
    ])
  })

  it('savePetData 数值范围校验：0-100 钳制、coins 非负（负数拒绝）、非法对象拒绝', async () => {
    await exposed.savePetData({ affection: 500, appetite: -10, libido: 50, coins: 5 })
    expect(invoked).toHaveLength(1)
    expect(invoked[0][0]).toBe('save-pet-data')
    expect(invoked[0][1]).toMatchObject({ affection: 100, appetite: 0, libido: 50, coins: 5 })

    // coins 负数 → 拒绝，不触发 invoke
    await exposed.savePetData({ coins: -5 })
    await exposed.savePetData('not-an-object')
    await exposed.savePetData({ lastEarningsTime: 'not-a-date' })
    expect(invoked).toHaveLength(1) // 非法输入不触发 invoke
  })

  it('savePetData 只保留白名单字段，禁止任意未知键', async () => {
    await exposed.savePetData({ affection: 10, evilField: 'hack', resourcePath: 'C:\\secret', coins: 100 })
    expect(invoked).toHaveLength(1)
    expect(Object.keys(invoked[0][1] as Record<string, unknown>).sort()).toEqual(['affection', 'coins'])
  })

  it('movePetWindow 坐标必须为有限数字；setPetWindowZoom 钳制 -3..3', async () => {
    await exposed.movePetWindow(12.6, -7.2)
    expect(invoked[0]).toEqual(['move-pet-window', 13, -7])
    await exposed.movePetWindow('x', 5)
    expect(invoked).toHaveLength(1) // 非法坐标不触发 invoke

    await exposed.setPetWindowZoom(100)
    expect(invoked[1]).toEqual(['set-pet-window-zoom', 3])
    await exposed.setPetWindowZoom('abc')
    expect(invoked[2]).toEqual(['set-pet-window-zoom', 0])
  })
})

describe('Round 5B-Fix 6 — pet BrowserWindow 使用最小 preload', () => {
  const origLoad = require('module')._load
  let createdOpts: any
  let instances: any[]

  beforeEach(() => {
    createdOpts = null
    instances = []
    const tw = require('../../electron/utils/trusted-webcontents')
    tw.clearTrustedWebContents()
    require('module')._load = function (request: string, parent: any, isMain: boolean) {
      if (request === 'electron') {
        const mockBW = function (this: any, opts: any) {
          createdOpts = opts
          this.isDestroyed = () => false
          this.id = 88001 + instances.length
          this.loadURL = () => Promise.resolve()
          this.loadFile = () => Promise.resolve()
          this.show = () => {}
          this.hide = () => {}
          this.isVisible = () => false
          this.setPosition = () => {}
          this.on = () => {}
          this.once = () => {}
          this.webContents = { id: this.id, isDestroyed: () => false, on: () => {}, setWindowOpenHandler: () => {} }
          instances.push(this)
        }
        return { app: { getAppPath: () => process.cwd() }, BrowserWindow: mockBW, screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }) } }
      }
      return origLoad(request, parent, isMain)
    }
    delete require.cache[require.resolve('../../electron/window/pet-window')]
    delete require.cache[require.resolve('../../electron/utils/validate-sender-frame')]
    delete require.cache[require.resolve('../../electron/utils/file-utils')]
  })
  afterEach(() => {
    require('module')._load = origLoad
    instances = []
    const tw = require('../../electron/utils/trusted-webcontents')
    tw.clearTrustedWebContents()
  })

  it('createPetWindow 的 webPreferences.preload 指向真实 pet-preload.js', async () => {
    const { createPetWindow } = require('../../electron/window/pet-window')
    const win = await createPetWindow(true)
    const preload = createdOpts.webPreferences.preload
    expect(existsSync(preload)).toBe(true)
    expect(basename(preload)).toBe('pet-preload.js')
    // 不得等于主窗口完整 preload / public/preload.js
    expect(preload).not.toBe(MAIN_PRELOAD)
    expect(preload.replace(/\\/g, '/')).not.toMatch(/\/preload\.js$/)
    expect(preload.replace(/\\/g, '/')).not.toMatch(/\/public\/preload\.js$/)
    expect(win).toBeTruthy()
  })

  it('pet-preload.js 缺失 → 创建 BrowserWindow 前 fail-closed（未创建、未登记）', async () => {
    const realFs = origLoad('fs', module, false)
    require('module')._load = function (request: string, parent: any, isMain: boolean) {
      if (request === 'electron') {
        const mockBW = function (this: any, opts: any) {
          createdOpts = opts
          this.isDestroyed = () => false
          this.loadURL = () => Promise.resolve()
          this.loadFile = () => Promise.resolve()
          this.show = () => {}
          this.webContents = { id: 77099, isDestroyed: () => false, on: () => {}, setWindowOpenHandler: () => {} }
          instances.push(this)
        }
        return { app: { getAppPath: () => process.cwd() }, BrowserWindow: mockBW, screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }) } }
      }
      if (request === 'fs') {
        return {
          ...realFs,
          existsSync: (p: string) => !String(p).replace(/\\/g, '/').endsWith('preload/pet-preload.js'),
        }
      }
      return origLoad(request, parent, isMain)
    }
    delete require.cache[require.resolve('../../electron/window/pet-window')]
    const { createPetWindow } = require('../../electron/window/pet-window')
    await expect(createPetWindow(true)).rejects.toThrow(/找不到 pet-preload\.js/)
    expect(instances.length).toBe(0) // 未创建窗口
    const tw = require('../../electron/utils/trusted-webcontents')
    expect(tw.getTrustedWebContentsIds()).toEqual([]) // 未登记
    tw.clearTrustedWebContents()
  })
})
