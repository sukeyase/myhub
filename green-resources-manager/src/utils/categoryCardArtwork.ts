import { resolveIconKey } from './iconRegistry'
import { resolveThemeCover } from './themeRuntime'

/** Bundled, semantically matched artwork. Never derive a path from user input. */
const ART: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({
  a: Object.freeze({
    game: 'themes/a/category-art/game-v5.png',
    novel: 'themes/a/category-art/novel-v5.png',
    video: 'themes/a/category-art/video-v5.png',
    'single-image': 'themes/a/category-art/single-image-v5.png',
  }),
  b: Object.freeze({
    game: 'themes/b/category-art/game-v5.png',
    novel: 'themes/b/category-art/novel-v5.png',
    video: 'themes/b/category-art/video-v5.png',
    'single-image': 'themes/b/category-art/single-image-v5.png',
  }),
  d: Object.freeze({
    game: 'themes/d/category-art/game-v3.png',
    video: 'themes/d/category-art/video-v3.png',
    novel: 'themes/d/category-art/novel-v3.png',
    'single-image': 'themes/d/category-art/single-image-v3.png',
  }),
})
const TYPES = new Set(['anime', 'audio', 'game', 'manga', 'novel', 'other', 'single-image', 'software', 'video', 'website'])
const ALIASES: Readonly<Record<string, string>> = Object.freeze({
  games: 'game', images: 'manga', videos: 'video', 'anime-series': 'anime',
  novels: 'novel', websites: 'website',
})

/** Only call from the opt-in illustrated system-card branch; custom icons take precedence. */
export function resolveCategoryCardArtwork(type: string, themeId: string, options: { matchedOnly?: boolean; icon?: string } = {}): string | null {
  const canonical = Object.prototype.hasOwnProperty.call(ALIASES, type) ? ALIASES[type] : type
  if (!Object.prototype.hasOwnProperty.call(ART, themeId) || !TYPES.has(canonical)) return null
  if (options.icon !== undefined && resolveIconKey(options.icon) !== canonical) return null
  return ART[themeId][canonical] ?? (options.matchedOnly ? null : resolveThemeCover(canonical, { themeId }))
}
