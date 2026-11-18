/**
 * 第 21 阶段外观数据模型与持久化安全实现（设计报告 §6）
 *
 * 选型 B（§6.4）：
 * - appearance.* 只允许白名单路径写入（APPEARANCE_KEYS），禁止任意深度字符串路径写入；
 * - appearance.background 只能整对象更新（updateAppearanceBackground），禁止部分字段点路径写入；
 * - 危险键（__proto__ / prototype / constructor）任意层级一律拒绝；
 * - 旧字段 settings.theme / settings.backgroundImagePath 兼容期内保留，
 *   按 §6.3 同步投影；加载时 appearance 优先，旧字段仅用于缺失迁移；
 * - reset 后旧字段写确定的兼容默认值（theme='auto'、backgroundImagePath=''）。
 *
 * 本文件全部为纯函数（无 DOM / 无磁盘写），便于测试与隔离。
 */

// ---------------------------------------------------------------------------
// 类型定义（§6.1）
// ---------------------------------------------------------------------------

export type BackgroundSource = 'user' | 'theme' | 'none'
export type BackgroundFit = 'cover' | 'contain' | 'stretch' | 'center'
export type DensityLevel = 'compact' | 'comfortable' | 'relaxed'
export type RadiusLevel = 'small' | 'medium' | 'large'
export type CategoryCardStyle = 'minimal' | 'illustrated'

export function resolveCategoryCardStyle(appearance: Pick<AppearanceSettings, 'categoryCardStyle'>): CategoryCardStyle {
  return appearance.categoryCardStyle === 'illustrated' ? 'illustrated' : 'minimal'
}

export type SurfaceMaterial = 'ordinary' | 'frosted'

/** Missing preference preserves the original theme-derived appearance. */
export function resolveSurfaceMaterial(appearance: Pick<AppearanceSettings, 'themeId' | 'surfaceMaterial'>): SurfaceMaterial {
  if (appearance.surfaceMaterial === 'ordinary' || appearance.surfaceMaterial === 'frosted') return appearance.surfaceMaterial
  return ['a', 'auto'].includes(appearance.themeId) ? 'frosted' : 'ordinary'
}

export type CharacterScenePack = 'a' | 'b' | 'd'
export interface CharacterSceneContext {
  pack: CharacterScenePack | null
  mode: 'light' | 'dark'
  available: boolean
  enabled: boolean
}
/** Only approved built-in packs own scenes; unknown themes never inherit A. */
export function resolveCharacterScenePack(themeId: string): CharacterScenePack | null {
  if (themeId === 'auto') return 'a'
  return themeId === 'a' || themeId === 'b' || themeId === 'd' ? themeId : null
}
/** Saved choice survives other themes, materials and background sources. */
export function isCharacterMotionAvailable(appearance: AppearanceSettings): boolean {
  return resolveCharacterScenePack(appearance.themeId) !== null
    && appearance.background?.source === 'theme' && appearance.background.enabled !== false
}
export function resolveCharacterMotionEligible(appearance: AppearanceSettings): boolean {
  return appearance.characterMotionEnabled === true && isCharacterMotionAvailable(appearance)
}

export type ShadowLevel = 'flat' | 'normal' | 'soft'

/** 内置主题 id（含 auto；主题包 id 在后续轮次加入，须过 THEME_ID_REGEX） */
export const BUILTIN_THEME_IDS = [
  'dark', 'ukiyoe', 'chinese', 'forest', 'ocean', 'cream', 'a', 'b', 'd', 'auto',
] as const

/** themeId 安全正则（§10.6-4） */
export const THEME_ID_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/

export interface AppearancePerThemeBackground {
  source?: BackgroundSource
  path?: string
  enabled?: boolean
}

export interface AppearanceBackground {
  source: BackgroundSource
  path: string
  enabled: boolean
  fit: BackgroundFit
  fixed: boolean
  blur: number
  overlayOpacity: number
  overlayColor?: string
  /** 深浅分离（light/dark 各自覆盖）；每项复用同一来源校验规则（§6.4-5） */
  perTheme?: Record<'light' | 'dark', AppearancePerThemeBackground>
}

export interface AppearanceSettings {
  themeId: string
  /** 自定义强调色（hex，空 = 主题默认） */
  accent?: string
  density?: DensityLevel
  fontScale?: number
  radius?: RadiusLevel
  shadow?: ShadowLevel
  characterMotionEnabled?: boolean
  categoryCardStyle?: CategoryCardStyle
  surfaceMaterial?: SurfaceMaterial
  background?: AppearanceBackground
}

