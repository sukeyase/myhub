// @vitest-environment node
/**
 * Round 5B-Fix 7 / Fix 8 — 桌宠数据目录唯一事实来源。
 *
 * 真实调用 pet-window 的 resolvePetDataFilePath / IPC handler（get-pet-data /
 * save-pet-data / get-pet-affection / save-pet-affection），验证：
 *  - 数据目录来自 sqlite.getSaveDataDirectory()（支持 GRM_TEMP_DATA_ROOT 临时数据根）；
 *  - 临时数据根下读写成功；
 *  - 自定义临时 SaveData（第二个临时根）下读写成功；
 *  - GRM_SMOKE_TEST=1 且缺少 GRM_TEMP_DATA_ROOT → fail-closed；
 *  - 错误信息不泄露临时绝对路径；
 *  - pet-window.js 不再存在 appPath/process.cwd() 候选数组（源码契约）。
 * 全部使用 mkdtempSync 临时目录 / 内存 mock；**不访问、不 stat、不 hash、不修改真实 SaveData**
 * （真实 database.db / pet-data.json 指纹在测试进程外由独立验收命令计算）。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const tw = require('../../electron/utils/trusted-webcontents')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')

function petHandlerSetup() {
  const handlers = new Map<string, any>()
  const mockIpc = { handle: (ch: string, fn: any) => handlers.set(ch, fn) }
  return { handlers, mockIpc }
}

function registerPetHandlers(mockIpc: any, isDev: boolean, opts: any = {}) {
  const { registerIpcHandlers } = require('../../electron/window/pet-window')
  registerIpcHandlers(mockIpc, isDev, opts)
}

let petWc: any
function makePetSender() {
  tw.clearTrustedWebContents()
  configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
  petWc = { id: 61001, isDestroyed: () => false }
  tw.registerTrustedWebContents(petWc, 'pet', { type: 'pet', path: null })
  return { sender: petWc, senderFrame: { parent: null, url: 'http://localhost:5173/pet.html' } }
}

const origLoad = require('module')._load
let tempRoots: string[] = []
const savedEnv: Record<string, string | undefined> = {}
beforeEach(() => {
  tempRoots = []
  for (const k of ['GRM_TEMP_DATA_ROOT', 'GRM_SMOKE_TEST', 'VITEST']) savedEnv[k] = process.env[k]
  // mock electron（node 环境下 require('electron') 返回二进制路径字符串；数据 handler 不使用 BrowserWindow/app/screen）
  require('module')._load = function (request: string, parent: any, isMain: boolean) {
    if (request === 'electron') {
      return { BrowserWindow: function () {}, app: { getAppPath: () => '' }, screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 0, height: 0 } }) } }
    }
    return origLoad(request, parent, isMain)
  }
  delete require.cache[require.resolve('../../electron/window/pet-window')]
})
afterEach(() => {
  require('module')._load = origLoad
  for (const k of ['GRM_TEMP_DATA_ROOT', 'GRM_SMOKE_TEST', 'VITEST']) {
    if (savedEnv[k] === undefined) delete process.env[k]
    else process.env[k] = savedEnv[k]
  }
  for (const t of tempRoots) { try { rmSync(t, { recursive: true, force: true }) } catch { /* 忽略 */ } }
  tempRoots = []
  tw.clearTrustedWebContents()
})

function makeTempRoot() {
  const t = mkdtempSync(join(tmpdir(), 'r5bfix7-petdata-'))
  tempRoots.push(t)
  return t
}

describe('Round 5B-Fix 7 — resolvePetDataFilePath 唯一事实来源', () => {
  it('GRM_TEMP_DATA_ROOT 下指向 <root>/SaveData/Settings/pet-data.json（不使用 appPath/process.cwd 候选）', () => {
    const root = makeTempRoot()
    process.env.GRM_TEMP_DATA_ROOT = root
    const { resolvePetDataFilePath } = require('../../electron/window/pet-window')
    expect(resolvePetDataFilePath()).toBe(join(root, 'SaveData', 'Settings', 'pet-data.json'))
  })
  it('pet-window.js 不再枚举 appPath/SaveData 或 process.cwd()/SaveData 数据目录候选数组', () => {
    const src = readFileSync(join(process.cwd(), 'electron/window/pet-window.js'), 'utf8')
    // 数据目录（SaveData）不得再出现 appPath / process.cwd() 候选
    expect(src).not.toContain("path.join(appPath, 'SaveData'")
    expect(src).not.toContain("path.join(process.cwd(), 'SaveData'")
    expect(src).not.toContain("path.join(appPath, '..', 'SaveData'")
    // 唯一事实来源：resolvePetDataFilePath（通过 sqlite.getSaveDataDirectory）
    expect(src).toContain("function resolvePetDataFilePath")
    expect(src).toContain("getSaveDataDirectory")
  })
})

