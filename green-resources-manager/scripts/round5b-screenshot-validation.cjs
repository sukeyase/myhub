/**
 * Round 5B 截图安全校验模块（无 Electron 副作用，纯 Node）
 *
 * 被 scripts/round5b-screenshot-main.js 复用，且可被 Vitest 直接测试。
 * 职责：
 * - R5B_TEMP_DIR：必须是系统临时目录（os.tmpdir()）下的独立子目录，
 *   明确拒绝项目根目录 / 项目内任意目录 / 项目 SaveData / 用户真实 SaveData /
 *   用户主目录 / 文件系统根目录。
 * - R5B_OUT_DIR：必须与白名单输出目录（规范化后）完全一致，不允许任意输出目录。
 * - R5B_DIST_INDEX：绝对路径，指向项目构建产物 dist/index.html，必须是已存在普通文件。
 * - R5B_SHOTS：必须是 JSON 数组；逐项校验 file / theme / locale / width / height /
 *   zoom / route / 面板状态。写入前用 path.resolve(outDir, cfg.file) 再确认父目录。
 * - 任意失败返回 { ok:false, error }；调用方据此立即以非 0 状态终止。
 * - 本模块绝不触碰真实 SaveData / database.db；不做任何删除或递归清理。
 */
'use strict'
const path = require('path')
const fs = require('fs')
const os = require('os')

// ---------------------------------------------------------------------------
// 白名单
// ---------------------------------------------------------------------------
const THEMES = ['a', 'b', 'd']
const LOCALES = ['zh-CN', 'zh-TW', 'en', 'ja']
const ZOOMS = [100, 125, 150, 200]
// 面板状态只允许预定义值（脚本实际支持的动作值；undefined = 不操作）
const LEFT_PANEL_STATES = ['hidden']
const RIGHT_PANEL_STATES = ['open']
const SIDEBAR_STATES = ['hidden']
const MODES = ['light', 'dark', 'system']

const MIN_DIM = 320
const MAX_DIM = 4096

// 文件名：只允许安全 ASCII 字母/数字/下划线/连字符 + 小写 .png 后缀。
// 该正则天然拒绝 / \ : .. URL 绝对路径 空格 等。
const SAFE_FILENAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.png$/

// 安全 hash 路由：#/ 开头，路径段仅 ASCII 字母/数字/连字符/斜杠（拒绝 . .. 空格 反斜杠），
// 查询串排除 # 与空白（允许 URL 编码或 UTF-8 值，如 ?q=游戏）。
// 附加协议检查拒绝 javascript: data: file: https?:；整体以 #/ 开头天然排除任意 URL。
const SAFE_ROUTE_RE = /^#\/[A-Za-z0-9][A-Za-z0-9/_\-]*(?:\?[^#\s]*)?$/

// 白名单输出目录：deepseek-tasks/results/round5b-screenshots（与本仓库同级目录）。
// 唯一允许的 R5B_OUT_DIR 目标；经 path.resolve 规范化后比较（Windows 大小写不敏感）。
const ALLOWED_OUT_DIR = path.resolve(__dirname, '..', '..', 'deepseek-tasks', 'results', 'round5b-screenshots')

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------
function err(error) {
  return { ok: false, error }
}

function samePath(a, b) {
  const ra = path.resolve(a)
  const rb = path.resolve(b)
  if (ra === rb) return true
  if (process.platform === 'win32') return ra.toLowerCase() === rb.toLowerCase()
  return false
}

/** child 是否位于 parent 之内（不含相等）。 */
function isUnder(child, parent) {
  const rc = path.resolve(child)
  const rp = path.resolve(parent)
  const base = process.platform === 'win32' ? rp.toLowerCase() : rp
  const target = process.platform === 'win32' ? rc.toLowerCase() : rc
  if (target === base) return false
  return target.startsWith(base + path.sep)
}

/**
 * 禁止目录：项目根 / 项目 SaveData / 用户真实 SaveData → 拒绝“等于或位于其内”。
 * 用户主目录 / 文件系统根目录 → 只拒绝“等于”（系统临时目录本就在主目录与根目录之下，
 * 位于其中是正常且允许的；但 tempRoot 本身绝不能是主目录或根目录）。
 */
