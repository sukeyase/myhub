import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { coverObjectPosition, useCoverOverride } from '../../composables/useCoverOverride'
import { useResolvedCoverSource } from '../../composables/useResolvedCoverSource'
import type { CoverStudioTarget } from '../../types/coverStudio'
import { useDossierDisguise } from './useDossierDisguise'

export type DossierCoverKind = 'dossier_avatar' | 'dossier_banner'

export function dossierCoverTarget(targetKind: DossierCoverKind, targetId: string): CoverStudioTarget {
  return { targetKind, targetType: '', targetId }
}

export function useDossierArtwork(
  kind: DossierCoverKind,
  id: MaybeRefOrGetter<string | undefined>,
  path: MaybeRefOrGetter<string | undefined>,
  fallbackPosition: MaybeRefOrGetter<string | undefined>,
) {
  const disguised = useDossierDisguise()
  const override = useCoverOverride(() => {
    const targetId = toValue(id)
    return targetId && !disguised.value ? dossierCoverTarget(kind, targetId) : null
  })
  const { url: defaultUrl } = useResolvedCoverSource(
    () => disguised.value ? undefined : toValue(path),
    { ownerKey: () => toValue(id) },
  )
  return {
    defaultUrl,
    url: computed(() => disguised.value ? '' : override.value?.coverUrl || defaultUrl.value),
    position: computed(() => override.value ? coverObjectPosition(override.value) : toValue(fallbackPosition) || coverObjectPosition(null)),
  }
}
