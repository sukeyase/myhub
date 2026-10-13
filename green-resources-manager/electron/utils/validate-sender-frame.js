/**
 * IPC sender 主帧校验（Round 5B-Fix 7：按窗口绑定页面策略的角色 × 精确页面联合授权）
 *
 * 规则：
 * - 必须是顶层帧（frame.parent === null，Electron 29 WebFrameMain API）；
 * - sender 必须已由主进程窗口创建处登记（trusted-webcontents 严格 === 身份）；
 * - 每个窗口的**页面策略在登记时绑定到该 webContents 对象**（main/folder 为角色策略，
 *   pet/video 为创建窗口时确定的精确文件路径），避免全局角色→路径被后创建窗口覆盖或 TOCTOU；
 * - 开发环境 Vite 主入口：
 *   · main   → 只允许应用主入口 shell（pathname 为 / 或 /index.html），拒绝 /pet.html、
 *              /arbitrary.html、/@fs/...、/@id/...、/src/...、/node_modules/... 等；
 *   · folder → 应用主入口 shell + 合法 #/folder/... 路由（/ 、/pet.html、/#/settings 等拒绝）；
 *   · pet    → 只允许精确 /pet.html；
 *   · video  → 只允许创建窗口时确定的精确本地 video-player.html（file://，query 可保留）；
 * - 生产环境：
 *   · main   → 真实 dist/index.html；folder → 真实 index.html + #/folder/ 路由；
 *   · pet    → 登记时绑定的真实 pet.html；video → 登记时绑定的真实 video-player.html；
 * - 页面路径由主进程在窗口创建时确定（registerTrustedWebContents pageSpec），禁止 renderer 声明。
 * - iframe、同 id 伪对象、关闭后 sender 一律拒绝。
 */

const path = require('path')
const { getTrustedEntry } = require('./trusted-webcontents')

let config = {
  isDev: process.env.NODE_ENV === 'development' || !!process.env.VITE_DEV_SERVER_URL,
  /** main/folder 生产入口：真实 dist/index.html 绝对路径 */
  indexPath: null,
  /** 兼容字段（旧版页面根目录；授权已改由精确路径/角色策略判定，保留避免破坏调用方） */
  pagesRoot: null,
}

/**
 * 配置校验参数（main.js 启动时调用；测试亦可注入）。
 * 页面精确路径（pet/video）不再使用全局字段，而是绑定到具体窗口的登记条目。
 * @param {{ isDev?: boolean, indexPath?: string|null, pagesRoot?: string|null }} cfg
 */
function configureSenderValidation(cfg) {
  config = { ...config, ...cfg }
  if (config.indexPath && !config.pagesRoot) {
    config.pagesRoot = path.dirname(config.indexPath)
  }
}

/** 本地盘符绝对路径形态：盘符后紧跟分隔符 */
const WIN_DRIVE_PREFIX = /^[A-Za-z]:[\\/]/

/**
 * Round 5B-Fix 5：严格解析 file: URL 为 Windows 本地绝对路径（授权唯一入口）。
 *
 * 规则（全部在规范化之前对原始 / percent-decoded 路径段校验）：
 *  - 只接受 file: 协议；http/https/data/javascript 一律返回 null；
 *  - 只接受 `file:///C:/...` 形式的本地盘符绝对路径；
 *  - 拒绝任何非空 hostname：file://server/...、file://localhost/...、UNC、设备路径；
 *  - 拒绝相对路径（无盘符）、NUL、非法 percent encoding；
 *  - 任何 literal 或 encoded `..`（%2e%2e / %2e. / .%2e）路径段一律拒绝，
 *    即使规范化后最终恰好等于受信任页面；
 *  - 拒绝编码分隔符（%2f / %5c 等）改变路径层级；
 *  - 拒绝双重编码残留（解码后仍含 %XX 编码序列）；
 *  - query/hash 允许存在，但仅在路径安全验证后忽略（验证只看路径部分）。
 *
 * @param {string} fileUrl
 * @param {boolean} toLowerCase - true 返回小写（授权比较用）；false 返回原始大小写规范化路径
 * @returns {string|null}
 */
