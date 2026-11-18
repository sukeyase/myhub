export type TextReaderColorMode = 'theme' | 'custom'

export type TextReaderAppearanceSource =
  | 'explicit-theme'
  | 'explicit-custom'
  | 'new-default-theme'
  | 'legacy-custom'
  | 'legacy-default-pair'
  | 'unknown-mode-with-colors'
  | 'unknown-mode-without-colors'

export interface TextReaderAppearance {
  mode: TextReaderColorMode
  source: TextReaderAppearanceSource
  /** Only a valid stored choice or a genuinely colorless new setting is persisted. */
  persistableMode?: TextReaderColorMode
  backgroundColor: string
  textColor: string
  hasAnyColor: boolean
}

type PlainRecord = Record<string, unknown>

const DEFAULT_BACKGROUND_COLOR = '#ffffff'
const DEFAULT_TEXT_COLOR = '#333333'

function asRecord(value: unknown): PlainRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as PlainRecord
    : null
}

function hasOwn(record: PlainRecord | null, key: string): boolean {
  return record !== null && Object.prototype.hasOwnProperty.call(record, key)
}

function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const color = value.trim().toLowerCase()
  const short = /^#([\da-f])([\da-f])([\da-f])$/.exec(color)
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`
  return /^#[\da-f]{6}$/.test(color) ? color : null
}

function safeColor(value: unknown, fallback: string): string {
  return normalizeHexColor(value) ? (value as string).trim() : fallback
}

function hasColorValue(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0
}

/**
 * Resolve the reader's visual mode without changing the source object.
 * New records follow the live theme. Records with legacy colors keep those
 * colors until the person explicitly chooses a mode in Novel settings.
 */
export function resolveTextReaderAppearance(source: unknown): TextReaderAppearance {
  const root = asRecord(source)
  const novel = asRecord(root?.novel) || root
  const rootReaderSettings = asRecord(root?.readerSettings)
  const nestedReaderSettings = asRecord(novel?.readerSettings) || rootReaderSettings
  const directReaderSettings = !asRecord(root?.novel) && !rootReaderSettings &&
    (hasOwn(root, 'backgroundColor') || hasOwn(root, 'textColor') || hasOwn(root, 'colorMode'))
    ? root
    : null
  const readerSettings = nestedReaderSettings || directReaderSettings

  const readColor = (key: 'backgroundColor' | 'textColor', legacyKey: string): unknown => {
    if (hasOwn(readerSettings, key)) return readerSettings?.[key]
    if (hasOwn(root, legacyKey)) return root?.[legacyKey]
    if (hasOwn(novel, legacyKey)) return novel?.[legacyKey]
    return undefined
  }

  const rawBackground = readColor('backgroundColor', 'novelBackgroundColor')
  const rawText = readColor('textColor', 'novelTextColor')
  const hasBackground = hasOwn(readerSettings, 'backgroundColor') ||
    hasOwn(root, 'novelBackgroundColor') || hasOwn(novel, 'novelBackgroundColor') || hasColorValue(rawBackground)
  const hasText = hasOwn(readerSettings, 'textColor') ||
    hasOwn(root, 'novelTextColor') || hasOwn(novel, 'novelTextColor') || hasColorValue(rawText)
  const hasAnyColor = hasBackground || hasText
  const rawMode = hasOwn(readerSettings, 'colorMode') ? readerSettings?.colorMode : undefined
  const hasStoredMode = hasOwn(readerSettings, 'colorMode')
  const validMode = rawMode === 'theme' || rawMode === 'custom' ? rawMode : undefined

  if (validMode === 'theme') {
    return {
      mode: 'theme',
      source: 'explicit-theme',
      persistableMode: 'theme',
      backgroundColor: safeColor(rawBackground, DEFAULT_BACKGROUND_COLOR),
      textColor: safeColor(rawText, DEFAULT_TEXT_COLOR),
      hasAnyColor,
    }
  }

  if (validMode === 'custom') {
    return {
      mode: 'custom',
      source: 'explicit-custom',
      persistableMode: 'custom',
      backgroundColor: safeColor(rawBackground, DEFAULT_BACKGROUND_COLOR),
      textColor: safeColor(rawText, DEFAULT_TEXT_COLOR),
      hasAnyColor,
    }
  }

  if (hasAnyColor) {
    const isDefaultPair = hasBackground && hasText &&
      normalizeHexColor(rawBackground) === DEFAULT_BACKGROUND_COLOR &&
      normalizeHexColor(rawText) === DEFAULT_TEXT_COLOR
    return {
      mode: 'custom',
      source: hasStoredMode
        ? 'unknown-mode-with-colors'
        : isDefaultPair ? 'legacy-default-pair' : 'legacy-custom',
      backgroundColor: safeColor(rawBackground, DEFAULT_BACKGROUND_COLOR),
      textColor: safeColor(rawText, DEFAULT_TEXT_COLOR),
      hasAnyColor,
    }
  }

  if (hasStoredMode) {
    return {
      mode: 'theme',
      source: 'unknown-mode-without-colors',
      backgroundColor: DEFAULT_BACKGROUND_COLOR,
      textColor: DEFAULT_TEXT_COLOR,
      hasAnyColor: false,
    }
  }

  return {
    mode: 'theme',
    source: 'new-default-theme',
    persistableMode: 'theme',
    backgroundColor: DEFAULT_BACKGROUND_COLOR,
    textColor: DEFAULT_TEXT_COLOR,
    hasAnyColor: false,
  }
}
