/**
 * ============================================================================
 * 异步导入候选扫描器 (Import Scanner)
 * ============================================================================
 *
 * 第六阶段：替换现有每个子树只取首个匹配文件的同步扫描方式。
 *
 * 功能：
 * 1. 使用 fs.promises.readdir({ withFileTypes: true }) 异步遍历目录。
 * 2. 支持 all-files、folders-as-resources、launcher-candidates 三种扫描策略。
 * 3. recursive:true（默认）完整递归；recursive:false 仅扫描根目录直接子项。
 *    recursive 对 folders-as-resources 策略无效（该策略始终只扫描直接子项）。
 * 4. 正确实现 *（通配符）和 <folder>（文件夹标记）匹配规则。
 * 5. 返回结构化 ImportCandidate（absolutePath、relativePath、kind、extension、
 *    suggestedResourceType、warning）。
 * 6. 所有 entry 先检查符号链接再判断 isDirectory/isFile；符号链接一律跳过并
 *    记录一次 SYMLINK_SKIPPED warning。
 * 7. 使用 realpath + visited Set 双重防止符号链接循环。
 * 8. 无权限目录记录脱敏 warning 并继续扫描。
 * 9. launcher-candidates 返回全部候选，不擅自选择最终导入项。
 *
 * 禁止在新扫描路径使用 fs.readdirSync / fs.statSync / fs.lstatSync 等同步递归 API。
 * searchMatchingFiles 兼容入口保留结果契约，使用独立异步遍历。
 *
 * ============================================================================
 */

const fs = require('fs')
const path = require('path')

// ===========================================================================
// 扩展名 → 资源类型映射表
// 基于现有 src/configs/resources/*.ts 的 acceptedExtensions 构建。
// 用于 suggestedResourceType 字段。
//
// 策略：
// - 被两个或更多具体资源类型接受的扩展名一律返回 null。
// - 排除 other 类型的 '*' 通配符（否则所有扩展名都会歧义）。
// - 未知扩展名返回 null。
// - 不允许将任意输入直接用作数据库表名。
// ===========================================================================

// 各具体资源类型接受的扩展名（不含 other 通配符 *）。
// 用于计算歧义：一个扩展名同时出现在两个或更多具体类型中即为歧义。
const RESOURCE_TYPE_EXTENSIONS = {
  game:     new Set(['.exe', '.swf', '.bat', '.lnk', '.zip', '.rar', '.7z', '.tar', '.gz', '.tar.gz', '.bz2', '.tar.bz2', '.xz', '.tar.xz']),
  software: new Set(['.exe', '.msi', '.dmg', '.app', '.apk', '.bat', '.sh', '.zip', '.rar', '.7z', '.tar', '.gz', '.tar.gz', '.bz2', '.tar.bz2', '.xz', '.tar.xz']),
  manga:    new Set(['.zip', '.rar', '.7z', '.cbr', '.cbz', '.pdf']),
  novel:    new Set(['.txt', '.epub', '.pdf', '.mobi', '.azw', '.azw3', '.doc', '.docx', '.rtf', '.md']),
  video:    new Set(['.mp4', '.avi', '.mkv', '.mov', '.wmv', '.flv', '.webm', '.m4v', '.mpg', '.mpeg', '.3gp', '.ogv', '.ts', '.m2ts']),
  audio:    new Set(['.mp3', '.wav', '.flac', '.aac', '.ogg', '.m4a', '.wma', '.opus', '.ape', '.alac', '.aiff', '.mid', '.midi']),
  'single-image': new Set(['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.svg', '.ico', '.tiff', '.tif', '.heic', '.heif']),
  website:  new Set(['.url', '.webloc', '.html', '.htm']),
}

// 构建扩展名 → 所属资源类型集合 的反向映射
function buildExtensionTypeMap() {
  const extToTypes = {}
  for (const [type, exts] of Object.entries(RESOURCE_TYPE_EXTENSIONS)) {
    for (const ext of exts) {
      if (!extToTypes[ext]) extToTypes[ext] = new Set()
      extToTypes[ext].add(type)
    }
  }
  return extToTypes
}

