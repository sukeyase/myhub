/**
 * Round 5B 截图主进程（仅视觉验收）— 失败关闭（fail-closed）安全版
 *
 * 安全不变式：
 * - 不加载项目 electron/main.js（避免 better-sqlite3 原生模块 ABI 问题）。
 * - 不 require better-sqlite3；preload 全部数据/文件/导入/删除/分类/资源写操作保持纯 mock，绝不落盘。
 * - 所有环境变量 + 截图配置校验（纯函数，见 round5b-screenshot-validation.cjs）在创建任何
 *   BrowserWindow 之前完成；任意失败 → 结构化错误 + app.exit(1) 立即终止。
 * - 隔离步骤（app.setPath('userData', 临时根/userData) → 校验 getPath 一致 →
 *   process.chdir(临时根) → 校验 cwd 一致）完成前绝不进入 app.whenReady 窗口阶段。
 * - 只有全部校验与隔离通过后才允许 new BrowserWindow。
 * - 任一截图失败 → 最终退出码非 0；成功与失败路径都关闭全部窗口。
 * - 绝不触碰真实 SaveData / database.db；不做任何递归删除或清理。
 * - 页面经 hash 路由导航；缩放经 webContents.setZoomFactor（仅应用缩放模拟，不等价真实 Windows DPI）。
 */
const { app, BrowserWindow, nativeTheme } = require('electron')
const path = require('path')
const fs = require('fs')
const validation = require('./round5b-screenshot-validation.cjs')

const PROJECT_ROOT = path.resolve(__dirname, '..')
const PRELOAD = path.join(__dirname, 'round5b-screenshot-preload.js')
// 覆盖 setPath 之前取得的真实 userData 根，用于拒绝“用户真实 SaveData”
const REAL_USER_DATA_ROOT = app.getPath('userData')

function pathEqual(a, b) {
  const ra = path.resolve(a)
  const rb = path.resolve(b)
  if (ra === rb) return true
  return process.platform === 'win32' && ra.toLowerCase() === rb.toLowerCase()
}

function exitFailure(errors) {
  console.error('[screenshot] ' + JSON.stringify({ ok: false, phase: 'startup', errors }))
  app.exit(1)
}

// ── 1. 环境变量 + 配置校验（纯函数；失败立即以非 0 状态退出，绝不进入窗口阶段） ──
const shots = validation.validateShots(process.env.R5B_SHOTS)
if (!shots.ok) exitFailure([shots.error])
// 第二层防御：即使校验模块异常返回空 configs，也必须立即失败（0 张截图不允许成功）
if (!Array.isArray(shots.configs) || shots.configs.length === 0) {
  exitFailure([{ code: 'EMPTY_SHOTS', error: 'R5B_SHOTS 至少需要一个截图配置' }])
}

const temp = validation.resolveTempRoot(process.env.R5B_TEMP_DIR, {
  projectRoot: PROJECT_ROOT,
  saveDataPaths: [
    path.join(PROJECT_ROOT, 'SaveData'), // 项目 SaveData
    path.join(REAL_USER_DATA_ROOT, 'SaveData'), // 用户真实 SaveData
  ],
})
if (!temp.ok) exitFailure([temp.error])

const out = validation.resolveOutDir(process.env.R5B_OUT_DIR, validation.ALLOWED_OUT_DIR)
if (!out.ok) exitFailure([out.error])

const dist = validation.resolveDistIndex(process.env.R5B_DIST_INDEX, PROJECT_ROOT)
if (!dist.ok) exitFailure([dist.error])

let outStat
try {
  outStat = fs.statSync(out.outDir)
} catch (_) {
  outStat = null
}
if (!outStat || !outStat.isDirectory()) {
  exitFailure([{ code: 'OUT_DIR_NOT_DIRECTORY', path: out.outDir }])
}

// ── 2. 隔离：userData → 临时根专用子目录；chdir → 临时根；任何不一致立即终止 ──
app.setPath('userData', temp.userDataDir)
const userDataActual = app.getPath('userData')
if (!pathEqual(userDataActual, temp.userDataDir)) {
  exitFailure([{ code: 'USERDATA_MISMATCH', expected: temp.userDataDir, actual: userDataActual }])
}