function strictFileUrlToWindowsPath(fileUrl, toLowerCase) {
  if (typeof fileUrl !== 'string' || fileUrl.trim() === '') return null

  // 1. 先剥离 query/hash，只校验路径部分（验证通过后 query/hash 被忽略）
  let raw = fileUrl
  const splitIdx = raw.search(/[?#]/)
  if (splitIdx > -1) raw = raw.slice(0, splitIdx)

  // 2. 协议形态：必须 file:// 后接单个 `/`（本地绝对路径），拒绝 file://server、file://localhost
  if (!/^file:\/\//i.test(raw)) return null
  const afterScheme = raw.slice('file://'.length)
  if (!afterScheme.startsWith('/') || afterScheme.startsWith('//')) return null
  // 必须是 file:///C:/... 形态
  if (!/^\/[A-Za-z]:[\\/]/.test(afterScheme)) return null

  // 3. 原始路径段检查（literal / encoded ..、编码分隔符、编码 NUL）
  for (const seg of raw.split(/[\\/]/)) {
    const s = seg.toLowerCase()
    if (s === '..' || s === '.') return null // literal .. 或 .
    if (s.includes('%2e')) return null // encoded dot（%2e / %2e%2e 等）
    if (s.includes('%2f') || s.includes('%5c')) return null // encoded 分隔符改变路径层级
    if (s.includes('%00')) return null // encoded NUL
  }

  // 4. URL 解析 + 协议 / 主机二次确认（防解析差异绕过）
  let u
  try { u = new URL(fileUrl) } catch { return null }
  if (u.protocol !== 'file:') return null
  if (u.hostname !== '') return null // 拒绝 localhost / server / UNC 主机名

  // 5. 解码路径（非法 percent encoding 抛错 → null）
  let decoded
  try { decoded = decodeURIComponent(u.pathname) } catch { return null }
  // 解码后必须是 /C:/... 形态（盘符紧跟分隔符）
  const afterSlash = decoded.startsWith('/') ? decoded.slice(1) : decoded
  if (!WIN_DRIVE_PREFIX.test(afterSlash)) return null
  if (decoded.includes('\0')) return null // NUL（%00 解码残留）
  if (/%[0-9A-Fa-f]{2}/.test(decoded)) return null // 双重编码残留（%252e → %2e）

  // 6. 解码后路径段二次检查（.. 逃逸）
  for (const seg of decoded.split(/[\\/]/)) {
    if (seg === '..' || seg === '.') return null
  }

  // 7. 规范化为 Windows 绝对路径（去前导 /，统一分隔符）
  const drivePath = decoded.slice(1)
  let normalized
  // This parser has Windows semantics even when its tests run on a POSIX host.
  try { normalized = path.win32.normalize(drivePath) } catch { return null }
  return toLowerCase ? normalized.toLowerCase() : normalized
}

/**
 * Round 5B-Fix 4/5：把 file: URL 归一化为规范化 Windows 绝对路径（授权比较用）。
 * 大小写不敏感（Windows），统一返回小写规范化绝对路径；不合法一律 null。
 * @param {string} fileUrl
 * @returns {string|null}
 */
function normalizeFileUrlToWindowsPath(fileUrl) {
  return strictFileUrlToWindowsPath(fileUrl, true)
}

/**
 * Round 5B-Fix 5：严格解析 file: URL 为规范化 Windows 路径（保留原始大小写）。
 * @param {string} fileUrl
 * @returns {string|null}
 */
function fileUrlToPath(fileUrl) {
  return strictFileUrlToWindowsPath(fileUrl, false)
}

/**
 * Windows 路径大小写不敏感精确比较（file: URL vs 本地真实 index/页面绝对路径）。
 * 仅允许规范化后完全相等；任何编码混淆 / 逃逸 / hostname 形式返回 false。
 */
function sameWindowsPath(fileUrl, indexPath) {
  if (typeof indexPath !== 'string' || indexPath.length === 0) return false
  const nav = normalizeFileUrlToWindowsPath(fileUrl)
  if (nav === null) return false
  let target
  try { target = path.win32.normalize(indexPath).toLowerCase() } catch { return false }
  return nav === target
}

/**
 * Native local-page comparison. Windows keeps its existing strict parser;
 * POSIX paths are case-sensitive and never admit remote hosts or drive paths.
 * Inspect the raw spelling BEFORE URL parsing, which collapses dot segments.
 */
function sameLocalPath(fileUrl, targetPath) {
  if (process.platform === 'win32') return sameWindowsPath(fileUrl, targetPath)
  if (typeof targetPath !== 'string' || !path.posix.isAbsolute(targetPath) ||
      targetPath.startsWith('//') || targetPath.includes('\0')) return false
  if (typeof fileUrl !== 'string') return false
  const raw = fileUrl.split(/[?#]/, 1)[0]
  if (!/^file:\/\/\/[^/]/i.test(raw) || /[\\\x00-\x20\x7f]/.test(raw)) return false
  if (/%(?:2e|2f|5c|00)/i.test(raw)) return false
  if (raw.slice(8).split('/').some(segment => segment === '.' || segment === '..')) return false
  let parsed, decoded
  try {
    parsed = new URL(fileUrl)
    decoded = decodeURIComponent(parsed.pathname)
  } catch (_) { return false }
  if (parsed.protocol !== 'file:' || parsed.hostname !== '' ||
      /^\/[A-Za-z]:/.test(decoded) || decoded.includes('\0') ||
      /%[0-9a-f]{2}/i.test(decoded)) return false
  return decoded === path.posix.normalize(targetPath)
}

/** 是否为文件夹窗口路由（hash 以 #/folder/ 开头） */
function isFolderHashRoute(parsed) {
  return typeof parsed.hash === 'string' && parsed.hash.startsWith('#/folder/')
}

/** 是否为 Vite 开发服务器合法来源（localhost/127.0.0.1:5173） */
function isDevViteOrigin(parsed) {
  return parsed.protocol === 'http:' &&
    ['localhost', '127.0.0.1'].includes(parsed.hostname) &&
    parsed.port === '5173'
}

/** 应用主入口 shell pathname（dev Vite：/ 或 /index.html；拒绝 /pet.html、/@fs、/src、/node_modules 等） */
function isAppShellPathname(pathname) {
  return pathname === '/' || pathname === '/index.html'
}

/**
 * Round 5B-Fix 7：按**该窗口绑定的登记条目**校验 senderUrl（联合授权核心）。
 * - video：开发/生产都加载本地 file://video-player.html，必须精确匹配绑定路径（query 可保留）；
 * - 开发环境：main/folder 只允许应用主入口 shell（folder 还需 #/folder/ 路由）；pet 只允许 /pet.html；
 * - 生产环境：main = 真实 index.html；folder = index.html + #/folder/ 路由；pet = 绑定路径。
 * @param {string} senderUrl
 * @param {{ role: string, page: { type: string, path: string|null } }} entry
 * @returns {boolean}
 */
function isPageAllowedForEntry(senderUrl, entry) {
  if (typeof senderUrl !== 'string' || senderUrl.length === 0) return false
  const role = entry && entry.role
  const page = entry && entry.page

  // 视频窗口：始终精确匹配创建窗口时绑定的本地 video-player.html
  if (role === 'video' || (page && page.type === 'video')) {
    const p = page && page.path
    if (typeof p !== 'string' || p.length === 0) return false
    return sameLocalPath(senderUrl, p)
  }

  let parsed
  try { parsed = new URL(senderUrl) } catch { return false }

  if (config.isDev) {
    if (!isDevViteOrigin(parsed)) return false
    if (role === 'main') return isAppShellPathname(parsed.pathname)
    if (role === 'folder') return isAppShellPathname(parsed.pathname) && isFolderHashRoute(parsed)
    if (role === 'pet') return parsed.pathname === '/pet.html'
    return false
  }

  if (parsed.protocol !== 'file:') return false
  switch (role) {
    case 'main':
      return sameLocalPath(senderUrl, config.indexPath)
    case 'folder':
      return isFolderHashRoute(parsed) && sameLocalPath(senderUrl, config.indexPath)
    case 'pet': {
      const p = page && page.path
      return typeof p === 'string' && p.length > 0 && sameLocalPath(senderUrl, p)
    }
    default:
      return false
  }
}

/**
 * 按角色默认页面策略校验（will-navigate 等场景复用同一授权规则）。
 * main → 应用主入口；folder → 主入口 + #/folder/ 路由。
 * pet/video 无默认页面路径（必须绑定到具体窗口登记条目），此处一律 false（由窗口专属导航函数处理）。
 * @param {string} senderUrl
 * @param {string} role
 * @returns {boolean}
 */
function isPageAllowedForRole(senderUrl, role) {
  return isPageAllowedForEntry(senderUrl, { role, page: { type: role, path: null } })
}

/**
 * 校验 IPC 事件 sender：顶层帧 + 已登记条目（角色 + 绑定页面策略）的精确页面。
 * @param {{ sender?: object, senderFrame?: { parent: any, url: string } }} event
 * @returns {boolean}
 */
function reportObservation(observer, check, value) {
  if (typeof observer !== 'function') return
  try { observer(check, value) } catch (_) {}
}

/**
 * Validate the sender frame and, when explicitly requested by the IPC gate,
 * report the result of the checks performed by this invocation.  The callback
 * is deliberately optional so the normal policy path has no observer side
 * effects.  It is called at the existing short-circuit points; it must never
 * be used to make a second authorization decision.
 *
 * @param {{ sender?: object, senderFrame?: { parent: any, url: string } }} event
 * @param {{ onCheck?: (check: string, value: 'pass'|'fail') => void }|((check: string, value: 'pass'|'fail') => void)} [observation]
 * @returns {boolean}
 */
function validateSenderFrame(event, observation) {
  const observer = typeof observation === 'function' ? observation : observation?.onCheck
  const frame = event && event.senderFrame
  if (!frame || frame.parent !== null) {
    reportObservation(observer, 'topLevelFrame', 'fail')
    return false
  }
  reportObservation(observer, 'topLevelFrame', 'pass')

  const senderUrl = frame.url
  if (typeof senderUrl !== 'string' || senderUrl.length === 0) {
    reportObservation(observer, 'boundPage', 'fail')
    return false
  }

  // 完整登记条目由主进程窗口创建处确定（严格 === 身份；同 id 伪对象 / 未登记 → null）
  const entry = getTrustedEntry(event.sender)
  if (entry === null) {
    reportObservation(observer, 'boundPage', 'fail')
    return false
  }

  const allowed = isPageAllowedForEntry(senderUrl, entry)
  reportObservation(observer, 'boundPage', allowed ? 'pass' : 'fail')
  return allowed
}

module.exports = {
  validateSenderFrame,
  configureSenderValidation,
  isPageAllowedForEntry,
  isPageAllowedForRole,
  isAppShellPathname,
  isFolderHashRoute,
  sameWindowsPath,
  sameLocalPath,
  fileUrlToPath,
  normalizeFileUrlToWindowsPath,
}
