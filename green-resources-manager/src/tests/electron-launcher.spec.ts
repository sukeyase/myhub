// @vitest-environment node
/**
 * Round 21A：一键启动器集成测试。
 *
 * 用真实 CLI（node scripts/electron-dev.cjs）+ 真实子进程 + 真实解析函数验证：
 *   - 开发服务成功就绪后启动 Electron
 *   - 开发服务超时 → 非零退出且清理 Vite
 *   - Electron 启动失败 → 非零退出且清理 Vite
 *   - 测试数据目录正确传入 Electron 环境
 *   - 冒烟模式缺少临时数据根 → 拒绝启动（fail-closed）
 *   - 任一子进程失败后其它子进程被清理
 *   - 收到退出信号后全部清理（真实处理函数 + 真实子进程）
 *
 * 使用 GRM_ELECTRON_BIN / GRM_DEV_SERVER_BIN 指向测试用的伪二进制，不启动真实 Electron。
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { spawn, spawnSync } from 'child_process'
import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'

const ROOT = process.cwd()
const LAUNCHER = join(ROOT, 'scripts', 'electron-dev.cjs')

let tmpRoot: string | null = null
const tmp = (name: string) => join(tmpRoot as string, name)

beforeEach(() => {
  vi.stubEnv('GRM_SMOKE_TEST', undefined)
  vi.stubEnv('GRM_TEMP_DATA_ROOT', undefined)
  if (!existsSync(LAUNCHER)) {
    throw new Error(`启动器不存在（cwd 错误？）: ${LAUNCHER}`)
  }
  tmpRoot = mkdtempSync(join(tmpdir(), 'grm-launcher-'))
})

afterEach(() => {
  vi.unstubAllEnvs()
  if (tmpRoot) {
    try { rmSync(tmpRoot, { recursive: true, force: true }) } catch (_) { /* 清理失败不掩盖结果 */ }
    tmpRoot = null
  }
})

function writeFake(name: string, content: string): string {
  const p = join(tmpRoot as string, name)
  writeFileSync(p, content, 'utf8')
  return p
}

const FAKE_VITE_READY = `
const http = require('http')
const fs = require('fs')
if (process.env.GRM_VITE_PID_FILE) fs.writeFileSync(process.env.GRM_VITE_PID_FILE, String(process.pid))
const port = Number(process.env.GRM_FAKE_PORT || 5173)
const server = http.createServer((req, res) => { res.writeHead(200); res.end('fake vite') })
server.listen(port, '127.0.0.1', () => { if (process.env.GRM_VITE_READY_FILE) fs.writeFileSync(process.env.GRM_VITE_READY_FILE, '1') })
setInterval(() => {}, 60000)
`

const FAKE_VITE_NEVER_READY = `
const fs = require('fs')
if (process.env.GRM_VITE_PID_FILE) fs.writeFileSync(process.env.GRM_VITE_PID_FILE, String(process.pid))
setInterval(() => {}, 60000)
`

const FAKE_ELECTRON_SUCCESS = `
console.log('FAKE_ELECTRON_STARTED')
process.exit(0)
`

const FAKE_ELECTRON_FAIL = `
console.log('FAKE_ELECTRON_FAIL')
process.exit(3)
`

const FAKE_ELECTRON_RECORD = `
const fs = require('fs')
fs.writeFileSync(process.env.GRM_ENV_DUMP_FILE, JSON.stringify({
  tempData: process.env.GRM_TEMP_DATA_ROOT || null,
  runAsNode: process.env.ELECTRON_RUN_AS_NODE === undefined ? '<removed>' : String(process.env.ELECTRON_RUN_AS_NODE),
  nodeEnv: process.env.NODE_ENV || null,
  smoke: process.env.GRM_SMOKE_TEST || null
}))
console.log('FAKE_ELECTRON_RECORDED')
process.exit(0)
`

const FAKE_ELECTRON_STAY_ALIVE = `
const fs = require('fs')
if (process.env.GRM_ELECTRON_PID_FILE) fs.writeFileSync(process.env.GRM_ELECTRON_PID_FILE, String(process.pid))
setInterval(() => {}, 60000)
`

