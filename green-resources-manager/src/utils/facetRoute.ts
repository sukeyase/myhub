import type { WorkspaceStartRouteNavigationClient } from '../composables/useWorkspaceStartNavigation'
import type { Router } from 'vue-router'
import type { EditorialCreatorSelection } from '../components/media-card/editorialCredit'
import type { FacetKind } from '../types/facets'
import { isDisguiseModeEnabled } from './disguiseMode'
import { canonicalizeTag } from './tagCanonical'

const tagNamespaces = new Map<string, FacetKind>([
  ...['creator', 'author', 'artist', 'developer', 'publisher', '作者', '创作者', '創作者', 'coser', '画师', '畫師']
    .map((key): [string, FacetKind] => [key, 'creator']),
  ...['character', '角色', '主角'].map((key): [string, FacetKind] => [key, 'character']),
  ...['series', '系列', '作品系列', '原作'].map((key): [string, FacetKind] => [key, 'series']),
])

export function hasFacetDiscovery() {
  return typeof window.electronAPI?.facetsListSummary === 'function'
    && typeof window.electronAPI?.facetsQueryResources === 'function'
}

export function buildFacetLocation(dimension: FacetKind, name: string) {
  const entry = canonicalizeTag(name)
  if (!entry) return null
  let canonical = entry.tagCanonical
  if (dimension === 'tag') {
    const namespace = /^([^:：]+)[:：](.+)$/u.exec(entry.tagDisplay)
    if (namespace) {
      const kind = tagNamespaces.get(namespace[1].normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim())
      const value = kind && canonicalizeTag(namespace[2])
      if (kind && value) {
        dimension = kind
        canonical = value.tagCanonical
      }
    }
  }
  return { name: 'category-center', query: { dimension, canonical } }
}

export function navigateToFacet(router: Router | undefined, dimension: FacetKind, name: string, navigation?: WorkspaceStartRouteNavigationClient): boolean {
  if (!router || !hasFacetDiscovery()) return false
  const location = buildFacetLocation(dimension, name)
  if (!location) return false
  if (navigation) void navigation.push(location)
  else void router.push(location)
  return true
}

const editorialRequests = new WeakMap<Router, object>()

export function navigateToEditorialFacet(router: Router | undefined, selection: EditorialCreatorSelection, navigation?: WorkspaceStartRouteNavigationClient): boolean {
  const dimensions = { actors: 'character', creator: 'creator', author: 'creator', developer: 'creator', series: 'series', tags: 'tag' } as const
  const dimension = dimensions[selection.field]
  const location = buildFacetLocation(dimension, selection.name)
  if (!router || !location || isDisguiseModeEnabled()) return false
  const api = window.electronAPI?.dossiers
  const request = {}
  editorialRequests.set(router, request)
  if (!api?.findByFacet || location.query.dimension === 'tag') return navigateToFacet(router, dimension, selection.name, navigation)

  const origin = router.currentRoute.value
  const capture = navigation?.capture() ?? null
  const push = (target: Parameters<Router['push']>[0]) => navigation
    ? navigation.push(target, capture)
    : router.push(target)
  const isCurrent = () => editorialRequests.get(router) === request
    && router.currentRoute.value === origin && (navigation?.isCurrent(capture) ?? true) && !isDisguiseModeEnabled()
  const fallback = () => {
    if (isCurrent() && hasFacetDiscovery()) void push(location)
  }
  void Promise.resolve().then(() => api.findByFacet(location.query.dimension, location.query.canonical)).then(result => {
    if (!isCurrent()) return
    if (result.success && result.item) {
      void push({ name: 'dossier-detail', params: { dossierId: result.item.id } })
    } else fallback()
  }).catch(fallback)
  return true
}
