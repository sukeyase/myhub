import type { ResourceReference } from './resourceReference'
import type { StorageBinding } from './storageBinding'

export type ResourceAvailabilityStatus =
  | 'available'
  | 'drive-offline'
  | 'missing'
  | 'binding-required'
  | 'unknown'

export interface ResourceAvailabilityProbeInput {
  readonly known: ResourceAvailabilityStatus | null
  readonly resourcePath: string | null
  readonly storageBinding: StorageBinding | null
  readonly isWebsite: boolean
  readonly identity: ResourceReference
}
