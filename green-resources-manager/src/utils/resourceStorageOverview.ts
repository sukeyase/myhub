import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { createResourceReference, normalizeResourceType } from './resourceReference'
import { isRemoteWebsiteResource } from './resourceLocalAvailability'

export const UNKNOWN_RESOURCE_DRIVE = 'unknown'
export const NOT_APPLICABLE_RESOURCE_DRIVE = 'not-applicable'

export type ResourceStorageValueStatus = 'known' | 'unknown' | 'not-applicable'
export type ResourceStorageLocationStatus = 'known' | 'unknown' | 'not-applicable'

export interface ResourceStoragePageRows {
  pageId: string
  resourceTypes: readonly string[]
  rows: readonly unknown[]
}

export interface ResourceStorageResource {
  resourceId: string
  resourceType: string
  sizeBytes: number | null
  sizeStatus: ResourceStorageValueStatus
  driveKey: string
  locationStatus: ResourceStorageLocationStatus
}

export interface ResourceStorageBucket {
  key: string
  count: number
  knownBytes: number
  knownCount: number
  unknownSizeCount: number
  notApplicableCount: number
}

export interface ResourceStorageSummary {
  byType: Record<string, ResourceStorageBucket>
  byDrive: Record<string, ResourceStorageBucket>
}

export interface ResourceStorageFilter {
  driveKey?: string | null
  resourceType?: string | null
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function primitiveField(record: Record<string, unknown>, key: string): unknown {
  try {
    return BaseResources.extractPrimitiveValue(record[key])
  } catch {
    return undefined
  }
}

function normalizedDriveLetter(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const match = /^([a-z]):?$/i.exec(value.trim())
  return match ? match[1].toUpperCase() + ':' : null
}

function availableDriveLetters(drives: readonly unknown[]): Set<string> {
  const letters = new Set<string>()
  for (const drive of drives) {
    const record = recordOf(drive)
    if (!record) continue
    const letter = normalizedDriveLetter(primitiveField(record, 'driveLetter'))
    if (letter) letters.add(letter)
  }
  return letters
}

function resourceTypeForRow(
  row: Record<string, unknown>,
  pageId: string,
  pageTypes: readonly string[],
): string | null {
  const rawType = primitiveField(row, 'resourceType')
  let type: unknown = rawType
  if (rawType === null || rawType === undefined || rawType === '') {
    type = pageTypes.length === 1 ? pageTypes[0] : ''
  }
  const id = primitiveField(row, 'id')
  const reference = createResourceReference(id, type, pageId)
  return reference?.resourceType ?? null
}

function getKnownSize(row: Record<string, unknown>): number | null {
  for (const field of ['folderSize', 'fileSize']) {
    const value = primitiveField(row, field)
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      return value
    }
  }
  return null
}

function hasStorageBinding(row: Record<string, unknown>): boolean {
  const value = primitiveField(row, 'storageBinding')
  return value !== null && value !== undefined && value !== ''
}

function localDriveForRow(
  row: Record<string, unknown>,
  availableDrives: Set<string>,
): string | null {
  if (hasStorageBinding(row)) return null

  for (const field of ['resourcePath', 'filePath', 'folderPath']) {
    const value = primitiveField(row, field)
    if (typeof value !== 'string' || value.trim() === '') continue
    const match = /^([a-z])\:[\\/]/i.exec(value.trim())
    if (!match) return null
    const drive = match[1].toUpperCase() + ':'
    return availableDrives.has(drive) ? drive : null
  }
  return null
}

function emptyBucket(key: string): ResourceStorageBucket {
  return {
    key,
    count: 0,
    knownBytes: 0,
    knownCount: 0,
    unknownSizeCount: 0,
    notApplicableCount: 0,
  }
}

function addResourceToBucket(bucket: ResourceStorageBucket, item: ResourceStorageResource): void {
  bucket.count += 1
  if (item.sizeStatus === 'known' && item.sizeBytes !== null) {
    bucket.knownBytes += item.sizeBytes
    bucket.knownCount += 1
  } else if (item.sizeStatus === 'unknown') {
    bucket.unknownSizeCount += 1
  } else {
    bucket.notApplicableCount += 1
  }
}

function addBucket(
  map: Record<string, ResourceStorageBucket>,
  key: string,
  item: ResourceStorageResource,
): void {
  if (!Object.prototype.hasOwnProperty.call(map, key)) map[key] = emptyBucket(key)
  addResourceToBucket(map[key], item)
}

export function summarizeResourceStorage(
  resources: readonly ResourceStorageResource[],
  filter: ResourceStorageFilter = {},
): ResourceStorageSummary {
  const byType: Record<string, ResourceStorageBucket> = {}
  const byDrive: Record<string, ResourceStorageBucket> = {}

  for (const resource of resources) {
    if (filter.driveKey && filter.driveKey !== 'all' && resource.driveKey !== filter.driveKey) continue
    if (filter.resourceType && filter.resourceType !== 'all' && resource.resourceType !== filter.resourceType) continue
    addBucket(byType, resource.resourceType, resource)
    addBucket(byDrive, resource.driveKey, resource)
  }

  return { byType, byDrive }
}

/** Project read-only page rows into deduplicated size and drive summaries. */
export function projectResourceStorage(
  pages: readonly ResourceStoragePageRows[],
  drives: readonly unknown[],
): { resources: ResourceStorageResource[]; summary: ResourceStorageSummary } {
  const knownDrives = availableDriveLetters(drives)
  const seen = new Set<string>()
  const resources: ResourceStorageResource[] = []

  for (const page of pages) {
    const pageId = typeof page.pageId === 'string' ? page.pageId.trim() : ''
    if (!pageId || !Array.isArray(page.rows)) continue
    const pageTypes = Array.isArray(page.resourceTypes)
      ? Array.from(new Set(page.resourceTypes.map(type => normalizeResourceType(type)).filter(Boolean)))
      : []

    for (const rowValue of page.rows) {
      const row = recordOf(rowValue)
      if (!row) continue
      const resourceType = resourceTypeForRow(row, pageId, pageTypes)
      const resourceIdValue = primitiveField(row, 'id')
      if (!resourceType || typeof resourceIdValue !== 'string' || resourceIdValue.length === 0) continue

      const identity = JSON.stringify([resourceType, resourceIdValue])
      if (seen.has(identity)) continue
      seen.add(identity)

      const isRemoteWebsite = resourceType === 'website' && isRemoteWebsiteResource({
        resourceType,
        resourcePath: primitiveField(row, 'resourcePath'),
      })
      if (isRemoteWebsite) {
        resources.push({
          resourceId: resourceIdValue,
          resourceType,
          sizeBytes: null,
          sizeStatus: 'not-applicable',
          driveKey: NOT_APPLICABLE_RESOURCE_DRIVE,
          locationStatus: 'not-applicable',
        })
        continue
      }

      const sizeBytes = getKnownSize(row)
      const drive = localDriveForRow(row, knownDrives)
      resources.push({
        resourceId: resourceIdValue,
        resourceType,
        sizeBytes,
        sizeStatus: sizeBytes === null ? 'unknown' : 'known',
        driveKey: drive || UNKNOWN_RESOURCE_DRIVE,
        locationStatus: drive ? 'known' : 'unknown',
      })
    }
  }

  return {
    resources,
    summary: summarizeResourceStorage(resources),
  }
}
