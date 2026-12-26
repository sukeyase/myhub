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

const { evaluateDirectoryTree } = require('./library-source-policy')
const fs = require('fs')
const path = require('path')
const { CLASS_IMPORT_POLICY, resolvePageImportPolicy } = require('./import-policy')
const mixedPackageScanner = require('./mixed-package-scanner')

const LAUNCHER_NOISE_PATTERN = /^(?:unins|uninstall|unitycrashhandler|crashreportclient|vc_redist|dxsetup|ndp4|vcredist)/i
const IMAGE_EXTENSIONS = new Set(CLASS_IMPORT_POLICY.SingleImage.extensions)
const VIDEO_EXTENSIONS = new Set(CLASS_IMPORT_POLICY.Video.extensions)
const AUDIO_EXTENSIONS = new Set(CLASS_IMPORT_POLICY.Audio.extensions)
const AUTO_EXTENSIONS = CLASS_IMPORT_POLICY.Other.extensions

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
function reviewSource(control, candidatePath) {
  return control?.evaluateSource?.(candidatePath)
}

async function omitSource(control, candidatePath) {
  return (await reviewSource(control, candidatePath))?.traversable === false
}

async function rateCandidate(candidate, control) {
  if (!control?.evaluateSource || candidate.contentRating) return true
  const policy = candidate.kind === 'folder'
    ? await evaluateDirectoryTree(candidate.absolutePath, control.evaluateSource, control.checkpoint).catch(() => null)
    : await reviewSource(control, candidate.absolutePath)
  control.check()
  if (!policy?.traversable) return false
  candidate.contentRating = policy.contentRating
  return true
}

function approvedScanControl(control, evaluateSource) {
  if (!evaluateSource) return control
  return {
    evaluateSource,
    check: () => control?.check(),
    checkpoint: () => control?.checkpoint?.(),
    // Emit discoveries only once candidates have passed source checks.
  }
}

