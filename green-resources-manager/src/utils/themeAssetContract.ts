import type { LogicalIconVariant, ThemePackId } from '../composables/useLogicalIconVariant'
import { isThemePackId } from '../composables/useLogicalIconVariant'
import { ICON_KEYS, type IconKey } from './iconRegistry'

export const THEME_ASSET_KINDS = ['icons', 'backgrounds', 'illustrations', 'covers', 'textures'] as const
export type ThemeAssetKind = (typeof THEME_ASSET_KINDS)[number]

/** Keys reserved by the Phase 21 packs but not yet part of the runtime icon registry. */
export const FUTURE_THEME_ICON_KEYS = [
  'panel-left-close', 'panel-left-open', 'panel-right-close', 'panel-right-open',
  'resource-package', 'viewer-internal', 'open-system', 'grid-view', 'list-view',
  'filter', 'sort', 'more-horizontal', 'drive-online', 'drive-offline', 'details',
  'fullscreen', 'sidebar', 'panel', 'menu', 'download', 'upload', 'external-link',
  'maximize', 'minimize', 'zoom-in', 'zoom-out', 'reset-zoom', 'info', 'lock',
  'cloud-off', 'wifi', 'wifi-off', 'device-mobile', 'monitor', 'package-add',
  'package-remove', 'layers',
] as const
export type FutureThemeIconKey = (typeof FUTURE_THEME_ICON_KEYS)[number]

export const NON_ICON_THEME_ASSET_KEYS = [
  'app-mark', 'empty-library', 'empty-search', 'empty-favorites', 'empty-offline',
  'empty-import', 'error-state', 'default-cover', 'widescreen-light',
  'widescreen-dark', 'sidebar-panel', 'splash-background', 'right-character-panel',
  'hero', 'paper', 'glass',
] as const
export type NonIconThemeAssetKey = (typeof NON_ICON_THEME_ASSET_KEYS)[number]

export type ThemeAssetKey = IconKey | FutureThemeIconKey | NonIconThemeAssetKey
export const THEME_ASSET_KEYS: readonly ThemeAssetKey[] = Object.freeze([
  ...ICON_KEYS,
  ...FUTURE_THEME_ICON_KEYS,
  ...NON_ICON_THEME_ASSET_KEYS,
])

export const THEME_ASSET_EXTENSIONS = ['svg', 'png', 'webp'] as const
export type ThemeAssetExtension = (typeof THEME_ASSET_EXTENSIONS)[number]

export interface ThemeAssetDescriptor {
  themeId: ThemePackId
  kind: ThemeAssetKind
  key: ThemeAssetKey
  variant: LogicalIconVariant
  extension: ThemeAssetExtension
  /** App-relative, forward-slash-only path. Never a filesystem or remote path. */
  path: string
}

const SAFE_PATH_SEGMENT = /^[a-z0-9][a-z0-9-]*$/
const FORBIDDEN_SOURCE = /(?:^|[\\/])\.\.(?:[\\/]|$)|^[\\/]|^[a-zA-Z]:|^[a-zA-Z][a-zA-Z0-9+.-]*:|[<>"'`]|(?:^|[\\/])script(?:[.\\/]|$)/i

function includes<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value)
}

export function isSafeThemeAssetPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 240) return false
  if (FORBIDDEN_SOURCE.test(value) || value.includes('\\') || value.includes('//')) return false
  const segments = value.split('/')
  if (segments.some(segment => !segment || segment === '.' || segment === '..')) return false
  const file = segments[segments.length - 1] ?? ''
  const dot = file.lastIndexOf('.')
  if (dot <= 0) return false
  const extension = file.slice(dot + 1)
  const stem = file.slice(0, dot)
  return SAFE_PATH_SEGMENT.test(stem)
    && includes(THEME_ASSET_EXTENSIONS, extension)
    && segments.slice(0, -1).every(segment => SAFE_PATH_SEGMENT.test(segment))
}

export function buildThemeAssetDescriptor(input: {
  themeId: unknown
  kind: unknown
  key: unknown
  variant?: unknown
  extension?: unknown
}): ThemeAssetDescriptor | null {
  if (!isThemePackId(input.themeId)) return null
  const themeId = input.themeId.toLowerCase() as ThemePackId
  if (!includes(THEME_ASSET_KINDS, input.kind) || !includes(THEME_ASSET_KEYS, input.key)) return null

  const variant = input.variant ?? 'standard'
  const extension = input.extension ?? (input.kind === 'icons' ? 'svg' : 'webp')
  if (!includes(['standard', 'compact', 'decorated'] as const, variant)) return null
  if (!includes(THEME_ASSET_EXTENSIONS, extension)) return null

  const path = `assets/themes/${themeId}/${input.kind}/${input.key}-${variant}.${extension}`
  if (!isSafeThemeAssetPath(path)) return null
  return { themeId, kind: input.kind, key: input.key, variant, extension, path }
}

/** Validates serialized descriptors at an asset-loader boundary. */
export function isThemeAssetDescriptor(value: unknown): value is ThemeAssetDescriptor {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  const expected = buildThemeAssetDescriptor({
    themeId: candidate.themeId,
    kind: candidate.kind,
    key: candidate.key,
    variant: candidate.variant,
    extension: candidate.extension,
  })
  return expected !== null && candidate.path === expected.path && isSafeThemeAssetPath(candidate.path)
}
