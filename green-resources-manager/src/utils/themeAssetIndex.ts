/**
 * themeAssetIndex — 编译期冻结的主题资产索引与白名单（第 21 阶段 Round 5A · B1）
 *
 * - 与 public/themes/{a,b,d} 的真实物理路径一致；本文件是运行时唯一权威索引。
 * - 封面 / 空状态 / App mark 的解析只允许命中本索引产出的路径；
 *   未经白名单验证的 category / key 禁止直接拼进主题资产路径。
 * - 纯数据 + 纯函数：不读取 document / window / fs / dataset。
 */
import { ICON_KEYS } from './iconRegistry'
import { FUTURE_THEME_ICON_KEYS, isSafeThemeAssetPath } from './themeAssetContract'

// ---------------------------------------------------------------------------
// 主题包
// ---------------------------------------------------------------------------

export type BuiltinThemePack = 'a' | 'b' | 'd'

export const BUILTIN_THEME_PACKS: readonly BuiltinThemePack[] = Object.freeze(['a', 'b', 'd'])

export function isBuiltinThemePack(value: unknown): value is BuiltinThemePack {
  return typeof value === 'string' && (BUILTIN_THEME_PACKS as readonly string[]).includes(value)
}

// ---------------------------------------------------------------------------
// 封面键白名单（物理文件键，不含扩展名）
// ---------------------------------------------------------------------------

export const COVER_KEYS = Object.freeze([
  'anime',
  'archive',
  'audio',
  'game',
  'image',
  'manga',
  'novel',
  'other',
  'single-image',
  'software',
  'video',
  'website',
] as const)
export type CoverKey = (typeof COVER_KEYS)[number]

export function isCoverKey(value: unknown): value is CoverKey {
  return typeof value === 'string' && (COVER_KEYS as readonly string[]).includes(value)
}

// ---------------------------------------------------------------------------
// 空状态语义键白名单
// ---------------------------------------------------------------------------

export const EMPTY_STATE_KEYS = Object.freeze([
  'library',
  'search',
  'favorites',
  'offline',
  'import',
  'error',
  'folder',
  'filter',
] as const)
export type EmptyStateSemanticKey = (typeof EMPTY_STATE_KEYS)[number]

export function isEmptyStateSemanticKey(value: unknown): value is EmptyStateSemanticKey {
  return typeof value === 'string' && (EMPTY_STATE_KEYS as readonly string[]).includes(value)
}

// ---------------------------------------------------------------------------
// 空状态 3×8 语义 → 物理文件（磁盘真实文件，无扩展名）
// ---------------------------------------------------------------------------

export const EMPTY_STATE_FILE_MAP: Readonly<
  Record<BuiltinThemePack, Readonly<Record<EmptyStateSemanticKey, string>>>
> = Object.freeze({
  a: Object.freeze({
    library: 'empty-library',
    search: 'empty-search',
    favorites: 'empty-favorites',
    offline: 'empty-offline',
    import: 'empty-import',
    error: 'empty-error',
    folder: 'empty-library', // A 无 empty-folder → library
    filter: 'empty-search', // A 无 empty-filter → search
  }),
  b: Object.freeze({
    library: 'empty-library',
    search: 'empty-search',
    favorites: 'empty-favorites',
    offline: 'empty-offline',
    import: 'empty-library', // B 无 empty-import → library
    error: 'empty-library', // B 无 empty-error → library
    folder: 'empty-folder',
    filter: 'empty-filter',
  }),
  d: Object.freeze({
    library: 'empty-library',
    search: 'no-results',
    favorites: 'no-favorites',
    offline: 'offline',
    import: 'import-ready',
    error: 'error',
    folder: 'empty-library', // D 无 empty-folder → library
    filter: 'no-results', // D 无 empty-filter → search
  }),
})

// ---------------------------------------------------------------------------
// 各包实际存在的封面物理文件
// ---------------------------------------------------------------------------

export const COVER_FILES_BY_PACK: Readonly<Record<BuiltinThemePack, readonly CoverKey[]>> = Object.freeze({
  a: Object.freeze([
    'anime', 'archive', 'audio', 'game', 'image', 'manga', 'novel', 'software', 'video', 'website',
  ] as CoverKey[]),
  b: Object.freeze([
    'anime', 'audio', 'game', 'manga', 'novel', 'other', 'single-image', 'software', 'video', 'website',
  ] as CoverKey[]),
  d: Object.freeze([
    'anime', 'audio', 'game', 'image', 'manga', 'novel', 'other', 'software', 'video', 'website',
  ] as CoverKey[]),
})