/** 默认背景（§6.1） */
export const DEFAULT_BACKGROUND: AppearanceBackground = {
  source: 'none',
  path: '',
  enabled: true,
  fit: 'cover',
  fixed: true,
  blur: 0,
  overlayOpacity: 0.45,
}

/** 默认外观（§6.1；resetSettings 使用的确定默认值） */
export const DEFAULT_APPEARANCE: AppearanceSettings = {
  themeId: 'auto',
  accent: '',
  density: 'comfortable',
  fontScale: 1,
  radius: 'medium',
  shadow: 'normal',
  background: { ...DEFAULT_BACKGROUND },
}

/** 允许路径白名单（§6.4-1）：白名单之外一律拒绝，不写入 */
export const APPEARANCE_KEYS = [
  'appearance.themeId',
  'appearance.accent',
  'appearance.density',
  'appearance.fontScale',
  'appearance.radius',
  'appearance.shadow',
  'appearance.surfaceMaterial',
  'appearance.categoryCardStyle',
  'appearance.characterMotionEnabled',
] as const

export type AppearancePathKey = (typeof APPEARANCE_KEYS)[number]

/** 公开错误码（不暴露内部异常/路径/堆栈） */
export type AppearanceErrorCode =
  | 'appearance.pathRejected'
  | 'appearance.dangerousKey'
  | 'appearance.invalidThemeId'
  | 'appearance.invalidAccent'
  | 'appearance.invalidEnum'
  | 'appearance.invalidNumber'
  | 'appearance.background.invalidPatch'
  | 'appearance.background.invalidSource'
  | 'appearance.background.pathRejected'
  | 'appearance.background.fileMissing'
  | 'appearance.background.notRegularFile'
  | 'appearance.background.invalidEnum'
  | 'appearance.background.invalidNumber'

export type AppearanceUpdateResult =
  | { ok: true; settings: Record<string, any> }
  | { ok: false; error: AppearanceErrorCode; settings: Record<string, any> }

/** 文件系统探针（保存时可验证文件；测试注入临时目录探针，生产默认走 electronAPI） */
export interface BackgroundFileProbe {
  exists(path: string): boolean
  isRegularFile(path: string): boolean
}

// ---------------------------------------------------------------------------
// 枚举 / 常量
// ---------------------------------------------------------------------------

export const DENSITY_LEVELS: readonly DensityLevel[] = ['compact', 'comfortable', 'relaxed']
export const RADIUS_LEVELS: readonly RadiusLevel[] = ['small', 'medium', 'large']
export const SHADOW_LEVELS: readonly ShadowLevel[] = ['flat', 'normal', 'soft']
export const BACKGROUND_FITS: readonly BackgroundFit[] = ['cover', 'contain', 'stretch', 'center']
export const BACKGROUND_SOURCES: readonly BackgroundSource[] = ['user', 'theme', 'none']

export const FONT_SCALE_MIN = 0.875
export const FONT_SCALE_MAX = 1.25
export const FONT_SCALE_STEP = 0.125
export const BLUR_MAX = 20
export const OVERLAY_OPACITY_MAX = 0.9

/** 用户背景允许的图片扩展名（大小写不敏感） */
export const ALLOWED_BACKGROUND_EXTENSIONS = ['.png', '.webp', '.jpg', '.jpeg']

/** 禁止的 URL / 协议前缀（§6.4-5A：http: https: data: javascript: file: 等一律拒绝） */
const URL_PROTOCOL_PREFIXES = [
  'http:', 'https:', 'data:', 'javascript:', 'file:', 'ftp:', 'ws:', 'wss:', 'blob:',
]

/** 危险键（§6.4-2） */
const DANGEROUS_KEYS = ['__proto__', 'prototype', 'constructor']

/** 合法强调色 / overlayColor：空字符串或 hex（#RGB / #RGBA / #RRGGBB / #RRGGBBAA） */
const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{3,8}$/

// ---------------------------------------------------------------------------
// 基础校验
// ---------------------------------------------------------------------------

/** 危险键拒绝：任意层级含 __proto__ / prototype / constructor 一律拒绝（§6.4-2） */
export function isDangerousKey(key: string): boolean {
  const segments = String(key).split('.')
  return segments.some(seg => DANGEROUS_KEYS.includes(seg))
}

