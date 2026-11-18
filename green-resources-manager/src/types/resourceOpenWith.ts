export type ResourceOpenWithKind = 'website' | 'singleImage' | 'manga' | 'video'

export type ResourceOpenWithProgramKind = 'browser' | 'image' | 'video'

export type ResourceOpenWithChoice =
  | { mode: 'internal' }
  | { mode: 'system' }
  | { mode: 'program'; programId: string }

export interface ResourceOpenWithProgram {
  id: string
  label: string
  kind: ResourceOpenWithProgramKind
  executablePath: string
}

export interface ResourceOpenWithProgramOption {
  id: string
  label: string
}

export type ResourceOpenWithChoicePreview =
  | { mode: 'internal' }
  | { mode: 'system' }
  | { mode: 'program'; programId: string; label: string | null }

export interface ResourceOpenWithDefaults {
  website: ResourceOpenWithChoice
  singleImage: ResourceOpenWithChoice
  manga: ResourceOpenWithChoice
  video: ResourceOpenWithChoice
}

export interface ResourceOpenWithSettingsV1 {
  version: 1
  programs: ResourceOpenWithProgram[]
  defaults: ResourceOpenWithDefaults
}

export type ResourceOpenWithServerErrorCode =
  | 'OPEN_WITH_INVALID_REQUEST'
  | 'OPEN_WITH_INVALID_SETTINGS'
  | 'OPEN_WITH_INVALID_CHOICE'
  | 'OPEN_WITH_SETTINGS_READ_FAILED'
  | 'OPEN_WITH_PROGRAM_NOT_FOUND'
  | 'OPEN_WITH_PROGRAM_KIND_MISMATCH'
  | 'OPEN_WITH_PROGRAM_UNAVAILABLE'
  | 'OPEN_WITH_TARGET_INVALID'
  | 'OPEN_WITH_TARGET_UNAVAILABLE'
  | 'OPEN_WITH_DISPATCH_FAILED'
  | 'UNSUPPORTED_PLATFORM'

export type ResourceOpenWithClientErrorCode = 'OPEN_WITH_API_UNAVAILABLE'

export interface ResourceOpenWithServerFailure {
  success: false
  code: ResourceOpenWithServerErrorCode
  error: string
}

export interface ResourceOpenWithClientFailure {
  success: false
  code: ResourceOpenWithClientErrorCode
  error: string
}

export type ResourceOpenWithFailure = ResourceOpenWithServerFailure | ResourceOpenWithClientFailure

/** The unchanged authorization envelope returned by secureHandle before a handler runs. */
export interface ResourceOpenWithTransportDenial {
  ok: false
  code: 'UNAUTHORIZED'
  channel?: string
  message?: string
}

export interface ResourceOpenWithOptionsRequest {
  kind: ResourceOpenWithKind
  resourceChoice?: ResourceOpenWithChoice | null
}

export interface ResourceOpenWithOptionsSuccess {
  success: true
  defaultChoice: ResourceOpenWithChoice
  effectiveChoice: ResourceOpenWithChoice
  programs: ResourceOpenWithProgramOption[]
  legacy: boolean
}

export type ResourceOpenWithOptionsIpcResult =
  | ResourceOpenWithOptionsSuccess
  | ResourceOpenWithServerFailure
  | ResourceOpenWithTransportDenial

export type ResourceOpenWithOptionsClientResult =
  | ResourceOpenWithOptionsIpcResult
  | ResourceOpenWithClientFailure

export interface OpenResourceWithRequest {
  kind: ResourceOpenWithKind
  target: string
  resourceChoice?: ResourceOpenWithChoice | null
  temporaryChoice?: ResourceOpenWithChoice | null
}

export type OpenResourceWithSuccess =
  | { success: true; disposition: 'internal' }
  | { success: true; disposition: 'external'; mode: 'system' | 'program' }

export type OpenResourceWithIpcResult =
  | OpenResourceWithSuccess
  | ResourceOpenWithServerFailure
  | ResourceOpenWithTransportDenial

export type OpenResourceWithClientResult =
  | OpenResourceWithIpcResult
  | ResourceOpenWithClientFailure
