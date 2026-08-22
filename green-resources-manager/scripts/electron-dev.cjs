#!/usr/bin/env node
'use strict'
/**
 * Round 21A：GreenResourcesManager 一键启动器。
 *
 * 目标：一条命令启动真实 Electron 桌面应用，不要求用户先打开浏览器页面。
 *
 * 用法：
 *   node scripts/electron-dev.cjs                      开发模式：自动启动 Vite，就绪后启动 Electron
 *   node scripts/electron-dev.cjs --prod               生产模式：直接加载 dist 构建产物
 *   node scripts/electron-dev.cjs --temp-data <目录>    使用临时数据根（数据隔离，不碰真实 SaveData）
 *   node scripts/electron-dev.cjs --smoke              冒烟测试模式（需配合 --temp-data，见 electron-smoke.cjs）
 *   node scripts/electron-dev.cjs --timeout <ms>       覆盖开发服务器就绪等待超时（默认 30000ms）
 *   node scripts/electron-dev.cjs -- --user-data-dir=<目录>   向 Electron 追加参数
 *
 * 环境变量：
 *   GRM_TEMP_DATA_ROOT  临时数据根（等价于 --temp-data）
 *   GRM_ELECTRON_BIN    覆盖 Electron 可执行文件（测试/诊断用；.js/.cjs 用 node 执行）
 *   GRM_DEV_SERVER_BIN  覆盖开发服务器命令（测试用）
 *
 * 关键修复：
 *   1. 启动前清除 ELECTRON_RUN_AS_NODE —— 该变量会让 electron.exe 以纯 Node 运行，
 *      导致 require('electron') 返回路径字符串、应用在 electron/main.js 立即崩溃。
 *   2. Electron 可执行路径经 electron-resolve 规范化读取（去除 path.txt 的 CR/LF 并校验存在）。
 *   3. 任一子进程失败 / 收到退出信号时清理全部子进程；任何失败路径返回非零退出码。
 */

const { spawn } = require('child_process')
const path = require('path')
const fs = require('fs')

const ROOT = path.resolve(__dirname, '..')
const { resolveElectronExecutable } = require('./lib/electron-resolve.cjs')
const { waitForServer } = require('./lib/wait-for-server.cjs')

const DEFAULT_PORT = 5173

function devUrl(port) {
  return `http://localhost:${port}`
}

function printHelp() {
  console.log(`
GreenResourcesManager 一键启动器

用法:
  node scripts/electron-dev.cjs                      开发模式（自动启动 Vite，就绪后启动 Electron）
  node scripts/electron-dev.cjs --prod               生产模式（直接加载 dist 构建产物）
  node scripts/electron-dev.cjs --temp-data <目录>    使用临时数据根（数据隔离）
  node scripts/electron-dev.cjs --smoke              冒烟测试模式（需配合 --temp-data）
  node scripts/electron-dev.cjs --timeout <ms>       覆盖开发服务器就绪等待超时
  node scripts/electron-dev.cjs -- --user-data-dir=<目录>   向 Electron 追加参数

环境变量:
  GRM_TEMP_DATA_ROOT  临时数据根（等价于 --temp-data）
  GRM_ELECTRON_BIN    覆盖 Electron 可执行文件（测试/诊断用）
  GRM_DEV_SERVER_BIN  覆盖开发服务器命令（测试用）
`)
}

/**
 * 解析命令行参数。
 * @param {string[]} argv process.argv.slice(2)
 * @returns {object|null} null 表示请求了 --help
 */
/**
 * 规范化并校验临时数据根输入（统一隔离模型的核心校验）。
 * 契约：必须是有效绝对路径（用 Node path API 校验，不手写 Windows 正则）。
 * 返回规范化后的绝对路径；null / 非 string / 空串 / 仅空白 / 非绝对路径 → null（视为无效隔离意图）。
 * 绝不“静默 trim 后回退真实路径”；无效即由调用方 isolateMisuse。
 */
function normalizeTempDataInput(raw) {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (trimmed.length === 0) return null
  if (!path.isAbsolute(trimmed)) return null
  return path.resolve(trimmed)
}

