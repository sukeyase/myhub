import { computed, ref, toValue, type MaybeRefOrGetter } from 'vue'
import type { CoverStudioTarget } from '../types/coverStudio'
import { isDisguiseModeEnabled } from '../utils/disguiseMode'
import { canonicalizeTag } from '../utils/tagCanonical'
import { coverObjectPosition, useCoverOverride } from './useCoverOverride'

type CreatorArtworkKind = 'creator_avatar' | 'creator_cover' | 'creator_representative'

export function creatorArtworkTarget(kind: CreatorArtworkKind, name: string | undefined): CoverStudioTarget | null {
  const canonical = canonicalizeTag(name)?.tagCanonical
  return canonical ? { targetKind: kind, targetType: '', targetId: canonical } : null
}

const artworkUrl = /^custom-cover:\/\/[a-f0-9]{48}\/[a-f0-9]{64}\.jpg\?v=\d{1,16}$/

const representativeUrl = /^custom-cover:\/\/[a-f0-9]{48}\/creator\/[A-Za-z0-9_-]{1,535}$/

export function useCreatorAppearance(name: MaybeRefOrGetter<string | undefined>) {
  const avatar = useCoverOverride(() => creatorArtworkTarget('creator_avatar', toValue(name)))
  const representative = useCoverOverride(() => creatorArtworkTarget('creator_cover', toValue(name)))
  const automatic = useCoverOverride(() => creatorArtworkTarget('creator_representative', toValue(name)))
  const failed = ref(new Set<string>())
  const selected = computed(() => [avatar.value, representative.value, automatic.value].find(
    item => item?.coverUrl && (item.targetKind === 'creator_representative' ? representativeUrl : artworkUrl).test(item.coverUrl) && !failed.value.has(item.coverUrl),
  ))
  return {
    url: computed(() => isDisguiseModeEnabled() ? '' : selected.value?.coverUrl || ''),
    position: computed(() => coverObjectPosition(selected.value)),
    markFailed: (event: Event) => {
      const source = (event.currentTarget as HTMLImageElement | null)?.getAttribute('src')
      if (source) failed.value.add(source)
    },
  }
}
