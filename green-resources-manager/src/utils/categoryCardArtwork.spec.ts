import { describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { resolveCategoryCardArtwork } from './categoryCardArtwork'

describe('category card artwork', () => {
  it('maps only matched character art and preserves images=manga', () => {
    expect(resolveCategoryCardArtwork('games', 'a')).toBe('themes/a/category-art/game-v4.png')
    expect(resolveCategoryCardArtwork('novels', 'b')).toBe('themes/b/category-art/books-v4.png')
    expect(resolveCategoryCardArtwork('single-image', 'd')).toBe('themes/d/category-art/single-image-v3.png')
    expect(resolveCategoryCardArtwork('images', 'd')).toBe('themes/d/covers/manga.svg')
    expect(resolveCategoryCardArtwork('images', 'a')).toBe('themes/a/covers/manga.svg')
  })
  it('rejects unknown types, paths, and prototype keys', () => {
    for (const type of ['import', 'search', '../game', '__proto__', 'constructor']) {
      expect(resolveCategoryCardArtwork(type, 'a')).toBeNull()
    }
    expect(resolveCategoryCardArtwork('game', '__proto__')).toBeNull()
  })
  it('resolves all system category assets to bundled files', () => {
    for (const theme of ['a', 'b', 'd']) for (const type of ['games', 'images', 'single-image', 'videos', 'anime-series', 'novels', 'websites', 'audio', 'other', 'software']) {
      const path = resolveCategoryCardArtwork(type, theme)
      expect(path).not.toBeNull()
      expect(existsSync(resolve(process.cwd(), 'public', path!))).toBe(true)
    }
  })
})
