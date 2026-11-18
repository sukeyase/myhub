import { PRODUCTION_RESOURCE_CLASS_MAP } from '../configs/batchImportResourceMap'
import type { ImportCandidate } from '../types/batch-import'
import { normalizeMediaResourceIdentity } from './mediaResourceIdentity'

type BatchImportTranslate = (key: string) => string

function resolveDisplayIdentity(rawType: string | null | undefined): string | null {
  if (typeof rawType !== 'string' || rawType.trim() === '') return null
  const raw = rawType.trim()
  const normalizedClassName = raw.charAt(0).toUpperCase() + raw.slice(1)
  const descriptor = PRODUCTION_RESOURCE_CLASS_MAP[raw]
    ?? PRODUCTION_RESOURCE_CLASS_MAP[normalizedClassName]
  return normalizeMediaResourceIdentity(descriptor?.resourceTypeValue ?? raw)
}

export function batchImportResourceTypeLabel(
  rawType: string | null | undefined,
  translate: BatchImportTranslate,
  fallback = '—',
): string {
  const identity = resolveDisplayIdentity(rawType)
  return identity ? translate(`categories.types.${identity}`) : fallback
}

export function batchImportCandidateTypeLabel(
  candidate: Pick<ImportCandidate, 'suggestedResourceType' | 'extension' | 'kind'>,
  translate: BatchImportTranslate,
): string {
  const localizedType = batchImportResourceTypeLabel(candidate.suggestedResourceType, translate, '')
  if (localizedType) return localizedType

  const extension = candidate.extension.trim().replace(/^\./, '').toUpperCase()
  if (extension) return extension

  return translate(candidate.kind === 'folder'
    ? 'common.batchImport.folderType'
    : 'common.batchImport.fileType')
}
