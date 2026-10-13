/**
 * ============================================================================
 * 破坏性路径安全守卫（Round 5B-Fix 2）
 * ============================================================================
 *
 * deleteFile / deleteDirectory 不再无条件信任 renderer 路径。本模块在删除前
 * 统一校验，拒绝：
 *   - 任意盘符根目录（C:\、D:\…）；
 *   - UNC 根 / 设备路径 / ADS / 空字节；
 *   - Windows、Program Files、System32、用户主目录根、应用根目录、真实 SaveData 根；
 *   - 当前数据库（database.db）、设置、用户数据等受保护文件；
 *   - symlink / junction / reparse point 越界（realpath 后逃逸受信根）；
 *   - 大小写、尾随分隔符、短路径、规范化差异。
 *
 * 允许：位于受信根（应用 SaveData 数据目录、临时目录、缩略图/截图/备份目录、
 * 应用页面缓存等）之内的合法文件/子目录删除。
 *
 * 未授权一律返回稳定公开错误码 { ok:false, code:'PATH_FORBIDDEN' }，不泄露
 * 绝对路径以外的敏感信息。
 *
 * 纯 Node 模块，可注入测试（trustedRoots / forbiddenFiles 均可配置）。
 * ============================================================================
 */

const path = require('path')
const fs = require('fs')
const os = require('os')

/** 稳定公开错误码 */
const FORBIDDEN_CODE = 'PATH_FORBIDDEN'
const INVALID_CODE = 'INVALID_PATH'

function lower(p) {
  return process.platform === 'win32' ? p.toLowerCase() : p
}

function normalizeCase(p) {
  return lower(path.normalize(p))
}

/** 目标是否位于根目录之内（含等于根本身的情况由调用方控制） */
function isInside(target, root) {
  const t = normalizeCase(target)
  const r = normalizeCase(root)
  if (t === r) return true
  return t.startsWith(r + path.sep)
}

/**
 * 解析文件系统真实路径（解析 symlink / junction）。失败时返回 null。
 */
function realPathOf(p) {
  try {
    return fs.realpathSync.native ? fs.realpathSync.native(p) : fs.realpathSync(p)
  } catch (_) {
    try {
      return fs.realpathSync(p)
    } catch (_2) {
      return null
    }
  }
}

function hasIllegalChars(target) {
  // 空字节、ADS（路径段中含冒号，除盘符冒号）、设备路径
  if (target.includes('\0')) return true
  if (/^(\\\\|\/\/)/.test(target)) return true // UNC
  if (/^(\\\\\?\\|\\\\\\.\\|\/\/\?\/)/i.test(target)) return true // 设备/UNC 扩展
  // Windows 下除盘符冒号外再出现冒号即 ADS
  if (process.platform === 'win32') {
    const withoutDrive = target.replace(/^[A-Za-z]:/, '')
    if (withoutDrive.includes(':')) return true
    // Windows 会剥离路径段末尾的点/空格，使不同字符串指向同一文件：
    // 例如 `database.db.` 会删除真实的 database.db。因此任何非空段尾有点或空格直接拒绝。
    const segs = withoutDrive.split(/[\\/]/)
    for (const seg of segs) {
      if (seg !== '' && /[. ]$/.test(seg)) return true
    }
  }
  return false
}

function isDriveRoot(target) {
  if (process.platform === 'win32') return /^[A-Za-z]:[\\/]?$/.test(target)
  return target === path.parse(target).root
}

