// @vitest-environment node
/**
 * Round 5B-Fix 8 — 桌宠数据读取损坏保护。
 *
 * 真实调用 pet-window 的 IPC handler（get-pet-data / save-pet-data），在
 * mkdtempSync 临时数据根（GRM_TEMP_DATA_ROOT）下验证：
 *  - 文件不存在 → 首次保存成功（允许创建）；
 *  - 正常文件 → 读写成功；
 *  - JSON 损坏 → get 失败（PET_DATA_CORRUPT 脱敏），save 中止且原文件字节完全不变；
 *  - 权限/IO 错误（注入 fs adapter）→ PET_DATA_IO_ERROR，save 中止；
 *  - 读取已有数据后经白名单 + 数值校验（非法值不传给 renderer）；
 *  - lastEarningsTime 规范化为严格 ISO 或 null。
 * 全部使用临时目录；不使用、不读取真实 pet-data.json。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const tw = require('../../electron/utils/trusted-webcontents')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')

const origLoad = require('module')._load
let tempRoots: string[] = []
const savedEnv: Record<string, string | undefined> = {}
let petModule: any

beforeEach(() => {
  tempRoots = []
  for (const k of ['GRM_TEMP_DATA_ROOT', 'GRM_SMOKE_TEST', 'VITEST']) savedEnv[k] = process.env[k]
  require('module')._load = function (request: string, parent: any, isMain: boolean) {
    if (request === 'electron') {
      return { BrowserWindow: function () {}, app: { getAppPath: () => '' }, screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 0, height: 0 } }) } }
    }
    return origLoad(request, parent, isMain)
  }
  delete require.cache[require.resolve('../../electron/window/pet-window')]
  petModule = require('../../electron/window/pet-window')
})
afterEach(() => {
  require('module')._load = origLoad
  petModule.__setPetFsAdapter(require('node:fs')) // 恢复默认 fs adapter
  for (const k of ['GRM_TEMP_DATA_ROOT', 'GRM_SMOKE_TEST', 'VITEST']) {
    if (savedEnv[k] === undefined) delete process.env[k]
    else process.env[k] = savedEnv[k]
  }
  for (const t of tempRoots) { try { rmSync(t, { recursive: true, force: true }) } catch { /* 忽略 */ } }
  tempRoots = []
  tw.clearTrustedWebContents()
})

function makeTempRoot() {
  const t = mkdtempSync(join(tmpdir(), 'r5bfix8-petcorrupt-'))
  tempRoots.push(t)
  return t
}

function registerHandlers() {
  const handlers = new Map<string, any>()
  petModule.registerIpcHandlers({ handle: (ch: string, fn: any) => handlers.set(ch, fn) }, true, {})
  tw.clearTrustedWebContents()
  configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
  const wc = { id: 62001, isDestroyed: () => false }
  tw.registerTrustedWebContents(wc, 'pet', { type: 'pet', path: null })
  return { handlers, ev: { sender: wc, senderFrame: { parent: null, url: 'http://localhost:5173/pet.html' } } }
}

