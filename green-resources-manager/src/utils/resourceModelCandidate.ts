import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { ResourceField } from '../configs/resources/base/ResourceField'

export interface ResourceModelConstructor<T extends BaseResources> {
  new (): T
  fromJSON(data: any): T
}

export interface ResourceModelFieldPatch {
  readonly target: object
  readonly key: string
  readonly before: string | undefined
  readonly value: unknown
  readonly shape?: unknown
  readonly preserveFolderVideoRuntimeFlags?: boolean
}

function copyOwnDataFields(source: object, target: Record<string, unknown>): void {
  for (const key of Object.keys(source)) {
    const descriptor = Object.getOwnPropertyDescriptor(source, key)
    if (descriptor && 'value' in descriptor) target[key] = descriptor.value
  }
}

function modelFieldSnapshot(resource: BaseResources): Record<string, unknown> {
  const data: Record<string, unknown> = Object.create(null)
  for (const key of Object.getOwnPropertyNames(resource)) {
    const descriptor = Object.getOwnPropertyDescriptor(resource, key)
    if (descriptor && 'value' in descriptor) data[key] = descriptor.value
  }
  return data
}

/** Construct an add candidate; the registered class hydrates fields and supplies defaults/UUID. */
export function buildResourceFormCandidate<T extends BaseResources>(
  resourceClass: ResourceModelConstructor<T>,
  formData: unknown,
): T {
  return resourceClass.fromJSON(formData)
}

/** Clone an existing model through its own hydration rules, then apply known model fields. */
export function buildResourceModelCandidate<T extends BaseResources>(
  current: T,
  updates: unknown,
): T {
  const resourceClass = current.constructor as ResourceModelConstructor<T>
  const currentId = BaseResources.extractPrimitiveValue(current.id)
  const currentType = BaseResources.extractPrimitiveValue(current.resourceType)
  const data = modelFieldSnapshot(current)
  if (updates !== null && typeof updates === 'object' && !Array.isArray(updates)) {
    copyOwnDataFields(updates, data)
  }

  const candidate = resourceClass.fromJSON(data)
  if (candidate === current ||
      BaseResources.extractPrimitiveValue(candidate.id) !== currentId ||
      BaseResources.extractPrimitiveValue(candidate.resourceType) !== currentType) {
    throw new Error('RESOURCE_IDENTITY_CHANGE_NOT_ALLOWED')
  }
  return candidate
}

function serializeFieldValue(value: unknown): string | undefined {
  try { return JSON.stringify(value) } catch { return undefined }
}

function valueForSavedShape(value: unknown, shape: unknown): unknown {
  if (Array.isArray(shape)) {
    if (!Array.isArray(value)) return value
    if (shape.length === 0) return []
    return value.map(entry => valueForSavedShape(entry, shape[0]))
  }
  if (shape === null || typeof shape !== 'object' || Array.isArray(value) || value === null || typeof value !== 'object') {
    return value
  }

  const projected: Record<string, unknown> = {}
  for (const key of Object.keys(shape)) {
    if (Object.prototype.hasOwnProperty.call(value, key)) {
      projected[key] = valueForSavedShape((value as Record<string, unknown>)[key], (shape as Record<string, unknown>)[key])
    }
  }
  return projected
}

function serializeFieldForPatch(value: unknown, shape?: unknown): string | undefined {
  return serializeFieldValue(shape === undefined ? value : valueForSavedShape(value, shape))
}

function preserveVideoFolderRuntimeFlags(currentValue: unknown, nextValue: unknown): unknown {
  if (!Array.isArray(currentValue) || !Array.isArray(nextValue)) return nextValue
  return nextValue.map((nextItem) => {
    if (nextItem === null || typeof nextItem !== 'object' || Array.isArray(nextItem)) return nextItem
    const path = (nextItem as Record<string, unknown>).path
    if (typeof path !== 'string') return nextItem
    const existing = currentValue.find((item) => item !== null && typeof item === 'object' &&
      !Array.isArray(item) && (item as Record<string, unknown>).path === path) as Record<string, unknown> | undefined
    if (!existing || typeof existing.isGeneratingThumbnail !== 'boolean') return nextItem
    return { ...(nextItem as Record<string, unknown>), isGeneratingThumbnail: existing.isGeneratingThumbnail }
  })
}