async function scanDirectoryLevel(dirPath, rootDir, extensions, candidates, warnings, visited, shouldRecurse, control) {
  control?.check()
  if (control?.evaluateSource && await omitSource(control, dirPath)) return
  const entries = await safeReadDir(dirPath, rootDir, warnings)
  const hasFolder = hasFolderMarker(extensions)

  for (const entry of entries) {
    if (control?.checkpoint) await control.checkpoint()
    const entryPath = path.join(dirPath, entry.name)
    const sourcePolicy = control?.evaluateSource ? await reviewSource(control, entryPath) : undefined
    if (sourcePolicy?.traversable === false) continue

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
        control?.discover?.(candidates[candidates.length - 1])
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

        await scanDirectoryLevel(entryPath, rootDir, extensions, candidates, warnings, visited, true, control)
      }
    }

    // === 第 3 步：文件处理 ===
    if (entry.isFile()) {
      const ext = getExtension(entry.name, false)
      if (matchesExtension(ext, false, extensions)) {
        const candidate = buildCandidate(entryPath, rootDir, entry.name, 'file', ext)
        if (sourcePolicy) candidate.contentRating = sourcePolicy.contentRating
        candidates.push(candidate)
        control?.discover?.(candidate)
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

async function scanAllFiles(dirPath, rootDir, extensions, candidates, warnings, visited, recursive, control) {
  // 根层级先注册 realpath
  try {
    const realPath = await fs.promises.realpath(dirPath)
    if (visited.has(realPath)) return
    visited.add(realPath)
  } catch {
    return
  }

  await scanDirectoryLevel(dirPath, rootDir, extensions, candidates, warnings, visited, recursive, control)
}

async function scanFoldersAsResources(dirPath, rootDir, extensions, candidates, warnings, control) {
  // folders-as-resources 始终只扫描直接子项，忽略 recursive
  await scanDirectoryLevel(dirPath, rootDir, extensions, candidates, warnings, new Set(), false, control)
}

async function scanLauncherCandidates(dirPath, rootDir, extensions, candidates, warnings, visited, recursive, control) {
  // 与 all-files 共用递归逻辑
  await scanAllFiles(dirPath, rootDir, extensions, candidates, warnings, visited, recursive, control)
}

/**
 * =========================================================================
 * 主入口：scanImportCandidates
 * =========================================================================
 */

async function scanImportCandidates(options, trustedResourceTypeHint, progress, evaluateSource) {
  const control = approvedScanControl(progress, evaluateSource)
  const validation = validateScanOptions(options)
  if (!validation.ok) {
    return { success: false, code: validation.code, message: validation.message }
  }

  if (control?.evaluateSource && await omitSource(control, options.rootDir)) return { success: false, code: 'SOURCE_REVIEW_REQUIRED', message: '所选来源需要审核' }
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
    const hintedType = trustedResourceTypeHint
    if (hintedType !== undefined && !Object.prototype.hasOwnProperty.call(CLASS_IMPORT_POLICY, hintedType)) {
      return { success: false, code: 'INVALID_RESOURCE_TYPE', message: '不支持的资源类型' }
    }

    if (hintedType === 'Anime' || hintedType === 'AudioFolder') {
      const mediaExtensions = hintedType === 'Anime' ? VIDEO_EXTENSIONS : AUDIO_EXTENSIONS
      if (await hasDirectMediaFile(rootDir, mediaExtensions, control)) {
        candidates.push(buildCandidate(rootDir, rootDir, path.basename(rootDir), 'folder', ''))
        control?.discover?.(candidates[candidates.length - 1])
      }
      await scanTypedMediaFolders(rootDir, rootDir, hintedType, candidates, warnings, control)
    } else {
      if ((hintedType === 'Manga' || hintedType === 'Image') && await hasDirectMediaFile(rootDir, IMAGE_EXTENSIONS, control)) {
        candidates.push(buildCandidate(rootDir, rootDir, path.basename(rootDir), 'folder', ''))
        control?.discover?.(candidates[candidates.length - 1])
      }
      switch (options.strategy) {
        case 'all-files':
          await scanAllFiles(rootDir, rootDir, options.extensions, candidates, warnings, visited, recursive, control)
          break
        case 'folders-as-resources':
          // folders-as-resources 始终 non-recursive，忽略 recursive 参数
          await scanFoldersAsResources(rootDir, rootDir, options.extensions, candidates, warnings, control)
          break
        case 'launcher-candidates':
          await scanLauncherCandidates(rootDir, rootDir, options.extensions, candidates, warnings, visited, recursive, control)
          break
      }
      if (hintedType === 'Manga' || hintedType === 'Image') {
        await removeImageShellFolders(candidates, control)
      }
    }

    if (hintedType === 'Game' || hintedType === 'Software') {
      for (const candidate of candidates) {
        markLauncherNoise(candidate, hintedType)
      }
    }
  } catch (err) {
    control?.check()
    return {
      success: false,
      code: 'SCAN_ERROR',
      message: '扫描过程中发生意外错误',
    }
  }

  if (evaluateSource) {
    for (let index = candidates.length - 1; index >= 0; index--) {
      if (!await rateCandidate(candidates[index], control)) candidates.splice(index, 1)
      else progress?.discover(candidates[index])
    }
  }
  candidates.sort((a, b) => a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true }))

  return {
    success: true,
    candidates,
    warnings,
  }
}

async function hasDirectMediaFile(directory, extensions, control) {
  control?.check()
  if (control?.evaluateSource && await omitSource(control, directory)) return false
  const entries = await safeReadDir(directory, directory, [])
  for (const entry of entries) {
    if (control?.checkpoint) await control.checkpoint()
    if (control?.evaluateSource && await omitSource(control, path.join(directory, entry.name))) continue
    if (!entry.isFile() || await isSymlink(entry, directory)) continue
    if (extensions.has(path.extname(entry.name).toLowerCase())) return true
  }
  return false
}