function parseArgs(argv) {
  // 统一临时数据隔离模型：
  //  - tempDataRequested：是否明确请求隔离（env 或 CLI）
  //  - tempData：校验后的有效绝对路径，或 null
  //  - isolateMisuse：请求隔离但没有有效路径（或放错位置），必须拒绝启动
  const envTempRaw = ('GRM_TEMP_DATA_ROOT' in process.env) ? process.env.GRM_TEMP_DATA_ROOT : null
  const args = {
    mode: 'dev',
    tempDataRequested: envTempRaw !== null,
    tempData: null,
    smoke: process.env.GRM_SMOKE_TEST === '1',
    port: DEFAULT_PORT,
    timeoutMs: 30000,
    electronArgs: [],
    isolateMisuse: false,
  }
  let afterSep = false
  let cliTempRaw = null
  let isolateMisuse = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (afterSep) {
      // fail-closed: --temp-data 出现在 -- 之后会被当成 Electron 普通参数, 隔离不生效
      if (a === '--temp-data' || a.startsWith('--temp-data=')) {
        args.tempDataRequested = true
        isolateMisuse = true
      }
      args.electronArgs.push(a)
      continue
    }
    if (a === '--') { afterSep = true; continue }
    if (a === '--prod') args.mode = 'prod'
    else if (a === '--dev') args.mode = 'dev'
    else if (a === '--smoke') args.smoke = true
    else if (a === '--temp-data') {
      args.tempDataRequested = true
      const nxt = argv[i + 1]
      // 后续值必须是有效路径值：不能为空串/空白/另一个选项/分隔符/缺失
      if (nxt !== undefined && nxt !== '--' && nxt.trim().length > 0 && !nxt.startsWith('-')) {
        cliTempRaw = nxt
        i++
      } else {
        isolateMisuse = true
      }
    }
    else if (a.startsWith('--temp-data=')) {
      args.tempDataRequested = true
      cliTempRaw = a.slice('--temp-data='.length)
    }
    else if (a === '--port' && argv[i + 1]) { args.port = Number(argv[++i]) || DEFAULT_PORT }
    else if (a.startsWith('--port=')) args.port = Number(a.slice('--port='.length)) || DEFAULT_PORT
    else if (a === '--timeout' && argv[i + 1]) args.timeoutMs = Number(argv[++i]) || 30000
    else if (a.startsWith('--timeout=')) args.timeoutMs = Number(a.slice('--timeout='.length)) || 30000
    else if (a === '--help' || a === '-h') { printHelp(); return null }
  }
  // 统一校验：请求隔离但最终无有效绝对路径 → isolateMisuse（不静默回退真实路径）
  if (args.tempDataRequested) {
    const raw = cliTempRaw !== null ? cliTempRaw : envTempRaw
    const valid = normalizeTempDataInput(raw)
    if (valid !== null) {
      args.tempData = valid
    } else {
      isolateMisuse = true
    }
  }
  args.isolateMisuse = isolateMisuse
  return args
}

/**
 * 构造 Electron 子进程环境变量。
 * 关键：清除 ELECTRON_RUN_AS_NODE；注入 NODE_ENV / GRM_TEMP_DATA_ROOT / GRM_SMOKE_TEST。
 * @param {object} args 解析后的启动参数
 * @returns {NodeJS.ProcessEnv}
 */
function buildElectronEnv(args) {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  env.NODE_ENV = args.mode === 'prod' ? 'production' : 'development'
  // 生产模式下强制 isDev=false（未打包源码也加载 dist 构建产物）
  if (args.mode === 'prod') env.GRM_FORCE_PRODUCTION = '1'
  if (args.tempData) env.GRM_TEMP_DATA_ROOT = path.resolve(args.tempData)
  if (args.smoke) env.GRM_SMOKE_TEST = '1'
  return env
}

/**
 * 启动开发服务器（Vite）。
 * @param {{ root: string }} opts
 * @returns {import('child_process').ChildProcess}
 */
function spawnVite(opts) {
  const root = opts.root || ROOT
  const bin = process.env.GRM_DEV_SERVER_BIN
  const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js')
  let cmd, cmdArgs
  if (bin) {
    if (/\.(?:js|cjs|mjs)$/i.test(bin)) { cmd = process.execPath; cmdArgs = [path.resolve(bin)] }
    else { cmd = path.resolve(bin); cmdArgs = [] }
  } else {
    if (!fs.existsSync(viteBin)) {
      throw new Error(`找不到 Vite: ${viteBin}，请先执行 npm install`)
    }
    cmd = process.execPath
    cmdArgs = [viteBin]
  }
  const child = spawn(cmd, cmdArgs, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] })
  child.on('error', (err) => {
    console.error('[electron-dev] 开发服务器启动失败:', err.message)
  })
  return child
}

/**
 * 启动 Electron。
 * @param {{ root: string, args: object }} opts
 * @returns {import('child_process').ChildProcess}
 */
function spawnElectron(opts) {
  const root = opts.root || ROOT
  const args = opts.args
  const resolved = resolveElectronExecutable(root)
  const electronArgs = [root, ...args.electronArgs]
  const env = buildElectronEnv(args)
  if (resolved.isNodeScript) {
    return spawn(process.execPath, [resolved.path, ...electronArgs], {
      cwd: root, stdio: ['ignore', 'inherit', 'inherit'], env,
    })
  }
  return spawn(resolved.path, electronArgs, {
    cwd: root, stdio: ['ignore', 'inherit', 'inherit'], env,
  })
}

function createSession() {
  const children = new Set()
  return {
    children,
    add(child) {
      children.add(child)
      child.once('exit', () => children.delete(child))
      return child
    },
    killAll(signal) {
      for (const c of [...children]) {
        try { if (!c.killed) c.kill(signal) } catch (_) { /* 已退出 */ }
      }
    },
    size() { return children.size },
  }
}