/**
 * 构建守卫配置（可在 main.js 启动时调用一次，注入应用真实路径）。
 *
 * 拒绝分为两类：
 * - forbiddenEqualRoots：目标“等于”该根即拒绝（盘符根、主目录根、应用根、SaveData 根、系统目录本身）。
 *   受信根（SaveData 子目录、临时目录）位于盘符/主目录之下，因此盘符/主目录不能做“位于其内”拒绝。
 * - forbiddenInsideRoots：目标“位于”该系统目录内即拒绝（Windows/Program Files/System32 等，永不可能是受信根）。
 *
 * 放行：目标必须位于受信根内且不等于任何受信根本身（symlink/junction 越界单独校验）。
 * @param {object} opts
 * @returns {{ trustedRoots: string[], forbiddenEqualRoots: string[], forbiddenInsideRoots: string[], forbiddenFiles: string[], protectedBasenames: string[] }}
 */
function buildGuardConfig(opts = {}) {
  const dataDir = opts.dataDirectory ? path.resolve(opts.dataDirectory) : null
  const appRoot = opts.appRoot ? path.resolve(opts.appRoot) : null
  const trustedRoots = []
  const linuxOwnedRoots = []
  const linuxOwnedFileRoots = []
  const forbiddenEqualRoots = []
  const forbiddenInsideRoots = []
  const forbiddenFiles = []
  // Round 5B-Fix 3：受保护文件覆盖 SQLite WAL/SHM/Journal，防止删除数据库伴生文件
  const protectedBasenames = [
    'database.db', 'database.db-wal', 'database.db-shm', 'database.db-journal',
    'settings.json', 'user.json', 'game.json',
  ]

  if (dataDir) {
    // Round 5B-Fix 3：不再把整个 SaveData 加入可信根；只允许明确业务子目录。
    // Settings 不列入：其内为受保护设置文件，整目录删除会连带删掉 settings.json 等。
    for (const sub of ['CustomPages', 'covers', 'thumbnails', 'Backups', 'backups', 'Screenshots', 'screenshots', 'Themes']) {
      trustedRoots.push(path.join(dataDir, sub))
      linuxOwnedRoots.push(path.join(dataDir, sub))
    }
    // Actual SaveManager cover destinations. Linux-only, file cleanup only;
    // never grant recursive deletion of a resource-type directory.
    if (process.platform === 'linux') {
      for (const type of ['Video', 'AnimeSeries', 'Image', 'Audio', 'Game']) {
        const root = path.join(dataDir, type, 'Covers')
        trustedRoots.push(root)
        linuxOwnedRoots.push(root)
        linuxOwnedFileRoots.push(root)
      }
    }
    // SaveData 根本身禁止删除（等于即拒绝）
    forbiddenEqualRoots.push(dataDir)
    // 受保护文件（真实数据库 / 设置 / 用户数据）
    for (const name of protectedBasenames) {
      forbiddenFiles.push(path.join(dataDir, name))
    }
  }
  if (appRoot) {
    forbiddenEqualRoots.push(appRoot)
    forbiddenEqualRoots.push(path.join(appRoot, 'SaveData'))
    forbiddenEqualRoots.push(path.join(appRoot, 'dist'))
    forbiddenEqualRoots.push(path.join(appRoot, 'public'))
  }
  if (opts.tempDir) {
    const tempBase = path.resolve(opts.tempDir)
    const osTemp = path.resolve(os.tmpdir())
    if (lower(tempBase) === lower(osTemp)) {
      // 整个系统临时目录不得作为可信根；只允许应用专属子目录 %TEMP%\GreenResourcesManager
      trustedRoots.push(path.join(tempBase, 'GreenResourcesManager'))
      linuxOwnedRoots.push(path.join(tempBase, 'GreenResourcesManager'))
    } else {
      trustedRoots.push(tempBase)
      if (path.basename(tempBase) === 'GreenResourcesManager') linuxOwnedRoots.push(tempBase)
    }
  }
  if (opts.extraTrustedRoots && Array.isArray(opts.extraTrustedRoots)) {
    for (const r of opts.extraTrustedRoots) trustedRoots.push(path.resolve(r))
  }
  if (opts.extraForbiddenRoots && Array.isArray(opts.extraForbiddenRoots)) {
    for (const r of opts.extraForbiddenRoots) forbiddenEqualRoots.push(path.resolve(r))
  }

  // 系统关键目录
  const sysRoot = path.parse(appRoot || process.cwd()).root
  forbiddenEqualRoots.push(sysRoot) // 盘符根（等于即拒绝；其下临时目录等仍是受信根）
  if (process.platform === 'win32') {
    forbiddenEqualRoots.push(os_homedir()) // 用户主目录根（等于即拒绝）
    for (const p of ['Windows', 'Program Files', 'Program Files (x86)', 'Windows\\System32', 'Windows\\SystemApps']) {
      forbiddenInsideRoots.push(path.join(sysRoot, p))
    }
  } else {
    for (const p of ['bin', 'sbin', 'usr', 'etc', 'var', 'home', 'root', 'tmp', 'opt']) {
      forbiddenInsideRoots.push(path.join('/', p))
    }
  }
  return { dataDirectory: dataDir, trustedRoots, linuxOwnedRoots, linuxOwnedFileRoots, forbiddenEqualRoots, forbiddenInsideRoots, forbiddenFiles, protectedBasenames }
}

