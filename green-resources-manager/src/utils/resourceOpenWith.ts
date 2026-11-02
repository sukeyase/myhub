import type {
  OpenResourceWithClientResult,
  OpenResourceWithRequest,
  OpenResourceWithIpcResult,
  ResourceOpenWithChoice,
  ResourceOpenWithChoicePreview,
  ResourceOpenWithDefaults,
  ResourceOpenWithKind,
  ResourceOpenWithOptionsClientResult,
  ResourceOpenWithOptionsIpcResult,
  ResourceOpenWithOptionsRequest,
  ResourceOpenWithProgram,
  ResourceOpenWithSettingsV1,
  ResourceOpenWithServerErrorCode,
  ResourceOpenWithTransportDenial,
} from '../types/resourceOpenWith'

const RESOURCE_OPEN_WITH_SERVER_CODES = new Set<ResourceOpenWithServerErrorCode>([
  'OPEN_WITH_INVALID_REQUEST',
  'OPEN_WITH_INVALID_SETTINGS',
  'OPEN_WITH_INVALID_CHOICE',
  'OPEN_WITH_SETTINGS_READ_FAILED',
  'OPEN_WITH_PROGRAM_NOT_FOUND',
  'OPEN_WITH_PROGRAM_KIND_MISMATCH',
  'OPEN_WITH_PROGRAM_UNAVAILABLE',
  'OPEN_WITH_TARGET_INVALID',
  'OPEN_WITH_TARGET_UNAVAILABLE',
  'OPEN_WITH_DISPATCH_FAILED',
  'UNSUPPORTED_PLATFORM',
])

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/

export const RESOURCE_OPEN_WITH_PROGRAM_KIND_BY_KIND: Readonly<Record<ResourceOpenWithKind, 'browser' | 'image' | 'video'>> = {
  website: 'browser',
  singleImage: 'image',
  manga: 'image',
  video: 'video',
}

export function createLegacyResourceOpenWithSettings(videoPlayMode?: unknown): ResourceOpenWithSettingsV1 {
  const defaults: ResourceOpenWithDefaults = {
    website: { mode: 'system' },
    singleImage: { mode: 'internal' },
    manga: { mode: 'internal' },
    video: videoPlayMode === 'external' ? { mode: 'system' } : { mode: 'internal' },
  }

  return { version: 1, programs: [], defaults }
}

export function isResourceOpenWithChoice(
  value: unknown,
  kind?: ResourceOpenWithKind,
): value is ResourceOpenWithChoice {
  if (!isPlainRecord(value)) return false

  if (value.mode === 'internal') {
    return hasExactKeys(value, ['mode']) && kind !== 'website'
  }
  if (value.mode === 'system') {
    return hasExactKeys(value, ['mode'])
  }
  if (value.mode !== 'program' || !hasExactKeys(value, ['mode', 'programId'])) {
    return false
  }

  return isBoundedString(value.programId, 128)
}

export function isResourceOpenWithSettingsV1(value: unknown): value is ResourceOpenWithSettingsV1 {
  if (!isPlainRecord(value) || !hasExactKeys(value, ['version', 'programs', 'defaults']) ||
      value.version !== 1 || !Array.isArray(value.programs) || value.programs.length > 32 ||
      !isPlainRecord(value.defaults) || !hasExactKeys(value.defaults, ['website', 'singleImage', 'manga', 'video'])) {
    return false
  }

  const ids = new Set<string>()
  for (const program of value.programs) {
    if (!isPlainRecord(program) || !hasExactKeys(program, ['id', 'label', 'kind', 'executablePath']) ||
        !isBoundedString(program.id, 128) || ids.has(program.id) ||
        !isBoundedString(program.label, 80) ||
        (program.kind !== 'browser' && program.kind !== 'image' && program.kind !== 'video') ||
        !isWindowsExecutablePath(program.executablePath)) return false
    ids.add(program.id)
  }

  return isResourceOpenWithChoice(value.defaults.website as ResourceOpenWithChoice, 'website') &&
    isResourceOpenWithChoice(value.defaults.singleImage as ResourceOpenWithChoice, 'singleImage') &&
    isResourceOpenWithChoice(value.defaults.manga as ResourceOpenWithChoice, 'manga') &&
    isResourceOpenWithChoice(value.defaults.video as ResourceOpenWithChoice, 'video')
}

export function resolveResourceOpenWithChoice(
  kind: ResourceOpenWithKind,
  defaults: ResourceOpenWithDefaults,
  resourceChoice?: ResourceOpenWithChoice | null,
  temporaryChoice?: ResourceOpenWithChoice | null,
): ResourceOpenWithChoice {
  if (temporaryChoice != null) return temporaryChoice
  if (resourceChoice != null) return resourceChoice
  return defaults[kind]
}

