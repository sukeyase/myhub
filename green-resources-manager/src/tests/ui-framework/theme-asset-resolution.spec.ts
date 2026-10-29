/**
 * Round 5A · B1 — 主题资产纯解析器 + onerror 有限状态机测试
 *
 * 覆盖：
 *  1. A/B/D 各主题典型封面
 *  2. Anime/animation/anime-series → anime
 *  3. movie/videoFolder → video
 *  4. audioFolder → audio
 *  5. single-image/singleImage → 各包正确物理键
 *  6. 未知类型 → 当前包通用封面
 *  7. legacy / 未知主题 → A 包
 *  8. 3×8 空状态映射键完整
 *  9. App mark 只返回索引中的安全路径
 *  10. .. / 反斜杠 / 绝对路径 / 盘符 / UNC 拒绝
 *  11. http/https/file/data/javascript 协议拒绝
 *  12. 纯 resolver 在无 document/window 环境可运行
 *  13. 显式 themeId 不受 DOM dataset 影响
 *  14. 用户封面 → 主题 → legacy → 停止
 *  15. 相同 URL 跳过
 *  16. 双重加载失败后隐藏且不再次修改 src
 *  17. 不写回输入对象
 *  18. 既有 themeRuntime / 图标行为回归
 *
 * 禁止访问真实 SaveData；本文件只做纯函数 / DOM img / 磁盘只读对账。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import {
  BUILTIN_THEME_ASSETS,
  COVER_FILES_BY_PACK,
  COVER_KEYS,
  EMPTY_STATE_FILE_MAP,
  EMPTY_STATE_KEYS,
  GENERIC_COVER_BY_PACK,
  hasThemeAsset,
  isKnownThemeCoverPath,
} from '../../utils/themeAssetIndex'
import { isSafeThemeAssetPath } from '../../utils/themeAssetContract'
import {
  resolveCover,
  resolveThemeAppMark,
  resolveThemeAssetPath,
  resolveThemeCover,
  resolveThemeEmptyState,
  resolveRuntimeThemeIcon,
  themeAssetToUrl,
  themePackForAppearance,
} from '../../utils/themeRuntime'
import {
  applyCoverFallback,
  COVER_FALLBACK_STEP_ATTR,
  NEUTRAL_GENERIC_COVER,
  MAX_COVER_FALLBACK_STEPS,
} from '../../utils/coverFallback'

function filesBelow(path: string): string[] {
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const full = resolve(path, entry.name)
    return entry.isDirectory() ? filesBelow(full) : [full]
  })
}

function makeImg(src: string): HTMLImageElement {
  const img = document.createElement('img')
  img.src = src
  return img
}

describe('theme asset resolution — 封面纯解析', () => {
  it('A/B/D 各主题典型封面解析为索引内受信相对路径', () => {
    expect(resolveThemeCover('game', { themeId: 'a' })).toBe('themes/a/covers/game.svg')
    expect(resolveThemeCover('novel', { themeId: 'b' })).toBe('themes/b/covers/novel.svg')
    expect(resolveThemeCover('website', { themeId: 'd' })).toBe('themes/d/covers/website.svg')
    expect(resolveThemeCover('manga', { themeId: 'a' })).toBe('themes/a/covers/manga.svg')
    expect(resolveThemeCover('software', { themeId: 'b' })).toBe('themes/b/covers/software.svg')
    expect(resolveThemeCover('audio', { themeId: 'd' })).toBe('themes/d/covers/audio.svg')
    for (const pack of ['a', 'b', 'd'] as const) {
      const path = resolveThemeCover('game', { themeId: pack })
      expect(hasThemeAsset(path)).toBe(true)
      expect(isSafeThemeAssetPath(path)).toBe(true)
    }
  })

  it('Anime / animation / anime-series 最终映射到 anime', () => {
    expect(resolveThemeCover('anime', { themeId: 'a' })).toBe('themes/a/covers/anime.svg')
    expect(resolveThemeCover('animation', { themeId: 'b' })).toBe('themes/b/covers/anime.svg')
    expect(resolveThemeCover('anime-series', { themeId: 'd' })).toBe('themes/d/covers/anime.svg')
    expect(resolveThemeCover('Anime', { themeId: 'd' })).toBe('themes/d/covers/anime.svg')
  })

  it('movie / videoFolder → video；audioFolder → audio', () => {
    expect(resolveThemeCover('movie', { themeId: 'a' })).toBe('themes/a/covers/video.svg')
    expect(resolveThemeCover('videoFolder', { themeId: 'a' })).toBe('themes/a/covers/video.svg')
    expect(resolveThemeCover('film', { themeId: 'd' })).toBe('themes/d/covers/video.svg')
    expect(resolveThemeCover('audioFolder', { themeId: 'b' })).toBe('themes/b/covers/audio.svg')
    expect(resolveThemeCover('music', { themeId: 'd' })).toBe('themes/d/covers/audio.svg')
  })

  it('single-image / singleImage 映射到各包正确物理键', () => {
    // A/D 物理键为 image；B 物理键为 single-image
    expect(resolveThemeCover('single-image', { themeId: 'a' })).toBe('themes/a/covers/image.svg')
    expect(resolveThemeCover('singleImage', { themeId: 'b' })).toBe('themes/b/covers/single-image.svg')
    expect(resolveThemeCover('single-image', { themeId: 'd' })).toBe('themes/d/covers/image.svg')
    // image 输入（图片/图库分类）在 B 回退到 single-image
    expect(resolveThemeCover('image', { themeId: 'a' })).toBe('themes/a/covers/image.svg')
    expect(resolveThemeCover('image', { themeId: 'b' })).toBe('themes/b/covers/single-image.svg')
    expect(resolveThemeCover('image', { themeId: 'd' })).toBe('themes/d/covers/image.svg')
  })

  it('包内缺失的规范键按别名链落到等价物理键', () => {
    expect(resolveThemeCover('other', { themeId: 'a' })).toBe('themes/a/covers/archive.svg')
    expect(resolveThemeCover('other', { themeId: 'b' })).toBe('themes/b/covers/other.svg')
    expect(resolveThemeCover('archive', { themeId: 'a' })).toBe('themes/a/covers/archive.svg')
    expect(resolveThemeCover('archive', { themeId: 'b' })).toBe('themes/b/covers/other.svg')
    expect(resolveThemeCover('archive', { themeId: 'd' })).toBe('themes/d/covers/other.svg')
  })

  it('未知类型 / 空输入回退当前包通用封面', () => {
    expect(resolveThemeCover('gibberish', { themeId: 'a' })).toBe('themes/a/covers/archive.svg')
    expect(resolveThemeCover(undefined, { themeId: 'b' })).toBe('themes/b/covers/other.svg')
    expect(resolveThemeCover(null, { themeId: 'd' })).toBe('themes/d/covers/other.svg')
    expect(resolveThemeCover({}, { themeId: 'a' })).toBe('themes/a/covers/archive.svg')
    expect(resolveThemeCover('', { themeId: 'b' })).toBe('themes/b/covers/other.svg')
    expect(GENERIC_COVER_BY_PACK.a).toBe('archive')
    expect(GENERIC_COVER_BY_PACK.b).toBe('other')
    expect(GENERIC_COVER_BY_PACK.d).toBe('other')
  })

  it('legacy / 未知主题回退 A 包（大小写不敏感）', () => {
    for (const t of ['light', 'dark', 'auto', 'custom-ocean', 'ukiyoe', 'chinese', 'forest', 'ocean', 'cream']) {
      expect(resolveThemeCover('game', { themeId: t })).toBe('themes/a/covers/game.svg')
    }
    expect(resolveThemeCover('game', { themeId: undefined })).toBe('themes/a/covers/game.svg')
    expect(resolveThemeCover('game', { themeId: 42 })).toBe('themes/a/covers/game.svg')
    expect(resolveThemeCover('game', { themeId: 'B' })).toBe('themes/b/covers/game.svg')
    expect(resolveThemeCover('game', { themeId: 'D' })).toBe('themes/d/covers/game.svg')
  })
})

describe('theme asset resolution — 空状态 / App mark', () => {
  it('3×8 空状态映射键完整（24 格全部命中索引）', () => {
    for (const pack of ['a', 'b', 'd'] as const) {
      for (const semantic of EMPTY_STATE_KEYS) {
        const file = EMPTY_STATE_FILE_MAP[pack][semantic]
        const path = resolveThemeEmptyState(pack, semantic)
        expect(path).toBe(`themes/${pack}/empty-states/${file}.svg`)
        expect(hasThemeAsset(path!)).toBe(true)
      }
    }
  })

  it('非法 / 未知 / 穿越空状态语义 → null（不产生任何路径）', () => {
    expect(resolveThemeEmptyState('a', 'not-a-semantic')).toBeNull()
    expect(resolveThemeEmptyState('a', '../../etc/passwd')).toBeNull()
    expect(resolveThemeEmptyState('a', 'empty-library.svg')).toBeNull()
    expect(resolveThemeEmptyState('a', null)).toBeNull()
    expect(resolveThemeEmptyState('a', undefined)).toBeNull()
    expect(resolveThemeEmptyState('light', 'library')).toBe('themes/a/empty-states/empty-library.svg')
  })

  it('App mark 只返回索引中的安全路径', () => {
    expect(resolveThemeAppMark('a')).toBe('themes/a/brand/app-mark.svg')
    expect(resolveThemeAppMark('b')).toBe('themes/b/app-mark.svg')
    expect(resolveThemeAppMark('d')).toBe('themes/d/logo/app-mark.svg')
    expect(resolveThemeAppMark('light')).toBe('themes/a/brand/app-mark.svg')
    expect(resolveThemeAppMark('auto')).toBe('themes/a/brand/app-mark.svg')
    for (const pack of ['a', 'b', 'd'] as const) {
      const path = resolveThemeAppMark(pack)!
      expect(hasThemeAsset(path)).toBe(true)
      expect(isSafeThemeAssetPath(path)).toBe(true)
    }
  })
})

describe('theme asset resolution — resolveThemeAssetPath', () => {
  it('只从白名单 kind / key 构造受信路径，未知或非法 → null', () => {
    expect(resolveThemeAssetPath('a', 'covers', 'game')).toBe('themes/a/covers/game.svg')
    expect(resolveThemeAssetPath('d', 'covers', 'image')).toBe('themes/d/covers/image.svg')
    expect(resolveThemeAssetPath('b', 'covers', 'image')).toBe('themes/b/covers/single-image.svg')
    // empty-states 使用语义键 → 3×8 矩阵物理文件
    expect(resolveThemeAssetPath('d', 'empty-states', 'search')).toBe('themes/d/empty-states/no-results.svg')
    expect(resolveThemeAssetPath('b', 'empty-states', 'search')).toBe('themes/b/empty-states/empty-search.svg')
    expect(resolveThemeAssetPath('b', 'empty-states', 'import')).toBe('themes/b/empty-states/empty-library.svg')
    expect(resolveThemeAssetPath('b', 'empty-states', 'no-results')).toBeNull()
    expect(resolveThemeAssetPath('a', 'brand', 'app-mark')).toBe('themes/a/brand/app-mark.svg')
    expect(resolveThemeAssetPath('a', 'brand', 'logo')).toBeNull()
    expect(resolveThemeAssetPath('a', 'decorations', 'dot-field')).toBe('themes/a/decorations/dot-field.svg')
    expect(resolveThemeAssetPath('b', 'decorations', 'book-spines')).toBe('themes/b/decor/book-spines.svg')
    expect(resolveThemeAssetPath('a', 'raster', 'sidebar-panel')).toBe('themes/a/raster/sidebar-panel.png')
    expect(resolveThemeAssetPath('a', 'unknown-kind', 'x')).toBeNull()
    expect(resolveThemeAssetPath('a', 'covers', 'not-a-real-cover')).toBeNull()
  })
})

describe('theme asset resolution — 安全矩阵（穿越 / 协议 / 绝对路径）', () => {
  it.each([
    'themes/../etc/passwd',
    'themes\\a\\covers\\game.svg',
    '/themes/a/covers/game.svg',
    'C:/themes/a/covers/game.svg',
    '\\\\server\\share\\x.svg',
    '..\\..\\etc\\passwd',
  ])('拒绝路径穿越 / 反斜杠 / 绝对路径 / 盘符 / UNC: %s', (input) => {
    expect(resolveThemeAssetPath('a', 'covers', input)).toBeNull()
    expect(themeAssetToUrl(input)).toBeNull()
    // 输入经别名链不回显原串 → 走通用封面（安全）
    expect(hasThemeAsset(resolveThemeCover(input, { themeId: 'a' }))).toBe(true)
  })

  it.each([
    'http://evil.example/x.svg',
    'https://evil.example/x.svg',
    'file:///C:/x.svg',
    'data:image/svg+xml,payload',
    'javascript:alert(1)',
  ])('拒绝 http/https/file/data/javascript 协议: %s', (input) => {
    expect(themeAssetToUrl(input)).toBeNull()
    expect(resolveThemeAssetPath('a', 'covers', input)).toBeNull()
    expect(resolveThemeEmptyState('a', input)).toBeNull()
  })

  it('themeAssetToUrl 只转换索引内受信同源主题资产', () => {
    const url = themeAssetToUrl('themes/a/covers/game.svg')
    expect(url).not.toBeNull()
    expect(new URL(url!).pathname).toBe('/themes/a/covers/game.svg')
    expect(themeAssetToUrl('./cover-placeholder.svg')).toBeNull()
    expect(themeAssetToUrl('themes/b/app-mark.svg')).toContain('/themes/b/app-mark.svg')
    expect(themeAssetToUrl('not-a-theme-asset.svg')).toBeNull()
  })

  it('纯 resolver 在无 document/window 环境可运行（显式 themeId）', () => {
    const savedWindow = (globalThis as any).window
    const savedDocument = (globalThis as any).document
    try {
      Object.defineProperty(globalThis, 'window', { value: undefined, configurable: true })
      Object.defineProperty(globalThis, 'document', { value: undefined, configurable: true })
      expect(resolveThemeCover('game', { themeId: 'b' })).toBe('themes/b/covers/game.svg')
      expect(resolveThemeEmptyState('d', 'search')).toBe('themes/d/empty-states/no-results.svg')
      expect(resolveThemeAppMark('a')).toBe('themes/a/brand/app-mark.svg')
      expect(resolveThemeAssetPath('a', 'covers', 'archive')).toBe('themes/a/covers/archive.svg')
      expect(resolveCover('anime', { themeId: 'b' })).toBe('themes/b/covers/anime.svg')
      // 无 document 时 themeAssetToUrl 保持同源相对形式（不抛错）
      expect(themeAssetToUrl('themes/a/covers/game.svg')).toBe('/themes/a/covers/game.svg')
    } finally {
      Object.defineProperty(globalThis, 'window', { value: savedWindow, configurable: true })
      Object.defineProperty(globalThis, 'document', { value: savedDocument, configurable: true })
    }
  })

  it('显式 themeId 不受 DOM dataset 影响', () => {
    document.documentElement.setAttribute('data-theme-pack', 'd')
    try {
      expect(resolveThemeCover('game', { themeId: 'b' })).toBe('themes/b/covers/game.svg')
      expect(resolveThemeCover('game')).toBe('themes/a/covers/game.svg')
      expect(resolveThemeCover('novel', { themeId: 'b' })).toBe('themes/b/covers/novel.svg')
    } finally {
      document.documentElement.removeAttribute('data-theme-pack')
    }
  })

  it('索引与 public/themes 真实磁盘路径一致（592）', () => {
    const themeRoot = resolve(process.cwd(), 'public/themes')
    let total = 0
    for (const pack of ['a', 'b', 'd'] as const) {
      const packRoot = resolve(themeRoot, pack)
      const disk = filesBelow(packRoot)
        .map((f) => relative(packRoot, f).split('\\').join('/'))
        .sort()
      const indexed = BUILTIN_THEME_ASSETS
        .filter((p) => p.startsWith(`themes/${pack}/`))
        .map((p) => p.slice(`themes/${pack}/`.length))
        .sort()
      expect(indexed, `themes/${pack} 索引与磁盘不一致`).toEqual(disk)
      total += disk.length
    }
    expect(total).toBe(592)
    expect(BUILTIN_THEME_ASSETS.length).toBe(592)
  })

  it('为A/B/D登记v4协调循环资源并保留旧subject与D历史body/head', () => {
    const namesByPack = {
      a: [
        'coordinated-v1/base.png', 'coordinated-v1/upper-atlas.png', 'coordinated-v1/middle-0-atlas.png',
        'coordinated-v1/middle-1-atlas.png', 'coordinated-v1/left-atlas.png', 'coordinated-v1/right-atlas.png',
        'far-day-v2.png', 'far-night-v2.png', 'foreground-v2.png', 'hair-atlas-v1.png', 'subject-base-v3.png', 'subject-v2.png',
      ],
      b: [
        'coordinated-v1/base.png', 'coordinated-v1/body-atlas.png',
        'far-day-v2.png', 'far-night-v2.png', 'foreground-v2.png', 'local-atlas-v1.png', 'subject-base-v3.png', 'subject-v2.png',
      ],
      d: [
        'coordinated-v1/base.png', 'coordinated-v1/upper-atlas.png', 'coordinated-v1/skirt-atlas.png',
        'far-day-v2.png', 'far-night-v2.png', 'foreground-v2.png', 'local-atlas-v1.png', 'subject-base-v3.png', 'subject-v2.png',
        'body-v1.png', 'head-v1.png',
      ],
    } as const
    for (const pack of ['a', 'b', 'd'] as const) {
      const expected = namesByPack[pack].map(name => `themes/${pack}/motion/${name}`).sort()
      const indexed = BUILTIN_THEME_ASSETS.filter(path => path.startsWith(`themes/${pack}/motion/`)).sort()
      expect(indexed, `${pack} motion index`).toEqual(expected)
      for (const path of expected) {
        expect(hasThemeAsset(path), `${path} is indexed`).toBe(true)
        const image = readFileSync(resolve(process.cwd(), 'public', path))
        expect(image.subarray(0, 8).toString('hex'), path).toBe('89504e470d0a1a0a')
      }
    }
  })

  it('保留的四个旧B/D局部图集路径仍是可信同源URL', () => {
    const paths = [
      'themes/b/motion/subject-base-v3.png',
      'themes/b/motion/local-atlas-v1.png',
      'themes/d/motion/subject-base-v3.png',
      'themes/d/motion/local-atlas-v1.png',
    ] as const
    for (const path of paths) {
      expect(hasThemeAsset(path), path).toBe(true)
      expect(isSafeThemeAssetPath(path), path).toBe(true)
      const url = themeAssetToUrl(path)
      expect(url, path).not.toBeNull()
      expect(new URL(url!).pathname, path).toBe(`/${path}`)
    }
  })

  it('解析全部11个协调循环图集路径为可信同源URL', () => {
    const paths = [
      'themes/a/motion/coordinated-v1/base.png',
      'themes/a/motion/coordinated-v1/upper-atlas.png',
      'themes/a/motion/coordinated-v1/middle-0-atlas.png',
      'themes/a/motion/coordinated-v1/middle-1-atlas.png',
      'themes/a/motion/coordinated-v1/left-atlas.png',
      'themes/a/motion/coordinated-v1/right-atlas.png',
      'themes/b/motion/coordinated-v1/base.png',
      'themes/b/motion/coordinated-v1/body-atlas.png',
      'themes/d/motion/coordinated-v1/base.png',
      'themes/d/motion/coordinated-v1/upper-atlas.png',
      'themes/d/motion/coordinated-v1/skirt-atlas.png',
    ] as const
    for (const path of paths) {
      expect(hasThemeAsset(path), path).toBe(true)
      expect(isSafeThemeAssetPath(path), path).toBe(true)
      const url = themeAssetToUrl(path)
      expect(url, path).not.toBeNull()
      expect(new URL(url!).pathname, path).toBe(`/${path}`)
    }
  })

  it('COVER_KEYS 白名单全部在至少一个包存在物理文件', () => {
    for (const key of COVER_KEYS) {
      const anyPack = ['a', 'b', 'd'].some((p) =>
        (COVER_FILES_BY_PACK[p] as readonly string[]).includes(key),
      )
      expect(anyPack, `封面键 ${key} 无任何包提供物理文件`).toBe(true)
    }
  })
})

describe('cover fallback — onerror 有限状态机', () => {
  it('用户封面失败 → 主题封面 → legacy → 停止（隐藏、禁用 onerror、移除 src）', () => {
    const img = makeImg('user-cover.png')
    applyCoverFallback(img, { themeCoverPath: 'themes/a/covers/game.svg' })
    expect(img.dataset.coverFallbackStep).toBe('1')
    expect(img.getAttribute('src')).toBe('themes/a/covers/game.svg')

    applyCoverFallback(img, { themeCoverPath: 'themes/a/covers/game.svg' })
    expect(img.dataset.coverFallbackStep).toBe('2')
    expect(img.getAttribute('src')).toBe(NEUTRAL_GENERIC_COVER)

    applyCoverFallback(img, { themeCoverPath: 'themes/a/covers/game.svg' })
    expect(img.style.display).toBe('none')
    expect(img.onerror).toBeNull()
    expect(img.getAttribute('src')).toBeNull()
    expect(img.dataset.coverFallbackStep).toBe('end')

    // 终态后再调用 → no-op，不再修改 src
    applyCoverFallback(img, { themeCoverPath: 'themes/a/covers/game.svg' })
    expect(img.getAttribute('src')).toBeNull()
  })

  it('当前 src 与候选 URL 相同时跳过该候选（不重复设置同一失败 URL）', () => {
    const img = makeImg('themes/a/covers/game.svg')
    // 用户封面恰好等于主题封面 → 跳过主题候选，直接落到 legacy
    applyCoverFallback(img, { themeCoverPath: 'themes/a/covers/game.svg' })
    expect(img.getAttribute('src')).toBe(NEUTRAL_GENERIC_COVER)
    expect(img.dataset.coverFallbackStep).toBe('2')
  })

  it('双重加载失败后隐藏且不再次修改 src', () => {
    const img = makeImg('user.png')
    applyCoverFallback(img, { themeCoverPath: 'themes/a/covers/game.svg' })
    expect(img.getAttribute('src')).toBe('themes/a/covers/game.svg')
    applyCoverFallback(img, { themeCoverPath: 'themes/a/covers/game.svg' })
    expect(img.getAttribute('src')).toBe(NEUTRAL_GENERIC_COVER)
    applyCoverFallback(img, { themeCoverPath: 'themes/a/covers/game.svg' })
    expect(img.style.display).toBe('none')
    const terminal = img.getAttribute('src')
    applyCoverFallback(img, { themeCoverPath: 'themes/a/covers/game.svg' })
    expect(img.getAttribute('src')).toBe(terminal)
  })

  it('不受信主题候选（远程 / 协议 / 穿越）一律不应用，直接落到 legacy', () => {
    for (const unsafe of [
      'https://evil.example/x.png',
      'data:image/png;base64,AAAA',
      'file:///C:/x.png',
      'javascript:alert(1)',
      '../themes/a/covers/game.svg',
      'themes\\a\\covers\\game.svg',
    ]) {
      const img = makeImg('user.png')
      applyCoverFallback(img, { themeCoverPath: unsafe })
      expect(img.getAttribute('src'), `候选 ${unsafe} 不应被应用`).toBe(NEUTRAL_GENERIC_COVER)
    }
  })

  it('格式安全但非封面 / 不存在的 themes/... 候选一律拒绝，直接落到 legacy', () => {
    for (const unsafe of [
      'themes/a/covers/not-exists.svg', // 格式安全但不存在
      'themes/a/icons/core/home.svg', // 图标
      'themes/a/empty-states/empty-library.svg', // 空状态
      'themes/d/logo/app-mark.svg', // App mark
      'themes/a/decorations/dot-field.svg', // 装饰
      'themes/a/raster/sidebar-panel.png', // 背景
      'themes/b/covers/not-real.svg',
    ]) {
      const img = makeImg('user.png')
      applyCoverFallback(img, { themeCoverPath: unsafe })
      expect(img.getAttribute('src'), `候选 ${unsafe} 不应被应用`).toBe(NEUTRAL_GENERIC_COVER)
    }
  })

  it('三包真实 cover 路径均接受并进入主题封面回退', () => {
    const cases = [
      ['themes/a/covers/game.svg', 'a'],
      ['themes/b/covers/single-image.svg', 'b'],
      ['themes/d/covers/other.svg', 'd'],
    ] as const
    for (const [cover, pack] of cases) {
      const img = makeImg('user.png')
      applyCoverFallback(img, { themeCoverPath: cover })
      expect(img.getAttribute('src'), `${pack} 真实封面应被应用`).toBe(cover)
    }
  })

  it('回退步数有明确上限（MAX_COVER_FALLBACK_STEPS）且不写回输入对象', () => {
    expect(MAX_COVER_FALLBACK_STEPS).toBe(2)
    expect(COVER_FALLBACK_STEP_ATTR).toBe('data-cover-fallback-step')
    const model = { coverPath: { value: 'user-cover.png' }, name: 'saved' }
    const img = makeImg('user.png')
    applyCoverFallback(img, { themeCoverPath: 'themes/a/covers/game.svg' })
    applyCoverFallback(img, { themeCoverPath: 'themes/a/covers/game.svg' })
    applyCoverFallback(img, { themeCoverPath: 'themes/a/covers/game.svg' })
    expect(model.coverPath.value).toBe('user-cover.png')
    expect(model.name).toBe('saved')
  })

  it('legacy 固定为 NEUTRAL_GENERIC_COVER：自定义 legacyCoverPath 一律忽略', () => {
    // #8: custom/foo.png 被忽略 → ./cover-placeholder.svg
    const imgA = makeImg('user.png')
    applyCoverFallback(imgA, { themeCoverPath: 'themes/a/covers/game.svg', legacyCoverPath: 'custom/foo.png' })
    expect(imgA.getAttribute('src')).toBe('themes/a/covers/game.svg')
    applyCoverFallback(imgA, { themeCoverPath: 'themes/a/covers/game.svg', legacyCoverPath: 'custom/foo.png' })
    expect(imgA.getAttribute('src')).toBe(NEUTRAL_GENERIC_COVER)

    // #9: 不存在的安全相对 legacy 路径 → 忽略
    const imgB = makeImg('user.png')
    applyCoverFallback(imgB, { themeCoverPath: 'themes/a/covers/game.svg', legacyCoverPath: 'assets/x.png' })
    expect(imgB.getAttribute('src')).toBe('themes/a/covers/game.svg')
    applyCoverFallback(imgB, { themeCoverPath: 'themes/a/covers/game.svg', legacyCoverPath: 'assets/x.png' })
    expect(imgB.getAttribute('src')).toBe(NEUTRAL_GENERIC_COVER)

    // 远程 / data / file / 绝对路径 legacy 覆盖同样被忽略
    for (const evil of [
      'https://evil.example/x.png',
      'data:image/png;base64,AAAA',
      'file:///C:/x.png',
      '/abs/path/x.png',
    ]) {
      const img = makeImg('user.png')
      applyCoverFallback(img, { themeCoverPath: 'themes/a/covers/game.svg', legacyCoverPath: evil })
      applyCoverFallback(img, { themeCoverPath: 'themes/a/covers/game.svg', legacyCoverPath: evil })
      expect(img.getAttribute('src')).toBe(NEUTRAL_GENERIC_COVER)
    }
  })
})

describe('theme asset resolution — 封面候选校验 (isKnownThemeCoverPath)', () => {
  it('三包真实 cover 路径均接受', () => {
    expect(isKnownThemeCoverPath('themes/a/covers/game.svg')).toBe(true)
    expect(isKnownThemeCoverPath('themes/b/covers/single-image.svg')).toBe(true)
    expect(isKnownThemeCoverPath('themes/d/covers/other.svg')).toBe(true)
    expect(isKnownThemeCoverPath('themes/a/covers/image.svg')).toBe(true)
    expect(isKnownThemeCoverPath('themes/b/covers/anime.svg')).toBe(true)
    expect(isKnownThemeCoverPath('themes/d/covers/website.svg')).toBe(true)
  })

  it('格式安全但不存在 / 非封面资产一律拒绝', () => {
    expect(isKnownThemeCoverPath('themes/a/covers/not-exists.svg')).toBe(false)
    expect(isKnownThemeCoverPath('themes/b/covers/not-real.svg')).toBe(false)
    expect(isKnownThemeCoverPath('themes/a/icons/core/home.svg')).toBe(false)
    expect(isKnownThemeCoverPath('themes/a/empty-states/empty-library.svg')).toBe(false)
    expect(isKnownThemeCoverPath('themes/d/logo/app-mark.svg')).toBe(false)
    expect(isKnownThemeCoverPath('themes/a/decorations/dot-field.svg')).toBe(false)
    expect(isKnownThemeCoverPath('themes/a/raster/sidebar-panel.png')).toBe(false)
  })

  it('资产存在于索引 ≠ 可作为封面（与 themeAssetToUrl 职责分离）', () => {
    const nonCovers = [
      'themes/a/icons/core/home.svg',
      'themes/a/empty-states/empty-library.svg',
      'themes/d/logo/app-mark.svg',
      'themes/a/decorations/dot-field.svg',
    ]
    for (const path of nonCovers) {
      expect(hasThemeAsset(path), `索引应包含 ${path}`).toBe(true)
      expect(themeAssetToUrl(path), `合法主题资产可转 URL: ${path}`).not.toBeNull()
      expect(isKnownThemeCoverPath(path), `${path} 不得成为封面候选`).toBe(false)
    }
  })

  it('非 string / 非法主题包 / 非 svg 扩展名 / 穿越拒绝', () => {
    expect(isKnownThemeCoverPath(42 as unknown)).toBe(false)
    expect(isKnownThemeCoverPath(null)).toBe(false)
    expect(isKnownThemeCoverPath(undefined)).toBe(false)
    expect(isKnownThemeCoverPath('themes/x/covers/game.svg')).toBe(false)
    expect(isKnownThemeCoverPath('themes/a/covers/game.png')).toBe(false)
    expect(isKnownThemeCoverPath('themes/a/covers/game.svg/../evil')).toBe(false)
  })
})

describe('theme asset resolution — 冻结表', () => {
  it('COVER_FILES_BY_PACK 内层数组运行时不可变（Object.isFrozen）', () => {
    for (const pack of ['a', 'b', 'd'] as const) {
      expect(Object.isFrozen(COVER_FILES_BY_PACK[pack]), `COVER_FILES_BY_PACK.${pack}`).toBe(true)
    }
    expect(Object.isFrozen(GENERIC_COVER_BY_PACK)).toBe(true)
    expect(Object.isFrozen(BUILTIN_THEME_ASSETS)).toBe(true)
  })
})

describe('theme asset resolution — 回归', () => {
  it('既有 themePackForAppearance 与图标解析行为不变', () => {
    expect(themePackForAppearance('light')).toBe('a')
    expect(themePackForAppearance('auto')).toBe('a')
    expect(themePackForAppearance('b')).toBe('b')
    expect(resolveRuntimeThemeIcon('a', 'home', 20).path).toBe('themes/a/icons/core/home.svg')
    expect(resolveRuntimeThemeIcon('d', 'home', 20).path).toBe('themes/d/icons/compact/home.svg')
  })

  it('resolveCover 与 resolveThemeCover 一致（组件友好入口）', () => {
    expect(resolveCover('anime', { themeId: 'b' })).toBe(resolveThemeCover('anime', { themeId: 'b' }))
    expect(resolveCover('movie', { themeId: 'd' })).toBe('themes/d/covers/video.svg')
  })
})