async function removeImageShellFolders(candidates, control) {
  control?.check()
  for (let i = candidates.length - 1; i >= 0; i--) {
    const candidate = candidates[i]
    if (candidate.kind === 'folder' && !await hasDirectMediaFile(candidate.absolutePath, IMAGE_EXTENSIONS, control)) {
      candidates.splice(i, 1)
    }
  }
}

async function scanTypedMediaFolders(rootDir, scanRoot, resourceType, candidates, warnings, control) {
  control?.check()
  const extensions = resourceType === 'Anime' ? VIDEO_EXTENSIONS : AUDIO_EXTENSIONS
  const rootEntries = control?.evaluateSource && await omitSource(control, rootDir) ? [] : await safeReadDir(rootDir, scanRoot, warnings)
  for (const first of rootEntries) {
    if (control?.checkpoint) await control.checkpoint()
    const firstPath = path.join(rootDir, first.name)
    if (control?.evaluateSource && await omitSource(control, firstPath)) continue
    if (await isSymlink(first, rootDir)) {
      warnings.push({ code: 'SYMLINK_SKIPPED', message: '已跳过符号链接', path: sanitizeWarningPath(computeRelative(firstPath, scanRoot)) })
      continue
    }
    if (!first.isDirectory()) continue
    const firstReal = await fs.promises.realpath(firstPath).catch(() => null)
    if (!firstReal) continue
    if (await hasDirectMediaFile(firstPath, extensions, control)) {
      candidates.push(buildCandidate(firstPath, scanRoot, first.name, 'folder', ''))
      control?.discover?.(candidates[candidates.length - 1])
      continue
    }
    const secondEntries = await safeReadDir(firstPath, scanRoot, warnings)
    for (const second of secondEntries) {
      if (control?.checkpoint) await control.checkpoint()
      const secondPath = path.join(firstPath, second.name)
      if (control?.evaluateSource && await omitSource(control, secondPath)) continue
      if (await isSymlink(second, firstPath)) {
        warnings.push({ code: 'SYMLINK_SKIPPED', message: '已跳过符号链接', path: sanitizeWarningPath(computeRelative(secondPath, scanRoot)) })
        continue
      }
      if (!second.isDirectory()) continue
      const secondReal = await fs.promises.realpath(secondPath).catch(() => null)
      if (!secondReal || secondReal === firstReal) continue
      if (await hasDirectMediaFile(secondPath, extensions, control)) {
        candidates.push(buildCandidate(secondPath, scanRoot, second.name, 'folder', ''))
        control?.discover?.(candidates[candidates.length - 1])
      }
    }
  }
}

function getAutoResourceType(extension) {
  const matchesByPolicy = new Map()
  for (const [resourceType, policy] of Object.entries(CLASS_IMPORT_POLICY)) {
    if (resourceType === 'Other' || !policy.extensions.includes(extension)) continue
    const canonicalType = policy.policyId === 'manga' ? 'Manga' : resourceType
    matchesByPolicy.set(policy.policyId, canonicalType)
  }
  return matchesByPolicy.size === 1 ? matchesByPolicy.values().next().value : 'Other'
}

function isLauncherNoiseCandidate(name, extension = '') {
  if (typeof name !== 'string' || !LAUNCHER_NOISE_PATTERN.test(name)) return false
  const ext = (extension || path.extname(name)).toLowerCase()
  const launcherTypes = ['Game', 'Software']
  const isAcceptedByLauncherPolicy = launcherTypes.some(resourceType => CLASS_IMPORT_POLICY[resourceType].extensions.includes(ext))
  if (!isAcceptedByLauncherPolicy) return false
  return !Object.entries(CLASS_IMPORT_POLICY).some(([resourceType, policy]) =>
    !launcherTypes.includes(resourceType) && policy.extensions.includes(ext),
  )
}