/** 包内缺失的规范键 → 该包可用的等价物理键（均已在 COVER_FILES_BY_PACK 内） */
export const COVER_PACK_FALLBACK: Readonly<Record<BuiltinThemePack, Readonly<Partial<Record<CoverKey, CoverKey>>>>> =
  Object.freeze({
    a: Object.freeze({ 'single-image': 'image', other: 'archive' }),
    b: Object.freeze({ image: 'single-image', archive: 'other' }),
    d: Object.freeze({ 'single-image': 'image', archive: 'other' }),
  })

/** 未知类型 → 当前包的通用封面 */
export const GENERIC_COVER_BY_PACK: Readonly<Record<BuiltinThemePack, CoverKey>> = Object.freeze({
  a: 'archive',
  b: 'other',
  d: 'other',
})

// ---------------------------------------------------------------------------
// 输入别名（resourceType / pageId / 组件类型）→ 规范封面键
// ---------------------------------------------------------------------------

/**
 * 别名链：Anime/animation/anime-series → anime；audioFolder → audio；
 * videoFolder/movie → video；single-image/singleImage → single-image（按包映射物理键）。
 * 未知输入不在此表 → resolveThemeCover 回退当前包通用封面。
 */
export const COVER_ALIAS_TO_CANONICAL: Readonly<Record<string, CoverKey>> = Object.freeze({
  game: 'game',
  games: 'game',
  gaming: 'game',
  software: 'software',
  soft: 'software',
  app: 'software',
  apps: 'software',
  application: 'software',
  manga: 'manga',
  comic: 'manga',
  comics: 'manga',
  image: 'image',
  images: 'image',
  picture: 'image',
  photo: 'image',
  'single-image': 'single-image',
  singleimage: 'single-image',
  'singleImage': 'single-image',
  video: 'video',
  movie: 'video',
  movies: 'video',
  film: 'video',
  films: 'video',
  videofolder: 'video',
  anime: 'anime',
  animation: 'anime',
  'anime-series': 'anime',
  tv: 'anime',
  series: 'anime',
  novel: 'novel',
  novels: 'novel',
  book: 'novel',
  books: 'novel',
  website: 'website',
  web: 'website',
  websites: 'website',
  url: 'website',
  audio: 'audio',
  audiofolder: 'audio',
  music: 'audio',
  sound: 'audio',
  voice: 'audio',
  other: 'other',
  others: 'other',
  misc: 'other',
  miscellaneous: 'other',
  archive: 'archive',
  archives: 'archive',
  zip: 'archive',
})

export function normalizeCoverKeyForPack(
  pack: BuiltinThemePack,
  canonical: CoverKey | null,
): CoverKey {
  const files = COVER_FILES_BY_PACK[pack]
  if (canonical && (files as readonly string[]).includes(canonical)) return canonical
  if (canonical) {
    const fallback = COVER_PACK_FALLBACK[pack][canonical]
    if (fallback && (files as readonly string[]).includes(fallback)) return fallback
  }
  return GENERIC_COVER_BY_PACK[pack]
}

/**
 * 主题封面候选校验：只接受冻结索引中真实存在的 cover 资产路径。
 * - 路径必须严格属于 themes/{a|b|d}/covers/<白名单>.svg；
 * - 图标 / 空状态 / 装饰 / 背景 / App mark 即使存在于索引也一律拒绝；
 * - 格式安全但文件不存在的 themes/... 路径一律拒绝（调用方直接进入 legacy 回退）。
 * 基于冻结索引与各包真实 COVER_FILES_BY_PACK 判断，不允许仅靠宽松正则放行。
 */
