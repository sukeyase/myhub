import type {
  GameLaunchToolAdapterId,
  GameLaunchToolKind,
  GameLaunchToolProfile,
  GameLaunchToolProfileV1,
  GameLaunchToolProfileV2,
  GameLaunchToolsErrorCode,
  GameLaunchToolsValidation,
  GameLaunchTools,
  GameLaunchToolsV2,
} from '../types/gameLaunchTools'

export const INVALID_GAME_LAUNCH_TOOLS: GameLaunchToolsErrorCode = 'INVALID_GAME_LAUNCH_TOOLS'

const ROOT_KEYS = ['version', 'profiles'] as const
const PROFILE_KEYS_V1 = ['id', 'label', 'kind', 'executablePath'] as const
const PROFILE_KEYS_V2 = ['id', 'label', 'kind', 'executablePath', 'adapterId'] as const

function invalid(): GameLaunchToolsValidation {
  return { ok: false, code: INVALID_GAME_LAUNCH_TOOLS }
}

function adapterMismatch(): GameLaunchToolsValidation {
  return { ok: false, code: 'GAME_LAUNCH_TOOL_ADAPTER_MISMATCH' }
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

function isGameLaunchToolAdapterId(value: unknown): value is GameLaunchToolAdapterId {
  return value === 'krkrz-1.4.0r2' || value === 'onsyuri-0.7.6'
}

/** Return true only when a selected adapter belongs to the profile kind. */
export function isGameLaunchToolAdapterCompatible(
  kind: GameLaunchToolKind,
  adapterId: GameLaunchToolAdapterId | null,
): boolean {
  if (adapterId === null) return true
  if (kind === 'krkr') return adapterId === 'krkrz-1.4.0r2'
  if (kind === 'ons') return adapterId === 'onsyuri-0.7.6'
  return false
}

/** Explicitly migrate a detached V1 profile list after an adapter selection. */
export function createGameLaunchToolsV2Candidate(
  profiles: readonly GameLaunchToolProfile[],
  selectedProfileId: string,
  selectedAdapterId: GameLaunchToolAdapterId,
): GameLaunchToolsV2 | null {
  let selectedFound = false
  const copied: GameLaunchToolProfileV2[] = []
  for (const profile of profiles) {
    const adapterId = profile.id === selectedProfileId ? selectedAdapterId : null
    if (profile.id === selectedProfileId) selectedFound = true
    if (!isGameLaunchToolAdapterCompatible(profile.kind, adapterId)) return null
    copied.push({
      id: profile.id,
      label: profile.label,
      kind: profile.kind,
      executablePath: profile.executablePath,
      adapterId,
    })
  }
  return selectedFound ? { version: 2, profiles: copied } : null
}

/** Validate and detach the optional shared game-tool registry without reading accessors. */
export function validateGameLaunchTools(input: unknown): GameLaunchToolsValidation {
  if (input === undefined || input === null) return { ok: true, value: null }

  try {
    const record = isDataRecord(input, ROOT_KEYS)
    if (!record || (record.version !== 1 && record.version !== 2)) return invalid()

    const rawProfiles = readDenseArray(record.profiles)
    if (!rawProfiles) return invalid()

    const ids = new Set<string>()
    const profilesV1: GameLaunchToolProfileV1[] = []
    const profilesV2: GameLaunchToolProfileV2[] = []
    for (const rawProfile of rawProfiles) {
      const profile = isDataRecord(rawProfile, record.version === 1 ? PROFILE_KEYS_V1 : PROFILE_KEYS_V2)
      if (!profile) return invalid()

      const { id, label, kind, executablePath } = profile
      if (!isNonBlankString(id) || !isNonBlankString(label) || !isGameLaunchToolKind(kind)) return invalid()
      if (!isNonBlankString(executablePath) || ids.has(id)) return invalid()

      ids.add(id)
      if (record.version === 1) {
        profilesV1.push({ id, label, kind, executablePath })
      } else {
        const rawAdapterId = profile.adapterId
        const adapterId = rawAdapterId === null
          ? null
          : isGameLaunchToolAdapterId(rawAdapterId)
            ? rawAdapterId
            : undefined
        if (adapterId === undefined) return invalid()
        if (!isGameLaunchToolAdapterCompatible(kind, adapterId)) return adapterMismatch()
        profilesV2.push({ id, label, kind, executablePath, adapterId })
      }
    }

    const value: GameLaunchTools = record.version === 1
      ? { version: 1, profiles: profilesV1 }
      : { version: 2, profiles: profilesV2 }
    return { ok: true, value }
  } catch {
    return invalid()
  }
}