function markLauncherNoise(candidate, resourceType) {
  if ((resourceType === 'Game' || resourceType === 'Software') && candidate?.kind === 'file' && isLauncherNoiseCandidate(candidate.name, candidate.extension)) {
    candidate.isNoiseCandidate = true
  }
  return candidate
}

function buildAutoCandidate(absolutePath, rootDir, name, kind, extension, classifiedResourceType) {
  const candidate = buildCandidate(absolutePath, rootDir, name, kind, extension)
  candidate.classifiedResourceType = classifiedResourceType
  if (kind === 'file' && isLauncherNoiseCandidate(name, extension)) {
    candidate.isNoiseCandidate = true
  }
  return candidate
}

function hasPathPrefix(candidatePath, rootPath) {
  const relative = path.relative(rootPath, candidatePath)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

function isDirectFileChild(folderPath, filePath) {
  const parentPath = path.dirname(path.resolve(filePath))
  const resolvedFolder = path.resolve(folderPath)
  return process.platform === 'win32'
    ? parentPath.toLowerCase() === resolvedFolder.toLowerCase()
    : parentPath === resolvedFolder
}

async function scanAutoMediaFolders(rootDir, scanRoot, warnings, control) {
  control?.check()
  const found = []
  const rootEntries = control?.evaluateSource && await omitSource(control, rootDir) ? [] : await safeReadDir(rootDir, scanRoot, warnings)
  for (const first of rootEntries) {
    if (control?.checkpoint) await control.checkpoint()
    const firstPath = path.join(rootDir, first.name)
    if (control?.evaluateSource && await omitSource(control, firstPath)) continue
    if (await isSymlink(first, rootDir)) {
      warnings.push({ code: 'SYMLINK_SKIPPED', message: '已跳过符号链接', path: sanitizeWarningPath(computeRelative(firstPath, scanRoot)) })
      continue
    }
    if (!first.isDirectory()) continue
    const firstReal = await fs.promises.realpath(firstPath).catch(() => null)
    if (!firstReal) continue
    const firstHasVideo = await hasDirectMediaFile(firstPath, VIDEO_EXTENSIONS, control)
    const firstHasAudio = await hasDirectMediaFile(firstPath, AUDIO_EXTENSIONS, control)
    if (firstHasVideo || firstHasAudio) {
      if (firstHasVideo && firstHasAudio) continue
      const className = firstHasVideo ? 'Anime' : 'AudioFolder'
      found.push({ absolutePath: firstPath, name: first.name, className })
      continue
    }
    const secondEntries = await safeReadDir(firstPath, scanRoot, warnings)
    for (const second of secondEntries) {
      if (control?.checkpoint) await control.checkpoint()
      const secondPath = path.join(firstPath, second.name)
      if (control?.evaluateSource && await omitSource(control, secondPath)) continue
      if (await isSymlink(second, firstPath)) {
        warnings.push({ code: 'SYMLINK_SKIPPED', message: '已跳过符号链接', path: sanitizeWarningPath(computeRelative(secondPath, scanRoot)) })
        continue
      }
      if (!second.isDirectory()) continue
      const secondReal = await fs.promises.realpath(secondPath).catch(() => null)
      if (!secondReal || secondReal === firstReal) continue
      const hasVideo = await hasDirectMediaFile(secondPath, VIDEO_EXTENSIONS, control)
      const hasAudio = await hasDirectMediaFile(secondPath, AUDIO_EXTENSIONS, control)
      if (hasVideo || hasAudio) {
        if (hasVideo && hasAudio) continue
        const className = hasVideo ? 'Anime' : 'AudioFolder'
        found.push({ absolutePath: secondPath, name: second.name, className })
      }
    }
  }
  return found.filter(candidate => !found.some(other => other !== candidate && other.className === candidate.className && hasPathPrefix(other.absolutePath, candidate.absolutePath)))
}

async function isClearImagePack(directory, control) {
  control?.check()
  if (control?.evaluateSource && await omitSource(control, directory)) return false
  let entries
  try { entries = await fs.promises.readdir(directory, { withFileTypes: true }) } catch { return false }
  let imageCount = 0
  for (const entry of entries) {
    if (control?.checkpoint) await control.checkpoint()
    if (control?.evaluateSource && await omitSource(control, path.join(directory, entry.name))) continue
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) continue
    if (!entry.isFile()) continue
    if (!IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) return false
    imageCount++
  }
  return imageCount > 0
}