// 计算歧义扩展名集合：被两个或更多具体资源类型同时接受
function buildAmbiguousSet() {
  const extToTypes = buildExtensionTypeMap()
  const ambiguous = new Set()
  for (const [ext, types] of Object.entries(extToTypes)) {
    if (types.size >= 2) {
      ambiguous.add(ext)
    }
  }
  return ambiguous
}

// 歧义扩展名集合（预计算，不包含 other 的 *）
const AMBIGUOUS_EXTENSIONS = buildAmbiguousSet()

// 无歧义扩展名 → 唯一资源类型
function buildUnambiguousMap() {
  const extToTypes = buildExtensionTypeMap()
  const map = {}
  for (const [ext, types] of Object.entries(extToTypes)) {
    if (types.size === 1) {
      map[ext] = Array.from(types)[0]
    }
  }
  return map
}

const UNAMBIGUOUS_EXTENSION_TO_TYPE = buildUnambiguousMap()

/**
 * 判读扩展名匹配。
 * - '*' 匹配任何非文件夹项。
 * - '<folder>' 匹配目录。
 * - 普通扩展名（如 '.exe'）按小写后缀匹配。
 */
function matchesExtension(ext, isDirectory, extensions) {
  // 防御性检查：extensions 必须是数组
  if (!Array.isArray(extensions)) return false
  for (const accepted of extensions) {
    // 防御非 string 元素
    if (typeof accepted !== 'string') continue
    if (accepted === '*') {
      if (!isDirectory) return true
      continue
    }
    if (accepted === '<folder>') {
      if (isDirectory) return true
      continue
    }
    if (!isDirectory && typeof ext === 'string' && ext.toLowerCase() === accepted.toLowerCase()) {
      return true
    }
  }
  return false
}

function hasFolderMarker(extensions) {
  return extensions.includes('<folder>')
}

function getSuggestedResourceType(ext, isDirectory) {
  if (isDirectory) return null
  if (AMBIGUOUS_EXTENSIONS.has(ext)) return null
  return UNAMBIGUOUS_EXTENSION_TO_TYPE[ext] || null
}

const VALID_EXTENSION_SPECIALS = new Set(['*', '<folder>'])

/**
 * 验证单个扩展名字符串。
 * @param {string} ext - 原始扩展名元素
 * @param {number} index - 在数组中的位置
 * @returns {{ ok: true } | { ok: false, code: string, message: string }}
 */
function validateExtensionElement(ext, index) {
  if (typeof ext !== 'string') {
    return {
      ok: false,
      code: 'INVALID_EXTENSIONS',
      message: `extensions[${index}] 必须是字符串，收到: ${typeof ext}`,
    }
  }
  const trimmed = ext.trim()
  if (trimmed === '') {
    return {
      ok: false,
      code: 'INVALID_EXTENSIONS',
      message: `extensions[${index}] 不能为空字符串`,
    }
  }
  // 合法特殊标记
  if (VALID_EXTENSION_SPECIALS.has(trimmed)) {
    return { ok: true }
  }
  // 普通扩展名：必须以 '.' 开头且至少还有一个字符
  if (!trimmed.startsWith('.')) {
    return {
      ok: false,
      code: 'INVALID_EXTENSIONS',
      message: `extensions[${index}] 格式无效："${trimmed}" 必须以 "." 开头`,
    }
  }
  if (trimmed === '.') {
    return {
      ok: false,
      code: 'INVALID_EXTENSIONS',
      message: `extensions[${index}] 不能只有 "."`,
    }
  }
  return { ok: true }
}