interface RunResult { code: number | null; signal: string | null; output: string }

function runLauncher(args: string[], env: Record<string, string>, timeoutMs = 20000): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [LAUNCHER, ...args], {
      cwd: ROOT,
      env: { ...process.env, ...env },
    })
    let output = ''
    const timer = setTimeout(() => {
      try { child.kill() } catch (_) { /* 已退出 */ }
      reject(new Error(`启动器超时未退出\n${output}`))
    }, timeoutMs)
    child.stdout.on('data', (d) => { output += d.toString() })
    child.stderr.on('data', (d) => { output += d.toString() })
    child.on('error', (err) => { clearTimeout(timer); reject(err) })
    child.on('exit', (code, signal) => {
      clearTimeout(timer)
      resolve({ code, signal, output })
    })
  })
}

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true } catch { return false }
}

async function waitForGone(pid: number, ms = 4000): Promise<boolean> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (!pidAlive(pid)) return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return !pidAlive(pid)
}

function readPid(file: string): number | null {
  if (!existsSync(file)) return null
  const n = Number(readFileSync(file, 'utf8').trim())
  return Number.isInteger(n) && n > 0 ? n : null
}

describe('electron-dev 一键启动器（真实 CLI + 伪二进制）', () => {
  it('开发服务成功就绪 → 启动 Electron → 退出码 0 且清理 Vite', async () => {
    const port = 20000 + Math.floor(Math.random() * 10000)
    const vitePidFile = join(tmp('vite.pid'))
    const viteBin = writeFake('vite-ready.cjs', FAKE_VITE_READY)
    const electronBin = writeFake('electron-success.cjs', FAKE_ELECTRON_SUCCESS)
    const result = await runLauncher(['--port', String(port), '--timeout', '8000'], {
      GRM_DEV_SERVER_BIN: viteBin,
      GRM_FAKE_PORT: String(port),
      GRM_ELECTRON_BIN: electronBin,
      GRM_VITE_PID_FILE: vitePidFile,
    })
    expect(result.code).toBe(0)
    expect(result.output).toContain('FAKE_ELECTRON_STARTED')
    const vitePid = readPid(vitePidFile)
    expect(vitePid).toBeTruthy()
    expect(await waitForGone(vitePid as number)).toBe(true)
  })

  it('开发服务超时 → 非零退出且清理 Vite', async () => {
    const port = 20000 + Math.floor(Math.random() * 10000)
    const vitePidFile = join(tmp('vite-timeout.pid'))
    const viteBin = writeFake('vite-never.cjs', FAKE_VITE_NEVER_READY)
    const electronBin = writeFake('electron-success.cjs', FAKE_ELECTRON_SUCCESS)
    const result = await runLauncher(['--port', String(port), '--timeout', '600'], {
      GRM_DEV_SERVER_BIN: viteBin,
      GRM_FAKE_PORT: String(port),
      GRM_ELECTRON_BIN: electronBin,
      GRM_VITE_PID_FILE: vitePidFile,
    })
    expect(result.code).toBe(1)
    expect(result.output).toContain('超时')
    const vitePid = readPid(vitePidFile)
    expect(vitePid).toBeTruthy()
    expect(await waitForGone(vitePid as number)).toBe(true)
  })

  it('Electron 启动失败 → 返回其退出码且清理 Vite', async () => {
    const port = 20000 + Math.floor(Math.random() * 10000)
    const vitePidFile = join(tmp('vite-fail.pid'))
    const viteBin = writeFake('vite-ready.cjs', FAKE_VITE_READY)
    const electronBin = writeFake('electron-fail.cjs', FAKE_ELECTRON_FAIL)
    const result = await runLauncher(['--port', String(port), '--timeout', '8000'], {
      GRM_DEV_SERVER_BIN: viteBin,
      GRM_FAKE_PORT: String(port),
      GRM_ELECTRON_BIN: electronBin,
      GRM_VITE_PID_FILE: vitePidFile,
    })
    expect(result.code).toBe(3)
    expect(result.output).toContain('FAKE_ELECTRON_FAIL')
    const vitePid = readPid(vitePidFile)
    expect(vitePid).toBeTruthy()
    expect(await waitForGone(vitePid as number)).toBe(true)
  })

  it('测试数据目录正确传入 Electron 环境（且 ELECTRON_RUN_AS_NODE 被清除）', async () => {
    const port = 20000 + Math.floor(Math.random() * 10000)
    const tempDataDir = resolve(tmp('my temp data'))
    const dumpFile = join(tmp('env-dump.json'))
    const viteBin = writeFake('vite-ready.cjs', FAKE_VITE_READY)
    const electronBin = writeFake('electron-record.cjs', FAKE_ELECTRON_RECORD)
    const result = await runLauncher(['--port', String(port), '--timeout', '8000', '--temp-data', tempDataDir], {
      GRM_DEV_SERVER_BIN: viteBin,
      GRM_FAKE_PORT: String(port),
      GRM_ELECTRON_BIN: electronBin,
      GRM_ENV_DUMP_FILE: dumpFile,
    })
    expect(result.code).toBe(0)
    expect(result.output).toContain('FAKE_ELECTRON_RECORDED')
    expect(existsSync(dumpFile)).toBe(true)
    const dumped = JSON.parse(readFileSync(dumpFile, 'utf8'))
    expect(dumped.tempData).toBe(tempDataDir)
    expect(dumped.runAsNode).toBe('<removed>')
    expect(dumped.nodeEnv).toBe('development')
    expect(dumped.smoke).toBe(null)
  })

  it('冒烟模式缺少临时数据根 → 拒绝启动（fail-closed，退出码 2）', async () => {
    const electronBin = writeFake('electron-success.cjs', FAKE_ELECTRON_SUCCESS)
    const result = await runLauncher(['--smoke'], {
      GRM_ELECTRON_BIN: electronBin,
    })
    expect(result.code).toBe(2)
    expect(result.output).toContain('拒绝启动')
    expect(result.output).not.toContain('FAKE_ELECTRON_STARTED')
  })

  it('生产模式缺少构建产物 → 明确报错且非零退出', async () => {
    const launcherMod = await import('../../scripts/electron-dev.cjs')
    const badRoot = mkdtempSync(join(tmpdir(), 'grm-nodist-'))
    const quietLog = { log: () => {}, error: () => {} }
    try {
      const code = await launcherMod.runLaunch(
        { mode: 'prod', tempData: null, smoke: false, port: 5173, timeoutMs: 1000, electronArgs: [] },
        { root: badRoot, session: launcherMod.createSession(), log: quietLog }
      )
      expect(code).toBe(1)
    } finally {
      try { rmSync(badRoot, { recursive: true, force: true }) } catch (_) { /* 忽略 */ }
    }
  })

  it('收到退出信号后全部清理（真实处理函数 + 真实子进程）', async () => {
    const launcherMod = await import('../../scripts/electron-dev.cjs')
    const session = launcherMod.createSession()
    const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},60000)'])
    session.add(child)
    expect(pidAlive(child.pid)).toBe(true)

    const seen: string[] = []
    const uninstall = launcherMod.installSignalHandlers(session, { onSignal: (sig: string) => seen.push(sig) })
    try {
      // 直接调用真实监听器模拟信号，避免 process.emit 影响 vitest 自身
      const listeners = process.listeners('SIGTERM')
      const handler = listeners[listeners.length - 1] as () => void
      handler()
      await waitForGone(child.pid)
      expect(pidAlive(child.pid)).toBe(false)
      expect(seen).toEqual(['SIGTERM'])
    } finally {
      uninstall()
      if (pidAlive(child.pid)) { try { child.kill() } catch (_) { /* 已退出 */ } }
    }
  })
})
describe('electron-dev 一键启动器：--temp-data 隔离标志 fail-closed（数据隔离事故回归）', () => {
  it('parseArgs：--temp-data <path> 位于 -- 之前 → tempData 写入且不触发 misuse', async () => {
    const { parseArgs } = await import('../../scripts/electron-dev.cjs')
    const tempData = resolve(tmp('iso-root'))
    const args = parseArgs(['--prod', '--temp-data', tempData])
    expect(args.tempData).toBe(tempData)
    expect(args.isolateMisuse).toBe(false)
  })

  it('parseArgs：--temp-data=<path> 位于 -- 之前 → tempData 写入且不触发 misuse', async () => {
    const { parseArgs } = await import('../../scripts/electron-dev.cjs')
    const tempData = resolve(tmp('iso-root2'))
    const args = parseArgs(['--prod', `--temp-data=${tempData}`])
    expect(args.tempData).toBe(tempData)
    expect(args.isolateMisuse).toBe(false)
  })

  it('parseArgs：--temp-data 位于 -- 之后 → 触发 isolateMisuse（不得被静默当 Electron 参数）', async () => {
    const { parseArgs } = await import('../../scripts/electron-dev.cjs')
    const args = parseArgs(['--prod', '--', '--temp-data', 'C:/tmp/iso-root'])
    expect(args.isolateMisuse).toBe(true)
    expect(args.electronArgs).toContain('--temp-data')
    expect(args.electronArgs).toContain('C:/tmp/iso-root')
  })

  it('parseArgs：--temp-data=<path> 位于 -- 之后 → 触发 isolateMisuse', async () => {
    const { parseArgs } = await import('../../scripts/electron-dev.cjs')
    const args = parseArgs(['--prod', '--', '--temp-data=C:/tmp/iso-root'])
    expect(args.isolateMisuse).toBe(true)
  })

  it('parseArgs：--temp-data 缺值（前置于 -- 之前）→ 触发 isolateMisuse', async () => {
    const { parseArgs } = await import('../../scripts/electron-dev.cjs')
    const args = parseArgs(['--prod', '--temp-data'])
    expect(args.isolateMisuse).toBe(true)
  })

  it('真实 CLI：--temp-data 放在 -- 之后 → fail-closed 退出码 2 且不启动 Electron（绝回退真实 SaveData）', async () => {
    const electronBin = writeFake('electron-success.cjs', FAKE_ELECTRON_SUCCESS)
    const result = await runLauncher(['--prod', '--', '--temp-data', 'C:/tmp/iso-root'], {
      GRM_ELECTRON_BIN: electronBin,
    })
    expect(result.code).toBe(2)
    expect(result.output).toContain('拒绝启动')
    expect(result.output).toContain('数据隔离不会生效')
    expect(result.output).not.toContain('FAKE_ELECTRON_STARTED')
  })

  it('真实 CLI：--temp-data 位于 -- 之前仍正常传入 Electron 环境（不误伤合法用法）', async () => {
    const port = 20000 + Math.floor(Math.random() * 10000)
    const tempDataDir = resolve(tmp('ok-temp-data'))
    const dumpFile = join(tmp('ok-env-dump.json'))
    const viteBin = writeFake('vite-ready.cjs', FAKE_VITE_READY)
    const electronBin = writeFake('electron-record.cjs', FAKE_ELECTRON_RECORD)
    const result = await runLauncher(['--port', String(port), '--timeout', '8000', '--temp-data', tempDataDir], {
      GRM_DEV_SERVER_BIN: viteBin,
      GRM_FAKE_PORT: String(port),
      GRM_ELECTRON_BIN: electronBin,
      GRM_ENV_DUMP_FILE: dumpFile,
    })
    expect(result.code).toBe(0)
    const dumped = JSON.parse(readFileSync(dumpFile, 'utf8'))
    expect(dumped.tempData).toBe(tempDataDir)
    expect(dumped.smoke).toBe(null)
  })
})
// ---------------------------------------------------------------------------
// 空 / 空白 / 后续选项 / 环境变量临时根 fail-closed（统一隔离模型）
// ---------------------------------------------------------------------------

