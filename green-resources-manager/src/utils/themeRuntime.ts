import { normalizeIconValue, resolveIconKey, type IconKey } from './iconRegistry'
import {
  FUTURE_THEME_ICON_KEYS,
  isSafeThemeAssetPath,
  type FutureThemeIconKey,
} from './themeAssetContract'
import {
  APP_MARK_BY_PACK,
  COVER_ALIAS_TO_CANONICAL,
  EMPTY_STATE_FILE_MAP,
  GENERIC_COVER_BY_PACK,
  hasThemeAsset,
  isCoverKey,
  isEmptyStateSemanticKey,
  normalizeCoverKeyForPack,
  type BuiltinThemePack,
  type CoverKey,
} from './themeAssetIndex'
import {
  isThemePackId,
  resolveLogicalIconSelection,
  type LogicalIconSize,
  type LogicalIconVariant,
  type ThemePackId,
} from '../composables/useLogicalIconVariant'

export interface RuntimeThemeIconAsset {
  themePack: ThemePackId
  iconKey: IconKey | FutureThemeIconKey
  logicalSize: LogicalIconSize
  variant: LogicalIconVariant
  path: string
  url: string
}

function isFutureThemeIconKey(value: string): value is FutureThemeIconKey {
  return (FUTURE_THEME_ICON_KEYS as readonly string[]).includes(value)
}

function resolveRuntimeIconKey(value: unknown): IconKey | FutureThemeIconKey {
  let normalized = normalizeIconValue(value)
  if (normalized.toLowerCase().startsWith('icon:')) {
    normalized = normalized.slice('icon:'.length).trim()
  }
  const lower = normalized.toLowerCase()
  return isFutureThemeIconKey(lower) ? lower : resolveIconKey(value)
}

function appUrl(path: string): string {
  const relative = path.replace(/^\/+/, '')
  if (typeof document === 'undefined') return `/${relative}`
  return new URL(relative, document.baseURI).href
}

export function themePackForAppearance(themeId: unknown): ThemePackId {
  return isThemePackId(typeof themeId === 'string' ? themeId.toLowerCase() : themeId)
    ? (themeId as string).toLowerCase() as ThemePackId
    : 'a'
}

export function resolveRuntimeThemeIcon(
  themeId: unknown,
  name: unknown,
  requestedSize: unknown,
): RuntimeThemeIconAsset {
  const themePack = themePackForAppearance(themeId)
  const iconKey = resolveRuntimeIconKey(name)
  const selection = resolveLogicalIconSelection(themePack, requestedSize)
  const path = themePack === 'a'
    ? `themes/a/icons/${isFutureThemeIconKey(iconKey) ? 'future' : 'core'}/${iconKey}.svg`
    : themePack === 'b'
      ? `themes/b/icons/${iconKey}.svg`
      : `themes/d/icons/${selection.variant}/${iconKey}.svg`
  return { ...selection, iconKey, path, url: appUrl(path) }
}

export function resolveRuntimeThemeBackground(
  themeId: unknown,
  dark = false,
  surfaceMaterial: 'ordinary' | 'frosted' = 'frosted',
): string | null {
  // Ordinary cards pair with a clean theme base, never a character scene.
  // Asset-only callers can still resolve the pack artwork for saved selection.
  if (!isThemePackId(themeId) || surfaceMaterial === 'ordinary') return null
  const file = themeId === 'd'
    ? dark ? 'widescreen-integrated-night-v3.png' : 'widescreen-integrated-day-v3.png'
    : dark ? 'widescreen-character-night-v5.png' : 'widescreen-character-day-v5.png'
  return appUrl(`themes/${themeId}/raster/${file}`)
}

/** Active scenes include their character; legacy portrait assets remain indexed. */
export function resolveRuntimeCharacterPanel(_themeId: unknown, _dark = false): string | null {
  return null
}

// ---------------------------------------------------------------------------
// Round 5A · B1 — 受信主题资产纯解析器（只加导出，不改既有签名）
//
// 安全模型：以下 resolver 均为纯函数，显式接收 themeId；不读取
// document / window / dataset。任何 category / key 必须命中冻结索引
// 或白名单后才允许进入路径；最终路径一律经 isSafeThemeAssetPath + 索引复核。
// themeAssetToUrl 是唯一触碰 DOM 的 URL 转换边界。
// ---------------------------------------------------------------------------

function themePackFromAppearance(themeId: unknown): BuiltinThemePack {
  return themePackForAppearance(themeId) as BuiltinThemePack
}

function normalizeCoverAlias(type: unknown): CoverKey | null {
  if (typeof type !== 'string') return null
  const lower = type.normalize('NFC').trim().toLowerCase()
  if (!lower) return null
  return COVER_ALIAS_TO_CANONICAL[lower] ?? null
}

