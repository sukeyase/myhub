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
 * 子进程与本测试均不访问项目真实 SaveData。
 */
import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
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
console.log('__RESULT__' + JSON.stringify({ dir: sqlite.getSaveDataDirectory() }))
`

describe('Round 5B-Fix 8 — 真正的 settings.json 自定义 SaveData 分支', () => {
  it('settings.json custom 分支解析到自定义目录下的 SaveData', () => {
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
  })
})
