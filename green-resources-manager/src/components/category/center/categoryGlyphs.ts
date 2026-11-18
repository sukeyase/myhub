import { resolveIconKey, type IconKey } from '../../../utils/iconRegistry'

/** Category-center-only ink. No navigation assets, theme fills or external SVG. */
export const CATEGORY_GLYPHS = Object.freeze({
  game: ['M7 7h10c2 0 3 2 3.5 5l.5 4c.2 2-1.5 3-3 1l-2-2H8l-2 2c-1.5 2-3.2 1-3-1l.5-4C4 9 5 7 7 7Z', 'M7 10v4m-2-2h4m6-1h.01M18 13h.01'],
  software: ['M4 4h16v16H4Z', 'M4 9h16M7 6.5h.01M10 6.5h.01'],
  manga: ['M4 3h16v18H4Z', 'M4 11h16M12 3v8M9 11v10'],
  'single-image': ['M4 4h16v16H4Z', 'M4 17l5-5 4 4 3-3 4 4', 'M15 8h.01'],
  video: ['M4 5h16v14H4Z', 'm10 9 5 3-5 3Z'],
  anime: ['M4 7h16v13H4Z', 'm8 3 4 4 4-4', 'm10 11 4 2.5-4 2.5Z'],
  novel: ['M12 5v16', 'M12 5C9 3 6 3 3 4v15c3-1 6-1 9 2 3-3 6-3 9-2V4c-3-1-6-1-9 1Z'],
  website: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z', 'M3 12h18M12 3c-5 5-5 13 0 18 5-5 5-13 0-18Z'],
  audio: ['M10 17V5l10-2v12', 'M10 17c0 4-7 4-7 1 0-2 4-3 7-1Zm10-2c0 4-7 4-7 1 0-2 4-3 7-1Z'],
  other: ['m12 3 9 5v9l-9 5-9-5V8Z', 'm3 8 9 5 9-5M12 13v9'],
  folder: ['M3 7V5h6l2 2h10v13H3Z'],
} satisfies Partial<Record<IconKey, readonly string[]>>)

export type CategoryGlyphKey = keyof typeof CATEGORY_GLYPHS
export function categoryGlyphKey(name: unknown): IconKey {
  const key = resolveIconKey(name)
  return key === 'placeholder' || key === 'folder-open' ? 'folder' : key
}
export function categoryGlyphPaths(key: IconKey): readonly string[] | null {
  return Object.prototype.hasOwnProperty.call(CATEGORY_GLYPHS, key)
    ? CATEGORY_GLYPHS[key as CategoryGlyphKey] : null
}