/** Build a pure field patch, excluding identity and fields unchanged by hydration. */
export function buildResourceModelFieldPatch<T extends BaseResources>(
  current: T,
  candidate: T,
  candidateData: Record<string, unknown> = candidate.getSaveData(),
): ResourceModelFieldPatch[] {
  if (candidate === current ||
      candidate.constructor !== current.constructor ||
      BaseResources.extractPrimitiveValue(candidate.id) !== BaseResources.extractPrimitiveValue(current.id) ||
      BaseResources.extractPrimitiveValue(candidate.resourceType) !== BaseResources.extractPrimitiveValue(current.resourceType)) {
    throw new Error('RESOURCE_CANDIDATE_TARGET_MISMATCH')
  }

  const patch: ResourceModelFieldPatch[] = []
  for (const key of Object.keys(candidate)) {
    if (key === 'id' || key === 'resourceType') continue
    const currentDescriptor = Object.getOwnPropertyDescriptor(current, key)
    const candidateDescriptor = Object.getOwnPropertyDescriptor(candidate, key)
    if (!currentDescriptor || !('value' in currentDescriptor) ||
        !(currentDescriptor.value instanceof ResourceField) ||
        !candidateDescriptor || !('value' in candidateDescriptor) ||
        !(candidateDescriptor.value instanceof ResourceField)) continue
    const before = serializeFieldValue(currentDescriptor.value.value)
    if (before === serializeFieldValue(candidateDescriptor.value.value)) continue
    patch.push({ target: currentDescriptor.value, key: 'value', before, value: candidateDescriptor.value.value })
  }

  let folderVideosChanged = false
  for (const [key, savedValue] of Object.entries(candidateData)) {
    if (key === 'id' || key === 'resourceType') continue
    const currentDescriptor = Object.getOwnPropertyDescriptor(current, key)
    const candidateDescriptor = Object.getOwnPropertyDescriptor(candidate, key)
    if (!currentDescriptor || !('value' in currentDescriptor) || currentDescriptor.value instanceof ResourceField ||
        !candidateDescriptor || !('value' in candidateDescriptor) || candidateDescriptor.value instanceof ResourceField) continue
    const before = serializeFieldForPatch(currentDescriptor.value, savedValue)
    if (before === serializeFieldValue(savedValue)) continue
    patch.push({
      target: current,
      key,
      before,
      value: candidateDescriptor.value,
      shape: savedValue,
      preserveFolderVideoRuntimeFlags: key === 'folderVideos' && Array.isArray(candidateDescriptor.value),
    })
    if (key === 'folderVideos') folderVideosChanged = true
  }

  // VideoFolder omits folderVideos from getSaveData after the last episode is
  // removed. Treat that absent serialized field as an empty persisted list.
  const currentVideos = Object.getOwnPropertyDescriptor(current, 'folderVideos')
  const currentVideoCount = Object.getOwnPropertyDescriptor(current, 'videoCount')
  const hasSavedVideos = Object.prototype.hasOwnProperty.call(candidateData, 'folderVideos')
  if (!hasSavedVideos && currentVideoCount && 'value' in currentVideoCount &&
      currentVideos && 'value' in currentVideos && Array.isArray(currentVideos.value) && currentVideos.value.length > 0) {
    const emptyListShape = [{ name: '', path: '', size: 0, thumbnail: null }]
    const before = serializeFieldForPatch(currentVideos.value, emptyListShape)
    if (before !== serializeFieldValue([])) {
      patch.push({
        target: current,
        key: 'folderVideos',
        before,
        value: undefined,
        shape: emptyListShape,
      })
      folderVideosChanged = true
    }
  }

  // VideoFolder's save data stores folderVideos; videoCount is its derived plain
  // display field. Keep it in sync only when that persisted list actually changes.
  if (folderVideosChanged) {
    const currentCount = Object.getOwnPropertyDescriptor(current, 'videoCount')
    const candidateCount = Object.getOwnPropertyDescriptor(candidate, 'videoCount')
    if (currentCount && 'value' in currentCount) {
      const before = serializeFieldValue(currentCount.value)
      const value = candidateCount && 'value' in candidateCount ? candidateCount.value : undefined
      if (before !== serializeFieldValue(value)) {
        patch.push({ target: current, key: 'videoCount', before, value })
      }
    }
  }
  return patch
}

/** Check that a live field still has the preimage used to build the candidate patch. */
export function isResourceModelFieldPatchCurrent(patch: ResourceModelFieldPatch): boolean {
  return serializeFieldForPatch(Reflect.get(patch.target, patch.key), patch.shape) === patch.before
}

/** Read a detached patch value, preserving live thumbnail-generation flags for unchanged episodes. */
export function resourceModelFieldPatchValue(patch: ResourceModelFieldPatch): unknown {
  if (patch.preserveFolderVideoRuntimeFlags) {
    return preserveVideoFolderRuntimeFlags(Reflect.get(patch.target, patch.key), patch.value)
  }
  return patch.value
}
