/**
 * 主题包共享 schema 与纯校验（第 21 阶段 §10.6）
 *
 * 本模块为**纯共享层**：不导入 node:fs / node:path / electron / ipcMain。
 * - renderer 侧：src/utils/themePackage.ts 仅通过 preload API 消费主进程校验结果；
 * - 主进程侧：electron/services/theme-package-loader.js 是本 schema 的 fs 实现镜像
 *   （CJS，契约一致，公开错误码一致）；
 * - 测试侧：src/tests/theme-package-security.spec.ts 直接校验本模块纯函数。
 */

// ---------------------------------------------------------------------------
// 常量与公开错误码（§10.6-19：错误码固定枚举，脱敏）
// ---------------------------------------------------------------------------

export type ThemePublicError =
  | 'theme.invalid'
  | 'theme.missing'
  | 'theme.tooLarge'
  | 'theme.unsafe'

export const THEME_PUBLIC_ERROR_CODES: readonly ThemePublicError[] = [
  'theme.invalid', 'theme.missing', 'theme.tooLarge', 'theme.unsafe',
]

export const MAX_THEME_FILE_SIZE = 5 * 1024 * 1024      // 单文件 ≤ 5 MB（§10.6-7）
export const MAX_THEME_TOTAL_SIZE = 50 * 1024 * 1024    // 总大小 ≤ 50 MB（§10.6-8）
export const MAX_THEME_FILE_COUNT = 200                 // 文件数量 ≤ 200（§10.6-9）
export const MAX_IMAGE_DIMENSION = 4096                 // 单张 ≤ 4096×4096（§10.6-10）
/** 图片头读取上限：JPEG SOF 可能位于大量 APPn/EXIF 段之后（256 KB 安全上限） */
export const MAX_IMAGE_HEADER_READ = 256 * 1024
export const ALLOWED_THEME_IMAGE_EXTENSIONS = ['.png', '.webp', '.jpg', '.jpeg']
export const BUILTIN_ICON_PACK_IDS = ['default']        // 内置受信 iconPack 白名单（§10.6-17）

/** themeId 安全正则（§10.6-4） */
export const THEME_ID_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/

/** manifest 字段白名单（§10.6-5/6：白名单外字段 → 拒绝而非忽略） */
export const MANIFEST_ALLOWED_FIELDS = [
  'id', 'name', 'base', 'colors', 'radius', 'shadow', 'density', 'fontScale',
  'background', 'iconPack', 'covers',
] as const

/** manifest.background 字段白名单 */
export const MANIFEST_BACKGROUND_ALLOWED_FIELDS = [
  'source', 'path', 'fit', 'fixed', 'blur', 'overlayOpacity',
] as const

/** manifest.colors 键白名单（颜色语义键） */
export const MANIFEST_COLORS_ALLOWED_KEYS = [
  'primary', 'accent', 'bgPage', 'bgCard', 'bgPopover', 'textPrimary',
  'textSecondary', 'textTertiary', 'borderColor',
] as const

/** 预定义语义色键白名单（§10.6-14） */
export const PREDEFINED_COLOR_KEYS = [
  '--color-primary', '--color-accent', '--bg-page', '--bg-card', '--bg-popover',
  '--text-primary', '--text-secondary', '--text-tertiary', '--border-color',
] as const

/** manifest.covers 键白名单（10 大资源类） */
export const MANIFEST_COVERS_ALLOWED_KEYS = [
  'game', 'software', 'manga', 'singleImage', 'video', 'anime', 'novel',
  'website', 'audio', 'other',
] as const

export const THEME_RADIUS_LEVELS = ['small', 'medium', 'large'] as const
export const THEME_SHADOW_LEVELS = ['flat', 'normal', 'soft'] as const
export const THEME_DENSITY_LEVELS = ['compact', 'comfortable', 'relaxed'] as const
export const THEME_FIT_LEVELS = ['cover', 'contain', 'stretch', 'center'] as const

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