/** 路径中的任意键是否危险 */
export function hasDangerousKeys(keys: Iterable<string>): boolean {
  for (const key of keys) {
    if (isDangerousKey(key)) return true
  }
  return false
}

/**
 * themeId 结构合法（安全正则，§10.6-4）。注意：结构合法 ≠ 可应用 ——
 * 可应用还需 ∈ 内置集 ∪ 主进程验证存在且加载成功的用户主题包（isKnownThemeId）。
 */
export function isValidThemeIdSyntax(id: unknown): id is string {
  return typeof id === 'string' && THEME_ID_REGEX.test(id)
}

/**
 * themeId 是否可用：内置主题 ∪ 已验证安装的用户主题包（knownThemeIds 由
 * 主进程 themePackages:list 提供；包缺失/损坏不会出现在列表 → 不在集合内 → 回退 auto）。
 * 类型谓词：通过后 id 收窄为 string。
 */
export function isKnownThemeId(id: unknown, knownThemeIds?: Iterable<string>): id is string {
  if (typeof id !== 'string' || !THEME_ID_REGEX.test(id)) return false
  // light 是已退役的产品主题 ID，不能被旧包列表重新作为自定义主题接纳。
  if (id === 'light') return false
  if ((BUILTIN_THEME_IDS as readonly string[]).includes(id)) return true
  if (knownThemeIds) {
    for (const known of knownThemeIds) {
      if (known === id) return true
    }
  }
  return false
}

/** 兼容旧签名：isValidThemeId(id) = 内置集校验（不包含用户主题包） */
export function isValidThemeId(id: unknown): id is string {
  return isKnownThemeId(id, [])
}

/** 强调色合法：空字符串或 hex */
export function isValidAccent(value: unknown): value is string {
  return typeof value === 'string' && (value === '' || HEX_COLOR_REGEX.test(value))
}

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_REGEX.test(value)
}

/** 数值钳制（§6.4 表）：越界 → 钳制 */
export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

/** fontScale 钳制： [0.875, 1.25]，步进 0.125 */
export function normalizeFontScale(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1
  const clamped = clampNumber(value, FONT_SCALE_MIN, FONT_SCALE_MAX, 1)
  const steps = Math.round(clamped / FONT_SCALE_STEP)
  return Math.min(FONT_SCALE_MAX, Math.max(FONT_SCALE_MIN, steps * FONT_SCALE_STEP))
}

/** blur 钳制：[0, 20] 整数 */
export function normalizeBlur(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.round(clampNumber(value, 0, BLUR_MAX, 0))
}

/** overlayOpacity 钳制：[0, 0.9] */
export function normalizeOverlayOpacity(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_BACKGROUND.overlayOpacity
  return clampNumber(value, 0, OVERLAY_OPACITY_MAX, DEFAULT_BACKGROUND.overlayOpacity)
}

function enumOr<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback
}

// ---------------------------------------------------------------------------
// 背景路径校验（§6.4-5：来源分流，禁止按路径格式猜测来源）
// ---------------------------------------------------------------------------

/** 是否 URL / 协议前缀 */
export function hasUrlProtocol(path: string): boolean {
  const lower = String(path).toLowerCase()
  return URL_PROTOCOL_PREFIXES.some(prefix => lower.startsWith(prefix))
}

/** 扩展名是否在允许位图集合内（png/webp/jpg/jpeg，大小写不敏感） */
export function hasAllowedBackgroundExtension(path: string): boolean {
  const lower = String(path).toLowerCase()
  return ALLOWED_BACKGROUND_EXTENSIONS.some(ext => lower.endsWith(ext))
}

/** 是否绝对路径（纯字符串判断，不依赖平台 path 模块的 fs 加载） */
export function isAbsolutePathString(path: string): boolean {
  if (typeof path !== 'string' || path.length === 0) return false
  // POSIX: /x
  if (path.startsWith('/')) return true
  // Windows: C:\x 或 C:/x 或 \\server\share
  if (/^[a-zA-Z]:[\\/]/.test(path)) return true
  if (path.startsWith('\\\\')) return true
  return false
}

/**
 * 用户背景路径校验（source='user'，§6.4-5A）：
 * - 允许文件选择器返回的任意绝对本地路径（不要求位于 SaveData/Themes）；
 * - 拒绝 URL / 协议前缀；只接受 png/webp/jpg/jpeg；
 * - 保存时（strictFileCheck）可验证文件存在且为普通文件；
 * - 加载/重启时文件暂时不存在 → 只回退纯色，不得清除数据库中的配置（调用方处理）。
 */
