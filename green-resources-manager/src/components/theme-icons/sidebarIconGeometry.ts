import type { IconKey } from '../../utils/iconRegistry'
import type { ThemePackId } from '../../composables/useLogicalIconVariant'

// Original compact navigation drawings. Coordinates stay inside a 24 px grid;
// no raster, external SVG, decoration layer or alternate resource identity.
export const SIDEBAR_ICON_PATHS = Object.freeze({
  home: ['M4 10.5 12 4l8 6.5', 'M6 9v10h4v-5h4v5h4V9'],
  archive: ['M4 5h16v4H4z', 'M5.5 9v10h13V9', 'M10 12.5h4'],
  import: ['M12 3.5v11m-4-4 4 4 4-4', 'M4.5 14v5.5h15V14'],
  search: ['M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0Z', 'm15.3 15.3 4.7 4.7'],
  favorites: ['m12 3.5 2.7 5.5 6 .9-4.3 4.2 1 6-5.4-2.9-5.4 2.9 1-6-4.3-4.2 6-.9Z'],
  'category-center': ['M4.5 4.5h5.5V10H4.5z', 'M14 4.5h5.5V10H14z', 'M4.5 14H10v5.5H4.5z', 'M14 14h5.5v5.5H14z'],
  'resource-view': ['M4 5h16v14H4z', 'M4 10h16M10 10v9'],
  recent: ['M4 10a8 8 0 1 1 .8 6', 'M4 5v5h5', 'M12 7.5V12l3 2'],
  database: ['M19.5 6c0 1.7-3.4 3-7.5 3S4.5 7.7 4.5 6 7.9 3 12 3s7.5 1.3 7.5 3Z', 'M4.5 6v12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6', 'M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3'],
  messages: ['M5 4.5h14v12H9l-4 3v-15Z', 'M8.5 8.5h7M8.5 12h5'],
  settings: ['M5 4v16M12 4v16M19 4v16', 'M2.5 8h5M9.5 16h5M16.5 9h5'],
  user: ['M15.5 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z', 'M5 20v-1a7 5 0 0 1 14 0v1'],
  'chevron-right': ['m9 6 6 6-6 6'],
  game: ['M7.5 7h9c2 0 2.7 1.5 3.1 3.5l1 6c.3 2-1.7 3.1-3.1 1.6l-2-2.1h-7l-2 2.1c-1.4 1.5-3.4.4-3.1-1.6l1-6C4.8 8.5 5.5 7 7.5 7Z', 'M8 10v5m-2.5-2.5h5M15.5 11h.1M18 13.5h.1'],
  manga: ['M4 4.5h16v15H4z', 'M4 10h16M11 4.5V10M14 10v9.5', 'm6.5 15 2-2 2.5 3'],
  'single-image': ['M4 4.5h16v15H4z', 'm4 17 5-5 4 4 2-2 5 5', 'M16 8.5h.01'],
  anime: ['M4 7h16v12H4z', 'm9 3 3 4 3-4', 'm10 10 5 3-5 3Z'],
  audio: ['M9 17V6l10-2v11', 'M9 17c0 1.7-1.4 3-3 3s-2.5-.8-2.5-2 1.1-2.5 3-2.5c1 0 1.8.2 2.5.5', 'M19 15c0 1.7-1.4 3-3 3s-2.5-.8-2.5-2 1.1-2.5 3-2.5c1 0 1.8.2 2.5.5'],
  novel: ['M12 6c-2-1.5-5-2-8-1v14c3-1 6-.5 8 1 2-1.5 5-2 8-1V5c-3-1-6-.5-8 1Z', 'M12 6v14'],
  software: ['M4 4.5h16v15H4z', 'M4 9h16', 'm9 12-2 2 2 2m6-4 2 2-2 2', 'M7 6.75h.01M10 6.75h.01'],
  video: ['M4 5h16v14H4z', 'm10 9 5 3-5 3Z'],
  website: ['M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z', 'M4 12h16M12 4c-4 4-4 12 0 16 4-4 4-12 0-16Z'],
  other: ['m12 3 8 4.5v9L12 21l-8-4.5v-9Z', 'm4 7.5 8 4.5 8-4.5M12 12v9'],
  folder: ['M3.5 6h6l2 2h9v11h-17Z'],
} satisfies Partial<Record<IconKey, readonly string[]>>)

export type SidebarIconKey = keyof typeof SIDEBAR_ICON_PATHS
export function hasSidebarIcon(key: string): key is SidebarIconKey {
  return Object.prototype.hasOwnProperty.call(SIDEBAR_ICON_PATHS, key)
}

export function sidebarIconPaths(key: SidebarIconKey, theme: ThemePackId): readonly string[] {
  // Theme-specific silhouettes on the largest quiet areas, never tiny ornaments.
  if (theme === 'b' && key === 'home') return ['M4 11 12 4l8 7', 'M6 10v7a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-7', 'M10 19v-4a2 2 0 0 1 4 0v4']
  if (theme === 'b' && key === 'folder') return ['M3.5 8a2 2 0 0 1 2-2H9l2 2h7.5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z']
  if (theme === 'd' && key === 'novel') return [...SIDEBAR_ICON_PATHS.novel, 'M16 5v6l1.5-1 1.5 1V5']
  return SIDEBAR_ICON_PATHS[key]
}