export interface ThemeBackgroundManifest {
  source: 'theme'
  path: string
  fit?: string
  fixed?: boolean
  blur?: number
  overlayOpacity?: number
}

export interface ThemeManifest {
  id: string
  name: string
  base: 'light' | 'dark'
  colors?: Record<string, string>
  radius?: string
  shadow?: string
  density?: string
  fontScale?: number
  background?: ThemeBackgroundManifest
  iconPack?: string
  covers?: Record<string, string>
}

/** 主进程加载器对外返回的主题摘要（已校验、脱敏；无路径细节） */
export interface ThemePackageSummary {
  id: string
  name: string
  base: 'light' | 'dark'
  radius?: string
  shadow?: string
  density?: string
  fontScale?: number
  iconPack?: string
  covers?: Record<string, string>
  fileCount: number
  totalSize: number
  /** 尺寸超限被回退的引用图（§10.6-10：主题仍加载，该图回退） */
  oversizedRefs?: string[]
}

export type ManifestResult =
  | { ok: true; manifest: ThemeManifest }
  | { ok: false; error: ThemePublicError; reason: string }

// ---------------------------------------------------------------------------
// 纯字符串校验
// ---------------------------------------------------------------------------

/** Windows 比较前统一大小写与分隔符（§10.6-1）：小写 + \ → / + 去尾部分隔符 */
export function normalizePathForCompare(p: string): string {
  let out = String(p).replace(/\\/g, '/').toLowerCase()
  while (out.length > 1 && out.endsWith('/')) out = out.slice(0, -1)
  return out
}

/**
 * realpath 包含判定（§10.6-1 精确算法）：
 * candidate === root || candidate.startsWith(root + path.sep)
 * 比较前统一大小写与分隔符；相似前缀（如 Themes-evil）因不满足 root + sep 前缀而拒绝。
 */
export function isWithinRoot(candidate: string, root: string): boolean {
  const c = normalizePathForCompare(candidate)
  const r = normalizePathForCompare(root)
  if (c === r) return true
  return c.startsWith(r + '/')
}

/** themeId 结构合法（安全正则，§10.6-4）。是否可用还需 ∈ 内置集 ∪ 已验证安装的包 */
export function isValidThemeIdSyntax(id: unknown): id is string {
  return typeof id === 'string' && THEME_ID_REGEX.test(id)
}

/** 注入字符串检测（§10.6-13）：任何以 <、</、{（CSS 块）、(（JS 调用）开头的字符串值 → 拒绝 */
export function isUnsafeValueString(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const trimmed = value.trimStart()
  return (
    trimmed.startsWith('<') ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('(')
  )
}