function os_homedir() {
  try {
    return require('os').homedir()
  } catch (_) {
    return process.platform === 'win32' ? 'C:\\Users' : '/home'
  }
}

/**
 * Linux stores app data below /home and temporary data below /tmp or /var.
 * Only the fixed business roots built above may override those broad denials.
 * Extra trusted roots do not grant this exception. Require an existing, owned,
 * canonical directory and reject symlinks anywhere along the target's ancestry,
 * including dangling links (realpath alone cannot distinguish them from absence).
 * Recheck on every operation: startup-time paths are not ownership evidence.
 */
function isOwnedTree(target, uid) {
  try {
    const pending = [target]
    while (pending.length) {
      const current = pending.pop()
      const stat = fs.lstatSync(current)
      if (stat.isSymbolicLink() || stat.uid !== uid) return false
      if (stat.isDirectory()) {
        for (const entry of fs.readdirSync(current)) pending.push(path.join(current, entry))
      }
    }
    return true
  } catch (_) {
    return false
  }
}

function isLinuxOwnedDescendant(target, cfg) {
  if (process.platform !== 'linux' || typeof process.getuid !== 'function') return false
  const uid = process.getuid()
  return (cfg.linuxOwnedRoots || []).some((root) => {
    if (!isInside(target, root) || normalizeCase(target) === normalizeCase(root)) return false
    if ([...(cfg.forbiddenEqualRoots || []), ...(cfg.forbiddenInsideRoots || []), os_homedir()].includes(root)) return false
    try {
      const rootStat = fs.lstatSync(root)
      if (!rootStat.isDirectory() || rootStat.uid !== uid || realPathOf(root) !== root) return false
      let current = target
      while (current !== root) {
        try {
          const stat = fs.lstatSync(current)
          if (stat.isSymbolicLink() || stat.uid !== uid) return false
          // Recursive deletion must not erase foreign-owned descendants or
          // silently remove links to external resources inside an owned page.
          if (current === target && stat.isDirectory() && !isOwnedTree(target, uid)) return false
        } catch (error) {
          if (error.code !== 'ENOENT') return false
        }
        current = path.dirname(current)
      }
      return true
    } catch (_) {
      return false
    }
  })
}

function isForbiddenSystemPath(target, cfg) {
  return (cfg.forbiddenInsideRoots || []).some((root) => {
    if (!isInside(target, root)) return false
    // Other system trees stay forbidden, even if configured as app storage.
    return !(['/home', '/tmp', '/var'].includes(root) && isLinuxOwnedDescendant(target, cfg))
  })
}

/**
 * 校验一个目标路径是否允许删除。
 * @param {string} targetPath - renderer 传入的目标路径
 * @param {object} cfg - buildGuardConfig() 的返回值
 * @param {object} opts
 * @param {'file'|'directory'} opts.kind - 删除类型
 * @returns {{ ok: true, resolved: string, realpath: string } | { ok: false, code: string }}
 */