export function validateUserBackgroundPath(
  path: unknown,
  opts: { strictFileCheck?: boolean; probe?: BackgroundFileProbe } = {},
): { ok: true } | { ok: false; error: AppearanceErrorCode } {
  if (typeof path !== 'string' || path.length === 0) {
    return { ok: false, error: 'appearance.background.pathRejected' }
  }
  if (!isAbsolutePathString(path)) {
    return { ok: false, error: 'appearance.background.pathRejected' }
  }
  if (hasUrlProtocol(path)) {
    return { ok: false, error: 'appearance.background.pathRejected' }
  }
  if (!hasAllowedBackgroundExtension(path)) {
    return { ok: false, error: 'appearance.background.pathRejected' }
  }
  if (opts.strictFileCheck && opts.probe) {
    if (!opts.probe.exists(path)) {
      return { ok: false, error: 'appearance.background.fileMissing' }
    }
    if (!opts.probe.isRegularFile(path)) {
      return { ok: false, error: 'appearance.background.notRegularFile' }
    }
  }
  return { ok: true }
}

/**
 * 主题包背景路径校验（source='theme'，§6.4-5B）：
 * - 只接受主题目录内相对路径；禁止绝对路径、..、URL；
 * - 完整 realpath 根包含校验由主题包安全加载器执行（themePackage.ts，§10.6-1）。
 */
export function validateThemeBackgroundPath(path: unknown): { ok: true } | { ok: false; error: AppearanceErrorCode } {
  if (typeof path !== 'string' || path.length === 0) {
    return { ok: false, error: 'appearance.background.pathRejected' }
  }
  if (isAbsolutePathString(path)) {
    return { ok: false, error: 'appearance.background.pathRejected' }
  }
  if (hasUrlProtocol(path)) {
    return { ok: false, error: 'appearance.background.pathRejected' }
  }
  // 拒绝 .. 路径穿越与根自身之外的 . 段
  const segments = path.split(/[\\/]/)
  if (segments.includes('..')) {
    return { ok: false, error: 'appearance.background.pathRejected' }
  }
  if (!hasAllowedBackgroundExtension(path)) {
    return { ok: false, error: 'appearance.background.pathRejected' }
  }
  return { ok: true }
}

/**
 * 背景对象规范化（缺失字段补默认，§6.4-4/§6.4-6）。
 * source 缺失时：仅迁移路径允许按旧 backgroundImagePath 存在性补 'user'/'none'
 * （opts.allowMissingSource，§6.4 校验表注）；运行时更新必须显式携带 source。
 */