describe('Round 5B-Fix 7 — 桌宠数据 handler 临时数据根读写', () => {
  it('save-pet-data 在临时数据根写入、get-pet-data 读回（字段白名单 + 钳制）', async () => {
    const root = makeTempRoot()
    process.env.GRM_TEMP_DATA_ROOT = root
    const { handlers, mockIpc } = petHandlerSetup()
    registerPetHandlers(mockIpc, true)
    const ev = makePetSender()

    const save = await handlers.get('save-pet-data')(ev, { affection: 150, appetite: -5, coins: 300, evilField: 'hack' })
    expect(save.success).toBe(true)
    expect(save.affection).toBe(100)
    expect(save.appetite).toBe(0)
    expect(save.coins).toBe(300)

    const read = await handlers.get('get-pet-data')(ev)
    expect(read.success).toBe(true)
    expect(read.affection).toBe(100)
    expect(read.appetite).toBe(0)
    expect(read.coins).toBe(300)
    // 写出的文件真实存在（位于临时数据根）
    expect(existsSync(join(root, 'SaveData', 'Settings', 'pet-data.json'))).toBe(true)
    // 写入内容只含白名单字段（8 个，含等级/经验）
    const raw = JSON.parse(readFileSync(join(root, 'SaveData', 'Settings', 'pet-data.json'), 'utf8'))
    expect(Object.keys(raw).sort()).toEqual([
      'affection', 'affectionExp', 'affectionLevel', 'appetite',
      'coins', 'lastEarningsTime', 'libido', 'sleepiness',
    ].sort())
    expect(raw.evilField).toBeUndefined()
  })

  it('自定义临时 SaveData（第二个临时根）读写成功', async () => {
    const root = makeTempRoot()
    const root2 = makeTempRoot()
    process.env.GRM_TEMP_DATA_ROOT = root2
    const { handlers, mockIpc } = petHandlerSetup()
    registerPetHandlers(mockIpc, true)
    const ev = makePetSender()

    await handlers.get('save-pet-affection')(ev, 77)
    const read = await handlers.get('get-pet-affection')(ev)
    expect(read.affection).toBe(77)
    // 数据写入 root2，而非 root（两个临时根隔离）
    expect(existsSync(join(root2, 'SaveData', 'Settings', 'pet-data.json'))).toBe(true)
    expect(existsSync(join(root, 'SaveData', 'Settings', 'pet-data.json'))).toBe(false)
  })

  it('save-pet-data 非法输入（未知类型 / 负数金币 / 非法时间）→ 拒绝且不写入', async () => {
    const root = makeTempRoot()
    process.env.GRM_TEMP_DATA_ROOT = root
    const { handlers, mockIpc } = petHandlerSetup()
    registerPetHandlers(mockIpc, true)
    const ev = makePetSender()

    for (const bad of ['not-an-object', { coins: -5 }, { lastEarningsTime: 'not-a-date' }, null]) {
      const r = await handlers.get('save-pet-data')(ev, bad)
      expect(r.success).toBe(false)
    }
    expect(existsSync(join(root, 'SaveData', 'Settings', 'pet-data.json'))).toBe(false)
  })

  it('smoke 模式缺少 GRM_TEMP_DATA_ROOT → fail-closed，错误不泄露临时/真实路径', async () => {
    process.env.GRM_SMOKE_TEST = '1'
    delete process.env.GRM_TEMP_DATA_ROOT
    const { handlers, mockIpc } = petHandlerSetup()
    registerPetHandlers(mockIpc, true)
    const ev = makePetSender()

    const r = await handlers.get('get-pet-data')(ev)
    expect(r.success).toBe(false)
    expect(r.error).toBe('读取桌宠数据失败')
    // 不泄露任何绝对路径 / 堆栈 / 数据库信息
    expect(JSON.stringify(r)).not.toMatch(/[A-Za-z]:[\\/]/)
    expect(JSON.stringify(r)).not.toContain('stack')
    expect(JSON.stringify(r)).not.toContain('GRM_TEMP_DATA_ROOT')

    const s = await handlers.get('save-pet-data')(ev, { affection: 10 })
    expect(s.success).toBe(false)
    expect(JSON.stringify(s)).not.toMatch(/[A-Za-z]:[\\/]/)
  })

  it('错误信息不泄露临时绝对路径', async () => {
    const root = makeTempRoot()
    process.env.GRM_TEMP_DATA_ROOT = root
    // 让目录不可创建（只读父目录）难以跨平台模拟；改为验证正常错误路径不含临时根
    const { handlers, mockIpc } = petHandlerSetup()
    registerPetHandlers(mockIpc, true)
    const ev = makePetSender()
    const r = await handlers.get('get-pet-data')(ev)
    expect(JSON.stringify(r)).not.toContain(root)
    expect(JSON.stringify(r)).not.toContain('SaveData')
  })
})