function validateScanOptions(options) {
  if (!options || typeof options !== 'object') {
    return { ok: false, code: 'INVALID_OPTIONS', message: '扫描选项必须是对象' }
  }
  if (!options.rootDir || typeof options.rootDir !== 'string') {
    return { ok: false, code: 'INVALID_ROOT_DIR', message: 'rootDir 必须是非空字符串' }
  }
  const validStrategies = ['all-files', 'folders-as-resources', 'launcher-candidates']
  if (!validStrategies.includes(options.strategy)) {
    return {
      ok: false,
      code: 'INVALID_STRATEGY',
      message: `strategy 必须是 ${validStrategies.join(' | ')}，收到: ${String(options.strategy)}`,
    }
  }
  if (!Array.isArray(options.extensions) || options.extensions.length === 0) {
    return { ok: false, code: 'INVALID_EXTENSIONS', message: 'extensions 必须是非空数组' }
  }
  // 验证每个扩展名元素
  for (let i = 0; i < options.extensions.length; i++) {
    const result = validateExtensionElement(options.extensions[i], i)
    if (!result.ok) return result
  }
  // 验证 recursive（如果提供）
  if ('recursive' in options && options.recursive !== undefined) {
    if (typeof options.recursive !== 'boolean') {
      return {
        ok: false,
        code: 'INVALID_RECURSIVE',
        message: `recursive 必须是布尔值，收到: ${typeof options.recursive}`,
      }
    }
  }
  return { ok: true }
}

function resolveRecursive(options) {
  if (!('recursive' in options) || options.recursive === undefined) return true
  return options.recursive
}

async function normalizeAndValidateRoot(rootDir) {
  try {
    const normalized = path.resolve(rootDir)
    if (path.relative(normalized, rootDir) === '' || path.isAbsolute(rootDir)) {
      await fs.promises.access(normalized, fs.constants.R_OK)
      const stats = await fs.promises.stat(normalized)
      if (!stats.isDirectory()) {
        return { ok: false, code: 'NOT_A_DIRECTORY', message: 'rootDir 必须是一个目录' }
      }
      return { ok: true, normalized }
    }
    return { ok: false, code: 'INVALID_ROOT_DIR', message: '无法规范化扫描根目录' }
  } catch (err) {
    if (err.code === 'ENOENT') {
      return { ok: false, code: 'ROOT_NOT_FOUND', message: '扫描根目录不存在' }
    }
    if (err.code === 'EACCES' || err.code === 'EPERM') {
      return { ok: false, code: 'ROOT_PERMISSION_DENIED', message: '无权访问扫描根目录' }
    }
    return { ok: false, code: 'ROOT_ERROR', message: '扫描根目录访问失败' }
  }
}

async function safeReadDir(dirPath, rootDir, warnings) {
  try {
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    return entries
  } catch (err) {
    if (err.code === 'EACCES' || err.code === 'EPERM') {
      const rel = computeRelative(dirPath, rootDir)
      warnings.push({
        code: 'PERMISSION_DENIED',
        message: '无法访问目录（权限不足）',
        path: sanitizeWarningPath(rel),
      })
    } else if (err.code === 'ENOENT') {
      // 静默跳过
    } else {
      const rel = computeRelative(dirPath, rootDir)
      warnings.push({
        code: 'READ_DIR_ERROR',
        message: '读取目录时发生错误',
        path: sanitizeWarningPath(rel),
      })
    }
    return []
  }
}

async function isSymlink(dirent, parentPath) {
  if (typeof dirent.isSymbolicLink === 'function') {
    return dirent.isSymbolicLink()
  }
  try {
    const fullPath = path.join(parentPath, dirent.name)
    const stats = await fs.promises.lstat(fullPath)
    return stats.isSymbolicLink()
  } catch {
    return false
  }
}

function computeRelative(absolutePath, rootDir) {
  const rel = path.relative(rootDir, absolutePath)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return path.basename(absolutePath)
  }
  return rel || '.'
}

function sanitizeWarningPath(relPath) {
  if (!relPath || relPath === '.') return '.'
  const parts = relPath.split(path.sep)
  if (parts.length <= 2) return relPath
  return `...${path.sep}${parts[parts.length - 2]}${path.sep}${parts[parts.length - 1]}`
}

function getExtension(name, isDirectory) {
  if (isDirectory) return ''
  const ext = path.extname(name).toLowerCase()
  if (ext === '.gz' && name.toLowerCase().endsWith('.tar.gz')) return '.tar.gz'
  if (ext === '.bz2' && name.toLowerCase().endsWith('.tar.bz2')) return '.tar.bz2'
  if (ext === '.xz' && name.toLowerCase().endsWith('.tar.xz')) return '.tar.xz'
  return ext
}