/** 颜色格式（§10.6-14）：hex 或预定义语义键 */
export function isValidThemeColor(value: unknown): boolean {
  if (typeof value !== 'string') return false
  if (/^#[0-9a-fA-F]{3,8}$/.test(value)) return true
  return (PREDEFINED_COLOR_KEYS as readonly string[]).includes(value)
}

/** URL 注入检测（§10.6-12） */
export function isUrlOrProtocol(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const lower = value.toLowerCase()
  return /^[a-z][a-z0-9+.-]*:/.test(lower) && !/^[a-zA-Z]:[\\/]/.test(value)
}

/**
 * 相对路径语法校验（§10.6-2/12，精确路径段规则）：
 * - 禁止绝对路径；禁止 URL / 协议前缀；
 * - 按路径段（\ 或 / 分隔）逐段拒绝精确的 '.' 与 '..'；
 * - 不得误拒合法文件名（如 image..backup.png —— 单段内包含点号是合法文件名）。
 */
export function isSafeThemeRelativePath(value: unknown): boolean {
  if (typeof value !== 'string' || value.length === 0) return false
  if (isUrlOrProtocol(value)) return false
  // 绝对路径判断（纯字符串，不依赖 node:path）
  if (/^[a-zA-Z]:[\\/]/.test(value)) return false
  if (value.startsWith('/') || value.startsWith('\\\\')) return false
  // 精确路径段规则：只有整段等于 '.' 或 '..' 才拒绝
  const segments = value.split(/[\\/]/)
  for (const seg of segments) {
    if (seg === '.' || seg === '..') return false
  }
  return true
}

/** 扩展名是否安全位图（§10.6-11） */
export function hasAllowedThemeImageExtension(value: string): boolean {
  const lower = value.toLowerCase()
  return ALLOWED_THEME_IMAGE_EXTENSIONS.some(ext => lower.endsWith(ext))
}

// ---------------------------------------------------------------------------
// manifest 严格 schema（§10.6-5/6）
// ---------------------------------------------------------------------------

function failInvalid(reason: string): ManifestResult {
  return { ok: false, error: 'theme.invalid', reason }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * manifest 严格校验：字段白名单；未知字段拒绝（§10.6-6）；
 * 类型/枚举/必填严格校验；注入字符串拒绝（§10.6-13）。
 */
export function validateManifest(raw: unknown): ManifestResult {
  if (!isPlainObject(raw)) return failInvalid('manifest 必须是对象')

  // 未知字段拒绝（§10.6-6）
  for (const key of Object.keys(raw)) {
    if (!(MANIFEST_ALLOWED_FIELDS as readonly string[]).includes(key)) {
      return failInvalid(`未知字段: ${key}`)
    }
  }

  // id（§10.6-4）
  if (!isValidThemeIdSyntax(raw.id) || raw.id === 'light') return failInvalid('无效 theme id')
  // name
  if (typeof raw.name !== 'string' || raw.name.trim().length === 0 || raw.name.length > 200) {
    return failInvalid('无效 name')
  }
  // base
  if (raw.base !== 'light' && raw.base !== 'dark') return failInvalid('无效 base')

  const manifest: ThemeManifest = {
    id: raw.id,
    name: raw.name.trim(),
    base: raw.base,
  }

  // colors（§10.6-14）
  if (raw.colors !== undefined) {
    if (!isPlainObject(raw.colors)) return failInvalid('colors 必须是对象')
    const colors: Record<string, string> = {}
    for (const key of Object.keys(raw.colors)) {
      if (!(MANIFEST_COLORS_ALLOWED_KEYS as readonly string[]).includes(key)) {
        return failInvalid(`colors 未知键: ${key}`)
      }
      const value = raw.colors[key]
      if (isUnsafeValueString(value)) return failInvalid('colors 注入字符串')
      if (!isValidThemeColor(value)) return failInvalid(`非法颜色: ${String(key)}`)
      colors[key] = value as string
    }
    manifest.colors = colors
  }

  // 枚举字段
  if (raw.radius !== undefined) {
    if (typeof raw.radius !== 'string' || !(THEME_RADIUS_LEVELS as readonly string[]).includes(raw.radius)) {
      return failInvalid('无效 radius')
    }
    manifest.radius = raw.radius
  }
  if (raw.shadow !== undefined) {
    if (typeof raw.shadow !== 'string' || !(THEME_SHADOW_LEVELS as readonly string[]).includes(raw.shadow)) {
      return failInvalid('无效 shadow')
    }
    manifest.shadow = raw.shadow
  }
  if (raw.density !== undefined) {
    if (typeof raw.density !== 'string' || !(THEME_DENSITY_LEVELS as readonly string[]).includes(raw.density)) {
      return failInvalid('无效 density')
    }
    manifest.density = raw.density
  }
  if (raw.fontScale !== undefined) {
    if (typeof raw.fontScale !== 'number' || !Number.isFinite(raw.fontScale)) {
      return failInvalid('无效 fontScale')
    }
    // 数值钳制（§10.6-15）
    manifest.fontScale = Math.min(1.25, Math.max(0.875, raw.fontScale))
  }

  // iconPack（§10.6-17：只允许内置白名单 id）
  if (raw.iconPack !== undefined) {
    if (typeof raw.iconPack !== 'string' || !(BUILTIN_ICON_PACK_IDS as readonly string[]).includes(raw.iconPack)) {
      return failInvalid(`未知 iconPack: ${String(raw.iconPack)}`)
    }
    manifest.iconPack = raw.iconPack
  }

  // background（§10.3：source 只能是 'theme'；path 为主题目录内相对路径）
  if (raw.background !== undefined) {
    if (!isPlainObject(raw.background)) return failInvalid('background 必须是对象')
    for (const key of Object.keys(raw.background)) {
      if (!(MANIFEST_BACKGROUND_ALLOWED_FIELDS as readonly string[]).includes(key)) {
        return failInvalid(`background 未知字段: ${key}`)
      }
    }
    if (raw.background.source !== 'theme') return failInvalid('background.source 必须为 theme')
    const bgPath = raw.background.path
    if (typeof bgPath !== 'string' || !isSafeThemeRelativePath(bgPath)) {
      return failInvalid('background.path 非法相对路径')
    }
    if (!hasAllowedThemeImageExtension(bgPath)) return failInvalid('background.path 非安全位图格式')
    const bg: ThemeBackgroundManifest = { source: 'theme', path: bgPath }
    if (raw.background.fit !== undefined) {
      if (typeof raw.background.fit !== 'string' || !(THEME_FIT_LEVELS as readonly string[]).includes(raw.background.fit)) {
        return failInvalid('无效 background.fit')
      }
      bg.fit = raw.background.fit
    }
    if (raw.background.fixed !== undefined) {
      if (typeof raw.background.fixed !== 'boolean') return failInvalid('无效 background.fixed')
      bg.fixed = raw.background.fixed
    }
    if (raw.background.blur !== undefined) {
      if (typeof raw.background.blur !== 'number' || !Number.isFinite(raw.background.blur)) {
        return failInvalid('无效 background.blur')
      }
      bg.blur = Math.round(Math.min(20, Math.max(0, raw.background.blur)))
    }
    if (raw.background.overlayOpacity !== undefined) {
      if (typeof raw.background.overlayOpacity !== 'number' || !Number.isFinite(raw.background.overlayOpacity)) {
        return failInvalid('无效 background.overlayOpacity')
      }
      bg.overlayOpacity = Math.min(0.9, Math.max(0, raw.background.overlayOpacity))
    }
    manifest.background = bg
  }

  // covers（可选；值 = 主题内相对路径安全位图）
  if (raw.covers !== undefined) {
    if (!isPlainObject(raw.covers)) return failInvalid('covers 必须是对象')
    const covers: Record<string, string> = {}
    for (const key of Object.keys(raw.covers)) {
      if (!(MANIFEST_COVERS_ALLOWED_KEYS as readonly string[]).includes(key)) {
        return failInvalid(`covers 未知键: ${key}`)
      }
      const value = raw.covers[key]
      if (typeof value !== 'string' || !isSafeThemeRelativePath(value)) {
        return failInvalid('covers 非法相对路径')
      }
      if (!hasAllowedThemeImageExtension(value)) return failInvalid('covers 非安全位图格式')
      covers[key] = value
    }
    manifest.covers = covers
  }

  return { ok: true, manifest }
}

// ---------------------------------------------------------------------------
// 图片尺寸解析（§10.6-10 像素上限；零依赖，Uint8Array + DataView）
// ---------------------------------------------------------------------------

export type ImageSize = { width: number; height: number }

/** 图片文件签名类型（§10.6-11 引用图三重验证：扩展名 ↔ 签名一致） */
export type ImageSignatureType = 'png' | 'webp' | 'jpeg'

/** 检测文件头签名类型；无法识别 → null */
export function detectImageSignature(buf: Uint8Array): ImageSignatureType | null {
  if (!buf || buf.length < 12) return null
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return 'png'
  }
  if (
    String.fromCharCode(buf[0], buf[1], buf[2], buf[3]) === 'RIFF' &&
    String.fromCharCode(buf[8], buf[9], buf[10], buf[11]) === 'WEBP'
  ) {
    return 'webp'
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpeg'
  return null
}

/** 扩展名对应的期望签名类型；不支持 → null */
export function imageExtensionType(value: string): ImageSignatureType | null {
  const lower = value.toLowerCase()
  if (lower.endsWith('.png')) return 'png'
  if (lower.endsWith('.webp')) return 'webp'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'jpeg'
  return null
}

function u16be(buf: Uint8Array, offset: number): number {
  return (buf[offset] << 8) | buf[offset + 1]
}

function u24be(buf: Uint8Array, offset: number): number {
  return (buf[offset] << 16) | (buf[offset + 1] << 8) | buf[offset + 2]
}

function u32be(buf: Uint8Array, offset: number): number {
  return ((buf[offset] << 24) >>> 0) | (buf[offset + 1] << 16) | (buf[offset + 2] << 8) | buf[offset + 3]
}

function u16le(buf: Uint8Array, offset: number): number {
  return buf[offset] | (buf[offset + 1] << 8)
}

function u32le(buf: Uint8Array, offset: number): number {
  return (buf[offset] | (buf[offset + 1] << 8) | (buf[offset + 2] << 16) | (buf[offset + 3] << 24)) >>> 0
}

/**
 * 解析 PNG/WebP/JPEG 文件头返回宽高；无法解析 → null。
 * JPEG：SOF 标记可能位于大量 APPn/EXIF 段之后，本函数扫描整个传入缓冲
 * （调用方须按 MAX_IMAGE_HEADER_READ 上限读取足够数据）。
 */
export function parseImageSizeFromBuffer(buf: Uint8Array): ImageSize | null {
  if (!buf || buf.length < 24) return null

  // PNG（§签名 + IHDR）
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    if (buf.length < 24) return null
    return {
      width: u32be(buf, 16),
      height: u32be(buf, 20),
    }
  }

  // WebP（RIFF....WEBP）
  if (
    String.fromCharCode(buf[0], buf[1], buf[2], buf[3]) === 'RIFF' &&
    String.fromCharCode(buf[8], buf[9], buf[10], buf[11]) === 'WEBP'
  ) {
    const subtype = String.fromCharCode(buf[12], buf[13], buf[14], buf[15])
    if (subtype === 'VP8 ' && buf.length >= 30) {
      // VP8 有损：帧头 3 字节后，宽 14bit LE @26，高 14bit LE @28
      const width = u16le(buf, 26) & 0x3fff
      const height = u16le(buf, 28) & 0x3fff
      return { width, height }
    }
    if (subtype === 'VP8L' && buf.length >= 25) {
      if (buf[20] !== 0x2f) return null
      const bits = u32le(buf, 21)
      const width = (bits & 0x3fff) + 1
      const height = ((bits >> 14) & 0x3fff) + 1
      return { width, height }
    }
    if (subtype === 'VP8X' && buf.length >= 30) {
      const width = u24be(buf, 24) + 1
      const height = u24be(buf, 27) + 1
      return { width, height }
    }
    return null
  }

  // JPEG（FFD8... 扫描 SOF 标记；SOF 可能位于大段 APPn/EXIF 之后）
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) { offset++; continue }
      // 跳过填充 0xFF
      while (offset < buf.length && buf[offset] === 0xff) offset++
      if (offset >= buf.length) return null
      const marker = buf[offset]
      if (marker === 0x00 || marker === 0xd8 || marker === 0xd9) {
        offset += 1
        continue
      }
      // SOF0-SOF15（排除 C4 霍夫曼表 / C8 JPG 扩展 / CC DAC）
      // offset 指向 marker 码：精度 @+3，高 @+4..5，宽 @+6..7
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        if (offset + 9 > buf.length) return null
        const height = u16be(buf, offset + 4)
        const width = u16be(buf, offset + 6)
        return { width, height }
      }
      // 段长度（offset 已跳过 0xFF 指向 marker 码；长度字段在其后 2 字节，
      // 计数含自身 2 字节；下一段起点 = offset + 1 + segLen）
      if (offset + 4 > buf.length) return null
      const segLen = u16be(buf, offset + 1)
      if (segLen < 2) return null
      offset += 1 + segLen
    }
    return null
  }

  return null
}