async function scanAutoImageFolders(rootDir, scanRoot, warnings, control) {
  control?.check()
  const found = []
  if (await isClearImagePack(rootDir, control)) {
    found.push({ absolutePath: rootDir, name: path.basename(rootDir), className: 'Manga' })
  }
  const rootEntries = control?.evaluateSource && await omitSource(control, rootDir) ? [] : await safeReadDir(rootDir, scanRoot, warnings)
  for (const first of rootEntries) {
    if (control?.checkpoint) await control.checkpoint()
    const firstPath = path.join(rootDir, first.name)
    if (control?.evaluateSource && await omitSource(control, firstPath)) continue
    if (await isSymlink(first, rootDir)) {
      warnings.push({ code: 'SYMLINK_SKIPPED', message: '已跳过符号链接', path: sanitizeWarningPath(computeRelative(firstPath, scanRoot)) })
      continue
    }
    if (!first.isDirectory()) continue
    if (await isClearImagePack(firstPath, control)) found.push({ absolutePath: firstPath, name: first.name, className: 'Manga' })
    const secondEntries = await safeReadDir(firstPath, scanRoot, warnings)
    for (const second of secondEntries) {
      if (control?.checkpoint) await control.checkpoint()
      const secondPath = path.join(firstPath, second.name)
      if (control?.evaluateSource && await omitSource(control, secondPath)) continue
      if (await isSymlink(second, firstPath)) {
        warnings.push({ code: 'SYMLINK_SKIPPED', message: '已跳过符号链接', path: sanitizeWarningPath(computeRelative(secondPath, scanRoot)) })
        continue
      }
      if (second.isDirectory() && await isClearImagePack(secondPath, control)) found.push({ absolutePath: secondPath, name: second.name, className: 'Manga' })
    }
  }
  return found.filter(candidate => !found.some(other => other !== candidate && hasPathPrefix(other.absolutePath, candidate.absolutePath)))
}

function commonDirectory(paths) {
  if (!paths.length) return ''
  let current = path.resolve(paths[0])
  for (const value of paths.slice(1)) {
    const target = path.resolve(value)
    if (path.parse(target).root.toLowerCase() !== path.parse(current).root.toLowerCase()) return ''
    while (current && !hasPathPrefix(target, current)) {
      const parent = path.dirname(current)
      if (parent === current) break
      current = parent
    }
  }
  return current
}

async function validateSelectedPath(inputPath) {
  if (typeof inputPath !== 'string' || !path.isAbsolute(inputPath)) {
    return { ok: false, code: 'INVALID_PATH', message: '所选路径无效' }
  }
  try {
    const resolved = path.resolve(inputPath)
    let current = resolved
    while (true) {
      const component = await fs.promises.lstat(current)
      if (component.isSymbolicLink()) return { ok: false, code: 'SYMLINK_SKIPPED', message: '不支持符号链接来源' }
      const parent = path.dirname(current)
      if (parent === current) break
      current = parent
    }
    const realPath = await fs.promises.realpath(resolved)
    const stat = await fs.promises.stat(realPath, { bigint: true })
    if (!stat.isFile() && !stat.isDirectory()) return { ok: false, code: 'UNSUPPORTED_PATH', message: '所选路径不是普通文件或目录' }
    return { ok: true, absolutePath: realPath, kind: stat.isDirectory() ? 'folder' : 'file', identity: [stat.dev, stat.ino, stat.birthtimeNs].join(':') }
  } catch (error) {
    return { ok: false, code: error.code === 'ENOENT' ? 'PATH_NOT_FOUND' : 'PATH_ACCESS_FAILED', message: '无法读取所选路径' }
  }
}