function assertSafeDeletePath(targetPath, cfg, opts = {}) {
  const kind = opts.kind === 'directory' ? 'directory' : 'file'
  if (typeof targetPath !== 'string' || targetPath.trim() === '') {
    return { ok: false, code: INVALID_CODE }
  }
  // Round 5B-Fix 3：trim 前检查整条路径尾随点/空格（Windows 会剥离，导致
  // database.db. 与 database.db 指向同一文件，绕过受保护文件清单）
  if (process.platform === 'win32' && /[. ]$/.test(targetPath)) {
    return { ok: false, code: FORBIDDEN_CODE }
  }
  const raw = targetPath.trim()
  if (hasIllegalChars(raw)) return { ok: false, code: FORBIDDEN_CODE }

  const resolved = path.resolve(raw)
  if (isDriveRoot(resolved)) return { ok: false, code: FORBIDDEN_CODE }

  // 1) 目标等于任何“等于即拒绝”根（盘符根/主目录根/应用根/SaveData 根/系统目录本身）→ 拒绝
  for (const r of cfg.forbiddenEqualRoots || []) {
    if (normalizeCase(resolved) === normalizeCase(r)) return { ok: false, code: FORBIDDEN_CODE }
  }
  // 2) 目标位于系统目录内（Windows/Program Files/System32 等，永不可能是受信根）→ 拒绝
  if (isForbiddenSystemPath(resolved, cfg)) return { ok: false, code: FORBIDDEN_CODE }
  // 3) 受保护文件（数据库/设置/用户数据）
  for (const f of cfg.forbiddenFiles) {
    if (normalizeCase(resolved) === normalizeCase(f)) return { ok: false, code: FORBIDDEN_CODE }
  }
  // 4) 必须在受信根内
  const insideTrusted = cfg.trustedRoots.some((root) => isInside(resolved, root))
  if (!insideTrusted) return { ok: false, code: FORBIDDEN_CODE }
  if (process.platform === 'linux' && (cfg.linuxOwnedFileRoots || []).some((root) =>
    isInside(resolved, root) && (kind === 'directory' || path.dirname(resolved) !== root || !isLinuxOwnedDescendant(resolved, cfg)))) {
    return { ok: false, code: FORBIDDEN_CODE }
  }
  // 5) 不得删除受信根本身（SaveData 根 / 临时根 / 各窄根）
  for (const r of cfg.trustedRoots) {
    if (normalizeCase(resolved) === normalizeCase(r)) return { ok: false, code: FORBIDDEN_CODE }
  }

  // symlink / junction / reparse point 越界：目标不存在视为无害（调用方应返回成功或错误）
  const real = realPathOf(resolved)
  if (real !== null) {
    // Round 5B-Fix 3：realpath 后再次校验系统目录 / 受保护文件 / 禁止根，
    // 防止符号链接把删除目标解析到真实数据库 / 系统目录 / 盘符根等。
    for (const r of cfg.forbiddenEqualRoots || []) {
      if (normalizeCase(real) === normalizeCase(r)) return { ok: false, code: FORBIDDEN_CODE }
    }
    if (isForbiddenSystemPath(real, cfg)) return { ok: false, code: FORBIDDEN_CODE }
    for (const f of cfg.forbiddenFiles || []) {
      if (normalizeCase(real) === normalizeCase(f)) return { ok: false, code: FORBIDDEN_CODE }
    }
    const insideTrustedReal = cfg.trustedRoots.some((root) => isInside(real, root))
    if (!insideTrustedReal) return { ok: false, code: FORBIDDEN_CODE }
  }

  return { ok: true, resolved, realpath: real }
}

module.exports = {
  FORBIDDEN_CODE,
  INVALID_CODE,
  buildGuardConfig,
  assertSafeDeletePath,
  isInside,
}