export function normalizeBackground(
  raw: unknown,
  opts: { allowMissingSource?: boolean; strictFileCheck?: boolean; probe?: BackgroundFileProbe } = {},
): AppearanceBackground {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {}
  const merged: AppearanceBackground = {
    source: DEFAULT_BACKGROUND.source,
    path: DEFAULT_BACKGROUND.path,
    enabled: DEFAULT_BACKGROUND.enabled,
    fit: DEFAULT_BACKGROUND.fit,
    fixed: DEFAULT_BACKGROUND.fixed,
    blur: DEFAULT_BACKGROUND.blur,
    overlayOpacity: DEFAULT_BACKGROUND.overlayOpacity,
  }

  let source: BackgroundSource
  if (typeof src.source === 'string' && (BACKGROUND_SOURCES as readonly string[]).includes(src.source)) {
    source = src.source as BackgroundSource
  } else if (opts.allowMissingSource) {
    // 仅迁移路径：按旧 backgroundImagePath 存在性推断
    source = typeof src.path === 'string' && src.path.length > 0 ? 'user' : 'none'
  } else {
    source = DEFAULT_BACKGROUND.source
  }
  merged.source = source

  merged.enabled = typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_BACKGROUND.enabled
  merged.fit = enumOr<BackgroundFit>(src.fit, BACKGROUND_FITS, DEFAULT_BACKGROUND.fit)
  merged.fixed = typeof src.fixed === 'boolean' ? src.fixed : DEFAULT_BACKGROUND.fixed
  merged.blur = normalizeBlur(src.blur)
  merged.overlayOpacity = normalizeOverlayOpacity(src.overlayOpacity)
  if (isValidHexColor(src.overlayColor)) merged.overlayColor = src.overlayColor

  // path 按 source 分流
  const rawPath = typeof src.path === 'string' ? src.path : ''
  if (source === 'user') {
    if (opts.strictFileCheck) {
      const check = validateUserBackgroundPath(rawPath, opts)
      if (check.ok === false) {
        // 保存时非法 → 拒绝写入：回退 none（不保留非法配置）
        merged.source = 'none'
        merged.path = ''
      } else {
        merged.path = rawPath
      }
    } else {
      // 加载路径：不做文件存在性硬校验（失效仅回退纯色，配置保留）
      if (isAbsolutePathString(rawPath) && !hasUrlProtocol(rawPath) && hasAllowedBackgroundExtension(rawPath)) {
        merged.path = rawPath
      } else {
        merged.source = 'none'
        merged.path = ''
      }
    }
  } else if (source === 'theme') {
    const check = validateThemeBackgroundPath(rawPath)
    if (check.ok === false) {
      merged.source = 'none'
      merged.path = ''
    } else {
      merged.path = rawPath
    }
  } else {
    // none：path 必须为空
    merged.path = ''
  }

  // perTheme 深浅分离（§6.1）：键 ∈ light/dark；每项复用 source/path 分流校验；非法 → 忽略该键
  const perTheme = src.perTheme && typeof src.perTheme === 'object' ? src.perTheme : null
  if (perTheme) {
    const result: Record<string, AppearancePerThemeBackground> = {}
    for (const key of ['light', 'dark'] as const) {
      const entry = perTheme[key]
      if (!entry || typeof entry !== 'object') continue
      const item: AppearancePerThemeBackground = {}
      let valid = true
      if (entry.source !== undefined) {
        if (typeof entry.source === 'string' && (BACKGROUND_SOURCES as readonly string[]).includes(entry.source)) {
          item.source = entry.source as BackgroundSource
        } else {
          valid = false
        }
      }
      if (entry.path !== undefined) {
        if (typeof entry.path === 'string' && entry.path.length === 0) {
          item.path = ''
        } else if (item.source === 'user' || (item.source === undefined && merged.source === 'user')) {
          // 继承主 source 规则（缺省 source 继承主 source）
          const check = validateUserBackgroundPath(entry.path, { strictFileCheck: false })
          if (check.ok) item.path = entry.path
          else valid = false
        } else if (item.source === 'theme' || (item.source === undefined && merged.source === 'theme')) {
          const check = validateThemeBackgroundPath(entry.path)
          if (check.ok) item.path = entry.path
          else valid = false
        } else {
          valid = false
        }
      }
      if (entry.enabled !== undefined) {
        if (typeof entry.enabled === 'boolean') item.enabled = entry.enabled
        else valid = false
      }
      if (valid) result[key] = item
    }
    if (Object.keys(result).length > 0) merged.perTheme = result
  }

  return merged
}

// ---------------------------------------------------------------------------
// 顶层外观规范化 / 迁移
// ---------------------------------------------------------------------------

/**
 * 缺失字段补默认（§6.4-6）：DEFAULT_APPEARANCE 深合并后输出完整对象
 * （所有字段恒存在；background 缺失时补 DEFAULT_BACKGROUND）。
 * 非法字段按表拒绝/钳制；themeId 回退规则（§6.5 契约）：
 * - 结构非法（不满足安全正则）→ 'auto'；
 * - 结构合法但既非内置、又不在 knownThemeIds（主进程已验证安装的包）→ 'auto'
 *   （未验证的任意字符串不得应用；包缺失/损坏才回退 auto）；
 * - 已由主进程验证存在且加载成功的包 ID → 保留（可保存、重启恢复）。
 */