describe('electron-dev 一键启动器：空/空白/后续选项/环境变量临时根 fail-closed', () => {
  async function parse() {
    return (await import('../../scripts/electron-dev.cjs')).parseArgs
  }

  it('parseArgs：--temp-data= 空等号值 → isolateMisuse', async () => {
    const parseArgs = await parse()
    const args = parseArgs(['--prod', '--temp-data='])
    expect(args.tempDataRequested).toBe(true)
    expect(args.tempData).toBe(null)
    expect(args.isolateMisuse).toBe(true)
  })

  it('parseArgs：--temp-data= 仅空白等号值 → isolateMisuse', async () => {
    const parseArgs = await parse()
    const args = parseArgs(['--prod', '--temp-data=   '])
    expect(args.tempDataRequested).toBe(true)
    expect(args.tempData).toBe(null)
    expect(args.isolateMisuse).toBe(true)
  })

  it('parseArgs：--temp-data 后跟独立空字符串 → isolateMisuse', async () => {
    const parseArgs = await parse()
    const args = parseArgs(['--prod', '--temp-data', ''])
    expect(args.tempDataRequested).toBe(true)
    expect(args.tempData).toBe(null)
    expect(args.isolateMisuse).toBe(true)
  })

  it('parseArgs：--temp-data 后跟独立空白字符串 → isolateMisuse', async () => {
    const parseArgs = await parse()
    const args = parseArgs(['--prod', '--temp-data', '    '])
    expect(args.tempDataRequested).toBe(true)
    expect(args.tempData).toBe(null)
    expect(args.isolateMisuse).toBe(true)
  })

  it('parseArgs：--temp-data 后跟另一个选项 → isolateMisuse（不把 --smoke 当路径）', async () => {
    const parseArgs = await parse()
    const args = parseArgs(['--prod', '--temp-data', '--smoke'])
    expect(args.tempDataRequested).toBe(true)
    expect(args.tempData).toBe(null)
    expect(args.isolateMisuse).toBe(true)
    // 后续选项仍被识别为 smoke（但整体 misuse 拒绝启动）
    expect(args.smoke).toBe(true)
  })

  it('parseArgs：--temp-data 后跟 --prod → isolateMisuse', async () => {
    const parseArgs = await parse()
    const args = parseArgs(['--prod', '--temp-data', '--prod'])
    expect(args.tempDataRequested).toBe(true)
    expect(args.tempData).toBe(null)
    expect(args.isolateMisuse).toBe(true)
  })

  it('parseArgs：非绝对路径 → isolateMisuse', async () => {
    const parseArgs = await parse()
    const args = parseArgs(['--prod', '--temp-data', 'relative/path'])
    expect(args.tempDataRequested).toBe(true)
    expect(args.tempData).toBe(null)
    expect(args.isolateMisuse).toBe(true)
  })

  it('parseArgs：GRM_TEMP_DATA_ROOT 存在但为空 → isolateMisuse', async () => {
    const parseArgs = await parse()
    const prev = process.env.GRM_TEMP_DATA_ROOT
    delete process.env.GRM_TEMP_DATA_ROOT
    process.env.GRM_TEMP_DATA_ROOT = ''
    try {
      const args = parseArgs(['--prod'])
      expect(args.tempDataRequested).toBe(true)
      expect(args.tempData).toBe(null)
      expect(args.isolateMisuse).toBe(true)
    } finally {
      if (prev === undefined) delete process.env.GRM_TEMP_DATA_ROOT
      else process.env.GRM_TEMP_DATA_ROOT = prev
    }
  })

  it('parseArgs：GRM_TEMP_DATA_ROOT 只有空白 → isolateMisuse', async () => {
    const parseArgs = await parse()
    const prev = process.env.GRM_TEMP_DATA_ROOT
    delete process.env.GRM_TEMP_DATA_ROOT
    process.env.GRM_TEMP_DATA_ROOT = '    '
    try {
      const args = parseArgs(['--prod'])
      expect(args.tempDataRequested).toBe(true)
      expect(args.tempData).toBe(null)
      expect(args.isolateMisuse).toBe(true)
    } finally {
      if (prev === undefined) delete process.env.GRM_TEMP_DATA_ROOT
      else process.env.GRM_TEMP_DATA_ROOT = prev
    }
  })

  it('parseArgs：GRM_TEMP_DATA_ROOT 为有效绝对路径 → tempData 设置且无 misuse；CLI 覆盖 env', async () => {
    const parseArgs = await parse()
    const root = resolve(tmp('env-valid'))
    const prev = process.env.GRM_TEMP_DATA_ROOT
    delete process.env.GRM_TEMP_DATA_ROOT
    process.env.GRM_TEMP_DATA_ROOT = root
    try {
      const args = parseArgs(['--prod'])
      expect(args.tempDataRequested).toBe(true)
      expect(args.tempData).toBe(root)
      expect(args.isolateMisuse).toBe(false)
      // CLI 优先
      const cliRoot = resolve(tmp('cli-valid'))
      const args2 = parseArgs(['--prod', '--temp-data', cliRoot])
      expect(args2.tempData).toBe(cliRoot)
      expect(args2.isolateMisuse).toBe(false)
    } finally {
      if (prev === undefined) delete process.env.GRM_TEMP_DATA_ROOT
      else process.env.GRM_TEMP_DATA_ROOT = prev
    }
  })

  it('parseArgs：Windows/含空格/Unicode 绝对路径合法且不会误伤', async () => {
    const parseArgs = await parse()
    const sp = resolve(tmp('my temp data 测 试'))
    const args = parseArgs(['--prod', '--temp-data', sp])
    expect(args.tempData).toBe(sp)
    expect(args.isolateMisuse).toBe(false)
    expect(args.electronArgs).toEqual([])
  })
  it('真实 CLI：全部无效隔离输入（空/空白/后续选项/非绝对/环境变量空）→ 退出码 2 且不启动 Electron', async () => {
    const electronBin = writeFake('electron-success.cjs', FAKE_ELECTRON_SUCCESS)
    const cases: Array<{ args: string[]; env?: Record<string, string> }> = [
      { args: ['--prod', '--temp-data='] },
      { args: ['--prod', '--temp-data=   '] },
      { args: ['--prod', '--temp-data', ''] },
      { args: ['--prod', '--temp-data', '    '] },
      { args: ['--prod', '--temp-data', '--smoke'] },
      { args: ['--prod', '--temp-data', '--prod'] },
      { args: ['--prod', '--temp-data', 'relative/path'] },
      { args: ['--prod'], env: { GRM_TEMP_DATA_ROOT: '' } },
      { args: ['--prod'], env: { GRM_TEMP_DATA_ROOT: '    ' } },
    ]
    // 1) 有效绝对路径对照组：必须能正常注入（证明误伤不适用于合法用法，已由上方合法用例覆盖）
    for (const c of cases) {
      const result = await runLauncher(c.args, { GRM_ELECTRON_BIN: electronBin, ...(c.env || {}) })
      expect(result.code, 'code for ' + c.args.join(' ')).toBe(2)
      // --temp-data --smoke 会同时触发 smoke fail-closed（另一条明确错误），二者均为拒绝启动；只断言退出码与不启动 Electron
      expect(result.output).toContain('拒绝启动')
      expect(result.output).not.toContain('FAKE_ELECTRON_STARTED')
    }
  })

  it('真实 CLI：GRM_TEMP_DATA_ROOT 为有效绝对路径 → 正常启动且正确注入（不误伤合法用法）', async () => {
    const port = 20000 + Math.floor(Math.random() * 10000)
    const tempDataDir = resolve(tmp('env-valid-real'))
    const dumpFile = join(tmp('env-valid-dump.json'))
    const viteBin = writeFake('vite-ready.cjs', FAKE_VITE_READY)
    const electronBin = writeFake('electron-record.cjs', FAKE_ELECTRON_RECORD)
    const result = await runLauncher(['--port', String(port), '--timeout', '8000'], {
      GRM_DEV_SERVER_BIN: viteBin,
      GRM_FAKE_PORT: String(port),
      GRM_ELECTRON_BIN: electronBin,
      GRM_ENV_DUMP_FILE: dumpFile,
      GRM_TEMP_DATA_ROOT: tempDataDir,
    })
    expect(result.code).toBe(0)
    expect(result.output).toContain('FAKE_ELECTRON_RECORDED')
    const dumped = JSON.parse(readFileSync(dumpFile, 'utf8'))
    expect(dumped.tempData).toBe(tempDataDir)
    expect(dumped.runAsNode).toBe('<removed>')
  })
})

