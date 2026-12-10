import { BaseResources } from '@resources/base/ResourcesDataBase.ts'
import type { MediaCoverUpdated } from '../types/mediaBookmark'
import { normalizeMediaResourceIdentity } from './mediaResourceIdentity'

export function applyMediaCoverUpdate(candidate: unknown, update: MediaCoverUpdated): boolean {
  if (!candidate || typeof candidate !== 'object') return false
  const record = candidate as Record<string, unknown>
  const type = BaseResources.extractPrimitiveValue(record.resourceType)
  const id = BaseResources.extractPrimitiveValue(record.id)
  if (typeof type !== 'string' || normalizeMediaResourceIdentity(type) !== update.resourceType ||
      String(id ?? '').trim() !== update.resourceId) return false
  const cover = record.coverPath
  if (cover && typeof cover === 'object' && 'value' in cover) cover.value = update.coverPath
  else record.coverPath = update.coverPath
  return true
}