export function previewResourceOpenWithChoice(
  choice: ResourceOpenWithChoice,
  programs: readonly Pick<ResourceOpenWithProgram, 'id' | 'label'>[],
): ResourceOpenWithChoicePreview {
  if (choice.mode !== 'program') return { mode: choice.mode }
  const selected = programs.find(program => program.id === choice.programId)
  return { mode: 'program', programId: choice.programId, label: selected?.label ?? null }
}

export function isResourceOpenWithTransportDenial(value: unknown): value is ResourceOpenWithTransportDenial {
  return isPlainRecord(value) && value.ok === false && value.code === 'UNAUTHORIZED'
}

export async function getResourceOpenWithOptions(
  request: ResourceOpenWithOptionsRequest,
): Promise<ResourceOpenWithOptionsClientResult> {
  const api = typeof window === 'undefined' ? undefined : window.electronAPI
  if (typeof api?.getResourceOpenWithOptions !== 'function') return apiUnavailable()

  try {
    const result: unknown = await api.getResourceOpenWithOptions(request)
    if (isResourceOpenWithTransportDenial(result)) return result
    if (isOptionsIpcResult(result, request.kind)) return result
    return apiUnavailable()
  } catch {
    return apiUnavailable()
  }
}

export async function openResourceWith(
  request: OpenResourceWithRequest,
): Promise<OpenResourceWithClientResult> {
  const api = typeof window === 'undefined' ? undefined : window.electronAPI
  if (typeof api?.openResourceWith !== 'function') return apiUnavailable()

  try {
    const result: unknown = await api.openResourceWith(request)
    if (isResourceOpenWithTransportDenial(result)) return result
    if (isOpenIpcResult(result, request.kind)) return result
    return apiUnavailable()
  } catch {
    return apiUnavailable()
  }
}

function isOptionsIpcResult(
  value: unknown,
  kind: ResourceOpenWithKind,
): value is ResourceOpenWithOptionsIpcResult {
  if (!isPlainRecord(value)) return false
  if (value.success === true) {
    return hasExactKeys(value, ['success', 'defaultChoice', 'effectiveChoice', 'programs', 'legacy']) &&
      typeof value.legacy === 'boolean' &&
      isResourceOpenWithChoice(value.defaultChoice as ResourceOpenWithChoice, kind) &&
      isResourceOpenWithChoice(value.effectiveChoice as ResourceOpenWithChoice, kind) &&
      Array.isArray(value.programs) && value.programs.every(program =>
        isPlainRecord(program) && hasExactKeys(program, ['id', 'label']) &&
        isBoundedString(program.id, 128) && isBoundedString(program.label, 80)
      )
  }
  return value.success === false && typeof value.code === 'string' &&
    hasExactKeys(value, ['success', 'code', 'error']) &&
    RESOURCE_OPEN_WITH_SERVER_CODES.has(value.code as ResourceOpenWithServerErrorCode) && typeof value.error === 'string'
}

function isOpenIpcResult(value: unknown, kind: ResourceOpenWithKind): value is OpenResourceWithIpcResult {
  if (!isPlainRecord(value)) return false
  if (value.success === true) {
    if (value.disposition === 'internal') {
      return kind !== 'website' && hasExactKeys(value, ['success', 'disposition'])
    }
    return value.disposition === 'external' &&
      (value.mode === 'system' || value.mode === 'program') &&
      hasExactKeys(value, ['success', 'disposition', 'mode'])
  }
  return value.success === false && typeof value.code === 'string' &&
    hasExactKeys(value, ['success', 'code', 'error']) &&
    RESOURCE_OPEN_WITH_SERVER_CODES.has(value.code as ResourceOpenWithServerErrorCode) && typeof value.error === 'string'
}

function apiUnavailable() {
  return {
    success: false as const,
    code: 'OPEN_WITH_API_UNAVAILABLE' as const,
    error: '当前应用未提供打开方式接口',
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  try {
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
  } catch {
    return false
  }
}

function hasExactKeys(value: Record<string, unknown>, expectedKeys: string[]): boolean {
  let keys: (string | symbol)[]
  try {
    keys = Reflect.ownKeys(value)
  } catch {
    return false
  }
  if (keys.length !== expectedKeys.length) return false
  const expected = new Set(expectedKeys)
  return keys.every(key => typeof key === 'string' && expected.has(key))
}

function isWindowsExecutablePath(value: unknown): value is string {
  return isBoundedString(value, 4096) && !value.includes('"') && /^[A-Za-z]:[\\/].+\.exe$/i.test(value)
}

function isBoundedString(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength &&
    value.trim().length > 0 && !CONTROL_CHARACTERS.test(value)
}