function buildCandidate(absolutePath, rootDir, name, kind, extension) {
  const relativePath = computeRelative(absolutePath, rootDir)
  const isDirectory = kind === 'folder'
  return {
    absolutePath,
    relativePath,
    kind,
    name,
    extension,
    suggestedResourceType: getSuggestedResourceType(extension, isDirectory),
    warning: null,
  }
}

/**
 * =========================================================================
 * 共享单层扫描函数
 *
 * 扫描单个目录的入口。对每个 entry 按固定顺序处理：
 *   1. 先检查 isSymlink → 跳过（不加入候选、不递归）
 *   2. isDirectory → 加入 folder 候选（若匹配 <folder>），可选递归
 *   3. isFile → 加入 file 候选（若扩展名匹配）
 *
 * 所有策略共用此函数，通过 shouldRecurse 控制递归深度。
 * =========================================================================
 */

/**
 * 扫描单个目录层级。
 *
 * @param {string} dirPath - 当前目录绝对路径
 * @param {string} rootDir - 扫描根目录
 * @param {string[]} extensions - 扩展名规则列表
 * @param {object[]} candidates - 收集候选项
 * @param {object[]} warnings - 收集警告
 * @param {Set<string>} visited - 已访问 realpath 集合（符号链接循环防护）
 * @param {boolean} shouldRecurse - 是否递归进入子目录
 * @returns {Promise<void>}
 */
async function scanDirectoryLevel(dirPath, rootDir, extensions, candidates, warnings, visited, shouldRecurse) {
  const entries = await safeReadDir(dirPath, rootDir, warnings)
  const hasFolder = hasFolderMarker(extensions)

  for (const entry of entries) {
    const entryPath = path.join(dirPath, entry.name)

    // === 第 1 步：符号链接检查（所有类型最先执行） ===
    if (await isSymlink(entry, dirPath)) {
      const rel = computeRelative(entryPath, rootDir)
      warnings.push({
        code: 'SYMLINK_SKIPPED',
        message: '已跳过符号链接',
        path: sanitizeWarningPath(rel),
      })
      continue // 不加入候选，不递归
    }

    // === 第 2 步：目录处理 ===
    if (entry.isDirectory()) {
      if (hasFolder) {
        candidates.push(buildCandidate(entryPath, rootDir, entry.name, 'folder', ''))
      }

      if (shouldRecurse) {
        // 符号链接循环防护（仅递归时检查）
        try {
          const realPath = await fs.promises.realpath(entryPath)
          if (visited.has(realPath)) continue
          visited.add(realPath)
        } catch {
          // realpath 失败，跳过该目录
          continue
        }

        await scanDirectoryLevel(entryPath, rootDir, extensions, candidates, warnings, visited, true)
      }
    }

    // === 第 3 步：文件处理 ===
    if (entry.isFile()) {
      const ext = getExtension(entry.name, false)
      if (matchesExtension(ext, false, extensions)) {
        candidates.push(buildCandidate(entryPath, rootDir, entry.name, 'file', ext))
      }
    }
    // FIFO、socket 等忽略
  }
}

/**
 * =========================================================================
 * 策略入口
 * =========================================================================
 */

async function scanAllFiles(dirPath, rootDir, extensions, candidates, warnings, visited, recursive) {
  // 根层级先注册 realpath
  try {
    const realPath = await fs.promises.realpath(dirPath)
    if (visited.has(realPath)) return
    visited.add(realPath)
  } catch {
    return
  }

  await scanDirectoryLevel(dirPath, rootDir, extensions, candidates, warnings, visited, recursive)
}

async function scanFoldersAsResources(dirPath, rootDir, extensions, candidates, warnings) {
  // folders-as-resources 始终只扫描直接子项，忽略 recursive
  await scanDirectoryLevel(dirPath, rootDir, extensions, candidates, warnings, new Set(), false)
}

async function scanLauncherCandidates(dirPath, rootDir, extensions, candidates, warnings, visited, recursive) {
  // 与 all-files 共用递归逻辑
  await scanAllFiles(dirPath, rootDir, extensions, candidates, warnings, visited, recursive)
}

/**
 * =========================================================================
 * 主入口：scanImportCandidates
 * =========================================================================
 */