export function isKnownThemeCoverPath(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (!isSafeThemeAssetPath(value)) return false
  if (!value.startsWith('themes/')) return false
  const rest = value.slice('themes/'.length)
  const slash = rest.indexOf('/')
  if (slash <= 0) return false
  const pack = rest.slice(0, slash)
  if (!isBuiltinThemePack(pack)) return false
  const after = rest.slice(slash + 1)
  const COVER_DIR = 'covers/'
  if (!after.startsWith(COVER_DIR)) return false
  const file = after.slice(COVER_DIR.length)
  const dot = file.lastIndexOf('.')
  if (dot <= 0) return false
  const key = file.slice(0, dot)
  const ext = file.slice(dot + 1)
  if (ext !== 'svg') return false
  if (!(COVER_FILES_BY_PACK[pack] as readonly string[]).includes(key)) return false
  return hasThemeAsset(value)
}

// ---------------------------------------------------------------------------
// App mark
// ---------------------------------------------------------------------------

export const APP_MARK_BY_PACK: Readonly<Record<BuiltinThemePack, string>> = Object.freeze({
  a: 'themes/a/brand/app-mark.svg',
  b: 'themes/b/app-mark.svg',
  d: 'themes/d/logo/app-mark.svg',
})

// ---------------------------------------------------------------------------
// 全量冻结索引（592 个运行时文件：A158/B155/D279，含保留的历史资产）
// ---------------------------------------------------------------------------

const ALL_ICON_KEYS: readonly string[] = Object.freeze([...ICON_KEYS, ...FUTURE_THEME_ICON_KEYS])

/** 各包非图标资产（相对 public/themes/{pack}/） */
const NON_ICON_BY_PACK: Readonly<Record<BuiltinThemePack, readonly string[]>> = Object.freeze({
  a: Object.freeze([
    'manifest.json',
    'motion/coordinated-v1/base.png', 'motion/coordinated-v1/upper-atlas.png',
    'motion/coordinated-v1/middle-0-atlas.png', 'motion/coordinated-v1/middle-1-atlas.png',
    'motion/coordinated-v1/left-atlas.png', 'motion/coordinated-v1/right-atlas.png',
    'motion/subject-base-v3.png', 'motion/hair-atlas-v1.png',
    'motion/far-day-v2.png', 'motion/far-night-v2.png', 'motion/subject-v2.png', 'motion/foreground-v2.png',
    'category-art/game-v4.png',
    'category-art/books-v4.png',
    'brand/app-mark.svg',
    'covers/anime.svg', 'covers/archive.svg', 'covers/audio.svg', 'covers/game.svg',
    'covers/image.svg', 'covers/manga.svg', 'covers/novel.svg', 'covers/software.svg',
    'covers/video.svg', 'covers/website.svg',
    'decorations/corner-glow.svg', 'decorations/dot-field.svg', 'decorations/focus-rings.svg',
    'decorations/glass-orbs.svg', 'decorations/glass-streaks.svg', 'decorations/line-divider.svg',
    'decorations/soft-grid.svg', 'decorations/wave-divider.svg',
    'empty-states/empty-error.svg', 'empty-states/empty-favorites.svg', 'empty-states/empty-import.svg',
    'empty-states/empty-library.svg', 'empty-states/empty-offline.svg', 'empty-states/empty-search.svg',
    'raster/sidebar-panel.png', 'raster/splash-background.png',
    'raster/widescreen-dark.png', 'raster/widescreen-light.png',
    'raster/widescreen-character-day-v5.png', 'raster/widescreen-character-night-v5.png',
  ]),
  b: Object.freeze([
    'manifest.json',
    'motion/coordinated-v1/base.png', 'motion/coordinated-v1/body-atlas.png',
    'motion/subject-base-v3.png', 'motion/local-atlas-v1.png',
    'motion/far-day-v2.png', 'motion/far-night-v2.png', 'motion/subject-v2.png', 'motion/foreground-v2.png',
    'category-art/game-v4.png',
    'category-art/books-v4.png',
    'app-mark.svg', 'logo.svg',
    'covers/anime.svg', 'covers/audio.svg', 'covers/game.svg', 'covers/manga.svg',
    'covers/novel.svg', 'covers/other.svg', 'covers/single-image.svg', 'covers/software.svg',
    'covers/video.svg', 'covers/website.svg',
    'decor/book-spines.svg', 'decor/corner-leaves.svg', 'decor/divider-leaf.svg',
    'decor/divider-thread.svg', 'decor/label-ribbon.svg', 'decor/paper-grain.svg',
    'decor/sage-wash.svg', 'decor/shelf-edge.svg',
    'empty-states/empty-favorites.svg', 'empty-states/empty-filter.svg', 'empty-states/empty-folder.svg',
    'empty-states/empty-library.svg', 'empty-states/empty-offline.svg', 'empty-states/empty-search.svg',
    'raster/sidebar-panel.png', 'raster/splash-background.png',
    'raster/widescreen-dark.png', 'raster/widescreen-light.png',
    'raster/widescreen-character-day-v5.png', 'raster/widescreen-character-night-v5.png',
  ]),
  d: Object.freeze([
    'manifest.json',
    'motion/coordinated-v1/base.png', 'motion/coordinated-v1/upper-atlas.png', 'motion/coordinated-v1/skirt-atlas.png',
    'motion/subject-base-v3.png', 'motion/local-atlas-v1.png',
    'motion/far-day-v2.png', 'motion/far-night-v2.png', 'motion/subject-v2.png', 'motion/foreground-v2.png',
    'motion/body-v1.png', 'motion/head-v1.png',
    'category-art/game-v3.png',
    'category-art/video-v3.png',
    'category-art/novel-v3.png',
    'category-art/single-image-v3.png',
    'logo/app-mark.svg',
    'covers/anime.svg', 'covers/audio.svg', 'covers/game.svg', 'covers/image.svg',
    'covers/manga.svg', 'covers/novel.svg', 'covers/other.svg', 'covers/software.svg',
    'covers/video.svg', 'covers/website.svg',
    'decorations/bow-small.svg', 'decorations/button-glint.svg', 'decorations/cloud-wisp.svg',
    'decorations/corner-flourish.svg', 'decorations/divider-stars.svg', 'decorations/dot-field.svg',
    'decorations/leaf-spray.svg', 'decorations/panel-texture.svg', 'decorations/petal-single.svg',
    'decorations/ribbon-tail.svg', 'decorations/sidebar-corner.svg', 'decorations/sparkle.svg',
    'decorations/sparkle-cluster.svg', 'decorations/title-underline.svg',
    'empty-states/empty-library.svg', 'empty-states/error.svg', 'empty-states/import-ready.svg',
    'empty-states/no-favorites.svg', 'empty-states/no-results.svg', 'empty-states/offline.svg',
    'raster/character-panel-night.png', 'raster/right-character-panel-v2.png',
    'raster/sidebar-panel.png', 'raster/splash-background.png',
    'raster/widescreen-background.png', 'raster/widescreen-dark.png',
    'raster/widescreen-integrated-day-v3.png', 'raster/widescreen-integrated-night-v3.png',
  ]),
})