function buildForbiddenRoots(opts) {
  const inside = []
  const equalOnly = []
  const projectRoot = opts.projectRoot ? path.resolve(opts.projectRoot) : null
  if (projectRoot) {
    inside.push(projectRoot)
    inside.push(path.join(projectRoot, 'SaveData')) // 项目 SaveData
  }
  const saveDataPaths = Array.isArray(opts.saveDataPaths) ? opts.saveDataPaths : []
  for (const p of saveDataPaths) {
    if (typeof p === 'string' && p.trim() !== '') inside.push(path.resolve(p))
  }
  equalOnly.push(os.homedir()) // 用户主目录（只拒绝等于）
  const fsRoot = projectRoot ? path.parse(projectRoot).root : path.parse(process.cwd()).root
  equalOnly.push(fsRoot) // 文件系统根目录（只拒绝等于）
  return { inside, equalOnly }
}

// ---------------------------------------------------------------------------
// R5B_SHOTS
// ---------------------------------------------------------------------------
function parseShots(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return err('R5B_SHOTS 缺失或为空')
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch (e) {
    return err('R5B_SHOTS 不是合法 JSON: ' + String((e && e.message) || e))
  }
  if (!Array.isArray(parsed)) return err('R5B_SHOTS 必须是 JSON 数组')
  return { ok: true, configs: parsed }
}

function validateShotConfig(cfg) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return err('截图配置必须是对象')

  // file：只允许安全 ASCII 文件名 + .png；显式拒绝斜杠/反斜杠/.. / 冒号 / URL / 绝对路径
  if (typeof cfg.file !== 'string') return err('cfg.file 必须是字符串')
  if (!SAFE_FILENAME_RE.test(cfg.file)) {
    return err('cfg.file 只允许安全 ASCII 文件名 + .png 后缀')
  }
  if (/[\\/]/.test(cfg.file)) return err('cfg.file 不允许包含 / 或 \\')
  if (cfg.file.includes('..')) return err('cfg.file 不允许包含 ..')
  if (cfg.file.includes(':')) return err('cfg.file 不允许包含冒号（拒绝 URL / 盘符）')
  if (/^(?:https?:|data:|file:|javascript:)/i.test(cfg.file)) return err('cfg.file 不允许 URL / data / file / javascript 协议')
  if (path.isAbsolute(cfg.file)) return err('cfg.file 不允许绝对路径')

  // theme
  if (cfg.theme !== undefined && !THEMES.includes(cfg.theme)) return err('cfg.theme 只允许 a | b | d')

  // locale
  if (cfg.locale !== undefined && !LOCALES.includes(cfg.locale)) return err('cfg.locale 只允许 zh-CN | zh-TW | en | ja')

  // width / height：有限整数且在合理范围
  for (const k of ['width', 'height']) {
    const val = cfg[k]
    if (typeof val !== 'number' || !Number.isFinite(val) || !Number.isInteger(val)) {
      return err(`cfg.${k} 必须是有限整数`)
    }
    if (val < MIN_DIM || val > MAX_DIM) return err(`cfg.${k} 超出合理范围 [${MIN_DIM}, ${MAX_DIM}]`)
  }

  // zoom：只允许任务需要的 100 / 125 / 150 / 200
  if (cfg.zoom !== undefined && !ZOOMS.includes(cfg.zoom)) return err('cfg.zoom 只允许 100 | 125 | 150 | 200')

  // route：只允许本项目规定的安全 hash 路由，不允许脚本 / 协议 / 任意 URL
  if (cfg.route !== undefined) {
    if (typeof cfg.route !== 'string') return err('cfg.route 必须是字符串')
    if (!SAFE_ROUTE_RE.test(cfg.route)) return err('cfg.route 不是安全 hash 路由')
    if (/javascript:|data:|file:|https?:/i.test(cfg.route)) return err('cfg.route 含危险协议')
  }

  // 面板状态只能使用预定义值
  if (cfg.leftPanel !== undefined && !LEFT_PANEL_STATES.includes(cfg.leftPanel)) {
    return err('cfg.leftPanel 只允许预定义值 hidden')
  }
  if (cfg.rightPanel !== undefined && !RIGHT_PANEL_STATES.includes(cfg.rightPanel)) {
    return err('cfg.rightPanel 只允许预定义值 open')
  }
  if (cfg.sidebar !== undefined && !SIDEBAR_STATES.includes(cfg.sidebar)) {
    return err('cfg.sidebar 只允许预定义值 hidden')
  }
  if (cfg.mode !== undefined && !MODES.includes(cfg.mode)) return err('cfg.mode 只允许 light | dark | system')
  if (cfg.settleMs !== undefined && (typeof cfg.settleMs !== 'number' || !Number.isFinite(cfg.settleMs) || cfg.settleMs <= 0)) {
    return err('cfg.settleMs 必须是正整数')
  }

  return { ok: true }
}

