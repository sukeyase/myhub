import { onScopeDispose, ref, toValue, watch, type MaybeRefOrGetter } from 'vue'
import coverManager from '../utils/CoverManager.ts'
import { localCoverUrl } from '../utils/localCoverUrl'

export interface ResolvedCoverSourceOptions {
  /** Re-resolve when the owning resource changes, even if its cover path is identical. */
  ownerKey?: MaybeRefOrGetter<unknown>
  /** Optional source policy for callers with non-profile renderer assets. */
  resolve?: (source: string) => Promise<string>
}

/** Return null only for a portable relative path that needs the active SaveData profile. */
function immediateCoverUrl(source: string): string | null {
  if (!source.trim() || source.includes('\0')) return ''
  if (/^(?:https?:\/\/|file:|data:)/i.test(source)) return source
  // CoverManager explicitly supports the application's archive protocol.
  if (/^archive:\/\//i.test(source)) return source
  if (/^(?:[a-z]:[\\/]|\\\\|\/)/i.test(source)) return localCoverUrl(source)
  if (/^[a-z][\w+.-]*:/i.test(source)) return ''
  return null
}

/** Resolve a cover for direct browser image consumers and discard stale results. */
export function useResolvedCoverSource(
  source: MaybeRefOrGetter<string | null | undefined>,
  options: ResolvedCoverSourceOptions = {},
) {
  const url = ref('')
  const loading = ref(false)
  const revision = ref(0)
  let generation = 0
  let disposed = false

  const watchSources: Array<() => unknown> = [() => toValue(source)]
  if (options.ownerKey !== undefined) watchSources.push(() => toValue(options.ownerKey))

  const stop = watch(
    watchSources,
    ([rawSource]) => {
      const requestGeneration = ++generation
      revision.value += 1
      url.value = ''
      const coverPath = typeof rawSource === 'string' ? rawSource : ''
      if (!coverPath.trim()) {
        loading.value = false
        return
      }

      const immediateUrl = immediateCoverUrl(coverPath)
      if (immediateUrl !== null) {
        url.value = immediateUrl
        loading.value = false
        return
      }

      loading.value = true
      const resolve = options.resolve ?? coverManager.getCoverUrl
      void Promise.resolve()
        .then(() => resolve(coverPath))
        .then((resolved) => {
          if (disposed || requestGeneration !== generation) return
          if (typeof resolved !== 'string' || !resolved.trim()) {
            url.value = ''
            return
          }
          const normalizedUrl = immediateCoverUrl(resolved)
          // A resolver fallback that is still relative has no usable profile path.
          url.value = normalizedUrl ?? ''
        })
        .catch(() => {
          if (!disposed && requestGeneration === generation) url.value = ''
        })
        .finally(() => {
          if (!disposed && requestGeneration === generation) loading.value = false
        })
    },
    { immediate: true, flush: 'sync' },
  )

  onScopeDispose(() => {
    disposed = true
    generation += 1
    stop()
  })

  return { url, loading, revision }
}
