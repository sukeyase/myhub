import { computed, ref, type Ref } from 'vue'
import i18n from '../locales'
import { resolveResourceAvailability } from '../services/ResourceAvailabilityService'
import type { ResolveResult, StorageBinding } from '../types/storageBinding'
import type {
  ResourceAvailabilityProbeInput,
  ResourceAvailabilityStatus,
} from '../types/resourceAvailability'
import type { ResourceReference } from '../types/resourceReference'

type AvailabilityMapping = {
  readonly status: ResourceAvailabilityStatus
  readonly driveHint: string | null
}

const sameIdentity = (left: ResourceReference, right: ResourceReference): boolean =>
  left.resourceType === right.resourceType &&
  left.resourceId === right.resourceId &&
  left.pageId === right.pageId

const snapshotIdentity = (identity: ResourceReference): ResourceReference => ({
  resourceType: identity.resourceType,
  resourceId: identity.resourceId,
  pageId: identity.pageId,
})

const snapshotBinding = (binding: StorageBinding | null): StorageBinding | null => {
  if (binding === null) return null
  return {
    version: binding.version,
    stableId: binding.stableId,
    identitySource: binding.identitySource,
    identityReliable: binding.identityReliable,
    relativePath: binding.relativePath,
    entryKind: binding.entryKind,
    originalDriveLetter: binding.originalDriveLetter,
    volumeLabelHint: binding.volumeLabelHint,
    createdAt: binding.createdAt,
    updatedAt: binding.updatedAt,
  }
}

const snapshotInput = (input: ResourceAvailabilityProbeInput): ResourceAvailabilityProbeInput => ({
  known: input.known,
  resourcePath: input.resourcePath,
  storageBinding: snapshotBinding(input.storageBinding),
  isWebsite: input.isWebsite,
  identity: snapshotIdentity(input.identity),
})

const hasProbeInput = (input: ResourceAvailabilityProbeInput): boolean => {
  if (input.known !== null) return false
  if (input.storageBinding !== null) return true
  if (typeof input.resourcePath === 'string' && input.resourcePath.trim() !== '') return true
  return input.isWebsite === true
}

const mapStorageStatus = (status: string): ResourceAvailabilityStatus => {
  switch (status) {
    case 'AVAILABLE':
    case 'WEBSITE_SKIP':
      return 'available'
    case 'DRIVE_NOT_CONNECTED':
      return 'drive-offline'
    case 'RESOURCE_NOT_FOUND':
      return 'missing'
    case 'BINDING_REQUIRED':
    case 'BINDING_UNRELIABLE':
    case 'INVALID_BINDING':
      return 'binding-required'
    default:
      return 'unknown'
  }
}

const isStorageBinding = (value: unknown): value is StorageBinding => {
  if (typeof value !== 'object' || value === null) return false
  const field = (key: string): unknown => Reflect.get(value, key)
  return field('version') === 1 &&
    typeof field('stableId') === 'string' &&
    (field('identitySource') === 'volume-guid' || field('identitySource') === 'volume-serial') &&
    typeof field('identityReliable') === 'boolean' &&
    typeof field('relativePath') === 'string' &&
    (field('entryKind') === 'file' || field('entryKind') === 'directory') &&
    (typeof field('originalDriveLetter') === 'string' || field('originalDriveLetter') === null) &&
    (typeof field('volumeLabelHint') === 'string' || field('volumeLabelHint') === null) &&
    typeof field('createdAt') === 'string' &&
    typeof field('updatedAt') === 'string'
}

const driveHintOf = (binding: StorageBinding): string | null => {
  if (typeof binding.volumeLabelHint === 'string' && binding.volumeLabelHint.trim() !== '') {
    return binding.volumeLabelHint.trim()
  }
  if (typeof binding.originalDriveLetter === 'string' && binding.originalDriveLetter.trim() !== '') {
    return binding.originalDriveLetter.trim()
  }
  return null
}

const mapResolveResult = (result: ResolveResult): AvailabilityMapping => {
  if (result.success === true) {
    const rawStatus = typeof result.status === 'string' ? result.status : ''
    const status = mapStorageStatus(rawStatus)
    const binding = 'binding' in result && isStorageBinding(result.binding) ? result.binding : null
    return {
      status,
      driveHint: binding !== null && (status === 'drive-offline' || status === 'binding-required')
        ? driveHintOf(binding)
        : null,
    }
  }

  const code = result.error && typeof result.error.code === 'string' ? result.error.code : ''
  return { status: mapStorageStatus(code), driveHint: null }
}