async function scanSelectedSources(input, options = {}) {
  if (!input || typeof input !== 'object' || !['files', 'folder', 'drop'].includes(input.source) || !['page', 'auto'].includes(input.mode)) {
    return { success: false, code: 'INVALID_INPUT', message: '参数不合法' }
  }
  const allowedKeys = new Set(['source', 'mode', 'pageId', 'resourceType', 'paths'])
  if (Object.keys(input).some(key => !allowedKeys.has(key))) return { success: false, code: 'INVALID_INPUT', message: '参数不合法' }
  let pagePolicy = null
  if (input.mode === 'page') {
    const resolved = resolvePageImportPolicy(input.pageId, input.resourceType)
    if (!resolved.ok) return { success: false, code: resolved.code, message: resolved.message }
    pagePolicy = resolved.policy
  } else if (input.pageId !== undefined || input.resourceType !== undefined) {
    return { success: false, code: 'INVALID_INPUT', message: '自动识别不接受页面类型' }
  }
  if (!Array.isArray(input.paths) || input.paths.length === 0 || input.paths.length > 256) {
    return { success: false, code: 'INVALID_INPUT', message: '来源路径数量无效' }
  }
  if (input.source === 'folder' && input.paths.length !== 1) return { success: false, code: 'INVALID_INPUT', message: '文件夹来源只能包含一个路径' }

  const progress = options.control
  const evaluateSource = options.evaluateSource
  const control = approvedScanControl(progress, evaluateSource)
  const selected = []
  for (const rawPath of input.paths) {
    control?.check()
    if (control?.evaluateSource && await omitSource(control, rawPath)) continue
    const checked = await validateSelectedPath(rawPath)
    if (!checked.ok) return checked
    if (input.source === 'files' && checked.kind !== 'file') return { success: false, code: 'NOT_A_FILE', message: '文件来源包含非文件路径' }
    if (input.source === 'folder' && checked.kind !== 'folder') return { success: false, code: 'NOT_A_DIRECTORY', message: '文件夹来源不是目录' }
    if (options.expectedRootIdentity !== undefined && checked.identity !== options.expectedRootIdentity) {
      return { success: false, code: 'SOURCE_SELECTION_FAILED', message: '最近来源目录已变化' }
    }
    selected.push(checked)
  }

  if (selected.length === 0) return { success: false, code: 'SOURCE_REVIEW_REQUIRED', message: '所选来源需要审核' }
  const rootsForCommon = selected.map(item => item.kind === 'folder' ? item.absolutePath : path.dirname(item.absolutePath))
  const rootPath = input.source === 'folder' ? selected[0].absolutePath : commonDirectory(rootsForCommon)
  const explicitlySelectedFilePaths = new Set(selected
    .filter(item => item.kind === 'file')
    .map(item => process.platform === 'win32' ? item.absolutePath.toLowerCase() : item.absolutePath))
  const candidates = []
  const warnings = []
  const seen = new Set()
  const add = async candidate => {
    if (!await rateCandidate(candidate, control)) return
    const key = process.platform === 'win32' ? candidate.absolutePath.toLowerCase() : candidate.absolutePath
    if (seen.has(key)) return
    seen.add(key)
    candidate.relativePath = rootPath ? computeRelative(candidate.absolutePath, rootPath) : path.basename(candidate.absolutePath)
    if (candidate.relativePath === '..' || candidate.relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(candidate.relativePath)) {
      candidate.relativePath = path.basename(candidate.absolutePath)
    }
    candidates.push(candidate)
    progress?.discover(candidate)
  }

  for (const item of selected) {
    control?.check()
    if (item.kind === 'file') {
      const extension = getExtension(path.basename(item.absolutePath), false)
      if (input.mode === 'page') {
        const accepted = pagePolicy.extensions.includes('*') || pagePolicy.extensions.includes(extension)
        if (!accepted) {
          if (input.source === 'drop') {
            const warningPath = rootPath ? path.relative(rootPath, item.absolutePath) : path.basename(item.absolutePath)
            warnings.push({ code: 'EXTENSION_NOT_ACCEPTED', message: '已跳过当前资源类型不支持的文件', path: sanitizeWarningPath(warningPath) })
            continue
          }
          return { success: false, code: 'EXTENSION_NOT_ACCEPTED', message: '该文件类型不被当前页面接受' }
        }
        await add(markLauncherNoise(buildCandidate(item.absolutePath, rootPath, path.basename(item.absolutePath), 'file', extension), input.resourceType))
      } else {
        await add(buildAutoCandidate(item.absolutePath, rootPath, path.basename(item.absolutePath), 'file', extension, getAutoResourceType(extension)))
      }
      continue
    }

    const scanExtensions = input.mode === 'page' ? pagePolicy.extensions : AUTO_EXTENSIONS
    const strategy = input.mode === 'page' ? pagePolicy.strategy : 'all-files'
    const hint = input.mode === 'page' ? input.resourceType : undefined
    const scan = await scanImportCandidates({ rootDir: item.absolutePath, strategy, extensions: scanExtensions, recursive: true }, hint, evaluateSource ? undefined : progress, evaluateSource)
    if (!scan.success) return scan
    warnings.push(...scan.warnings)
    for (const candidate of scan.candidates) {
      if (input.mode === 'auto') {
        const classified = buildAutoCandidate(candidate.absolutePath, rootPath, candidate.name, candidate.kind, candidate.extension, getAutoResourceType(candidate.extension))
        if (candidate.contentRating) classified.contentRating = candidate.contentRating
        await add(classified)
      } else {
        await add(candidate)
      }
    }
    if (input.mode === 'auto') {
      const folders = await scanAutoMediaFolders(item.absolutePath, item.absolutePath, warnings, control)
      for (const folder of folders) {
        await add(buildAutoCandidate(folder.absolutePath, rootPath, folder.name, 'folder', '', folder.className))
      }
      const imageFolders = await scanAutoImageFolders(item.absolutePath, item.absolutePath, warnings, control)
      for (const folder of imageFolders) {
        await add(buildAutoCandidate(folder.absolutePath, rootPath, folder.name, 'folder', '', folder.className))
      }
    }
  }

  // Keep the complete, main-validated leaf inventory before legacy Anime/Manga
  // folder suppression. Smart-package mode consumes this snapshot; ordinary
  // imports continue using the filtered candidate list below.
  control?.check()
  const approvedRoots = []
  for (const item of selected) {
    if (item.kind !== 'folder') continue
    const approval = evaluateSource ? await evaluateDirectoryTree(item.absolutePath, evaluateSource, control?.checkpoint).catch(() => null) : null
    control?.check()
    if (!evaluateSource || approval?.traversable) {
      approvedRoots.push(approval ? { ...item, contentRating: approval.contentRating } : item)
    }
  }
  const mixedPackageScanInput = options.includeMixedPackageScan === true
    ? {
        candidates: candidates.slice(),
        completeDirectoryRoots: approvedRoots.map(item => item.absolutePath),
        authorizedSources: selected.map(item => ({ kind: item.kind, absolutePath: item.absolutePath })),
      }
    : null

  if (input.mode === 'auto' && candidates.some(candidate => candidate.kind === 'folder' && (candidate.classifiedResourceType === 'Anime' || candidate.classifiedResourceType === 'AudioFolder' || candidate.classifiedResourceType === 'Manga'))) {
    const sourceFolders = candidates.filter(candidate => candidate.kind === 'folder' && (candidate.classifiedResourceType === 'Anime' || candidate.classifiedResourceType === 'AudioFolder' || candidate.classifiedResourceType === 'Manga'))
    const sourceFolderKeys = new Set(sourceFolders.map(folder =>
      `${folder.classifiedResourceType}\u0000${process.platform === 'win32' ? path.resolve(folder.absolutePath).toLowerCase() : path.resolve(folder.absolutePath)}`,
    ))
    for (let i = candidates.length - 1; i >= 0; i--) {
      const candidate = candidates[i]
      if (candidate.kind !== 'file') continue
      const parentType = candidate.classifiedResourceType === 'Video' ? 'Anime' : candidate.classifiedResourceType === 'Audio' ? 'AudioFolder' : candidate.classifiedResourceType === 'SingleImage' ? 'Manga' : null
      const fileKey = process.platform === 'win32' ? candidate.absolutePath.toLowerCase() : candidate.absolutePath
      const parentDirectory = path.dirname(path.resolve(candidate.absolutePath))
      const normalizedParentDirectory = process.platform === 'win32' ? parentDirectory.toLowerCase() : parentDirectory
      if (parentType && !explicitlySelectedFilePaths.has(fileKey) && sourceFolderKeys.has(`${parentType}\u0000${normalizedParentDirectory}`)) {
        candidates.splice(i, 1)
      }
    }
  }
  candidates.sort((a, b) => a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true }))
  return {
    success: true,
    candidates,
    warnings,
    rootPath,
    // Private main-only handoff requested by import-scanner-handlers. The IPC
    // handler strips this field before returning data to the renderer.
    ...(mixedPackageScanInput ? { mixedPackageScanInput } : {}),
    ...(options.includeSelectedRoots ? { selectedRoots: approvedRoots } : {}),
  }
}

