/**
 * 主题包主进程加载器（第 21 阶段 §10.6）
 *
 * 本文件是 src/types/themePackage.ts 纯共享 schema 的 **fs 实现镜像**（CJS）：
 * 校验规则、上限常量、公开错误码与共享 schema 一致（契约测试双端验证）。
 * 只读操作；主题根必须显式注入（测试注入临时根，禁止回退真实 SaveData）。
 *
 * 安全要点：
 * - realpath 包含判定：candidate === root || startsWith(root + sep)，Windows 大小写/分隔符一致化；
 * - 相对路径按路径段精确拒绝 '.' 与 '..'（不误拒 image..backup.png 等合法文件名）；
 * - 逐级 lstat：symlink / junction / reparse point 一律拒绝；
 * - manifest 计入文件数量/总大小限制；引用图片同时验证扩展名、文件签名与像素上限；
 * - JPEG SOF 可能位于大段 APPn/EXIF 之后：按 MAX_IMAGE_HEADER_READ 上限读取足够数据；
 * - 公开错误码脱敏（theme.invalid / theme.missing / theme.tooLarge / theme.unsafe）。
 */

const fs = require('fs')
const path = require('path')

// ---------------------------------------------------------------------------
// 常量（与 src/types/themePackage.ts 保持一致）
// ---------------------------------------------------------------------------

const THEME_PUBLIC_ERROR_CODES = ['theme.invalid', 'theme.missing', 'theme.tooLarge', 'theme.unsafe']
const MAX_THEME_FILE_SIZE = 5 * 1024 * 1024
const MAX_THEME_TOTAL_SIZE = 50 * 1024 * 1024
const MAX_THEME_FILE_COUNT = 200
const MAX_IMAGE_DIMENSION = 4096
const MAX_IMAGE_HEADER_READ = 256 * 1024
const ALLOWED_THEME_IMAGE_EXTENSIONS = ['.png', '.webp', '.jpg', '.jpeg']
const BUILTIN_ICON_PACK_IDS = ['default']
const THEME_ID_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/
const MANIFEST_ALLOWED_FIELDS = ['id', 'name', 'base', 'colors', 'radius', 'shadow', 'density', 'fontScale', 'background', 'iconPack', 'covers']
const MANIFEST_BACKGROUND_ALLOWED_FIELDS = ['source', 'path', 'fit', 'fixed', 'blur', 'overlayOpacity']
const MANIFEST_COLORS_ALLOWED_KEYS = ['primary', 'accent', 'bgPage', 'bgCard', 'bgPopover', 'textPrimary', 'textSecondary', 'textTertiary', 'borderColor']
const PREDEFINED_COLOR_KEYS = ['--color-primary', '--color-accent', '--bg-page', '--bg-card', '--bg-popover', '--text-primary', '--text-secondary', '--text-tertiary', '--border-color']
const MANIFEST_COVERS_ALLOWED_KEYS = ['game', 'software', 'manga', 'singleImage', 'video', 'anime', 'novel', 'website', 'audio', 'other']
const THEME_RADIUS_LEVELS = ['small', 'medium', 'large']
const THEME_SHADOW_LEVELS = ['flat', 'normal', 'soft']
const THEME_DENSITY_LEVELS = ['compact', 'comfortable', 'relaxed']
const THEME_FIT_LEVELS = ['cover', 'contain', 'stretch', 'center']

// ---------------------------------------------------------------------------
// 纯字符串校验（与共享 schema 一致）
// ---------------------------------------------------------------------------

function normalizePathForCompare(p) {
  let out = String(p).replace(/\\/g, '/').toLowerCase()
  while (out.length > 1 && out.endsWith('/')) out = out.slice(0, -1)
  return out
}

function isWithinRoot(candidate, root) {
  const c = normalizePathForCompare(candidate)
  const r = normalizePathForCompare(root)
  if (c === r) return true
  return c.startsWith(r + '/')
}

function isValidThemeId(id) {
  return typeof id === 'string' && THEME_ID_REGEX.test(id)
}

