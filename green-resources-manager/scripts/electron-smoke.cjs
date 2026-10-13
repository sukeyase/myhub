#!/usr/bin/env node
'use strict'
/**
 * Round 21A：真实 Electron smoke test。
 *
 * 在临时数据目录中启动真实 Electron（生产模式加载 dist 构建产物），验证：
 *   1. 主窗口成功创建（window-created）
 *   2. 主页面成功加载（page-loaded）
 *   3. preload 注入的关键 API 存在（page-loaded.preloadPresent === true）
 *   4. 数据库初始化/迁移成功（db-ready，指向临时数据根）
 *   5. 主进程没有未处理异常（main-error 缺失）
 *   6. 页面没有启动级致命错误（page-load-failed / renderer-gone 缺失）
 *   7. 应用能够正常退出（launcher 退出码 0）
 *   8. 真实 SaveData/database.db 的 SHA-256、大小、修改时间在测试前后不变
 *
 * 浏览器预览不算通过：本脚本必须启动真实 electron.exe。
 *
 * 用法：
 *   node scripts/electron-smoke.cjs [--timeout <ms>] [--keep-temp]
 *
 * 环境变量：
 *   GRM_SKIP_REBUILD=1  跳过 electron-rebuild（默认会对 better-sqlite3 重建到 Electron ABI）
 */

const { spawn } = require('child_process')
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const MARKER = '[GRM-SMOKE]'
const LAUNCHER = path.join(ROOT, 'scripts', 'electron-dev.cjs')
const REAL_DB = path.join(ROOT, 'SaveData', 'database.db')

const REQUIRED_MARKERS = ['app-ready', 'db-ready', 'window-created', 'page-loaded']
const FATAL_MARKERS = ['main-error', 'page-load-failed', 'renderer-gone']

function sha256(file) {
  if (!fs.existsSync(file)) return null
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function fileInfo(file) {
  if (!fs.existsSync(file)) return null
  const st = fs.statSync(file)
  return { size: st.size, mtimeMs: st.mtimeMs }
}

function parseArgs(argv) {
  const args = { timeoutMs: 60000, keepTemp: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--timeout' && argv[i + 1]) args.timeoutMs = Number(argv[++i]) || 60000
    else if (a.startsWith('--timeout=')) args.timeoutMs = Number(a.slice('--timeout='.length)) || 60000
    else if (a === '--keep-temp') args.keepTemp = true
    else if (a === '--help' || a === '-h') {
      console.log('用法: node scripts/electron-smoke.cjs [--timeout <ms>] [--keep-temp]')
      process.exit(0)
    }
  }
  return args
}

/** 递归删除目录（尽力而为） */
function removeDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch (_) { /* 清理失败不掩盖结果 */ }
}

/** 强制终止整棵进程树（Windows 用 taskkill /T /F；其它平台用进程组） */
function killTree(pid) {
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
    } else {
      try { process.kill(-pid, 'SIGKILL') } catch (_) { /* 已退出 */ }
    }
  } catch (_) { /* 已退出 */ }
}

/** 确保原生模块为 Electron ABI（验证式构建：失败时不会静默产出错误 ABI） */
function ensureElectronNative() {
  return new Promise((resolve, reject) => {
    const ensure = path.join(ROOT, 'scripts', 'ensure-electron-native.cjs')
    if (!fs.existsSync(ensure)) {
      reject(new Error(`找不到 ${ensure}，请检查项目完整性`))
      return
    }
    console.log('[smoke] 确保原生模块为 Electron ABI（验证式构建）...')
    const child = spawn(process.execPath, [ensure], { cwd: ROOT, stdio: 'inherit' })
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`ensure-electron-native 退出码 ${code}`))))
    child.on('error', (err) => reject(err))
  })
}