function validateShots(raw) {
  const p = parseShots(raw)
  if (!p.ok) return p
  // 空数组 = 0 张截图也会被当作成功 → 假阳性；必须拒绝
  if (p.configs.length === 0) {
    return { ok: false, error: 'R5B_SHOTS 至少需要一个截图配置' }
  }
  const errors = []
  for (let i = 0; i < p.configs.length; i++) {
    const r = validateShotConfig(p.configs[i])
    if (!r.ok) errors.push({ index: i, error: r.error })
  }
  if (errors.length > 0) return { ok: false, error: '截图配置校验失败', errors }
  return { ok: true, configs: p.configs }
}

// ---------------------------------------------------------------------------
// R5B_TEMP_DIR
// ---------------------------------------------------------------------------
function resolveTempRoot(raw, opts = {}) {
  if (typeof raw !== 'string' || raw.trim() === '') return err('R5B_TEMP_DIR 缺失或为空')
  const resolved = path.resolve(raw)
  const sysTemp = path.resolve(os.tmpdir())

  // 必须位于系统临时目录之下（独立子目录，不能是临时目录本身）
  if (resolved === sysTemp || !isUnder(resolved, sysTemp)) {
    return err('R5B_TEMP_DIR 必须解析为系统临时目录下的独立子目录: ' + sysTemp)
  }

  // 明确拒绝：项目根目录 / 项目内任意目录 / 项目 SaveData / 用户真实 SaveData /
  // 用户主目录 / 文件系统根目录
  const forbidden = buildForbiddenRoots(opts)
  for (const f of forbidden.inside) {
    if (samePath(resolved, f) || isUnder(resolved, f)) {
      return err('R5B_TEMP_DIR 位于禁止目录内: ' + f)
    }
  }
  for (const f of forbidden.equalOnly) {
    if (samePath(resolved, f)) {
      return err('R5B_TEMP_DIR 不得等于禁止目录: ' + f)
    }
  }

  return { ok: true, tempRoot: resolved, userDataDir: path.join(resolved, 'userData') }
}

// ---------------------------------------------------------------------------
// R5B_OUT_DIR
// ---------------------------------------------------------------------------
function resolveOutDir(raw, allowedOutDir) {
  if (typeof raw !== 'string' || raw.trim() === '') return err('R5B_OUT_DIR 缺失或为空')
  if (typeof allowedOutDir !== 'string' || allowedOutDir.trim() === '') return err('缺少白名单输出目录')
  const resolved = path.resolve(raw)
  const allowed = path.resolve(allowedOutDir)
  if (!samePath(resolved, allowed)) {
    return err('R5B_OUT_DIR 必须与白名单输出目录（规范化后完全相同）: ' + allowed)
  }
  return { ok: true, outDir: resolved }
}

// ---------------------------------------------------------------------------
// R5B_DIST_INDEX
// ---------------------------------------------------------------------------
function resolveDistIndex(raw, projectRoot) {
  if (typeof raw !== 'string' || raw.trim() === '') return err('R5B_DIST_INDEX 缺失或为空')
  if (!path.isAbsolute(raw)) return err('R5B_DIST_INDEX 必须是绝对路径')
  if (typeof projectRoot !== 'string' || projectRoot.trim() === '') return err('缺少项目根目录')
  const resolved = path.resolve(raw)
  const expected = path.resolve(projectRoot, 'dist', 'index.html')
  if (!samePath(resolved, expected)) {
    return err('R5B_DIST_INDEX 必须指向项目构建产物 dist/index.html: ' + expected)
  }
  let st
  try {
    st = fs.statSync(resolved)
  } catch (_) {
    return err('R5B_DIST_INDEX 不存在: ' + resolved)
  }
  if (!st.isFile()) return err('R5B_DIST_INDEX 不是普通文件')
  return { ok: true, index: resolved }
}

// ---------------------------------------------------------------------------
// 截图输出路径：path.resolve(outDir, cfg.file) 后再确认父目录
// ---------------------------------------------------------------------------
function resolveShotOutPath(outDir, cfg) {
  const v = validateShotConfig(cfg)
  if (!v.ok) return v
  if (typeof outDir !== 'string' || outDir.trim() === '') return err('outDir 缺失或为空')
  const out = path.resolve(outDir, cfg.file)
  const parent = path.dirname(out)
  const allowed = path.resolve(outDir)
  if (!samePath(parent, allowed)) {
    return err('截图输出路径父目录与规范化输出目录不一致，拒绝目录穿越')
  }
  return { ok: true, out }
}

module.exports = {
  THEMES,
  LOCALES,
  ZOOMS,
  ALLOWED_OUT_DIR,
  parseShots,
  validateShotConfig,
  validateShots,
  resolveTempRoot,
  resolveOutDir,
  resolveDistIndex,
  resolveShotOutPath,
}
