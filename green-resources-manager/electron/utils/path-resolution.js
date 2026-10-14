/**
 * ============================================================================
 * 路径解析模块 (Path Resolution)
 * ============================================================================
 *
 * Round 5 v3：修复开发环境 / 打包环境 / 临时 cwd / SaveData 的路径语义。
 *
 * 路径契约：
 *   A. 绝对路径（C:\...、D:/...、UNC、path.isAbsolute 为 true 的路径）
 *      原样返回，绝不重新定位。非 Windows 的 UNC 支持仅为普通 server/share 词法保留；
 *      forIO 模式拒绝外来 Windows 路径，避免其成为本地 cwd 相对文件。
 *   B. 静态应用配置（configs/ 白名单下的相对路径，如 configs/pages/pageOrder.json）
 *      解析到静态配置根：
 *        - 开发环境：path.resolve(__dirname, '../..')/configs（项目根/configs）
 *        - 打包环境：path.resolve(process.resourcesPath, '..')/configs
 *          （win-unpacked/configs，即 electron-builder extraFiles 外部配置）
 *      绝不解析到 app.asar/configs。
 *      必须经过 containment 校验：configs/../SaveData、configs/pages/../../SaveData、
 *      混合斜杠、编码/规范化穿越一律 fail-closed（返回结构化错误）。
 *   C. 用户数据与普通相对路径（SaveData/...、mods/... 等）
 *      基于 process.cwd() 解析（默认 SaveData 语义、临时 cwd 测试隔离、便携运行）。
 *   D. 配置写入：写入目标 = 解析出的静态配置根；绝不写入 app.asar；
 *      若安装目录不可写，由调用方返回结构化写入失败，不得回退到其他危险目录。
 *
 * 设计：纯 Node 模块（不依赖 electron app 对象），环境可注入
 * （appRoot / resourcesPath / cwd / isPackaged），便于单元测试。
 * ============================================================================
 */

const fs = require('fs')
const path = require('path')
const dataRoot = require('./data-root')

/** 测试注入的环境覆盖（不依赖真实 Electron app 对象） */
let injectedEnv = null

/**
 * 设置解析环境（测试注入）。只覆盖传入字段，其余使用真实默认值。
 * @param {Object} overrides - { appRoot?, resourcesPath?, cwd?, isPackaged? }
 */
function setPathEnv(overrides) {
  injectedEnv = overrides && typeof overrides === 'object' ? { ...overrides } : {}
}

/** 清除测试注入，恢复真实环境 */
function clearPathEnv() {
  injectedEnv = null
}

/**
 * 获取当前解析环境（真实默认值 + 测试注入覆盖）。
 * @returns {{ appRoot: string, resourcesPath: string|null, cwd: string, isPackaged: boolean }}
 */
function getPathEnv() {
  const base = {
    // 开发候选根：electron/utils/path-resolution.js → 项目根目录
    appRoot: path.resolve(__dirname, '..', '..'),
    // 打包候选根线索：Electron 打包后指向 win-unpacked/resources
    resourcesPath: typeof process.resourcesPath === 'string' ? process.resourcesPath : null,
    cwd: process.cwd(),
    isPackaged: false,
  }
  return { ...base, ...(injectedEnv || {}) }
}

/** 平台是否为 Windows（决定 configs 前缀匹配是否大小写不敏感） */
function isWinLike() {
  return process.platform === 'win32'
}

/**
 * 原始相对路径是否以 configs 开头（后跟 / 或 \，或恰为 configs）。
 * 仅用于分类（决定走静态配置根还是 cwd），大小写不敏感（Windows 目标）。
 * @param {string} filePath
 * @returns {boolean}
 */
function looksLikeConfigsPath(filePath) {
  const lower = String(filePath).toLowerCase()
  return lower === 'configs' || lower.startsWith('configs/') || lower.startsWith('configs\\')
}

/**
 * 静态配置相对路径判定 + containment 校验（fail-closed）。
 * 归一化（\ → /，posix.normalize）后必须恰为 configs 或以 configs/ 开头，
 * 且不得包含任何逃逸（..）段——configs/../SaveData、configs/pages/../../SaveData、
 * 混合斜杠、规范化后的穿越路径一律拒绝。
 * @param {string} filePath
 * @returns {boolean} 是否是通过校验的静态配置相对路径
 */
function isStaticConfigRelativePath(filePath) {
  if (typeof filePath !== 'string' || filePath.length === 0) return false
  const normalized = path.posix.normalize(filePath.replace(/\\/g, '/'))
  const prefix = isWinLike() ? normalized.toLowerCase() : normalized
  if (prefix !== 'configs' && !prefix.startsWith('configs/')) return false
  // posix.normalize 已折叠 a/../b，残余的 .. 段即逃逸（如 configs/../SaveData → SaveData）
  if (normalized.split('/').includes('..')) return false
  return true
}

/**
 * 解析静态配置根（经过验证的候选根，确定顺序）。
 * 候选：
 *   打包候选：path.resolve(resourcesPath, '..')（win-unpacked）
 *   开发候选：appRoot（项目根）
 * 顺序：当 appRoot 位于 app.asar 内（打包）或显式 isPackaged 时，打包候选优先；
 * 其余情况开发候选优先。选择根时必须确认目标 configs 子目录存在；
 * 不得把 app.asar 当作根（forWrite 时显式排除 app.asar）。
 * 不得通过“哪里存在文件就随便选哪里”掩盖配置错误——候选根固定且顺序确定。
 * @param {Object} env - 解析环境
 * @param {{ forWrite?: boolean }} [options] - forWrite=true 时排除 app.asar（写入绝不允许指向只读 asar）
 * @returns {string|null} 静态配置根（如 <root>/configs），找不到返回 null
 */