function isUnsafeValueString(value) {
  if (typeof value !== 'string') return false
  const trimmed = value.trimStart()
  return trimmed.startsWith('<') || trimmed.startsWith('{') || trimmed.startsWith('(')
}

function isValidThemeColor(value) {
  if (typeof value !== 'string') return false
  if (/^#[0-9a-fA-F]{3,8}$/.test(value)) return true
  return PREDEFINED_COLOR_KEYS.includes(value)
}

function isUrlOrProtocol(value) {
  if (typeof value !== 'string') return false
  const lower = value.toLowerCase()
  return /^[a-z][a-z0-9+.-]*:/.test(lower) && !/^[a-zA-Z]:[\\/]/.test(value)
}

/** 精确路径段规则：整段 '.' 或 '..' 拒绝；单段内含点号（image..backup.png）合法 */
function isSafeThemeRelativePath(value) {
  if (typeof value !== 'string' || value.length === 0) return false
  if (isUrlOrProtocol(value)) return false
  if (/^[a-zA-Z]:[\\/]/.test(value)) return false
  if (value.startsWith('/') || value.startsWith('\\\\')) return false
  const segments = value.split(/[\\/]/)
  for (const seg of segments) {
    if (seg === '.' || seg === '..') return false
  }
  return true
}

function hasAllowedThemeImageExtension(value) {
  const lower = String(value).toLowerCase()
  return ALLOWED_THEME_IMAGE_EXTENSIONS.some(ext => lower.endsWith(ext))
}

/** 图片文件签名类型（与共享 schema detectImageSignature 一致） */
function detectImageSignature(buf) {
  if (!buf || buf.length < 12) return null
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
      buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return 'png'
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp'
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpeg'
  return null
}

/** 扩展名对应的期望签名类型；不支持 → null */
function imageExtensionType(value) {
  const lower = String(value).toLowerCase()
  if (lower.endsWith('.png')) return 'png'
  if (lower.endsWith('.webp')) return 'webp'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'jpeg'
  return null
}

function isPlainObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

// ---------------------------------------------------------------------------
// manifest 严格 schema（与共享 schema 一致）
// ---------------------------------------------------------------------------

function validateManifest(raw) {
  const fail = (reason) => ({ ok: false, error: 'theme.invalid', reason })
  if (!isPlainObject(raw)) return fail('manifest 必须是对象')

  for (const key of Object.keys(raw)) {
    if (!MANIFEST_ALLOWED_FIELDS.includes(key)) return fail(`未知字段: ${key}`)
  }

  if (!isValidThemeId(raw.id) || raw.id === 'light') return fail('无效 theme id')
  if (typeof raw.name !== 'string' || raw.name.trim().length === 0 || raw.name.length > 200) return fail('无效 name')
  if (raw.base !== 'light' && raw.base !== 'dark') return fail('无效 base')

  const manifest = { id: raw.id, name: raw.name.trim(), base: raw.base }

  if (raw.colors !== undefined) {
    if (!isPlainObject(raw.colors)) return fail('colors 必须是对象')
    const colors = {}
    for (const key of Object.keys(raw.colors)) {
      if (!MANIFEST_COLORS_ALLOWED_KEYS.includes(key)) return fail(`colors 未知键: ${key}`)
      const value = raw.colors[key]
      if (isUnsafeValueString(value)) return fail('colors 注入字符串')
      if (!isValidThemeColor(value)) return fail(`非法颜色: ${String(key)}`)
      colors[key] = value
    }
    manifest.colors = colors
  }

  if (raw.radius !== undefined) {
    if (typeof raw.radius !== 'string' || !THEME_RADIUS_LEVELS.includes(raw.radius)) return fail('无效 radius')
    manifest.radius = raw.radius
  }
  if (raw.shadow !== undefined) {
    if (typeof raw.shadow !== 'string' || !THEME_SHADOW_LEVELS.includes(raw.shadow)) return fail('无效 shadow')
    manifest.shadow = raw.shadow
  }
  if (raw.density !== undefined) {
    if (typeof raw.density !== 'string' || !THEME_DENSITY_LEVELS.includes(raw.density)) return fail('无效 density')
    manifest.density = raw.density
  }
  if (raw.fontScale !== undefined) {
    if (typeof raw.fontScale !== 'number' || !Number.isFinite(raw.fontScale)) return fail('无效 fontScale')
    manifest.fontScale = Math.min(1.25, Math.max(0.875, raw.fontScale))
  }

  if (raw.iconPack !== undefined) {
    if (typeof raw.iconPack !== 'string' || !BUILTIN_ICON_PACK_IDS.includes(raw.iconPack)) {
      return fail(`未知 iconPack: ${String(raw.iconPack)}`)
    }
    manifest.iconPack = raw.iconPack
  }

  if (raw.background !== undefined) {
    if (!isPlainObject(raw.background)) return fail('background 必须是对象')
    for (const key of Object.keys(raw.background)) {
      if (!MANIFEST_BACKGROUND_ALLOWED_FIELDS.includes(key)) return fail(`background 未知字段: ${key}`)
    }
    if (raw.background.source !== 'theme') return fail('background.source 必须为 theme')
    const bgPath = raw.background.path
    if (typeof bgPath !== 'string' || !isSafeThemeRelativePath(bgPath)) return fail('background.path 非法相对路径')
    if (!hasAllowedThemeImageExtension(bgPath)) return fail('background.path 非安全位图格式')
    const bg = { source: 'theme', path: bgPath }
    if (raw.background.fit !== undefined) {
      if (typeof raw.background.fit !== 'string' || !THEME_FIT_LEVELS.includes(raw.background.fit)) return fail('无效 background.fit')
      bg.fit = raw.background.fit
    }
    if (raw.background.fixed !== undefined) {
      if (typeof raw.background.fixed !== 'boolean') return fail('无效 background.fixed')
      bg.fixed = raw.background.fixed
    }
    if (raw.background.blur !== undefined) {
      if (typeof raw.background.blur !== 'number' || !Number.isFinite(raw.background.blur)) return fail('无效 background.blur')
      bg.blur = Math.round(Math.min(20, Math.max(0, raw.background.blur)))
    }
    if (raw.background.overlayOpacity !== undefined) {
      if (typeof raw.background.overlayOpacity !== 'number' || !Number.isFinite(raw.background.overlayOpacity)) return fail('无效 background.overlayOpacity')
      bg.overlayOpacity = Math.min(0.9, Math.max(0, raw.background.overlayOpacity))
    }
    manifest.background = bg
  }

  if (raw.covers !== undefined) {
    if (!isPlainObject(raw.covers)) return fail('covers 必须是对象')
    const covers = {}
    for (const key of Object.keys(raw.covers)) {
      if (!MANIFEST_COVERS_ALLOWED_KEYS.includes(key)) return fail(`covers 未知键: ${key}`)
      const value = raw.covers[key]
      if (typeof value !== 'string' || !isSafeThemeRelativePath(value)) return fail('covers 非法相对路径')
      if (!hasAllowedThemeImageExtension(value)) return fail('covers 非安全位图格式')
      covers[key] = value
    }
    manifest.covers = covers
  }

  return { ok: true, manifest }
}

// ---------------------------------------------------------------------------
// 图片尺寸解析（零依赖；与共享 schema parseImageSizeFromBuffer 一致）
// ---------------------------------------------------------------------------

function parseImageSizeFromBuffer(buf) {
  if (!buf || buf.length < 24) return null

  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
      buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) {
    if (buf.length < 24) return null
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  }

  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') {
    const subtype = buf.toString('latin1', 12, 16)
    if (subtype === 'VP8 ' && buf.length >= 30) {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
    }
    if (subtype === 'VP8L' && buf.length >= 25) {
      if (buf[20] !== 0x2f) return null
      const bits = buf.readUInt32LE(21)
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
    }
    if (subtype === 'VP8X' && buf.length >= 30) {
      const width = (buf[24] | (buf[25] << 8) | (buf[26] << 16)) + 1
      const height = (buf[27] | (buf[28] << 8) | (buf[29] << 16)) + 1
      return { width, height }
    }
    return null
  }

  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) { offset++; continue }
      while (offset < buf.length && buf[offset] === 0xff) offset++
      if (offset >= buf.length) return null
      const marker = buf[offset]
      if (marker === 0x00 || marker === 0xd8 || marker === 0xd9) { offset += 1; continue }
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        if (offset + 9 > buf.length) return null
        return { width: buf.readUInt16BE(offset + 6), height: buf.readUInt16BE(offset + 4) }
      }
      if (offset + 4 > buf.length) return null
      const segLen = buf.readUInt16BE(offset + 1)
      if (segLen < 2) return null
      offset += 1 + segLen
    }
    return null
  }

  return null
}