describe('Round 5B-Fix 8 — 桌宠数据损坏保护', () => {
  it('文件不存在 → get 返回默认值，首次 save 成功', async () => {
    const root = makeTempRoot()
    process.env.GRM_TEMP_DATA_ROOT = root
    const { handlers, ev } = registerHandlers()
    const g = await handlers.get('get-pet-data')(ev)
    expect(g.success).toBe(true)
    expect(g.affection).toBe(0)
    expect(g.coins).toBe(1000)
    const s = await handlers.get('save-pet-data')(ev, { affection: 30, coins: 50 })
    expect(s.success).toBe(true)
    expect(s.affection).toBe(30)
    expect(existsSync(join(root, 'SaveData', 'Settings', 'pet-data.json'))).toBe(true)
  })

  it('正常文件 → 读写成功；lastEarningsTime 规范化为严格 ISO', async () => {
    const root = makeTempRoot()
    process.env.GRM_TEMP_DATA_ROOT = root
    const { handlers, ev } = registerHandlers()
    await handlers.get('save-pet-data')(ev, { affection: 10, lastEarningsTime: '2026-01-01 10:00:00' })
    const raw = JSON.parse(readFileSync(join(root, 'SaveData', 'Settings', 'pet-data.json'), 'utf8'))
    expect(raw.lastEarningsTime).toBe(new Date('2026-01-01 10:00:00').toISOString())
    const g = await handlers.get('get-pet-data')(ev)
    expect(g.success).toBe(true)
    expect(g.affection).toBe(10)
    expect(g.lastEarningsTime).toBe(new Date('2026-01-01 10:00:00').toISOString())
  })

  it('JSON 损坏 → get 失败（脱敏），不伪装默认数据', async () => {
    const root = makeTempRoot()
    process.env.GRM_TEMP_DATA_ROOT = root
    const p = join(root, 'SaveData', 'Settings', 'pet-data.json')
    require('node:fs').mkdirSync(join(root, 'SaveData', 'Settings'), { recursive: true })
    writeFileSync(p, '{broken json', 'utf8')
    const { handlers, ev } = registerHandlers()
    const g = await handlers.get('get-pet-data')(ev)
    expect(g.success).toBe(false)
    expect(JSON.stringify(g)).not.toMatch(/[A-Za-z]:[\\/]/)
    expect(JSON.stringify(g)).not.toContain('broken')
  })

  it('JSON 损坏 → save 中止，原文件字节完全不变', async () => {
    const root = makeTempRoot()
    process.env.GRM_TEMP_DATA_ROOT = root
    const p = join(root, 'SaveData', 'Settings', 'pet-data.json')
    require('node:fs').mkdirSync(join(root, 'SaveData', 'Settings'), { recursive: true })
    const corruptBytes = Buffer.from('{broken json', 'utf8')
    writeFileSync(p, corruptBytes)
    const { handlers, ev } = registerHandlers()
    const s = await handlers.get('save-pet-data')(ev, { affection: 90 })
    expect(s.success).toBe(false)
    expect(s.error).toBe('桌宠数据保存失败')
    // 原文件字节完全不变（未被默认值覆盖）
    expect(readFileSync(p).equals(corruptBytes)).toBe(true)
  })

  it('IO 错误（注入 fs adapter 抛 EACCES）→ get/save 均失败且脱敏', async () => {
    const root = makeTempRoot()
    process.env.GRM_TEMP_DATA_ROOT = root
    const p = join(root, 'SaveData', 'Settings', 'pet-data.json')
    require('node:fs').mkdirSync(join(root, 'SaveData', 'Settings'), { recursive: true })
    writeFileSync(p, JSON.stringify({ affection: 5 }), 'utf8')
    const realFs = require('node:fs')
    petModule.__setPetFsAdapter({
      ...realFs,
      readFileSync: () => { const e = new Error('EACCES: permission denied'); (e as any).code = 'EACCES'; throw e },
    })
    const { handlers, ev } = registerHandlers()
    const g = await handlers.get('get-pet-data')(ev)
    expect(g.success).toBe(false)
    expect(JSON.stringify(g)).not.toMatch(/[A-Za-z]:[\\/]/)
    expect(JSON.stringify(g)).not.toContain('EACCES')
    const s = await handlers.get('save-pet-data')(ev, { affection: 90 })
    expect(s.success).toBe(false)
    expect(JSON.stringify(s)).not.toContain('EACCES')
  })

  it('读取已有数据经白名单 + 数值校验（非法值不传给 renderer）', async () => {
    const root = makeTempRoot()
    process.env.GRM_TEMP_DATA_ROOT = root
    const p = join(root, 'SaveData', 'Settings', 'pet-data.json')
    require('node:fs').mkdirSync(join(root, 'SaveData', 'Settings'), { recursive: true })
    writeFileSync(p, JSON.stringify({ affection: 999, appetite: 'bad', coins: -5, lastEarningsTime: 'not-a-date', evilField: 'x' }), 'utf8')
    const { handlers, ev } = registerHandlers()
    const g = await handlers.get('get-pet-data')(ev)
    expect(g.success).toBe(true)
    expect(g.affection).toBe(100) // 钳制
    expect(g.appetite).toBe(0)    // 非法 → 默认
    expect(g.coins).toBe(1000)    // 非法 → 默认
    expect(g.lastEarningsTime).toBeNull() // 非法 ISO → null
    expect(g.evilField).toBeUndefined()   // 未知键不传给 renderer
  })
})