async function scanImportCandidates(options) {
  const validation = validateScanOptions(options)
  if (!validation.ok) {
    return { success: false, code: validation.code, message: validation.message }
  }

  const rootResult = await normalizeAndValidateRoot(options.rootDir)
  if (!rootResult.ok) {
    return { success: false, code: rootResult.code, message: rootResult.message }
  }
  const rootDir = rootResult.normalized

  // recursive 默认 true，提供时必须为 boolean
  const recursive = resolveRecursive(options)

  const candidates = []
  const warnings = []
  const visited = new Set()

  try {
    switch (options.strategy) {
      case 'all-files':
        await scanAllFiles(rootDir, rootDir, options.extensions, candidates, warnings, visited, recursive)
        break
      case 'folders-as-resources':
        // folders-as-resources 始终 non-recursive，忽略 recursive 参数
        await scanFoldersAsResources(rootDir, rootDir, options.extensions, candidates, warnings)
        break
      case 'launcher-candidates':
        await scanLauncherCandidates(rootDir, rootDir, options.extensions, candidates, warnings, visited, recursive)
        break
    }
  } catch (err) {
    return {
      success: false,
      code: 'SCAN_ERROR',
      message: '扫描过程中发生意外错误',
    }
  }

  candidates.sort((a, b) => a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true }))

  return {
    success: true,
    candidates,
    warnings,
  }
}

/**
 * =========================================================================
 * 兼容层：旧 searchMatchingFiles API
 * =========================================================================
 */

async function searchMatchingFiles(rootDir, extensions) {
  try {
    if (!Array.isArray(extensions) || extensions.some(value => typeof value !== 'string')) {
      throw new TypeError('文件扩展名必须为字符串数组')
    }
    const suffixes = [...new Set(extensions.map(value => value.toLowerCase()))]
    const accepts = name => suffixes.some(suffix => name.toLowerCase().endsWith(suffix))

    // Dirents avoid stat calls for ordinary files. Follow links for this legacy
    // ABI, while the canonical directory set below cuts junction/symlink loops.
    async function list(directory) {
      const entries = await fs.promises.readdir(directory, { withFileTypes: true })
      const files = []
      const directories = []
      for (const entry of entries) {
        const absolute = path.join(directory, entry.name)
        let kind = entry
        if (entry.isSymbolicLink()) {
          try { kind = await fs.promises.stat(absolute) } catch { continue }
        }
        if (kind.isFile()) files.push(absolute)
        else if (kind.isDirectory()) directories.push(absolute)
      }
      return { files, directories }
    }

    let canonicalRoot
    try { canonicalRoot = await fs.promises.realpath(rootDir) } catch (error) {
      if (error.code === 'ENOENT') return { success: false, error: '目录不存在' }
      throw error
    }
    const root = await list(rootDir)
    const matches = root.files.filter(file => accepts(path.basename(file)))
    if (suffixes.length > 0) {
      for (const branch of root.directories) {
        const visited = new Set([canonicalRoot])
        const pending = [branch]
        while (pending.length > 0) {
          const directory = pending.pop()
          let canonical
          try { canonical = await fs.promises.realpath(directory) } catch (error) {
            if (error.code === 'ENOENT') continue
            throw error
          }
          if (visited.has(canonical)) continue
          visited.add(canonical)
          const listing = await list(directory)
          const winner = listing.files.find(file => accepts(path.basename(file)))
          if (winner) {
            matches.push(winner)
            break
          }
          // Reverse the stack insertion so enumeration order remains unchanged.
          for (let index = listing.directories.length - 1; index >= 0; index--) {
            pending.push(listing.directories[index])
          }
        }
      }
    }
    return { success: true, files: matches.map(file => path.relative(rootDir, file)) }
  } catch (error) {
    return { success: false, error: error.message }
  }
}

module.exports = {
  scanImportCandidates,
  searchMatchingFiles,
  _internal: {
    validateScanOptions,
    validateExtensionElement,
    normalizeAndValidateRoot,
    matchesExtension,
    getSuggestedResourceType,
    getExtension,
    computeRelative,
    sanitizeWarningPath,
    hasFolderMarker,
    buildCandidate,
    scanDirectoryLevel,
    AMBIGUOUS_EXTENSIONS,
    UNAMBIGUOUS_EXTENSION_TO_TYPE,
  },
}
