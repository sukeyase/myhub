import { computed, shallowRef, ref, watch, type MaybeRefOrGetter, toValue } from 'vue'
import { canOpenCoverStudio, coverObjectPosition, useCoverOverride } from '../../composables/useCoverOverride'
import { onRendererEvent } from '../../services/rendererEventBus'
import type { DossierApi } from '../../types/dossiers'
import { buildFacetLocation } from '../../utils/facetRoute'
import { dossierCoverTarget } from '../dossier/useDossierArtwork'
import { useResolvedCoverSource } from '../../composables/useResolvedCoverSource'
import { useDossierDisguise } from '../dossier/useDossierDisguise'

type Portrait = { id: string; coverPath?: string }
type Lookup = { expires: number; epoch: number; matched: boolean; result: Promise<Portrait | undefined> }
let cache = new WeakMap<DossierApi, Map<string, Lookup>>()
const generation = ref(0)
const dossierCreation = ref(0)
const unsubscribeCreation = onRendererEvent('dossier-created', () => { dossierCreation.value++ })
const unsubscribe = onRendererEvent('grm:user-profile-saved', () => {
  cache = new WeakMap()
  generation.value++
})
const hot = (import.meta as ImportMeta & { hot?: { dispose: (callback: () => void) => void } }).hot
hot?.dispose(() => {
  unsubscribe()
  unsubscribeCreation()
})
const maxLookups = 256
const cacheMs = 15_000

function findDossier(api: DossierApi, dimension: 'character' | 'creator', canonical: string) {
  const entries = cache.get(api) ?? new Map<string, Lookup>()
  cache.set(api, entries)
  const key = JSON.stringify([dimension, canonical])
  const existing = entries.get(key)
  if (existing && existing.expires > Date.now() && (existing.matched || existing.epoch === dossierCreation.value)) {
    return existing.result
  }
  entries.delete(key)
  if (entries.size >= maxLookups) {
    const oldest = entries.keys().next()
    if (!oldest.done) entries.delete(oldest.value)
  }
  const lookup: Lookup = {
    expires: Number.POSITIVE_INFINITY,
    epoch: dossierCreation.value,
    matched: false,
    result: Promise.resolve().then(() => canOpenCoverStudio() ? api.findByFacet(dimension, canonical) : undefined).then(response => {
      lookup.expires = Date.now() + cacheMs
      const dossier = response?.success ? response.item : undefined
      lookup.matched = Boolean(dossier)
      return dossier ? { id: dossier.id, coverPath: dossier.avatarResource?.coverPath } : undefined
    }).catch(() => {
      if (entries.get(key) === lookup) entries.delete(key)
      return undefined
    }),
  }
  entries.set(key, lookup)
  return lookup.result
}

export function useEditorialDossierAvatar(credit: MaybeRefOrGetter<{ field: string; name: string }>) {
  const disguised = useDossierDisguise()
  const portrait = shallowRef<Portrait>()
  const retryMissing = ref(0)
  watch(dossierCreation, () => { if (!portrait.value) retryMissing.value++ })
  watch([() => toValue(credit).field, () => toValue(credit).name, disguised, generation, retryMissing], async ([field, name, hidden, epoch], _, cleanup) => {
    portrait.value = undefined
    const api = window.electronAPI?.dossiers
    if (hidden) {
      if (api) cache.delete(api)
      return
    }
    if (!api?.findByFacet || !canOpenCoverStudio()) return
    const dimension = field === 'actors' ? 'character' : ['creator', 'author', 'developer'].includes(field) ? 'creator' : undefined
    if (!dimension) return
    const location = buildFacetLocation(dimension, name)
    if (!location) return
    let current = true
    cleanup(() => { current = false })
    const found = await findDossier(api, dimension, location.query.canonical)
    if (current && generation.value === epoch && canOpenCoverStudio()) portrait.value = found
  }, { immediate: true })
  const override = useCoverOverride(() => portrait.value && !disguised.value
    ? dossierCoverTarget('dossier_avatar', portrait.value.id)
    : null)
  const { url: defaultUrl } = useResolvedCoverSource(() => override.value && !override.value.coverUrl
    ? portrait.value?.coverPath
    : undefined, { ownerKey: () => portrait.value?.id })
  return {
    url: computed(() => override.value?.coverUrl || defaultUrl.value),
    position: computed(() => override.value ? coverObjectPosition(override.value) : undefined),
    disguised,
  }
}
