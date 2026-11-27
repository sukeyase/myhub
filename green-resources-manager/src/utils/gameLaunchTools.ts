import type {
  GameLaunchToolAdapterId,
  GameLaunchToolKind,
  GameLaunchToolProfile,
  GameLaunchToolProfileV1,
  GameLaunchToolProfileV2,
  GameLaunchToolProfileCustomV3,
  GameLaunchToolProfileValidation,
  GameLaunchToolsErrorCode,
  GameLaunchToolsValidation,
  GameLaunchTools,
  GameLaunchToolsV2,
  GameLaunchToolsV3,
  CustomGameLaunchV1,
  CustomLaunchTemplateValidation,
} from '../types/gameLaunchTools'
import { validateCustomLaunchTemplate as validateSharedCustomLaunchTemplate } from '../../shared/custom-game-launch-plan.mjs'

export const INVALID_GAME_LAUNCH_TOOLS: GameLaunchToolsErrorCode = 'INVALID_GAME_LAUNCH_TOOLS'

const ROOT_KEYS = ['version', 'profiles'] as const
const PROFILE_KEYS_V1 = ['id', 'label', 'kind', 'executablePath'] as const
const PROFILE_KEYS_V2 = ['id', 'label', 'kind', 'executablePath', 'adapterId'] as const
const PROFILE_KEYS_CUSTOM_V3 = ['id', 'label', 'kind', 'executablePath', 'customLaunch'] as const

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

export function isGameLaunchToolAdapterId(value: unknown): value is GameLaunchToolAdapterId {
  return value === 'krkrz-1.4.0r2' || value === 'onsyuri-0.7.6'
}

export function isCustomGameLaunchToolProfile(
  profile: GameLaunchToolProfile,
): profile is GameLaunchToolProfileCustomV3 {
  if (profile.kind !== 'custom' || !('customLaunch' in profile)) return false
  return validateSharedCustomLaunchTemplate(profile.customLaunch).ok === true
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

/** Validate and deeply detach one V1/V2/V3 profile for editor draft ownership. */
export function cloneGameLaunchToolProfile(input: unknown): GameLaunchToolProfileValidation {
  const validation = validateGameLaunchTools({ version: 3, profiles: [input] })
  if (validation.ok === false) return validation
  const profile = validation.value?.profiles[0]
  return profile
    ? { ok: true, value: profile }
    : { ok: false, code: 'INVALID_GAME_LAUNCH_TOOLS' }
}

/** Return a validated, deeply detached registry while preserving its original version. */
export function cloneGameLaunchTools(input: unknown): GameLaunchToolsValidation {
  return validateGameLaunchTools(input)
}

/** Explicitly save a custom profile as V3 while preserving every unedited legacy profile shape. */
export function createGameLaunchToolsV3Candidate(
  profiles: readonly GameLaunchToolProfile[],
  selectedProfileId: string,
  customLaunch: CustomGameLaunchV1,
): GameLaunchToolsV3 | null {
  let selectedFound = false
  const copied: GameLaunchToolProfile[] = []
  for (const profile of profiles) {
    const cloneResult = cloneGameLaunchToolProfile(profile)
    if (cloneResult.ok === false) return null
    const clonedProfile = cloneResult.value
    if (clonedProfile.id !== selectedProfileId) {
      copied.push(clonedProfile)
      continue
    }
    if (clonedProfile.kind !== 'custom') return null
    selectedFound = true
    copied.push({
      id: clonedProfile.id,
      label: clonedProfile.label,
      kind: 'custom',
      executablePath: clonedProfile.executablePath,
      customLaunch,
    })
  }
  if (!selectedFound) return null
  const validation = validateGameLaunchTools({ version: 3, profiles: copied })
  return validation.ok && validation.value?.version === 3 ? validation.value : null
}

/** Validate and detach the optional shared game-tool registry without reading accessors. */
export function validateGameLaunchTools(input: unknown): GameLaunchToolsValidation {
  if (input === undefined || input === null) return { ok: true, value: null }

  try {
    const record = isDataRecord(input, ROOT_KEYS)
    if (!record || (record.version !== 1 && record.version !== 2 && record.version !== 3)) return invalid()

    const rawProfiles = readDenseArray(record.profiles)
    if (!rawProfiles) return invalid()

    const ids = new Set<string>()
    const profilesV1: GameLaunchToolProfileV1[] = []
    const profilesV2: GameLaunchToolProfileV2[] = []
    const profilesV3: GameLaunchToolProfile[] = []
    for (const rawProfile of rawProfiles) {
      const profile = record.version === 1
        ? isDataRecord(rawProfile, PROFILE_KEYS_V1)
        : record.version === 2
          ? isDataRecord(rawProfile, PROFILE_KEYS_V2)
          : isDataRecord(rawProfile, PROFILE_KEYS_V1) ||
            isDataRecord(rawProfile, PROFILE_KEYS_V2) ||
            isDataRecord(rawProfile, PROFILE_KEYS_CUSTOM_V3)
      if (!profile) return invalid()

      const { id, label, kind, executablePath } = profile
      if (!isNonBlankString(id) || !isNonBlankString(label) || !isGameLaunchToolKind(kind)) return invalid()
      if (!isNonBlankString(executablePath) || ids.has(id)) return invalid()

      ids.add(id)
      const hasAdapterId = Object.prototype.hasOwnProperty.call(profile, 'adapterId')
      const hasCustomLaunch = Object.prototype.hasOwnProperty.call(profile, 'customLaunch')
      const isV1Profile = !hasAdapterId && !hasCustomLaunch
      const isV2Profile = hasAdapterId
      if (record.version === 1 || (record.version === 3 && isV1Profile)) {
        profilesV1.push({ id, label, kind, executablePath })
        if (record.version === 3) profilesV3.push({ id, label, kind, executablePath })
      } else if (record.version === 2 || (record.version === 3 && isV2Profile)) {
        const rawAdapterId = profile.adapterId
        const adapterId = rawAdapterId === null
          ? null
          : isGameLaunchToolAdapterId(rawAdapterId)
            ? rawAdapterId
            : undefined
        if (adapterId === undefined) return invalid()
        if (!isGameLaunchToolAdapterCompatible(kind, adapterId)) return adapterMismatch()
        profilesV2.push({ id, label, kind, executablePath, adapterId })
        if (record.version === 3) profilesV3.push({ id, label, kind, executablePath, adapterId })
      } else {
        if (kind !== 'custom') return invalid()
        const customLaunchValidation: CustomLaunchTemplateValidation = validateSharedCustomLaunchTemplate(profile.customLaunch)
        if (customLaunchValidation.ok === false) {
          return customLaunchValidation.code === 'CUSTOM_MODE_UNSUPPORTED'
            ? { ok: false, code: 'CUSTOM_MODE_UNSUPPORTED' }
            : invalid()
        }
        const v3Profile: GameLaunchToolProfileCustomV3 = {
          id,
          label,
          kind: 'custom',
          executablePath,
          customLaunch: customLaunchValidation.value,
        }
        profilesV3.push(v3Profile)
      }
    }

    const value: GameLaunchTools = record.version === 1
      ? { version: 1, profiles: profilesV1 }
      : record.version === 2
        ? { version: 2, profiles: profilesV2 }
        : { version: 3, profiles: profilesV3 }
    return { ok: true, value }
  } catch {
    return invalid()
  }
}