const messageFor = (
  status: ResourceAvailabilityStatus,
  probing: boolean,
  driveHint: string | null,
): string => {
  if (probing) return String(i18n.global.t('home.availabilityProbing'))
  const keys: Record<ResourceAvailabilityStatus, string> = {
    available: 'home.availabilityAvailable',
    'drive-offline': 'home.availabilityDriveOffline',
    missing: 'home.availabilityMissing',
    'binding-required': 'home.availabilityBindingRequired',
    unknown: 'home.availabilityUnknown',
  }
  const label = String(i18n.global.t(keys[status]))
  if ((status === 'drive-offline' || status === 'binding-required') && driveHint !== null) {
    return label + ' · ' + String(i18n.global.t('home.availabilityDriveHint', { drive: driveHint }))
  }
  return label
}

interface ResourceAvailabilityProbeController {
  readonly status: Readonly<Ref<ResourceAvailabilityStatus>>
  readonly probing: Readonly<Ref<boolean>>
  readonly driveHint: Readonly<Ref<string | null>>
  readonly canRedetect: Readonly<Ref<boolean>>
  readonly displayMessage: Readonly<Ref<string | null>>
  update(input: ResourceAvailabilityProbeInput): void
  redetect(): void
  dispose(): void
}

export function useResourceAvailabilityProbe(): ResourceAvailabilityProbeController {
  const status = ref<ResourceAvailabilityStatus>('unknown')
  const probing = ref(false)
  const driveHint = ref<string | null>(null)

  let generation = 0
  let probeRequestId = 0
  let probeAlive = true
  let disposed = false
  let currentInput: ResourceAvailabilityProbeInput | null = null
  let currentIdentity: ResourceReference | null = null
  const inputRevision = ref(0)

  const canRedetect = computed<boolean>(() => {
    inputRevision.value
    const currentProbing = probing.value
    const currentStatus = status.value
    if (disposed || currentInput === null || currentInput.known !== null) return false
    if (currentProbing || currentStatus === 'available') return false
    return hasProbeInput(currentInput)
  })

  const displayMessage = computed<string | null>(() => {
    inputRevision.value
    const currentStatus = status.value
    const currentProbing = probing.value
    const currentDriveHint = driveHint.value
    if (currentInput === null) return null
    return messageFor(currentStatus, currentProbing, currentDriveHint)
  })

  const canWrite = (
    expectedGeneration: number,
    expectedRequestId: number,
    input: ResourceAvailabilityProbeInput,
  ): boolean =>
    probeAlive &&
    !disposed &&
    generation === expectedGeneration &&
    probeRequestId === expectedRequestId &&
    currentIdentity !== null &&
    sameIdentity(currentIdentity, input.identity)

  const runProbe = async (input: ResourceAvailabilityProbeInput): Promise<void> => {
    if (disposed || !probeAlive) return

    const expectedGeneration = generation
    const expectedRequestId = ++probeRequestId

    if (input.known !== null) {
      status.value = input.known
      probing.value = false
      driveHint.value = null
      return
    }

    if (!hasProbeInput(input)) {
      status.value = 'unknown'
      probing.value = false
      driveHint.value = null
      return
    }

    probing.value = true
    try {
      const result = await resolveResourceAvailability(
        input.storageBinding,
        input.resourcePath ?? undefined,
        input.isWebsite,
      )
      if (!canWrite(expectedGeneration, expectedRequestId, input)) return
      const mapped = mapResolveResult(result)
      status.value = mapped.status
      driveHint.value = mapped.driveHint
      probing.value = false
    } catch {
      if (!canWrite(expectedGeneration, expectedRequestId, input)) return
      status.value = 'unknown'
      driveHint.value = null
      probing.value = false
    }
  }

  const update = (input: ResourceAvailabilityProbeInput): void => {
    if (disposed || !probeAlive) return

    const nextInput = snapshotInput(input)
    const identityChanged = currentIdentity === null || !sameIdentity(currentIdentity, nextInput.identity)
    if (identityChanged) {
      generation += 1
      status.value = 'unknown'
      probing.value = false
      driveHint.value = null
    }
    currentIdentity = snapshotIdentity(nextInput.identity)
    currentInput = nextInput
    inputRevision.value += 1
    void runProbe(nextInput)
  }

  const redetect = (): void => {
    if (disposed || !probeAlive || currentInput === null || currentInput.known !== null) return
    void runProbe(currentInput)
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    probeAlive = false
    generation += 1
    probeRequestId += 1
    probing.value = false
  }

  return { status, probing, driveHint, canRedetect, displayMessage, update, redetect, dispose }
}