try {
  process.chdir(temp.tempRoot)
} catch (e) {
  exitFailure([{ code: 'CHDIR_FAILED', expected: temp.tempRoot, error: String((e && e.message) || e) }])
}
if (!pathEqual(process.cwd(), temp.tempRoot)) {
  exitFailure([{ code: 'CWD_MISMATCH', expected: temp.tempRoot, actual: process.cwd() }])
}

// 到此隔离完成。以下代码只在隔离完成后才可能执行到窗口创建。

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

async function runJs(win, code) {
  try {
    return await win.webContents.executeJavaScript(code)
  } catch (_) {
    return undefined
  }
}

/** 单张截图：只在 shoot 内创建窗口；任何失败抛出，由调用方统一关闭所有窗口。 */
async function shoot(cfg) {
  const mode = cfg.mode || 'light'
  nativeTheme.themeSource = mode === 'dark' ? 'dark' : mode === 'light' ? 'light' : 'system'

  const win = new BrowserWindow({
    width: cfg.width,
    height: cfg.height,
    show: false,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      sandbox: false,
      additionalArguments: [
        `--r5b-theme=${cfg.theme || 'a'}`,
        `--r5b-locale=${cfg.locale || 'zh-CN'}`,
      ],
    },
  })
  try {
    await win.loadFile(dist.index)
    await win.webContents.setZoomFactor((cfg.zoom || 100) / 100)
    // 等待应用初始化 + 首屏渲染稳定
    await sleep(cfg.settleMs || 2800)

    if (cfg.route) {
      await runJs(win, `location.hash = ${JSON.stringify(cfg.route)}`)
      await sleep(cfg.settleMs || 1400)
    }

    // 左右面板控制（AdaptiveWorkspaceShell：left/right overlay/expand）
    if (cfg.leftPanel === 'hidden') {
      await runJs(win, `document.querySelector('.adaptive-workspace-shell__toggle--left')?.click()`)
      await sleep(300)
    }
    if (cfg.rightPanel === 'open') {
      await runJs(win, `document.querySelector('.adaptive-workspace-shell__toggle--right')?.click()`)
      await sleep(500)
    }

    // 侧边栏显示/隐藏（App 主导航，仅 home 显示）
    if (cfg.sidebar === 'hidden') {
      await runJs(win, `document.querySelector('.app-sidebar-toggle')?.click()`)
      await sleep(400)
    }

    const image = await win.webContents.capturePage()
    // 写入前经 path.resolve(outDir, cfg.file) 再确认父目录与规范化输出目录完全一致
    const shotPath = validation.resolveShotOutPath(out.outDir, cfg)
    if (!shotPath.ok) throw new Error(shotPath.error)
    fs.writeFileSync(shotPath.out, image.toPNG())
    const size = fs.statSync(shotPath.out).size
    return { file: cfg.file, bytes: size }
  } finally {
    try {
      if (!win.isDestroyed()) win.destroy()
    } catch (_) {
      /* 已销毁 */
    }
  }
}

// ── 3. 只有通过全部校验与隔离后才允许注册窗口阶段 ──
app.whenReady().then(async () => {
  const results = []
  const errors = []
  for (const cfg of shots.configs) {
    try {
      results.push(await shoot(cfg))
    } catch (e) {
      errors.push({ file: cfg.file, error: String((e && e.message) || e) })
    }
  }
  // 成功与失败路径：确保所有窗口关闭
  for (const w of BrowserWindow.getAllWindows()) {
    try {
      if (!w.isDestroyed()) w.destroy()
    } catch (_) {
      /* 已销毁 */
    }
  }
  // 成功条件：无失败 且 结果数量等于配置数量 且 至少成功写入一张 PNG。
  // 不允许 0 张截图打印 ok:true 或以 0 退出（防止"0 张截图也成功"假阳性）。
  const ok = errors.length === 0 && results.length === shots.configs.length && results.length > 0
  console.log('R5B_SCREENSHOT_RESULT ' + JSON.stringify({ ok, okCount: results.length, failed: errors.length, configCount: shots.configs.length, results, errors }))
  // 任一截图失败 / 结果数量不符 / 0 张 → 非 0；不得打印整体成功或将视觉验收标记为完成
  app.exit(ok ? 0 : 1)
})