async function main() {
  const args = parseArgs(process.argv.slice(2))

  // 记录真实 SaveData 数据库的原始证据
  const beforeHash = sha256(REAL_DB)
  const beforeInfo = fileInfo(REAL_DB)
  console.log(`[smoke] 真实 SaveData 数据库前状态: ${beforeInfo ? `size=${beforeInfo.size} mtimeMs=${beforeInfo.mtimeMs}` : '(不存在)'}`)
  if (beforeHash) console.log(`[smoke] 真实 SaveData 数据库前 SHA-256: ${beforeHash}`)

  // 校验构建产物
  const indexPath = path.join(ROOT, 'dist', 'index.html')
  if (!fs.existsSync(indexPath)) {
    console.error('[smoke] 缺少构建产物 dist/index.html，请先执行 npm run build')
    process.exit(1)
  }

  // 确保原生模块为 Electron ABI（验证式构建；可跳过）
  if (process.env.GRM_SKIP_REBUILD !== '1') {
    try {
      await ensureElectronNative()
    } catch (err) {
      console.error('[smoke] 确保 Electron 原生模块失败:', err.message)
      process.exit(1)
    }
  }

  // 创建临时数据目录
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-smoke-'))
  console.log(`[smoke] 临时数据根: ${tempRoot}`)

  let launcher = null
  let output = ''
  let exited = false
  const exitPromise = new Promise((resolve) => {
    const launcherArgs = [
      LAUNCHER,
      '--prod',
      '--smoke',
      '--temp-data', tempRoot,
      '--', '--user-data-dir=' + path.join(tempRoot, 'chromium'),
    ]
    launcher = spawn(process.execPath, launcherArgs, {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env },
    })
    launcher.stdout.on('data', (d) => { output += d.toString(); process.stdout.write(d) })
    launcher.stderr.on('data', (d) => { output += d.toString(); process.stderr.write(d) })
    launcher.on('exit', (code, signal) => { exited = true; resolve({ code, signal }) })
    launcher.on('error', (err) => { exited = true; resolve({ code: 1, error: err.message }) })
  })

  const timeout = new Promise((resolve) => setTimeout(() => resolve({ code: null, timedOut: true }), args.timeoutMs))

  const result = await Promise.race([exitPromise, timeout])
  if (result.timedOut) {
    console.error(`[smoke] 超时（${args.timeoutMs}ms）：应用未在期限内退出`)
    if (launcher && launcher.pid) killTree(launcher.pid)
    // 给进程退出一点时间
    await new Promise((r) => setTimeout(r, 1500))
    if (!args.keepTemp) removeDir(tempRoot)
    process.exit(1)
  }
  if (result.error) {
    console.error('[smoke] 启动器进程错误:', result.error)
    if (!args.keepTemp) removeDir(tempRoot)
    process.exit(1)
  }

  // 解析标记
  const markers = []
  const lines = output.split(/\r?\n/)
  for (const line of lines) {
    const idx = line.indexOf(MARKER)
    if (idx === -1) continue
    const raw = line.slice(idx + MARKER.length)
    try { markers.push(JSON.parse(raw)) } catch (_) { /* 忽略不可解析行 */ }
  }
  const byName = {}
  for (const m of markers) { (byName[m.name] = byName[m.name] || []).push(m) }

  console.log('[smoke] 捕获标记:', markers.map((m) => m.name).join(', ') || '(无)')

  const failures = []
  for (const name of FATAL_MARKERS) {
    if (byName[name] && byName[name].length) {
      for (const m of byName[name]) failures.push(`${name}: ${JSON.stringify(m)}`)
    }
  }

  for (const name of REQUIRED_MARKERS) {
    if (!byName[name] || !byName[name].length) failures.push(`缺少必需标记: ${name}`)
  }

  const pageLoaded = byName['page-loaded'] && byName['page-loaded'][0]
  if (pageLoaded) {
    if (pageLoaded.preloadPresent !== true) {
      failures.push('page-loaded.preloadPresent !== true（preload 关键 API 未注入）')
    } else {
      console.log(`[smoke] preload API 已注入，共 ${(pageLoaded.apiKeys || []).length} 个键`)
    }
  }

  const consoleErrors = byName['renderer-console-error'] || []
  if (consoleErrors.length) {
    console.log(`[smoke] 渲染进程 console.error 计数: ${consoleErrors.length}`)
    for (const m of consoleErrors.slice(0, 10)) console.log('[smoke]   renderer-console-error:', m.message)
  }

  // 真实 SaveData 数据库后状态
  const afterHash = sha256(REAL_DB)
  const afterInfo = fileInfo(REAL_DB)
  console.log(`[smoke] 真实 SaveData 数据库后状态: ${afterInfo ? `size=${afterInfo.size} mtimeMs=${afterInfo.mtimeMs}` : '(不存在)'}`)
  if (afterHash) console.log(`[smoke] 真实 SaveData 数据库后 SHA-256: ${afterHash}`)

  if (beforeHash !== afterHash) {
    failures.push('真实 SaveData/database.db 的 SHA-256 在测试前后发生变化！')
  }
  if (JSON.stringify(beforeInfo) !== JSON.stringify(afterInfo)) {
    failures.push('真实 SaveData/database.db 的大小或修改时间在测试前后发生变化！')
  }

  // 应用正常退出
  if (result.code !== 0) {
    failures.push(`应用退出码非 0: ${result.code}${result.signal ? ` (signal=${result.signal})` : ''}`)
  }

  // 清理临时目录
  if (!args.keepTemp) {
    removeDir(tempRoot)
    console.log('[smoke] 已清理临时数据目录')
  }

  if (failures.length) {
    console.error('[smoke] FAIL')
    for (const f of failures) console.error('[smoke]   ✗ ' + f)
    process.exit(1)
  }
  console.log('[smoke] PASS — 真实 Electron 窗口 + 页面加载 + preload + 正常退出 + 临时数据隔离')
  process.exit(0)
}

main().catch((err) => {
  console.error('[smoke] 未预期错误:', err && err.stack)
  process.exit(1)
})