function iconPathsFor(pack: BuiltinThemePack): string[] {
  if (pack === 'a') {
    return [
      ...ICON_KEYS.map((key) => `icons/core/${key}.svg`),
      ...FUTURE_THEME_ICON_KEYS.map((key) => `icons/future/${key}.svg`),
    ]
  }
  if (pack === 'b') {
    return ALL_ICON_KEYS.map((key) => `icons/${key}.svg`)
  }
  return [
    ...ALL_ICON_KEYS.map((key) => `icons/compact/${key}.svg`),
    ...ALL_ICON_KEYS.map((key) => `icons/decorated/${key}.svg`),
  ]
}

function buildAssetIndex(): Record<string, true> {
  const set: Record<string, true> = Object.create(null)
  for (const pack of BUILTIN_THEME_PACKS) {
    const paths = [...NON_ICON_BY_PACK[pack], ...iconPathsFor(pack)]
    for (const relative of paths) set[`themes/${pack}/${relative}`] = true
  }
  return set
}

const ASSET_INDEX: Record<string, true> = Object.freeze(buildAssetIndex())

/** 全部内置主题资产路径（编译期冻结，只读可迭代） */
export const BUILTIN_THEME_ASSETS: readonly string[] = Object.freeze(Object.keys(ASSET_INDEX))

export function hasThemeAsset(path: unknown): boolean {
  return typeof path === 'string' && ASSET_INDEX[path] === true
}

export function isKnownThemeAssetPath(pack: unknown, path: unknown): boolean {
  if (!isBuiltinThemePack(pack) || typeof path !== 'string') return false
  return path.startsWith(`themes/${pack}/`) && ASSET_INDEX[path] === true
}