function resolveEmptyStateFile(pack: BuiltinThemePack, semantic: unknown): string | null {
  if (!isEmptyStateSemanticKey(semantic)) return null
  const file = EMPTY_STATE_FILE_MAP[pack][semantic]
  if (typeof file !== 'string' || file.length === 0) return null
  return file
}

/** 通用资产路径解析：kind ∈ 白名单，key 命中索引才返回受信路径，否则 null。 */
export function resolveThemeAssetPath(
  themeId: unknown,
  kind: unknown,
  key: unknown,
): string | null {
  const pack = themePackFromAppearance(themeId)

  if (kind === 'brand') {
    if (key !== 'app-mark') return null
    const path = APP_MARK_BY_PACK[pack]
    return hasThemeAsset(path) && isSafeThemeAssetPath(path) ? path : null
  }

  if (kind === 'covers') {
    if (!isCoverKey(key)) return null
    const physical = normalizeCoverKeyForPack(pack, key)
    const path = `themes/${pack}/covers/${physical}.svg`
    return hasThemeAsset(path) && isSafeThemeAssetPath(path) ? path : null
  }

  if (kind === 'empty-states') {
    const file = resolveEmptyStateFile(pack, key)
    if (!file) return null
    const path = `themes/${pack}/empty-states/${file}.svg`
    return hasThemeAsset(path) && isSafeThemeAssetPath(path) ? path : null
  }

  if (kind === 'decorations' || kind === 'raster') {
    if (typeof key !== 'string' || key.length === 0) return null
    const dir = pack === 'b' && kind === 'decorations' ? 'decor' : kind
    const ext = kind === 'raster' ? 'png' : 'svg'
    const path = `themes/${pack}/${dir}/${key}.${ext}`
    return hasThemeAsset(path) && isSafeThemeAssetPath(path) ? path : null
  }

  return null
}

/**
 * 封面解析（别名链）：输入 resourceType / pageId / 组件类型 →
 * 规范封面键 → 当前包物理键 → 受信相对路径。
 * 未知类型/非法输入 → 当前包通用封面（永不返回不受信路径）。
 */
export function resolveThemeCover(type: unknown, opts: { themeId?: unknown } = {}): string {
  const pack = themePackFromAppearance(opts?.themeId)
  const canonical = normalizeCoverAlias(type)
  const physical = normalizeCoverKeyForPack(pack, canonical)
  const path = `themes/${pack}/covers/${physical}.svg`
  if (hasThemeAsset(path) && isSafeThemeAssetPath(path)) return path
  const generic = GENERIC_COVER_BY_PACK[pack]
  return `themes/${pack}/covers/${generic}.svg`
}

/** 空状态插画解析：3×8 冻结表查找 + 白名单复核；非法语义/缺失资产 → null。 */
export function resolveThemeEmptyState(themeId: unknown, semantic: unknown): string | null {
  const pack = themePackFromAppearance(themeId)
  const file = resolveEmptyStateFile(pack, semantic)
  if (!file) return null
  const path = `themes/${pack}/empty-states/${file}.svg`
  return hasThemeAsset(path) && isSafeThemeAssetPath(path) ? path : null
}

/** App mark 解析：只返回索引中的安全路径，否则 null。 */
export function resolveThemeAppMark(themeId: unknown): string {
  const value = typeof themeId === 'string' ? themeId.trim().toLowerCase() : ''
  const pack = value === 'auto' || value === 'light'
    ? 'a'
    : value === 'a' || value === 'b' || value === 'd'
      ? value
      : null
  if (!pack) return 'app-mark-generic.svg'
  const path = APP_MARK_BY_PACK[pack]
  return hasThemeAsset(path) && isSafeThemeAssetPath(path) ? path : 'app-mark-generic.svg'
}

/**
 * URL 转换边界（唯一触碰 DOM 的步骤）：只转换已经索引+白名单验证的
 * 本地同源主题资产为绝对 URL；任何未入索引 / 协议 / 穿越路径 → null。
 * 无 document 时返回同源相对形式，保持纯函数可测。
 */
export function themeAssetToUrl(path: unknown): string | null {
  if (typeof path !== 'string') return null
  // 这是 public 根目录唯一允许走本转换边界的非主题 mark。
  if (path === 'app-mark-generic.svg') return appUrl(path)
  // 只接受索引内的规范相对形式（无前导斜杠）；绝对 / 协议 / 穿越一律 null。
  if (!hasThemeAsset(path) || !isSafeThemeAssetPath(path)) return null
  if (typeof document === 'undefined') return `/${path}`
  try {
    return new URL(path, document.baseURI).href
  } catch {
    return `/${path}`
  }
}

/** 组件友好的封面解析入口（与 resolveThemeCover 同一实现）。 */
export function resolveCover(type: unknown, opts: { themeId?: unknown } = {}): string {
  return resolveThemeCover(type, opts)
}
