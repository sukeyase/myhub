import { computed, unref, type ComputedRef, type MaybeRefOrGetter } from 'vue'

export const THEME_PACK_IDS = ['a', 'b', 'd'] as const
export type ThemePackId = (typeof THEME_PACK_IDS)[number]

export const LOGICAL_ICON_SIZES = [14, 16, 20, 24, 32, 48] as const
export type LogicalIconSize = (typeof LOGICAL_ICON_SIZES)[number]
export type LogicalIconVariant = 'standard' | 'compact' | 'decorated'

export const DEFAULT_THEME_PACK_ID: ThemePackId = 'a'
export const DEFAULT_LOGICAL_ICON_SIZE: LogicalIconSize = 20

export function isThemePackId(value: unknown): value is ThemePackId {
  return typeof value === 'string' && (THEME_PACK_IDS as readonly string[]).includes(value)
}

/** Unknown, legacy and custom themes intentionally use the neutral A pack. */
export function normalizeThemePackId(value: unknown): ThemePackId {
  if (typeof value !== 'string') return DEFAULT_THEME_PACK_ID
  const normalized = value.trim().toLowerCase()
  return isThemePackId(normalized) ? normalized : DEFAULT_THEME_PACK_ID
}

/**
 * Maps a requested component size to the nearest supported logical size.
 * Ties choose the larger size so a control never becomes harder to perceive.
 */
export function normalizeLogicalIconSize(value: unknown): LogicalIconSize {
  const numeric = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() !== ''
      ? Number(value)
      : Number.NaN

  if (!Number.isFinite(numeric) || numeric <= 0) return DEFAULT_LOGICAL_ICON_SIZE

  let nearest: LogicalIconSize = LOGICAL_ICON_SIZES[0]
  for (const candidate of LOGICAL_ICON_SIZES) {
    const distance = Math.abs(numeric - candidate)
    const nearestDistance = Math.abs(numeric - nearest)
    if (distance < nearestDistance || (distance === nearestDistance && candidate > nearest)) {
      nearest = candidate
    }
  }
  return nearest
}

export function selectLogicalIconVariant(
  themeId: unknown,
  requestedSize: unknown,
): LogicalIconVariant {
  const theme = normalizeThemePackId(themeId)
  const size = normalizeLogicalIconSize(requestedSize)
  if (theme !== 'd') return 'standard'
  return size <= 20 ? 'compact' : 'decorated'
}

export interface LogicalIconSelection {
  themePack: ThemePackId
  logicalSize: LogicalIconSize
  variant: LogicalIconVariant
}

export function resolveLogicalIconSelection(themeId: unknown, requestedSize: unknown): LogicalIconSelection {
  const themePack = normalizeThemePackId(themeId)
  const logicalSize = normalizeLogicalIconSize(requestedSize)
  return {
    themePack,
    logicalSize,
    variant: selectLogicalIconVariant(themePack, logicalSize),
  }
}

function readSource<T>(source: MaybeRefOrGetter<T>): T {
  return typeof source === 'function' ? (source as () => T)() : unref(source)
}

/** Selection is deliberately derived only from component inputs, never DPR or page zoom. */
export function useLogicalIconVariant(
  themeId: MaybeRefOrGetter<unknown>,
  requestedSize: MaybeRefOrGetter<unknown>,
): ComputedRef<LogicalIconSelection> {
  return computed(() => resolveLogicalIconSelection(readSource(themeId), readSource(requestedSize)))
}