export function normalizeAppearance(
  raw: unknown,
  opts: { strictFileCheck?: boolean; probe?: BackgroundFileProbe; knownThemeIds?: Iterable<string> } = {},
): AppearanceSettings {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {}
  const result: AppearanceSettings = {
    themeId: isKnownThemeId(src.themeId, opts.knownThemeIds) ? src.themeId : DEFAULT_APPEARANCE.themeId,
    accent: isValidAccent(src.accent) ? src.accent : DEFAULT_APPEARANCE.accent,
    density: typeof src.density === 'string' && (DENSITY_LEVELS as readonly string[]).includes(src.density)
      ? (src.density as DensityLevel)
      : DEFAULT_APPEARANCE.density,
    fontScale: typeof src.fontScale === 'number' && Number.isFinite(src.fontScale)
      ? normalizeFontScale(src.fontScale)
      : DEFAULT_APPEARANCE.fontScale,
    radius: typeof src.radius === 'string' && (RADIUS_LEVELS as readonly string[]).includes(src.radius)
      ? (src.radius as RadiusLevel)
      : DEFAULT_APPEARANCE.radius,
    shadow: typeof src.shadow === 'string' && (SHADOW_LEVELS as readonly string[]).includes(src.shadow)
      ? (src.shadow as ShadowLevel)
      : DEFAULT_APPEARANCE.shadow,
  }
  if (typeof src.characterMotionEnabled === 'boolean') result.characterMotionEnabled = src.characterMotionEnabled
  if (src.categoryCardStyle === 'minimal' || src.categoryCardStyle === 'illustrated') {
    result.categoryCardStyle = src.categoryCardStyle
  }
  if (src.surfaceMaterial === 'ordinary' || src.surfaceMaterial === 'frosted') {
    result.surfaceMaterial = src.surfaceMaterial
  }
  result.background = src.background !== undefined
    ? normalizeBackground(src.background, {
        allowMissingSource: true,
        strictFileCheck: opts.strictFileCheck,
        probe: opts.probe,
      })
    : JSON.parse(JSON.stringify(DEFAULT_BACKGROUND))
  return result
}

const RETIRED_THEME_ID_ALIASES: ReadonlyMap<string, string> = new Map([['light', 'a']])

function migrateRetiredThemeId(themeId: string): string {
  return RETIRED_THEME_ID_ALIASES.get(themeId) ?? themeId
}

/**
 * 旧字段迁移（§6.3 / §6.4-8）：
 * - 已有 canonical themeId 优先；light 在归一化前统一迁到 a；
 * - canonical 缺失且 legacy theme=light 时补 canonical a；
 * - appearance 缺失时由 settings.theme + settings.backgroundImagePath 生成；
 * - 已迁移快照再次执行时零迁移，且不修改输入对象。
 */
export function migrateAppearance(
  settings: Record<string, any>,
): { settings: Record<string, any>; migrated: boolean } {
  const out = { ...settings }
  const existingAppearance = out.appearance && typeof out.appearance === 'object'
    ? out.appearance as Record<string, any>
    : null
  if (existingAppearance) {
    if (typeof existingAppearance.themeId === 'string') {
      const themeId = migrateRetiredThemeId(existingAppearance.themeId)
      if (themeId === existingAppearance.themeId) return { settings: out, migrated: false }
      out.appearance = { ...existingAppearance, themeId }
      out.theme = themeId
      return { settings: out, migrated: true }
    }
    if (existingAppearance.themeId === undefined && settings.theme === 'light') {
      const themeId = migrateRetiredThemeId('light')
      out.appearance = { ...existingAppearance, themeId }
      out.theme = themeId
      return { settings: out, migrated: true }
    }
    return { settings: out, migrated: false }
  }
  const legacyTheme = migrateRetiredThemeId(typeof settings.theme === 'string' ? settings.theme : 'auto')
  const legacyBgPath = typeof settings.backgroundImagePath === 'string' ? settings.backgroundImagePath : ''

  const rawAppearance: Record<string, any> = {
    themeId: legacyTheme,
    background: {},
  }
  if (legacyBgPath.length > 0) {
    // 迁移遗留对象缺 source 时按旧 backgroundImagePath 存在性补 'user'（仅迁移路径允许）
    rawAppearance.background = {
      source: 'user',
      path: legacyBgPath,
      enabled: true,
      fit: 'cover',
      fixed: true,
    }
  } else {
    rawAppearance.background = { source: 'none' }
  }

  // 迁移保留结构合法的旧值（内置或包形 id），最终可用性由调用方
  // 以主进程已验证集合（knownThemeIds）重新 normalize 决定（包缺失/损坏 → auto）。
  const appearance = normalizeAppearance(rawAppearance, {
    knownThemeIds: [legacyTheme],
  })
  out.appearance = appearance
  // 迁移后立即投影，保证旧字段一致（§6.3）
  out.theme = appearance.themeId
  out.backgroundImagePath = appearance.background?.source === 'user' ? (appearance.background.path ?? '') : ''
  return { settings: out, migrated: true }
}

// ---------------------------------------------------------------------------
// 受控写入（§6.4 选型 B）
// ---------------------------------------------------------------------------

