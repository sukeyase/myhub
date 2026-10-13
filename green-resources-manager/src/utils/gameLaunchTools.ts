import type {
  GameLaunchToolKind,
  GameLaunchToolProfile,
  GameLaunchToolsErrorCode,
  GameLaunchToolsValidation,
  GameLaunchToolsV1,
} from '../types/gameLaunchTools'

export const INVALID_GAME_LAUNCH_TOOLS: GameLaunchToolsErrorCode = 'INVALID_GAME_LAUNCH_TOOLS'

const ROOT_KEYS = ['version', 'profiles'] as const
const PROFILE_KEYS = ['id', 'label', 'kind', 'executablePath'] as const

function invalid(): GameLaunchToolsValidation {
  return { ok: false, code: INVALID_GAME_LAUNCH_TOOLS }
}

function isDataRecord(
  input: unknown,
  expectedKeys: readonly string[],
): Record<string, unknown> | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null

  const prototype = Object.getPrototypeOf(input)
  if (prototype !== Object.prototype && prototype !== null) return null

  const keys = Reflect.ownKeys(input)
  if (keys.length !== expectedKeys.length) return null
  if (keys.some((key) => typeof key !== 'string' || !expectedKeys.includes(key))) return null

  const values: Record<string, unknown> = Object.create(null)
  for (const key of expectedKeys) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key)
    if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) return null
    values[key] = descriptor.value
  }
  return values
}

function readDenseArray(input: unknown): unknown[] | null {
  if (!Array.isArray(input)) return null

  const lengthDescriptor = Object.getOwnPropertyDescriptor(input, 'length')
  if (!lengthDescriptor || !('value' in lengthDescriptor)) return null
  const length = lengthDescriptor.value
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) return null

  const keys = Reflect.ownKeys(input)
  if (keys.length !== length + 1) return null

  const ownKeys = new Set<PropertyKey>(keys)
  if (!ownKeys.has('length')) return null
  for (const key of keys) {
    if (key === 'length') continue
    if (typeof key !== 'string') return null
    const index = Number(key)
    if (!Number.isInteger(index) || index < 0 || index >= length || String(index) !== key) return null
  }

  const values: unknown[] = []
  for (let index = 0; index < length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(input, String(index))
    if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) return null
    values.push(descriptor.value)
  }
  return values
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !value.includes('\0')
}

function isGameLaunchToolKind(value: unknown): value is GameLaunchToolKind {
  return value === 'krkr' || value === 'ons' || value === 'custom'
}

/** Validate and detach the optional shared game-tool registry without reading accessors. */
export function validateGameLaunchTools(input: unknown): GameLaunchToolsValidation {
  if (input === undefined || input === null) return { ok: true, value: null }

  try {
    const record = isDataRecord(input, ROOT_KEYS)
    if (!record || record.version !== 1) return invalid()

    const rawProfiles = readDenseArray(record.profiles)
    if (!rawProfiles) return invalid()

    const ids = new Set<string>()
    const profiles: GameLaunchToolProfile[] = []
    for (const rawProfile of rawProfiles) {
      const profile = isDataRecord(rawProfile, PROFILE_KEYS)
      if (!profile) return invalid()

      const { id, label, kind, executablePath } = profile
      if (!isNonBlankString(id) || !isNonBlankString(label) || !isGameLaunchToolKind(kind)) return invalid()
      if (!isNonBlankString(executablePath) || ids.has(id)) return invalid()

      ids.add(id)
      profiles.push({ id, label, kind, executablePath })
    }

    const value: GameLaunchToolsV1 = { version: 1, profiles }
    return { ok: true, value }
  } catch {
    return invalid()
  }
}
