import { shallowRef } from 'vue'
import type { CoverStudioMember, CoverStudioTarget } from '../types/coverStudio'
import { isDisguiseModeEnabled } from '../utils/disguiseMode'

export interface UnifiedCoverStudioRequest {
  target: CoverStudioTarget
  defaultSrc?: string
  initialMember?: CoverStudioMember
  label?: string
}

export const unifiedCoverStudioRequest = shallowRef<UnifiedCoverStudioRequest | null>(null)

export function openUnifiedCoverStudio(target: CoverStudioTarget, options: Omit<UnifiedCoverStudioRequest, 'target'> = {}) {
  if (!isDisguiseModeEnabled()) unifiedCoverStudioRequest.value = { target: { ...target }, ...options }
}