function resolveStaticConfigRoot(env, options = {}) {
  const candidates = []
  const devRoot = path.resolve(env.appRoot)
  const packagedRoot = env.resourcesPath ? path.resolve(env.resourcesPath, '..') : null
  const inAsar = devRoot.toLowerCase().includes('app.asar')
  const packagedFirst = Boolean(env.isPackaged) || inAsar

  if (packagedFirst && packagedRoot) candidates.push(packagedRoot)
  candidates.push(devRoot)
  if (!packagedFirst && packagedRoot) candidates.push(packagedRoot)

  for (const root of candidates) {
    // 写入时绝不允许把 app.asar 当作配置根
    if (options.forWrite && root.toLowerCase().includes('app.asar')) continue
    const configsDir = path.join(root, 'configs')
    try {
      if (fs.existsSync(configsDir) && fs.statSync(configsDir).isDirectory()) {
        return configsDir
      }
    } catch {
      // 候选不可验证（无权限/IO 错误），继续下一个候选
    }
  }
  return null
}

/**
 * 将静态配置相对路径解析为绝对路径（containment 已由 isStaticConfigRelativePath 保证）。
 * @param {string} filePath - configs/... 相对路径
 * @param {Object} env - 解析环境
 * @param {{ forWrite?: boolean }} [options]
 * @returns {{ path: string } | { path: null, error: string }}
 */
function resolveStaticConfigPath(filePath, env, options = {}) {
  if (dataRoot.isPackagedLinux()) {
    try {
      const normalized = path.posix.normalize(filePath.replace(/\\/g, '/'))
      const relative = normalized === 'configs' ? '' : normalized.slice('configs/'.length)
      return { path: require('./linux-config-overlay').resolveOverlayPath(relative) }
    } catch (error) {
      return { path: null, error: error.message }
    }
  }
  const root = resolveStaticConfigRoot(env, options)
  if (!root) {
    return { path: null, error: '静态配置根不可用（开发/打包 configs 目录均未找到），拒绝解析' }
  }
  const normalized = path.posix.normalize(filePath.replace(/\\/g, '/'))
  // normalized 形如 configs 或 configs/...；提取 configs 之后的相对部分
  const rel = normalized === 'configs' ? '' : normalized.substring(normalized.indexOf('/') + 1)
  return { path: rel ? path.join(root, rel) : root }
}

/**
 * 统一解析 readJsonFile/writeJsonFile 的路径输入。
 * @param {string} filePath - 文件路径
 * @param {{ forWrite?: boolean, forIO?: boolean }} [options] - forIO rejects foreign Windows paths before native filesystem access
 * @returns {{ path: string } | { path: null, error: string }}
 */
function resolveJsonFilePath(filePath, options = {}) {
  const env = getPathEnv()

  // 空字符串与非字符串输入 → 结构化错误（fail-closed）
  if (typeof filePath !== 'string' || filePath.length === 0) {
    return { path: null, error: '无效的文件路径（空或非字符串）' }
  }

  // Lexical preservation is not filesystem authorization. On POSIX, Windows
  // drive/backslash-rooted spellings can alias local cwd-relative filenames.
  // Keep native Windows semantics unchanged; never translate foreign paths.
  if (process.platform !== 'win32') {
    const foreignDrive = /^[a-zA-Z]:[\\/]/.test(filePath)
    const backslashRooted = filePath.startsWith('\\')
    if (options.forIO && (foreignDrive || backslashRooted)) {
      return { path: null, error: 'Windows 路径不能用于当前平台的文件访问' }
    }
    if (backslashRooted) {
      // Ordinary UNC only: a server and share are required. Device namespaces
      // are deliberately not added to the cross-platform lexical contract.
      const unc = /^\\\\([^\\/]+)[\\/]([^\\/]+)(?:[\\/].*)?$/.exec(filePath)
      if (!unc || ['.', '..', '?'].includes(unc[1]) ||
          ['.', '..'].includes(unc[2]) || filePath.includes('\0')) {
        return { path: null, error: '无效或不支持的 Windows UNC 路径' }
      }
      return { path: filePath }
    }
  }

  // A. 绝对路径（含 Windows 盘符、UNC）原样返回
  if (path.isAbsolute(filePath)) return { path: filePath }
  if (/^[a-zA-Z]:[\\/]/.test(filePath)) return { path: filePath }

  // URL/协议路径原样返回（file://、archive://、http(s)://）
  if (/^(https?|file|archive):\/\//i.test(filePath)) return { path: filePath }

  // B. 静态应用配置：configs/ 白名单（含 containment 校验，fail-closed）
  if (looksLikeConfigsPath(filePath)) {
    if (!isStaticConfigRelativePath(filePath)) {
      return { path: null, error: `静态配置路径逃逸被拒绝: ${filePath}` }
    }
    return resolveStaticConfigPath(filePath, env, options)
  }

  try {
    const redirected = dataRoot.resolveAppDataPath(filePath)
    if (redirected !== filePath) return { path: redirected }
  } catch (error) {
    return { path: null, error: error.message }
  }

  // C. Other relative paths keep their existing cwd semantics.
  return { path: path.resolve(env.cwd, filePath) }
}

module.exports = {
  setPathEnv,
  clearPathEnv,
  getPathEnv,
  isStaticConfigRelativePath,
  looksLikeConfigsPath,
  resolveStaticConfigRoot,
  resolveStaticConfigPath,
  resolveJsonFilePath,
}
