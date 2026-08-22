'use strict'
/**
 * Round 21A：验证式 Electron 原生模块构建。
 *
 * 背景：electron-rebuild 通过 prebuild-install 为 better-sqlite3 下载预编译二进制；
 * 当缓存缺失且网络下载失败时，electron-rebuild 会**静默回退到 node-gyp**，
 * 用系统 Node 头编译出 NODE_MODULE_VERSION=137 的产物（而 Electron 29 需要 121），
 * 导致 Electron 启动时数据库迁移失败、应用无法打开。这是真实启动链的脆弱点。
 *
 * 本脚本的做法：
 *   1. 直接用 prebuild-install --runtime=electron --target=<electron版本> 安装 better-sqlite3。
 *   2. 用真实 Electron 探针**验证** ABI（打开 :memory: 数据库）。
 *   3. 探针失败时回退 electron-rebuild，再验证一次。
 *   4. 仍失败则退出非零并给出明确指引 —— 绝不静默产出错误 ABI。
 *
 * 用法：
 *   node scripts/ensure-electron-native.cjs
 */

const { spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const { resolveElectronExecutable } = require('./lib/electron-resolve.cjs')

const ELECTRON_PKG = path.join(ROOT, 'node_modules', 'electron', 'package.json')
const BETTER_SQLITE3_DIR = path.join(ROOT, 'node_modules', 'better-sqlite3')
const PREBUILD_INSTALL = path.join(ROOT, 'node_modules', 'prebuild-install', 'bin.js')
const ELECTRON_REBUILD_CLI = path.join(ROOT, 'node_modules', 'electron-rebuild', 'lib', 'src', 'cli.js')

function getElectronVersion() {
  if (!fs.existsSync(ELECTRON_PKG)) {
    throw new Error(`找不到 ${ELECTRON_PKG}，请执行 npm install`)
  }
  return require(ELECTRON_PKG).version
}

function run(cmd, args, opts = {}) {
  const env = { ...process.env, ...(opts.env || {}) }
  // 关键：即使调用方删除了该键，spread 也不会移除第一次展开的值；这里显式清除，
  // 避免 ELECTRON_RUN_AS_NODE=1 让 electron.exe 以纯 Node 运行导致探针失败。
  delete env.ELECTRON_RUN_AS_NODE
  const result = spawnSync(cmd, args, {
    cwd: opts.cwd || ROOT,
    encoding: 'utf8',
    stdio: opts.stdio || ['ignore', 'pipe', 'pipe'],
    env,
  })
  return result
}

/**
 * 用真实 Electron 验证 better-sqlite3 ABI。
 * @returns {boolean}
 */
function probeElectronAbi() {
  // 探针必须位于项目根目录内，require('better-sqlite3') 才能解析到本项目 node_modules
  const probePath = path.join(ROOT, `.grm-abi-probe-${process.pid}.js`)
  fs.writeFileSync(probePath, `const { app } = require('electron')
app.whenReady().then(() => {
  let ok = false
  try {
    const Database = require('better-sqlite3')
    const db = new Database(':memory:')
    db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY)')
    ok = true
  } catch (e) {
    process.stderr.write('ABI_PROBE_FAIL ' + String((e && e.message) || e))
  }
  process.stdout.write(ok ? 'ABI_PROBE_OK' : 'ABI_PROBE_FAIL')
  app.exit(ok ? 0 : 1)
})
`)
  try {
    let electronPath
    try {
      electronPath = resolveElectronExecutable(ROOT).path
    } catch (err) {
      process.stdout.write('ABI_PROBE_FAIL ' + err.message)
      return false
    }
    const userData = path.join(os.tmpdir(), `grm-abi-probe-${process.pid}-ud`)
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    const result = run(electronPath, [probePath, '--user-data-dir=' + userData], { env })
    const out = String(result.stdout || '')
    return out.includes('ABI_PROBE_OK')
  } finally {
    try { fs.rmSync(probePath, { force: true }) } catch (_) { /* 忽略 */ }
  }
}

/** 直接用 prebuild-install 安装 electron-ABI 预编译二进制 */
function runPrebuildInstall(electronVersion) {
  if (!fs.existsSync(PREBUILD_INSTALL)) return false
  if (!fs.existsSync(BETTER_SQLITE3_DIR)) return false
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const result = run(process.execPath, [
    PREBUILD_INSTALL,
    `--runtime=electron`,
    `--target=${electronVersion}`,
    `--arch=${process.arch}`,
    `--platform=${process.platform}`,
    '--tag-prefix=v',
  ], { cwd: BETTER_SQLITE3_DIR, env })
  return result.status === 0
}

/** 回退：electron-rebuild */
function runElectronRebuild() {
  if (!fs.existsSync(ELECTRON_REBUILD_CLI)) return false
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const result = run(process.execPath, [ELECTRON_REBUILD_CLI], { env })
  return result.status === 0
}

function main() {
  let electronVersion
  try {
    electronVersion = getElectronVersion()
  } catch (err) {
    console.error('[ensure-electron-native] ' + err.message)
    process.exit(1)
  }
  console.log(`[ensure-electron-native] Electron ${electronVersion}，确保 better-sqlite3 为 Electron ABI...`)

  const steps = [
    { name: 'prebuild-install(electron)', fn: () => runPrebuildInstall(electronVersion) },
    { name: 'electron-rebuild(回退)', fn: () => runElectronRebuild() },
  ]

  for (const step of steps) {
    if (probeElectronAbi()) {
      console.log('[ensure-electron-native] ABI 验证通过（better-sqlite3 可在 Electron 下加载）')
      process.exit(0)
    }
    console.log(`[ensure-electron-native] 尝试 ${step.name} ...`)
    try {
      const ok = step.fn()
      if (!ok) {
        console.warn(`[ensure-electron-native] ${step.name} 未成功（网络/缓存问题），继续下一步`)
      }
    } catch (err) {
      console.warn(`[ensure-electron-native] ${step.name} 抛出异常: ${err.message}`)
    }
    if (probeElectronAbi()) {
      console.log('[ensure-electron-native] ABI 验证通过（better-sqlite3 可在 Electron 下加载）')
      process.exit(0)
    }
  }

  console.error(
    '[ensure-electron-native] 无法为 Electron 构建可用的 better-sqlite3。\n' +
    '原因通常是 prebuild-install 未能下载 Electron 预编译二进制（网络受限）。\n' +
    '请先确认可以访问 https://github.com/WiseLibs/better-sqlite3/releases 的预编译资源，\n' +
    '或在可联网环境下执行 `node scripts/ensure-electron-native.cjs`。\n' +
    '在此之前，Electron 应用无法打开数据库，禁止静默启动。'
  )
  process.exit(1)
}

if (require.main === module) {
  main()
}

module.exports = { probeElectronAbi, runPrebuildInstall, runElectronRebuild, main }