/**
 * =========================================================================
 * 兼容层：旧 searchMatchingFiles API
 * =========================================================================
 */

async function searchMatchingFiles(rootDir, extensions, evaluateSource) {
  try {
    if (!Array.isArray(extensions) || extensions.some(value => typeof value !== 'string')) {
      throw new TypeError('文件扩展名必须为字符串数组')
    }
    const suffixes = [...new Set(extensions.map(value => value.toLowerCase()))]
    const accepts = name => suffixes.some(suffix => name.toLowerCase().endsWith(suffix))

    // Dirents avoid stat calls for ordinary files. Follow links for this legacy
    // ABI, while the canonical directory set below cuts junction/symlink loops.
    async function list(directory) {
      if ((await evaluateSource?.(directory))?.traversable === false) return { files: [], directories: [] }
      const entries = await fs.promises.readdir(directory, { withFileTypes: true })
      const files = []
      const directories = []
      for (const entry of entries) {
        const absolute = path.join(directory, entry.name)
        if ((await evaluateSource?.(absolute))?.traversable === false) continue
        let kind = entry
        if (entry.isSymbolicLink()) {
          try { kind = await fs.promises.stat(absolute) } catch { continue }
        }
        if (kind.isFile()) files.push(absolute)
        else if (kind.isDirectory()) directories.push(absolute)
      }
      return { files, directories }
    }

    if ((await evaluateSource?.(rootDir))?.traversable === false) return { success: false, error: '所选来源需要审核' }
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
    return { success: false, error: evaluateSource ? '扫描处理失败' : error.message }
  }
}

module.exports = {
  scanImportCandidates,
  searchMatchingFiles,
  scanSelectedSources,
  validateSelectedPath,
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
    getAutoResourceType,
    isLauncherNoiseCandidate,
    markLauncherNoise,
    scanTypedMediaFolders,
    scanAutoMediaFolders,
    scanAutoImageFolders,
    mixedPackageScanner,
    LAUNCHER_NOISE_PATTERN,
  },
}
