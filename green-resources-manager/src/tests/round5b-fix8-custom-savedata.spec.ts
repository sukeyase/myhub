// @vitest-environment node
/**
 * Round 5B-Fix 8 — 真正的 settings.json 自定义 SaveData 分支测试。
 *
 * 之前的“自定义临时 SaveData”测试只是把 GRM_TEMP_DATA_ROOT 设为第二个临时目录，
 * 没有进入 sqlite.getSaveDataDirectory() 的 settings.json 自定义路径分支。本测试：
 *
 *  - 使用**独立 Node 子进程**并设置临时 cwd（不修改主进程全局 cwd，不影响并行测试）；
 *  - 在临时 cwd 下真实创建 <tempCwd>/SaveData/Settings/settings.json，
 *    settings = { saveDataLocation: 'custom', saveDataPath: <customBase> }；
 *  - 清除 GRM_TEMP_DATA_ROOT / GRM_SMOKE_TEST 后，真实调用数据目录解析；
 *  - 断言目录 = <customBase>/SaveData，桌宠路径 = <customBase>/SaveData/Settings/pet-data.json；
 *  - 在该自定义临时目录完成一次真实 save-pet-data / get-pet-data 往返。
 * 子进程与本测试均不访问项目真实 SaveData。
 */
import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const PROJECT_ROOT = process.cwd()
const PROJECT = PROJECT_ROOT.replace(/\\/g, '/')

let tmpDirs: string[] = []
afterEach(() => {
  for (const t of tmpDirs) { try { rmSync(t, { recursive: true, force: true }) } catch { /* 忽略 */ } }
  tmpDirs = []
})
function makeTmp() {
  const t = mkdtempSync(join(tmpdir(), 'r5bfix8-custom-'))
  tmpDirs.push(t)
  return t
}

const CHILD_SCRIPT = `
const path = require('path')
const fs = require('fs')
// argv: [node, script, tempCwd, customBase]
const cwdArg = process.argv[2]
const customBase = process.argv[3]

process.chdir(cwdArg)

// 写入真实 settings.json（自定义分支）
const settingsDir = path.join(process.cwd(), 'SaveData', 'Settings')
fs.mkdirSync(settingsDir, { recursive: true })
fs.writeFileSync(
  path.join(settingsDir, 'settings.json'),
  JSON.stringify({ settings: { saveDataLocation: 'custom', saveDataPath: customBase } }),
  'utf8'
)

// mock electron（node 环境）
const origLoad = require('module')._load
require('module')._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      BrowserWindow: function () {},
      app: { getAppPath: () => process.cwd() },
      screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 0, height: 0 } }) },
    }
  }
  return origLoad(request, parent, isMain)
}

const sqlite = require(${JSON.stringify(PROJECT)} + '/electron/database/sqlite')
const petWindow = require(${JSON.stringify(PROJECT)} + '/electron/window/pet-window')
const tw = require(${JSON.stringify(PROJECT)} + '/electron/utils/trusted-webcontents')
const { configureSenderValidation } = require(${JSON.stringify(PROJECT)} + '/electron/utils/validate-sender-frame')

const dir = sqlite.getSaveDataDirectory()
const petPath = petWindow.resolvePetDataFilePath()

const handlers = new Map()
petWindow.registerIpcHandlers({ handle: (ch, fn) => handlers.set(ch, fn) }, true, {})
configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
const wc = { id: 99001, isDestroyed: () => false }
tw.registerTrustedWebContents(wc, 'pet', { type: 'pet', path: null })
const ev = { sender: wc, senderFrame: { parent: null, url: 'http://localhost:5173/pet.html' } }

;(async () => {
  const save = await handlers.get('save-pet-data')(ev, { affection: 42, coins: 7 })
  const read = await handlers.get('get-pet-data')(ev)
  const fileExists = fs.existsSync(petPath)
  console.log('__RESULT__' + JSON.stringify({ dir, petPath, save, read, fileExists }))
})().catch((e) => {
  console.error('__ERROR__' + String((e && e.message) || e))
  process.exit(1)
})
`

describe('Round 5B-Fix 8 — 真正的 settings.json 自定义 SaveData 分支', () => {
  it('settings.json custom 分支 → <customBase>/SaveData，且完成 save/get 往返', () => {
    const tempCwd = makeTmp()
    const customBase = makeTmp() // 必须存在，getSaveDataDirectory 会检查 existsSync
    const scriptPath = join(makeTmp(), 'custom-savedata-child.cjs')
    writeFileSync(scriptPath, CHILD_SCRIPT, 'utf8')

    const env: Record<string, string | undefined> = { ...process.env }
    delete env.GRM_TEMP_DATA_ROOT
    delete env.GRM_SMOKE_TEST

    const r = spawnSync(process.execPath, [scriptPath, tempCwd, customBase], { encoding: 'utf8', env })
    expect(r.status).toBe(0)
    const out = r.stdout || ''
    const m = out.match(/__RESULT__(\{.*\})/)
    expect(m).toBeTruthy()
    const result = JSON.parse(m![1])

    // 断言数据目录 = <customBase>/SaveData
    expect(result.dir).toBe(join(customBase, 'SaveData'))
    // 桌宠路径 = <customBase>/SaveData/Settings/pet-data.json
    expect(result.petPath).toBe(join(customBase, 'SaveData', 'Settings', 'pet-data.json'))
    // save/get 往返成功且落盘在自定义目录
    expect(result.save.success).toBe(true)
    expect(result.save.affection).toBe(42)
    expect(result.save.coins).toBe(7)
    expect(result.read.success).toBe(true)
    expect(result.read.affection).toBe(42)
    expect(result.read.coins).toBe(7)
    expect(result.fileExists).toBe(true)
    // 文件确实写入自定义路径
    expect(existsSync(join(customBase, 'SaveData', 'Settings', 'pet-data.json'))).toBe(true)
    const raw = JSON.parse(readFileSync(join(customBase, 'SaveData', 'Settings', 'pet-data.json'), 'utf8'))
    expect(raw.affection).toBe(42)
    expect(raw.coins).toBe(7)
  })
})
