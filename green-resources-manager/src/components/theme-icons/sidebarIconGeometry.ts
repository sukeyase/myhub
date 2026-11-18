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
  return SIDEBAR_ICON_PATHS[key]
}