/**
 * 读取图片头部（JPEG SOF 可能位于大段 APPn/EXIF 之后）。
 * 读取量 = min(文件大小, MAX_IMAGE_HEADER_READ)，256 KB 安全上限。
 */
function readImageHeader(filePath) {
  try {
    const stat = fs.lstatSync(filePath)
    const readLen = Math.min(stat.size, MAX_IMAGE_HEADER_READ)
    const fd = fs.openSync(filePath, 'r')
    try {
      const buf = Buffer.alloc(readLen)
      const read = fs.readSync(fd, buf, 0, readLen, 0)
      return buf.subarray(0, read)
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return null
  }
}

function parseImageSize(filePath) {
  const buf = readImageHeader(filePath)
  if (!buf) return null
  return parseImageSizeFromBuffer(buf)
}

// ---------------------------------------------------------------------------
// 目录扫描（数量/大小/扩展名/链接；manifest 计入限制）
// ---------------------------------------------------------------------------

/**
 * 扫描主题目录。theme.json 是唯一允许的非位图文件，且计入文件数量/总大小限制。
 * 各级目录逐一 lstat：任一级为 symlink/junction/reparse point → 拒绝。
 */
function scanThemeDirectory(themeDir) {
  const result = { ok: true, error: null, fileCount: 0, totalSize: 0, files: [], oversizedFiles: [] }

  const walk = (dir, relBase) => {
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return 'theme.invalid'
    }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name)
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name
      const isManifest = dir === themeDir && entry.name === 'theme.json'
      let stat
      try {
        stat = fs.lstatSync(abs)
      } catch {
        return 'theme.invalid'
      }
      if (stat.isSymbolicLink()) return 'theme.unsafe' // symlink / junction / reparse point
      if (stat.isDirectory()) {
        const err = walk(abs, rel)
        if (err) return err
        continue
      }
      if (!stat.isFile()) return 'theme.invalid'
      // 大小与数量限制（manifest 同样计入）
      if (stat.size > MAX_THEME_FILE_SIZE) return 'theme.tooLarge'
      result.totalSize += stat.size
      result.fileCount += 1
      if (result.fileCount > MAX_THEME_FILE_COUNT) return 'theme.tooLarge'
      if (result.totalSize > MAX_THEME_TOTAL_SIZE) return 'theme.tooLarge'
      // 扩展名限制（manifest 豁免）
      if (!isManifest && !hasAllowedThemeImageExtension(entry.name)) return 'theme.invalid'
      result.files.push({ relPath: rel, absPath: abs, size: stat.size, isManifest })
    }
    return null
  }

  const err = walk(themeDir, '')
  if (err) {
    result.ok = false
    result.error = err
    return result
  }

  // 像素上限（§10.6-10）：超限 → 该文件回退（主题仍加载）
  for (const file of result.files) {
    if (file.isManifest) continue
    const size = parseImageSize(file.absPath)
    if (size && (size.width > MAX_IMAGE_DIMENSION || size.height > MAX_IMAGE_DIMENSION)) {
      result.oversizedFiles.push(file.relPath)
    }
  }
  return result
}