/**
 * 白名单路径写入（§6.4-1/3）：appearance.* 只允许 APPEARANCE_KEYS；
 * 危险键任意层级拒绝；类型/枚举/数值校验与钳制；
 * themeId 更新时同步投影 settings.theme（§6.3）。
 * 禁止任意深度字符串路径写入（白名单之外一律 pathRejected）。
 * themeId 契约（§6.5）：结构合法且 ∈ 内置集 ∪ knownThemeIds（已验证包）才接受；
 * 未验证的任意字符串一律 invalidThemeId，绝不写入。
 */
export function applyAppearancePath(
  settings: Record<string, any>,
  key: string,
  value: unknown,
  opts: { knownThemeIds?: Iterable<string> } = {},
): AppearanceUpdateResult {
  const out = { ...settings }
  const fail = (error: AppearanceErrorCode) => ({ ok: false as const, error, settings: out })

  if (isDangerousKey(key)) return fail('appearance.dangerousKey')
  if (!(APPEARANCE_KEYS as readonly string[]).includes(key)) {
    return fail('appearance.pathRejected')
  }

  const appearance = normalizeAppearance(out.appearance, { knownThemeIds: opts.knownThemeIds })
  switch (key) {
    case 'appearance.themeId':
      if (!isKnownThemeId(value, opts.knownThemeIds)) return fail('appearance.invalidThemeId')
      appearance.themeId = value
      break
    case 'appearance.accent':
      if (!isValidAccent(value)) return fail('appearance.invalidAccent')
      appearance.accent = value
      break
    case 'appearance.density':
      if (typeof value !== 'string' || !(DENSITY_LEVELS as readonly string[]).includes(value)) {
        return fail('appearance.invalidEnum')
      }
      appearance.density = value as DensityLevel
      break
    case 'appearance.fontScale':
      if (typeof value !== 'number' || !Number.isFinite(value)) return fail('appearance.invalidNumber')
      appearance.fontScale = normalizeFontScale(value)
      break
    case 'appearance.radius':
      if (typeof value !== 'string' || !(RADIUS_LEVELS as readonly string[]).includes(value)) {
        return fail('appearance.invalidEnum')
      }
      appearance.radius = value as RadiusLevel
      break
    case 'appearance.characterMotionEnabled':
      if (typeof value !== 'boolean') return fail('appearance.invalidEnum')
      appearance.characterMotionEnabled = value
      break
    case 'appearance.categoryCardStyle':
      if (value !== 'minimal' && value !== 'illustrated') return fail('appearance.invalidEnum')
      appearance.categoryCardStyle = value
      break
    case 'appearance.surfaceMaterial':
      if (value !== 'ordinary' && value !== 'frosted') return fail('appearance.invalidEnum')
      appearance.surfaceMaterial = value
      break
    case 'appearance.shadow':
      if (typeof value !== 'string' || !(SHADOW_LEVELS as readonly string[]).includes(value)) {
        return fail('appearance.invalidEnum')
      }
      appearance.shadow = value as ShadowLevel
      break
  }

  out.appearance = appearance
  // 旧字段同步投影（§6.3-1）
  out.theme = appearance.themeId
  return { ok: true, settings: out }
}

/**
 * appearance.background 整对象更新（§6.4-4）：
 * - patch 整对象校验（含 source 字段）→ 与 DEFAULT_BACKGROUND 逐键合并 → 整对象替换；
 * - 禁止部分字段点路径写入；
 * - 危险键拒绝；
 * - 旧字段投影：user → backgroundImagePath 同步；none → 清空；
 *   theme → 不写旧字段，且显式清空旧 backgroundImagePath（防旧用户图片继续错误显示）。
 * - Round 1 修复：重新 normalize 时必须携带 knownThemeIds —— 否则当前自定义主题 id
 *   会被空集合回退成 auto（修改背景清除自定义主题）。
 */
