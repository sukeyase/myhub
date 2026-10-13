/**
 * 主题包 renderer 客户端（第 21 阶段 §10.6）
 *
 * 进程边界：renderer 不得直接访问 fs/path。本模块只通过 preload API
 * （window.electronAPI.themePackagesList / themePackagesGet）获取**已经主进程
 * 校验、脱敏**的主题数据；API 缺失/调用失败一律 fail-closed 返回公开错误码。
 *
 * 纯共享 schema/校验（无 Node/Electron 依赖）位于 src/types/themePackage.ts，
 * 此处 re-export 供 renderer 与测试使用；fs 实现镜像位于
 * electron/services/theme-package-loader.js（主进程）。
 */

export {
  THEME_PUBLIC_ERROR_CODES,
  MAX_THEME_FILE_SIZE,
  MAX_THEME_TOTAL_SIZE,
  MAX_THEME_FILE_COUNT,
  MAX_IMAGE_DIMENSION,
  MAX_IMAGE_HEADER_READ,
  ALLOWED_THEME_IMAGE_EXTENSIONS,
  BUILTIN_ICON_PACK_IDS,
  THEME_ID_REGEX,
  MANIFEST_ALLOWED_FIELDS,
  MANIFEST_BACKGROUND_ALLOWED_FIELDS,
  MANIFEST_COLORS_ALLOWED_KEYS,
  PREDEFINED_COLOR_KEYS,
  MANIFEST_COVERS_ALLOWED_KEYS,
  THEME_RADIUS_LEVELS,
  THEME_SHADOW_LEVELS,
  THEME_DENSITY_LEVELS,
  THEME_FIT_LEVELS,
  normalizePathForCompare,
  isWithinRoot,
  isValidThemeIdSyntax,
  isUnsafeValueString,
  isValidThemeColor,
  isUrlOrProtocol,
  isSafeThemeRelativePath,
  hasAllowedThemeImageExtension,
  validateManifest,
  parseImageSizeFromBuffer,
  detectImageSignature,
  imageExtensionType,
  type ThemePublicError,
  type ThemeBackgroundManifest,
  type ThemeManifest,
  type ThemePackageSummary,
  type ManifestResult,
  type ImageSize,
} from '../types/themePackage'

import { BUILTIN_THEME_IDS } from '../models/appearance'
import {
  THEME_PUBLIC_ERROR_CODES,
  type ThemePackageSummary,
  type ThemePublicError,
} from '../types/themePackage'

export type ThemePackagesListResult =
  | { ok: true; themes: ThemePackageSummary[] }
  | { ok: false; error: ThemePublicError }

export type ThemePackageGetResult =
  | { ok: true; theme: ThemePackageSummary }
  | { ok: false; error: ThemePublicError }

function sanitize(e: unknown): ThemePublicError {
  if (typeof e === 'string' && (THEME_PUBLIC_ERROR_CODES as readonly string[]).includes(e)) {
    return e as ThemePublicError
  }
  return 'theme.invalid'
}

/** 主进程主题根下所有已安装且通过校验的主题包摘要（只读） */
export async function listThemePackages(): Promise<ThemePackagesListResult> {
  const api = (typeof window !== 'undefined' ? (window as any).electronAPI : undefined) as
    | { themePackagesList?: () => Promise<unknown> }
    | undefined
  if (!api || typeof api.themePackagesList !== 'function') {
    return { ok: false, error: 'theme.missing' }
  }
  try {
    const result = (await api.themePackagesList()) as
      | { ok: true; themes?: ThemePackageSummary[] }
      | { ok: false; error?: unknown }
    if (result && result.ok === true && Array.isArray(result.themes)) {
      return { ok: true, themes: result.themes }
    }
    return { ok: false, error: sanitize((result as { error?: unknown } | null)?.error) }
  } catch {
    return { ok: false, error: 'theme.invalid' }
  }
}

/** 获取单个已校验主题包摘要（只读） */
export async function getThemePackage(themeId: string): Promise<ThemePackageGetResult> {
  const api = (typeof window !== 'undefined' ? (window as any).electronAPI : undefined) as
    | { themePackagesGet?: (id: string) => Promise<unknown> }
    | undefined
  if (!api || typeof api.themePackagesGet !== 'function') {
    return { ok: false, error: 'theme.missing' }
  }
  try {
    const result = (await api.themePackagesGet(themeId)) as
      | { ok: true; theme?: ThemePackageSummary }
      | { ok: false; error?: unknown }
    if (result && result.ok === true && result.theme) {
      return { ok: true, theme: result.theme }
    }
    return { ok: false, error: sanitize((result as { error?: unknown } | null)?.error) }
  } catch {
    return { ok: false, error: 'theme.invalid' }
  }
}

/**
 * 已安装主题 id 集合 = 内置主题 ∪ 主进程验证存在且加载成功的用户主题包。
 * 包缺失/损坏不会出现在列表 → 不在集合内 → normalize 回退 auto（§10.6-19）。
 */
export async function getKnownThemeIds(): Promise<string[]> {
  const known = new Set<string>(BUILTIN_THEME_IDS as readonly string[])
  const result = await listThemePackages()
  if (result.ok === true) {
    for (const theme of result.themes) {
      if (theme.id !== 'light') known.add(theme.id)
    }
  }
  return [...known]
}

/** 公开错误码脱敏辅助 */
export function sanitizeThemeError(e: unknown): ThemePublicError {
  return sanitize(e)
}