/** 逐级 lstat 检查某路径从 startDir 到自身的每一级（含终点文件）不是链接 */
function assertNoSymlinkLevels(startDir, targetAbs) {
  const rel = path.relative(startDir, targetAbs)
  if (rel.startsWith('..') || path.isAbsolute(rel)) return 'theme.unsafe'
  const parts = rel.split(path.sep).filter(Boolean)
  let cur = startDir
  for (const part of parts) {
    cur = path.join(cur, part)
    let stat
    try {
      stat = fs.lstatSync(cur)
    } catch {
      return 'theme.missing'
    }
    if (stat.isSymbolicLink()) return 'theme.unsafe'
  }
  return null
}

// ---------------------------------------------------------------------------
// 加载器（§10.6 全约束）
// ---------------------------------------------------------------------------

function sanitize(e) {
  if (typeof e === 'string' && THEME_PUBLIC_ERROR_CODES.includes(e)) return e
  return 'theme.invalid'
}

/**
 * 加载并校验主题包（只读）。themesRoot 必须显式注入；缺失 → 抛错（fail-closed）。
 * @param {string} themeDir
 * @param {{ themesRoot: string }} options
 * @returns {{ ok: true, theme: object } | { ok: false, error: string }}
 */
function loadThemePackage(themeDir, options) {
  if (!options || typeof options.themesRoot !== 'string' || options.themesRoot.length === 0) {
    throw new Error('theme-package-loader: themesRoot 必须显式注入（禁止回退真实 SaveData）')
  }
  const themesRoot = options.themesRoot

  let themeDirStat
  try {
    themeDirStat = fs.lstatSync(themeDir)
  } catch {
    return { ok: false, error: 'theme.missing' }
  }
  if (!themeDirStat.isDirectory()) return { ok: false, error: 'theme.invalid' }

  const dirName = path.basename(themeDir)
  if (!isValidThemeId(dirName)) return { ok: false, error: 'theme.invalid' }

  // realpath 包含校验（§10.6-1）
  let canonicalRoot
  let canonicalThemeDir
  try {
    canonicalRoot = fs.realpathSync(themesRoot)
  } catch {
    return { ok: false, error: 'theme.missing' }
  }
  try {
    canonicalThemeDir = fs.realpathSync(themeDir)
  } catch {
    return { ok: false, error: 'theme.invalid' }
  }
  if (!isWithinRoot(canonicalThemeDir, canonicalRoot)) {
    return { ok: false, error: 'theme.unsafe' }
  }
  const linkErr = assertNoSymlinkLevels(canonicalRoot, canonicalThemeDir)
  if (linkErr) return { ok: false, error: linkErr }

  // manifest（先查大小再解析：有界内存；manifest 计入单文件/总量限制）
  const manifestPath = path.join(themeDir, 'theme.json')
  let manifestStat
  try {
    manifestStat = fs.lstatSync(manifestPath)
  } catch {
    return { ok: false, error: 'theme.invalid' }
  }
  if (manifestStat.size > MAX_THEME_FILE_SIZE) return { ok: false, error: 'theme.tooLarge' }
  if (manifestStat.size > MAX_THEME_TOTAL_SIZE) return { ok: false, error: 'theme.tooLarge' }
  let manifestRaw
  try {
    manifestRaw = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
  } catch {
    return { ok: false, error: 'theme.invalid' }
  }
  const manifestResult = validateManifest(manifestRaw)
  if (!manifestResult.ok) return { ok: false, error: manifestResult.error }
  const manifest = manifestResult.manifest
  if (manifest.id !== dirName) return { ok: false, error: 'theme.invalid' }

  // 全目录扫描（manifest 计入数量/总量）
  const scan = scanThemeDirectory(themeDir)
  if (!scan.ok) return { ok: false, error: scan.error }

  // manifest 引用文件逐一校验：realpath 包含 + 链接 + 扩展名 + 文件签名 + 像素（§10.6-1/3/10/11）
  const referenced = []
  if (manifest.background) referenced.push({ key: 'background', rel: manifest.background.path })
  if (manifest.covers) {
    for (const [k, v] of Object.entries(manifest.covers)) referenced.push({ key: k, rel: v })
  }
  const oversizedRefs = []
  for (const ref of referenced) {
    const abs = path.resolve(themeDir, ref.rel)
    const rel = path.relative(themeDir, abs)
    if (rel.startsWith('..') || path.isAbsolute(rel)) return { ok: false, error: 'theme.unsafe' }
    const fileLinkErr = assertNoSymlinkLevels(themeDir, abs)
    if (fileLinkErr) return { ok: false, error: fileLinkErr }
    let canonicalFile
    try {
      canonicalFile = fs.realpathSync(abs)
    } catch {
      return { ok: false, error: 'theme.missing' }
    }
    if (!isWithinRoot(canonicalFile, canonicalRoot)) return { ok: false, error: 'theme.unsafe' }
    // 引用图片三重验证：扩展名 + 文件签名（类型匹配且可解析出尺寸）+ 像素上限
    if (!hasAllowedThemeImageExtension(ref.rel)) return { ok: false, error: 'theme.invalid' }
    const header = readImageHeader(abs)
    if (!header) return { ok: false, error: 'theme.invalid' }
    const sigType = detectImageSignature(header)
    const extType = imageExtensionType(ref.rel)
    if (!sigType || sigType !== extType) return { ok: false, error: 'theme.invalid' }
    const size = parseImageSizeFromBuffer(header)
    if (!size) return { ok: false, error: 'theme.invalid' }
    if (size.width > MAX_IMAGE_DIMENSION || size.height > MAX_IMAGE_DIMENSION) {
      oversizedRefs.push(ref.key)
    }
  }

  const theme = {
    id: manifest.id,
    name: manifest.name,
    base: manifest.base,
    fileCount: scan.fileCount,
    totalSize: scan.totalSize,
  }
  if (manifest.colors) theme.colors = manifest.colors
  if (manifest.radius) theme.radius = manifest.radius
  if (manifest.shadow) theme.shadow = manifest.shadow
  if (manifest.density) theme.density = manifest.density
  if (manifest.fontScale !== undefined) theme.fontScale = manifest.fontScale
  if (manifest.iconPack) theme.iconPack = manifest.iconPack
  if (manifest.covers) theme.covers = manifest.covers
  if (manifest.background) {
    theme.background = Object.assign({}, manifest.background, {
      resolvedPath: path.resolve(themeDir, manifest.background.path),
    })
  }
  if (oversizedRefs.length > 0) theme.oversizedRefs = oversizedRefs
  return { ok: true, theme }
}