export function updateAppearanceBackground(
  settings: Record<string, any>,
  patch: Record<string, any>,
  opts: { strictFileCheck?: boolean; probe?: BackgroundFileProbe; knownThemeIds?: Iterable<string> } = {},
): AppearanceUpdateResult {
  const out = { ...settings }
  const fail = (error: AppearanceErrorCode) => ({ ok: false as const, error, settings: out })

  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return fail('appearance.background.invalidPatch')
  }
  if (hasDangerousKeys(Object.keys(patch))) {
    return fail('appearance.dangerousKey')
  }
  // 运行时更新必须显式携带 source（§6.4 校验表：迁移路径才允许缺省推断）
  if (typeof patch.source !== 'string' || !(BACKGROUND_SOURCES as readonly string[]).includes(patch.source)) {
    return fail('appearance.background.invalidSource')
  }

  // 来源分流校验（§6.4-5）：显式校验失败 → 返回精确错误码（不被 normalize 降级吞掉）
  if (patch.source === 'user') {
    const check = validateUserBackgroundPath(patch.path, {
      strictFileCheck: opts.strictFileCheck,
      probe: opts.probe,
    })
    if (check.ok === false) return fail(check.error)
  } else if (patch.source === 'theme') {
    const check = validateThemeBackgroundPath(patch.path)
    if (check.ok === false) return fail(check.error)
  } else {
    // none：path 必须为空（§6.4-5C）
    if (typeof patch.path === 'string' && patch.path.length > 0) {
      return fail('appearance.background.pathRejected')
    }
  }

  const current = out.appearance && typeof out.appearance === 'object'
    ? (out.appearance as Record<string, any>)
    : {}
  const mergedRaw = { ...(current.background || {}), ...patch }
  const background = normalizeBackground(mergedRaw, {
    allowMissingSource: false,
    strictFileCheck: false,
    probe: opts.probe,
  })

  out.appearance = {
    ...normalizeAppearance(out.appearance, { knownThemeIds: opts.knownThemeIds }),
    background,
  }

  // 旧字段同步投影（§6.3-1/3）
  // Round 1 修复：theme 始终与 appearance.themeId 一致（背景更新不得让旧投影
  // 与 appearance 分叉——自定义主题在 appearance 保留时必须同步 legacy theme）
  out.theme = out.appearance.themeId
  if (background.source === 'user') {
    out.backgroundImagePath = background.path
  } else {
    // none 与 theme 一律清空旧投影：theme 背景不得让旧 backgroundImagePath 中的旧用户图片继续错误显示
    out.backgroundImagePath = ''
  }
  return { ok: true, settings: out }
}

/**
 * 旧字段同步投影（§6.3）：加载后调用，保证 settings.theme / backgroundImagePath
 * 与 appearance 一致（appearance 优先读取）。
 * Round 1 修复：必须携带 knownThemeIds —— 否则已安装自定义主题 id 会在投影
 * （normalizeAppearance 空集合）时被回退成 auto，破坏 init → 投影 → 持久化链。
 */
export function syncLegacyProjection(
  settings: Record<string, any>,
  opts: { knownThemeIds?: Iterable<string> } = {},
): Record<string, any> {
  const out = { ...settings }
  if (!out.appearance || typeof out.appearance !== 'object') return out
  const appearance = normalizeAppearance(out.appearance, { knownThemeIds: opts.knownThemeIds })
  out.theme = appearance.themeId
  const bg = appearance.background
  if (bg) {
    if (bg.source === 'user') {
      out.backgroundImagePath = bg.path
    } else {
      out.backgroundImagePath = ''
    }
  }
  out.appearance = appearance
  return out
}

/**
 * reset 契约（§6.3-3）：appearance 恢复 DEFAULT_APPEARANCE；
 * 旧字段写确定的兼容默认值 theme='auto'、backgroundImagePath=''。
 */
export function buildResetAppearanceSettings(settings: Record<string, any>): Record<string, any> {
  const out = { ...settings }
  out.appearance = JSON.parse(JSON.stringify(DEFAULT_APPEARANCE))
  out.theme = 'auto'
  out.backgroundImagePath = ''
  return out
}

/** 异步文件验证（保存时用）：返回文件是否存在且为普通文件；无 API 时返回 null（跳过验证） */
export async function verifyUserBackgroundFile(
  path: string,
): Promise<{ exists: boolean; isRegularFile: boolean } | null> {
  const api = (typeof window !== 'undefined' ? (window as any).electronAPI : undefined) as
    | {
        checkFileExists?: (p: string) => Promise<{ success?: boolean; exists?: boolean }>
        getFileStats?: (p: string) => Promise<{ success?: boolean; isFile?: boolean }>
      }
    | undefined
  if (!api || typeof api.checkFileExists !== 'function') return null
  try {
    const existsResult = await api.checkFileExists(path)
    const exists = existsResult?.success && existsResult?.exists === true
    if (!exists) return { exists: false, isRegularFile: false }
    if (typeof api.getFileStats === 'function') {
      try {
        const stats = await api.getFileStats(path)
        return { exists: true, isRegularFile: stats?.success && stats?.isFile === true }
      } catch {
        return { exists: true, isRegularFile: true }
      }
    }
    return { exists: true, isRegularFile: true }
  } catch {
    return { exists: false, isRegularFile: false }
  }
}