/**
 * 执行一次完整启动（可独立调用，便于测试）。
 * @param {object|null} cliArgs 解析后的参数（null 则从 process.argv 解析）
 * @param {{ root?: string, session?: ReturnType<typeof createSession>, log?: Console }} [opts]
 * @returns {Promise<number>} 退出码
 */
async function runLaunch(cliArgs, opts = {}) {
  const root = opts.root || ROOT
  const session = opts.session || createSession()
  const log = opts.log || console
  const args = cliArgs || parseArgs(process.argv.slice(2))
  if (!args) return 0

  // fail-closed：冒烟测试必须显式提供临时数据根，防止访问真实 SaveData
  if (args.smoke && !args.tempData) {
    log.error('[electron-dev] GRM_SMOKE_TEST 模式必须提供 --temp-data / GRM_TEMP_DATA_ROOT，拒绝启动（防止访问真实 SaveData）')
    return 2
  }

  // fail-closed: --temp-data 放到 -- 之后或缺值, 隔离不会生效, 不得回退真实 SaveData
  if (args.isolateMisuse) {
    log.error('[electron-dev] 已请求临时数据隔离（--temp-data / GRM_TEMP_DATA_ROOT）但没有有效绝对临时数据根（空值、仅空白、后续为另一选项、位于 -- 之后、非绝对路径等）; 数据隔离不会生效, 拒绝启动（防止访问真实 SaveData）')
    return 2
  }

  // 生产模式校验构建产物存在
  if (args.mode === 'prod') {
    const indexPath = path.join(root, 'dist', 'index.html')
    if (!fs.existsSync(indexPath)) {
      log.error(`[electron-dev] 生产模式缺少构建产物: ${indexPath}\n请先执行 npm run build`)
      return 1
    }
  }

  // 开发模式：先启动 Vite 并等待就绪
  if (args.mode === 'dev') {
    const url = devUrl(args.port)
    let viteChild
    try {
      viteChild = session.add(spawnVite({ root }))
    } catch (err) {
      log.error(`[electron-dev] ${err.message}`)
      return 1
    }
    log.log(`[electron-dev] 等待开发服务器就绪: ${url} (timeout ${args.timeoutMs}ms)`)
    try {
      await waitForServer(url, { timeoutMs: args.timeoutMs })
      log.log('[electron-dev] 开发服务器就绪')
    } catch (err) {
      log.error(`[electron-dev] ${err.message}`)
      session.killAll('SIGTERM')
      return 1
    }
  }

  // 启动 Electron
  let electronChild
  try {
    electronChild = session.add(spawnElectron({ root, args }))
  } catch (err) {
    log.error(`[electron-dev] ${err.message}`)
    session.killAll('SIGTERM')
    return 1
  }
  log.log(`[electron-dev] 已启动 Electron (${args.mode === 'prod' ? '生产' : '开发'}模式, PID=${electronChild.pid})`)

  const exitCode = await new Promise((resolveExit) => {
    electronChild.once('exit', (code) => resolveExit(code == null ? 1 : code))
    electronChild.once('error', (err) => {
      log.error('[electron-dev] Electron 进程错误:', err.message)
      resolveExit(1)
    })
  })

  // Electron 退出后清理本轮创建的全部子进程（Vite 等）
  session.killAll('SIGTERM')
  log.log(`[electron-dev] Electron 已退出（code=${exitCode}），已清理子进程`)
  return exitCode
}

/**
 * 安装退出信号清理（SIGINT / SIGTERM）。
 * @param {ReturnType<typeof createSession>} session
 * @param {{ onSignal?: (sig: string) => void }} [handlers]
 * @returns {() => void} 卸载函数
 */
function installSignalHandlers(session, handlers = {}) {
  const onSignal = (sig) => {
    session.killAll(sig)
    if (handlers.onSignal) handlers.onSignal(sig)
    else process.exit(sig === 'SIGINT' ? 130 : 143)
  }
  const onSigint = () => onSignal('SIGINT')
  const onSigterm = () => onSignal('SIGTERM')
  process.on('SIGINT', onSigint)
  process.on('SIGTERM', onSigterm)
  return () => {
    process.removeListener('SIGINT', onSigint)
    process.removeListener('SIGTERM', onSigterm)
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args) process.exit(0)
  const session = createSession()
  const uninstall = installSignalHandlers(session)
  let code
  try {
    code = await runLaunch(args, { session })
  } catch (err) {
    console.error('[electron-dev] 未预期错误:', err && err.message)
    session.killAll('SIGTERM')
    code = 1
  } finally {
    uninstall()
  }
  process.exit(code)
}

if (require.main === module) {
  main()
}

module.exports = {
  parseArgs,
  buildElectronEnv,
  spawnVite,
  spawnElectron,
  runLaunch,
  installSignalHandlers,
  createSession,
  devUrl,
  ROOT,
}