/**
 * 列出主题根下所有已安装且通过校验的主题包（只读）。
 * 损坏/无效包跳过（list 语义），单个包的失败不影响其余包。
 * @param {{ themesRoot: string }} options
 * @returns {{ ok: true, themes: Array<{ id, name, base }> } | { ok: false, error: string }}
 */
function listThemePackages(options) {
  if (!options || typeof options.themesRoot !== 'string' || options.themesRoot.length === 0) {
    throw new Error('theme-package-loader: themesRoot 必须显式注入（禁止回退真实 SaveData）')
  }
  try {
    const themes = []
    if (!fs.existsSync(options.themesRoot)) return { ok: true, themes }
    for (const entry of fs.readdirSync(options.themesRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      if (entry.name === 'light') continue
      if (!isValidThemeId(entry.name)) continue
      const loaded = loadThemePackage(path.join(options.themesRoot, entry.name), options)
      if (loaded.ok) {
        themes.push({ id: loaded.theme.id, name: loaded.theme.name, base: loaded.theme.base })
      }
    }
    return { ok: true, themes }
  } catch {
    return { ok: false, error: 'theme.invalid' }
  }
}

module.exports = {
  THEME_PUBLIC_ERROR_CODES,
  MAX_THEME_FILE_SIZE,
  MAX_THEME_TOTAL_SIZE,
  MAX_THEME_FILE_COUNT,
  MAX_IMAGE_DIMENSION,
  MAX_IMAGE_HEADER_READ,
  ALLOWED_THEME_IMAGE_EXTENSIONS,
  BUILTIN_ICON_PACK_IDS,
  normalizePathForCompare,
  isWithinRoot,
  isValidThemeId,
  isUnsafeValueString,
  isValidThemeColor,
  isUrlOrProtocol,
  isSafeThemeRelativePath,
  hasAllowedThemeImageExtension,
  validateManifest,
  parseImageSizeFromBuffer,
  parseImageSize,
  detectImageSignature,
  imageExtensionType,
  loadThemePackage,
  listThemePackages,
  sanitizeThemeError: sanitize,
}
