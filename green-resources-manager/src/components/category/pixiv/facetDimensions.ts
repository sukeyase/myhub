export const facetDimensions = ['tags', 'characters', 'creators', 'series', 'collections'] as const
export type FacetDimension = typeof facetDimensions[number]
export type DiscoveryDimension = Exclude<FacetDimension, 'collections'>

export const kindByDimension = {
  tags: 'tag',
  characters: 'character',
  creators: 'creator',
  series: 'series',
} as const

export const dimensionByKind = { tag: 'tags', character: 'characters', creator: 'creators', series: 'series' } as const

export function facetDimension(value: unknown): FacetDimension {
  return facetDimensions.find(dimension => dimension === value)
    ?? Object.entries(dimensionByKind).find(([kind]) => kind === value)?.[1]
    ?? 'tags'
}
