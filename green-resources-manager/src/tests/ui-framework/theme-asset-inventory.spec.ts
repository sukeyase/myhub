/**
 * Round 5A · B2 — 磁盘 / manifest / BUILTIN_THEME_ASSETS 冻结索引三方对账
 *
 * - 独立递归扫描 public/themes/{a,b,d}，路径统一为相对 public/ 的正斜杠 themes/... 形式；
 * - 磁盘集合与 BUILTIN_THEME_ASSETS 完全相等（无缺失、无幽灵、无重复、无大小写碰撞）；
 * - A / B / D 三份 manifest 各自对账（含异构结构的差异化处理）；
 * - 安全与运行时纯度：合法 JSON、无路径穿越/协议/绝对路径、无非运行时文件、
 *   SVG 过 isSafeThemeAssetPath、PNG 合法签名。
 *
 * 约束：只读 public/themes；不访问 SaveData / database.db；不依赖网络、时间或随机顺序；
 * 所有集合排序后比较，保证 Windows 下稳定。测试发现真实不一致时只报告，不修复资产。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { inflateSync } from 'node:zlib'
import { BUILTIN_THEME_ASSETS, hasThemeAsset } from '../../utils/themeAssetIndex'
import { FUTURE_THEME_ICON_KEYS, isSafeThemeAssetPath } from '../../utils/themeAssetContract'
import { ICON_KEYS } from '../../utils/iconRegistry'
import { resolveRuntimeThemeIcon } from '../../utils/themeRuntime'
import { CHARACTER_SCENE_DESCRIPTORS } from '../../utils/themeCharacterScene'

const PUBLIC_ROOT = resolve(process.cwd(), 'public')
const THEMES_ROOT = resolve(PUBLIC_ROOT, 'themes')
const LAYERED_SCENE_FILES_BY_PACK = {
  a: [
    'motion/far-day-v2.png', 'motion/far-night-v2.png', 'motion/coordinated-v1/base.png', 'motion/foreground-v2.png',
    'motion/coordinated-v1/upper-atlas.png', 'motion/coordinated-v1/middle-0-atlas.png',
    'motion/coordinated-v1/middle-1-atlas.png', 'motion/coordinated-v1/left-atlas.png',
    'motion/coordinated-v1/right-atlas.png',
  ],
  b: [
    'motion/far-day-v2.png', 'motion/far-night-v2.png', 'motion/coordinated-v1/base.png', 'motion/foreground-v2.png',
    'motion/coordinated-v1/body-atlas.png',
  ],
  d: [
    'motion/far-day-v2.png', 'motion/far-night-v2.png', 'motion/coordinated-v1/base.png', 'motion/foreground-v2.png',
    'motion/coordinated-v1/upper-atlas.png', 'motion/coordinated-v1/skirt-atlas.png',
  ],
} as const
const PRESERVED_SCENE_ASSETS_BY_PACK = {
  a: ['motion/subject-v2.png', 'motion/subject-base-v3.png', 'motion/hair-atlas-v1.png'],
  b: ['motion/subject-v2.png', 'motion/subject-base-v3.png', 'motion/local-atlas-v1.png'],
  d: ['motion/subject-v2.png', 'motion/subject-base-v3.png', 'motion/local-atlas-v1.png'],
} as const

// ---------------------------------------------------------------------------
// 独立磁盘扫描（与 B1 测试的构造逻辑相互独立）
// ---------------------------------------------------------------------------

function walkFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkFiles(full))
    else out.push(full)
  }
  return out
}

/** 相对 public/ 的正斜杠主题路径：themes/{pack}/... */
function diskThemePaths(pack: string): string[] {
  return walkFiles(resolve(THEMES_ROOT, pack))
    .map((f) => relative(PUBLIC_ROOT, f).split('\\').join('/'))
    .sort()
}

/** 相对 public/themes/{pack}/ 的正斜杠路径（与 manifest 引用同构） */
function packRelativeFiles(pack: string): string[] {
  const packRoot = resolve(THEMES_ROOT, pack)
  return walkFiles(packRoot)
    .map((f) => relative(packRoot, f).split('\\').join('/'))
    .sort()
}

function indexedThemePaths(pack: string): string[] {
  return BUILTIN_THEME_ASSETS.filter((p) => p.startsWith(`themes/${pack}/`)).sort()
}

function toThemePath(pack: string, relPath: string): string {
  const normalized = String(relPath).split('\\').join('/').replace(/^\/+/, '')
  return `themes/${pack}/${normalized}`
}

function uniqueCount(arr: readonly string[]): number {
  return new Set(arr).size
}

function readManifest(pack: string): Record<string, any> {
  return JSON.parse(readFileSync(resolve(THEMES_ROOT, pack, 'manifest.json'), 'utf8'))
}

function collectLayeredScenePngs(value: unknown): string[] {
  if (typeof value === 'string') return value.toLowerCase().endsWith('.png') ? [value.split('\\').join('/')] : []
  if (Array.isArray(value)) return value.flatMap(collectLayeredScenePngs)
  if (value && typeof value === 'object') return Object.values(value).flatMap(collectLayeredScenePngs)
  return []
}

interface CoordinatedSceneManifestReferences {
  paths: { subject: string }
  coordinatedLoop: {
    basePath: string
    tiles: Array<{ pages: Array<{ path: string }> }>
  }
}

type LayeredSceneManifestSource = Record<string, unknown>

function layeredScenePngReferences(pack: string, manifest: LayeredSceneManifestSource): string[] {
  const prefix = `themes/${pack}/`
  return collectLayeredScenePngs(manifest.layeredScene)
    .map((path) => path.startsWith(prefix) ? path.slice(prefix.length) : path.replace(/^\.\//, ''))
}

function layeredSceneFiles(pack: string, manifest: LayeredSceneManifestSource): string[] {
  return [...new Set(layeredScenePngReferences(pack, manifest))].sort()
}

function pngSize(buffer: Buffer): { width: number; height: number } {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  expect(buffer.subarray(0, 8).equals(signature)).toBe(true)
  expect(buffer.toString('ascii', 12, 16)).toBe('IHDR')
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

function pngHasTransparentAndVisibleRgbaPixels(buffer: Buffer): { transparent: boolean; visible: boolean } {
  const chunks: Buffer[] = []
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  for (let offset = 8; offset < buffer.length;) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString('ascii', offset + 4, offset + 8)
    const data = buffer.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
      interlace = data[12]
    } else if (type === 'IDAT') {
      chunks.push(data)
    } else if (type === 'IEND') {
      break
    }
    offset += length + 12
  }
  expect({ bitDepth, colorType, interlace }).toEqual({ bitDepth: 8, colorType: 6, interlace: 0 })

  const decoded = inflateSync(Buffer.concat(chunks))
  const rowBytes = width * 4
  let previous = Buffer.alloc(rowBytes)
  let offset = 0
  let transparent = false
  let visible = false
  for (let y = 0; y < height; y++) {
    const filter = decoded[offset++]
    const row = Buffer.from(decoded.subarray(offset, offset + rowBytes))
    offset += rowBytes
    for (let x = 0; x < rowBytes; x++) {
      const left = x >= 4 ? row[x - 4] : 0
      const up = previous[x]
      const upperLeft = x >= 4 ? previous[x - 4] : 0
      let predictor: number
      if (filter === 0) predictor = 0
      else if (filter === 1) predictor = left
      else if (filter === 2) predictor = up
      else if (filter === 3) predictor = Math.floor((left + up) / 2)
      else if (filter === 4) {
        const base = left + up - upperLeft
        const leftDistance = Math.abs(base - left)
        const upDistance = Math.abs(base - up)
        const upperLeftDistance = Math.abs(base - upperLeft)
        predictor = leftDistance <= upDistance && leftDistance <= upperLeftDistance ? left : upDistance <= upperLeftDistance ? up : upperLeft
      } else throw new Error(`Unsupported PNG filter ${filter}`)
      row[x] = (row[x] + predictor) & 0xff
    }
    for (let x = 3; x < rowBytes; x += 4) {
      if (row[x] === 0) transparent = true
      else visible = true
    }
    previous = row
  }
  return { transparent, visible }
}

/** 收集 manifest 中引用的全部资产路径（不同包异构结构分别处理） */
function collectManifestPaths(pack: string, m: Record<string, any>): string[] {
  const out: string[] = []
  const push = (value: unknown) => {
    if (typeof value === 'string' && value.trim() !== '') out.push(value)
  }
  if (pack === 'a') {
    for (const p of m.files?.functional ?? []) push(p)
    for (const p of m.files?.artifacts ?? []) push(p)
    for (const r of m.files?.raster ?? []) {
      if (r && typeof r === 'object') push(r.file)
    }
  } else if (pack === 'b') {
    const assets = m.assets ?? {}
    for (const key of ['logos', 'emptyStates', 'covers', 'decor']) {
      for (const p of assets[key] ?? []) push(p)
    }
    for (const r of assets.rasterBackgrounds ?? []) {
      if (r && typeof r === 'object') push(r.path)
    }
  } else {
    for (const key of ['logo', 'emptyStates', 'covers', 'decorations', 'raster']) {
      for (const p of m[key] ?? []) push(p)
    }
  }
  for (const path of layeredSceneFiles(pack, m)) push(path)
  for (const path of m.preservedSceneAssets ?? []) push(path)
  return out
}

// ---------------------------------------------------------------------------
// 一、磁盘与索引
// ---------------------------------------------------------------------------

describe('theme asset inventory — 磁盘与冻结索引', () => {
  it('A 必须 158 项、B 155 项、D 279 项、总计 592 项', () => {
    const a = diskThemePaths('a')
    const b = diskThemePaths('b')
    const d = diskThemePaths('d')
    expect(a).toHaveLength(158)
    expect(b).toHaveLength(155)
    expect(d).toHaveLength(279)
    expect(a.length + b.length + d.length).toBe(592)
  })

  it('磁盘集合与 BUILTIN_THEME_ASSETS 完全相等（逐包一致）', () => {
    for (const pack of ['a', 'b', 'd'] as const) {
      expect(diskThemePaths(pack), `themes/${pack} 磁盘与索引不一致`).toEqual(indexedThemePaths(pack))
    }
  })

  it('无索引缺失文件、无索引幽灵文件、无重复路径、无大小写碰撞', () => {
    const allDisk = [...diskThemePaths('a'), ...diskThemePaths('b'), ...diskThemePaths('d')].sort()
    const allIndexed = [...BUILTIN_THEME_ASSETS].sort()
    expect(allDisk).toEqual(allIndexed) // 双向：磁盘 ⊆ 索引 且 索引 ⊆ 磁盘
    expect(allDisk.length).toBe(uniqueCount(allDisk)) // 无重复
    expect(new Set(allDisk.map((p) => p.toLowerCase())).size).toBe(allDisk.length) // 无大小写碰撞
    // 索引侧同样无重复
    expect(allIndexed.length).toBe(uniqueCount(allIndexed))
  })

  it('索引内每个路径都真实存在于磁盘，磁盘每个文件都在索引内', () => {
    const diskSet = new Set([...diskThemePaths('a'), ...diskThemePaths('b'), ...diskThemePaths('d')])
    for (const p of BUILTIN_THEME_ASSETS) {
      expect(diskSet.has(p), `索引幽灵路径: ${p}`).toBe(true)
    }
    expect(diskSet.size).toBe(BUILTIN_THEME_ASSETS.length)
  })
})

describe('theme asset inventory — layered A/B/D scene assets', () => {
  it('allows only the coordinated base to be referenced twice and each page once', () => {
    const expectedPageCounts = { a: 5, b: 1, d: 2 } as const
    const expectedAssetCounts = { a: 9, b: 5, d: 6 } as const

    for (const pack of ['a', 'b', 'd'] as const) {
      const manifest = readManifest(pack)
      const scene = manifest.layeredScene as CoordinatedSceneManifestReferences
      const references = layeredScenePngReferences(pack, manifest)
      const referenceCounts = new Map<string, number>()
      for (const path of references) referenceCounts.set(path, (referenceCounts.get(path) ?? 0) + 1)

      const basePath = scene.coordinatedLoop.basePath
      expect(scene.paths.subject).toBe(basePath)
      expect(referenceCounts.get(basePath)).toBe(2)
      expect([...referenceCounts.entries()].filter(([, count]) => count > 1)).toEqual([[basePath, 2]])

      const pagePaths = scene.coordinatedLoop.tiles.flatMap(tile => tile.pages.map(page => page.path))
      expect(pagePaths).toHaveLength(expectedPageCounts[pack])
      expect(new Set(pagePaths).size).toBe(pagePaths.length)
      expect(pagePaths.every(path => referenceCounts.get(path) === 1)).toBe(true)
      expect(references).toHaveLength(expectedAssetCounts[pack] + 1)
      expect(layeredSceneFiles(pack, manifest)).toHaveLength(expectedAssetCounts[pack])
    }
  })

  it('indexes the exact v4 active pages and preserves every replaced scene asset', () => {
    for (const pack of ['a', 'b', 'd'] as const) {
      const sceneFiles = [...LAYERED_SCENE_FILES_BY_PACK[pack]].sort()
      const preservedSceneFiles = [...PRESERVED_SCENE_ASSETS_BY_PACK[pack]].sort()
      const expectedMotionFiles = pack === 'd'
        ? [...sceneFiles, ...preservedSceneFiles, 'motion/body-v1.png', 'motion/head-v1.png'].sort()
        : [...sceneFiles, ...preservedSceneFiles].sort()
      const disk = packRelativeFiles(pack)
      const indexed = BUILTIN_THEME_ASSETS
        .filter((path) => path.startsWith(`themes/${pack}/motion/`))
        .map((path) => path.slice(`themes/${pack}/`.length))
        .sort()
      expect(disk.filter((path) => path.startsWith('motion/')).sort()).toEqual(expectedMotionFiles)
      expect(indexed).toEqual(expectedMotionFiles)
      const manifest = readManifest(pack)
      const scene = manifest.layeredScene
      expect(layeredSceneFiles(pack, manifest)).toEqual(sceneFiles)
      expect(manifest.preservedSceneAssets).toEqual([...PRESERVED_SCENE_ASSETS_BY_PACK[pack]])
      expect(manifest.runtimeAssetCount).toBe(disk.length)
      const descriptorPaths = CHARACTER_SCENE_DESCRIPTORS[pack].paths
      expect(scene).toMatchObject({
        revision: 'v4',
        defaultEnabled: false,
        assetCount: sceneFiles.length,
        paths: {
          day: descriptorPaths.day.slice(`themes/${pack}/`.length),
          night: descriptorPaths.night.slice(`themes/${pack}/`.length),
          subject: descriptorPaths.subject.slice(`themes/${pack}/`.length),
          foreground: descriptorPaths.foreground.slice(`themes/${pack}/`.length),
        },
        frame: CHARACTER_SCENE_DESCRIPTORS[pack].frame,
        subjectRect: CHARACTER_SCENE_DESCRIPTORS[pack].subjectRect,
        motion: CHARACTER_SCENE_DESCRIPTORS[pack].motion,
        coordinatedLoop: {
          schemaVersion: 1,
          kind: 'coordinated-loop',
          pack,
          sourceSize: [360, 540],
          frameCount: 96,
          durationMs: pack === 'b' ? 6000 : 8000,
          basePath: 'motion/coordinated-v1/base.png',
          composite: 'plus-lighter-isolated',
        },
      })
      expect(scene).not.toHaveProperty('localMotion')
      expect(scene.frame).toMatchObject({ anchor: 'right center' })
      expect(scene.sourcePixels).toBeDefined()
      expect(scene.clock).toMatchObject({
        source: 'local Date',
        keyHours: [5, 8, 17, 20],
        sampleIntervalMs: 60_000,
        independentOfInterfaceMode: true,
      })
      expect(scene.approximateDecodedBytes).toBeGreaterThan(0)
      const pixelMetadata = JSON.stringify(scene.sourcePixels)
      const sourcePixelKeys = sceneFiles.map(path => path.slice('motion/'.length).replace(/\.png$/, ''))
      expect(Object.keys(scene.sourcePixels).sort()).toEqual(sourcePixelKeys.sort())
      for (const path of sceneFiles) {
        const file = path.slice('motion/'.length)
        const sourcePixelKey = file.replace(/\.png$/, '')
        const buffer = readFileSync(resolve(THEMES_ROOT, pack, path))
        const { width, height } = pngSize(buffer)
        expect(scene.sourcePixels).toHaveProperty(sourcePixelKey)
        expect(scene.sourcePixels[sourcePixelKey]).toEqual([width, height])
        expect(pixelMetadata, `${pack}/${file} width`).toContain(String(width))
        expect(pixelMetadata, `${pack}/${file} height`).toContain(String(height))
      }
      const decodedBytes = sceneFiles.reduce((sum, path) => {
        const { width, height } = pngSize(readFileSync(resolve(THEMES_ROOT, pack, path)))
        return sum + width * height * 4
      }, 0)
      expect(scene.approximateDecodedBytes).toBe(decodedBytes)
      const expectedDecodedBytes = { a: 54_220_512, b: 31_412_908, d: 31_383_872 } as const
      expect(scene.approximateDecodedBytes).toBe(expectedDecodedBytes[pack])
      expect(scene.decodedBudgetDefinition).toContain('width * height * 4')
      const provenance = JSON.stringify(scene.provenance).toLowerCase()
      expect(provenance).toMatch(/built.?in/)
      expect(provenance).toMatch(/image.?gen/)
      expect(provenance).toContain('unverified')
    }

    expect(diskThemePaths('a')).toHaveLength(158)
    expect(diskThemePaths('b')).toHaveLength(155)
    expect(diskThemePaths('d')).toHaveLength(279)
    expect(BUILTIN_THEME_ASSETS).toHaveLength(592)
    expect(BUILTIN_THEME_ASSETS.filter(path => path.endsWith('.json') && !/^themes\/[abd]\/manifest\.json$/.test(path))).toEqual([])
  })

  it('uses the shared frame dimensions and the approved per-pack foreground frame sizes', () => {
    const expectedDimensions = {
      a: {
        'far-day-v2.png': [1672, 941], 'far-night-v2.png': [1672, 941], 'foreground-v2.png': [1672, 941],
        'subject-base-v3.png': [1024, 1536], 'hair-atlas-v1.png': [736, 824],
        'coordinated-v1/base.png': [360, 540], 'coordinated-v1/upper-atlas.png': [1632, 1692],
        'coordinated-v1/middle-0-atlas.png': [1456, 1308], 'coordinated-v1/middle-1-atlas.png': [1456, 1308],
        'coordinated-v1/left-atlas.png': [1192, 828], 'coordinated-v1/right-atlas.png': [792, 1368],
      },
      b: {
        'far-day-v2.png': [1672, 941], 'far-night-v2.png': [1672, 941], 'foreground-v2.png': [1671, 941],
        'subject-base-v3.png': [1024, 1536], 'local-atlas-v1.png': [296, 248],
        'coordinated-v1/base.png': [360, 540], 'coordinated-v1/body-atlas.png': [1464, 2008],
      },
      d: {
        'far-day-v2.png': [1672, 941], 'far-night-v2.png': [1672, 941], 'foreground-v2.png': [1672, 940],
        'subject-base-v3.png': [1024, 1536], 'local-atlas-v1.png': [288, 208],
        'coordinated-v1/base.png': [360, 540], 'coordinated-v1/upper-atlas.png': [1560, 1600],
        'coordinated-v1/skirt-atlas.png': [552, 792],
      },
    } as const

    for (const pack of ['a', 'b', 'd'] as const) {
      for (const [file, dimensions] of Object.entries(expectedDimensions[pack])) {
        const buffer = readFileSync(resolve(THEMES_ROOT, pack, 'motion', file))
        expect(pngSize(buffer), `${pack}/${file}`).toEqual({ width: dimensions[0], height: dimensions[1] })
      }
    }
  })

  it('keeps preserved subjects, coordinated bases/pages, and foregrounds as real alpha layers', () => {
    for (const pack of ['a', 'b', 'd'] as const) {
      const files = [
        ...PRESERVED_SCENE_ASSETS_BY_PACK[pack].map(path => path.slice('motion/'.length)),
        'foreground-v2.png',
        ...LAYERED_SCENE_FILES_BY_PACK[pack]
          .filter(path => path.startsWith('motion/coordinated-v1/'))
          .map(path => path.slice('motion/'.length)),
      ]
      for (const file of files) {
        const buffer = readFileSync(resolve(THEMES_ROOT, pack, 'motion', file))
        expect(pngHasTransparentAndVisibleRgbaPixels(buffer), `${pack}/${file}`).toEqual({ transparent: true, visible: true })
      }
    }
  })
})

// ---------------------------------------------------------------------------
// 二、A manifest 对账
// ---------------------------------------------------------------------------

describe('theme asset inventory — A manifest 对账', () => {
  it('id 必须为 a', () => {
    expect(readManifest('a').id).toBe('a')
  })

  it('files.functional 必须 112 项且无重复，并与 A 实际 icons/core + icons/future 完全对应', () => {
    const m = readManifest('a')
    const functional = m.files.functional as string[]
    expect(functional).toHaveLength(112)
    expect(functional.length).toBe(uniqueCount(functional))

    const aDisk = packRelativeFiles('a')
    const coreDisk = aDisk.filter((p) => p.startsWith('icons/core/') && p.endsWith('.svg')).sort()
    const futureDisk = aDisk.filter((p) => p.startsWith('icons/future/') && p.endsWith('.svg')).sort()
    expect(coreDisk).toHaveLength(75)
    expect(futureDisk).toHaveLength(37)
    expect([...coreDisk, ...futureDisk].sort()).toEqual([...functional].sort())
  })

  it('files.artifacts 必须覆盖 app-mark 1、empty-states 6、covers 10、decorations 8', () => {
    const m = readManifest('a')
    const artifacts = m.files.artifacts as string[]
    expect(artifacts).toHaveLength(25)
    expect(artifacts.length).toBe(uniqueCount(artifacts))
    const byDir = (dir: string) => artifacts.filter((p) => p.startsWith(`${dir}/`))
    expect(byDir('brand')).toHaveLength(1)
    expect(byDir('empty-states')).toHaveLength(6)
    expect(byDir('covers')).toHaveLength(10)
    expect(byDir('decorations')).toHaveLength(8)
  })

  it('files.raster 必须 6 项且逐项 file 路径存在', () => {
    const m = readManifest('a')
    const raster = m.files.raster as Array<{ file: string }>
    expect(raster).toHaveLength(6)
    const files = raster.map((r) => r.file)
    expect(files.length).toBe(uniqueCount(files))
    const aDisk = new Set(packRelativeFiles('a'))
    for (const file of files) {
      expect(aDisk.has(file), `A raster 磁盘缺失: ${file}`).toBe(true)
      expect(hasThemeAsset(toThemePath('a', file)), `A raster 索引缺失: ${file}`).toBe(true)
    }
  })

  it('manifest 引用路径全部存在于 A 磁盘集合与冻结索引', () => {
    const m = readManifest('a')
    const referenced = [
      ...(m.files.functional as string[]),
      ...(m.files.artifacts as string[]),
      ...(m.files.raster as Array<{ file: string }>).map((r) => r.file),
    ]
    const diskSet = new Set(packRelativeFiles('a'))
    for (const p of referenced) {
      expect(diskSet.has(p), `A manifest 引用磁盘缺失: ${p}`).toBe(true)
      expect(hasThemeAsset(toThemePath('a', p)), `A manifest 引用索引缺失: ${p}`).toBe(true)
    }
  })

  it('A 总数：既有145项 + v4活动9图 + 三张旧场景图 + manifest = 158', () => {
    const m = readManifest('a')
    const functional = (m.files.functional as string[]).length
    const artifacts = (m.files.artifacts as string[]).length
    const raster = (m.files.raster as Array<{ file: string }>).length
    const preservedSceneAssets = m.preservedSceneAssets as string[]
    expect(functional).toBe(112)
    expect(artifacts).toBe(25)
    expect(raster).toBe(6)
    expect(layeredSceneFiles('a', m)).toHaveLength(9)
    expect(preservedSceneAssets).toEqual([...PRESERVED_SCENE_ASSETS_BY_PACK.a])
    expect(functional + artifacts + raster + m.categoryArtwork.length + layeredSceneFiles('a', m).length + preservedSceneAssets.length + 1).toBe(158) // + manifest.json
    expect(packRelativeFiles('a')).toHaveLength(158)
  })
})

// ---------------------------------------------------------------------------
// 三、B manifest 对账（异构结构：不枚举完整图标数组）
// ---------------------------------------------------------------------------

describe('theme asset inventory — B manifest 对账', () => {
  it('id 必须为 b；functionalIconCount 必须 112', () => {
    const m = readManifest('b')
    expect(m.id).toBe('b')
    expect(m.functionalIconCount).toBe(112)
  })

  it('B manifest 异构结构：未枚举完整图标数组，测试不得要求不存在的 icons 数组', () => {
    const m = readManifest('b')
    expect(m.assets).toBeDefined()
    expect(m.icons).toBeUndefined() // 允许异构：无 icons.keys / assets.icons 枚举
  })

  it('从真实 icons/*.svg 目录推导 112 个逻辑键，并与 ICON_KEYS + FUTURE 去重集合完全一致', () => {
    const iconFiles = packRelativeFiles('b').filter((p) => p.startsWith('icons/') && p.endsWith('.svg')).sort()
    expect(iconFiles).toHaveLength(112)
    const keys = iconFiles.map((p) => p.slice('icons/'.length, p.length - '.svg'.length)).sort()
    const union = [...new Set([...ICON_KEYS, ...FUTURE_THEME_ICON_KEYS])].sort()
    expect(keys).toHaveLength(112)
    expect(keys).toEqual(union)
    expect(readManifest('b').functionalIconCount).toBe(keys.length)
  })

  it('assets.logos 2、emptyStates 6、covers 10、decor 8、rasterBackgrounds 6 均无重复且真实存在', () => {
    const m = readManifest('b')
    const assets = m.assets
    const bDisk = new Set(packRelativeFiles('b'))
    const check = (list: string[], expectedLen: number, label: string) => {
      expect(list, `${label} 数量`).toHaveLength(expectedLen)
      expect(list.length, `${label} 无重复`).toBe(uniqueCount(list))
      for (const p of list) {
        expect(bDisk.has(p), `${label} 磁盘缺失: ${p}`).toBe(true)
        expect(hasThemeAsset(toThemePath('b', p)), `${label} 索引缺失: ${p}`).toBe(true)
      }
    }
    check(assets.logos as string[], 2, 'logos')
    check(assets.emptyStates as string[], 6, 'emptyStates')
    check(assets.covers as string[], 10, 'covers')
    check(assets.decor as string[], 8, 'decor')
    const rasterPaths = (assets.rasterBackgrounds as Array<{ path: string }>).map((r) => r.path)
    check(rasterPaths, 6, 'rasterBackgrounds')
  })

  it('B 总数：112图标 + 34旧非图标 + 5个活动场景资源 + 3个保留场景资源 + manifest = 155', () => {
    const m = readManifest('b')
    const assets = m.assets
    const iconCount = packRelativeFiles('b').filter((p) => p.startsWith('icons/') && p.endsWith('.svg')).length
    const nonIcon =
      assets.logos.length + assets.emptyStates.length + assets.covers.length + assets.decor.length +
      assets.rasterBackgrounds.length + m.categoryArtwork.length
    expect(iconCount).toBe(112)
    expect(nonIcon).toBe(34)
    expect(layeredSceneFiles('b', m)).toHaveLength(5)
    expect(m.preservedSceneAssets).toEqual([...PRESERVED_SCENE_ASSETS_BY_PACK.b])
    expect(iconCount + nonIcon + layeredSceneFiles('b', m).length + m.preservedSceneAssets.length + 1).toBe(155) // + manifest.json
    expect(packRelativeFiles('b')).toHaveLength(155)
  })
})

// ---------------------------------------------------------------------------
// 四、D manifest 对账
// ---------------------------------------------------------------------------

describe('theme asset inventory — D manifest 对账', () => {
  it('theme 必须为 d；icons.count 必须 112；variants 准确包含 compact 与 decorated', () => {
    const m = readManifest('d')
    expect(m.theme).toBe('d')
    expect(m.icons.count).toBe(112)
    expect(m.icons.variants).toHaveLength(2)
    expect(m.icons.variants).toContain('compact')
    expect(m.icons.variants).toContain('decorated')
  })

  it('icons.keys 必须 112 个唯一逻辑键，并与 ICON_KEYS + FUTURE 去重集合一致', () => {
    const m = readManifest('d')
    const keys = m.icons.keys as string[]
    expect(keys).toHaveLength(112)
    expect(keys.length).toBe(uniqueCount(keys))
    const union = [...new Set([...ICON_KEYS, ...FUTURE_THEME_ICON_KEYS])].sort()
    expect([...keys].sort()).toEqual(union)
  })

  it('每个逻辑键必须同时存在 icons/compact 与 icons/decorated 物理文件', () => {
    const m = readManifest('d')
    const dDisk = new Set(packRelativeFiles('d'))
    for (const key of m.icons.keys as string[]) {
      expect(dDisk.has(`icons/compact/${key}.svg`), `D compact 缺失: ${key}`).toBe(true)
      expect(dDisk.has(`icons/decorated/${key}.svg`), `D decorated 缺失: ${key}`).toBe(true)
    }
  })

  it('logo 1、emptyStates 6、covers 10、decorations 14、raster 8 均真实存在且无重复', () => {
    const m = readManifest('d')
    const dDisk = new Set(packRelativeFiles('d'))
    const check = (list: string[], expectedLen: number, label: string) => {
      expect(list, `${label} 数量`).toHaveLength(expectedLen)
      expect(list.length, `${label} 无重复`).toBe(uniqueCount(list))
      for (const p of list) {
        expect(dDisk.has(p), `${label} 磁盘缺失: ${p}`).toBe(true)
        expect(hasThemeAsset(toThemePath('d', p)), `${label} 索引缺失: ${p}`).toBe(true)
      }
    }
    check(m.logo as string[], 1, 'logo')
    check(m.emptyStates as string[], 6, 'emptyStates')
    check(m.covers as string[], 10, 'covers')
    check(m.decorations as string[], 14, 'decorations')
    check(m.raster as string[], 8, 'raster')
  })

  it('preferredCharacterPanel 与 preferredNightCharacterPanel 指向 manifest.raster 内真实文件', () => {
    const m = readManifest('d')
    const raster = m.raster as string[]
    expect(m.preferredCharacterPanel).toBe('raster/right-character-panel-v2.png')
    expect(m.preferredNightCharacterPanel).toBe('raster/character-panel-night.png')
    expect(raster).toContain(m.preferredCharacterPanel)
    expect(raster).toContain(m.preferredNightCharacterPanel)
    expect(new Set(packRelativeFiles('d')).has(m.preferredCharacterPanel)).toBe(true)
    expect(new Set(packRelativeFiles('d')).has(m.preferredNightCharacterPanel)).toBe(true)
  })

  it('D 总数：224图标 + 45旧非图标 + 6个活动分层资源 + 3个保留场景资源 + manifest = 279', () => {
    const m = readManifest('d')
    const iconCount = packRelativeFiles('d').filter((p) => p.startsWith('icons/') && p.endsWith('.svg')).length
    const nonIcon = m.logo.length + m.emptyStates.length + m.covers.length + m.decorations.length + m.raster.length + m.categoryArtwork.length + m.experimentalCharacterMotion.layers.length
    expect(iconCount).toBe(224)
    expect(nonIcon).toBe(45)
    expect(m.experimentalCharacterMotion.layers).toEqual(['motion/body-v1.png', 'motion/head-v1.png'])
    expect(layeredSceneFiles('d', m)).toHaveLength(6)
    expect(m.preservedSceneAssets).toEqual([...PRESERVED_SCENE_ASSETS_BY_PACK.d])
    expect(iconCount + nonIcon + layeredSceneFiles('d', m).length + m.preservedSceneAssets.length + 1).toBe(279) // + manifest.json
    expect(packRelativeFiles('d')).toHaveLength(279)
  })
})

// ---------------------------------------------------------------------------
// 五、安全与运行时纯度
// ---------------------------------------------------------------------------

describe('theme asset inventory — 安全与运行时纯度', () => {
  it('三份 manifest 必须均为合法 JSON', () => {
    for (const pack of ['a', 'b', 'd'] as const) {
      expect(() => readManifest(pack), `themes/${pack}/manifest.json 非法 JSON`).not.toThrow()
    }
  })

  it('manifest 引用不得包含 ..、反斜杠、绝对路径、盘符/UNC、协议前缀', () => {
    for (const pack of ['a', 'b', 'd'] as const) {
      const m = readManifest(pack)
      for (const ref of collectManifestPaths(pack, m)) {
        expect(ref.includes('..'), `${pack} 含路径穿越: ${ref}`).toBe(false)
        expect(ref.includes('\\'), `${pack} 含反斜杠: ${ref}`).toBe(false)
        expect(ref.startsWith('/'), `${pack} 含绝对路径: ${ref}`).toBe(false)
        expect(ref.startsWith('\\\\'), `${pack} 含 UNC: ${ref}`).toBe(false)
        expect(/^[a-zA-Z]:[\\/]/.test(ref), `${pack} 含盘符: ${ref}`).toBe(false)
        expect(/^[a-z][a-z0-9+.-]*:/i.test(ref), `${pack} 含协议前缀: ${ref}`).toBe(false)
      }
    }
  })

  it('public/themes 运行目录不得包含 README、生成/验证脚本、validation-report、preview', () => {
    for (const pack of ['a', 'b', 'd'] as const) {
      const files = packRelativeFiles(pack)
      const forbidden = files.filter((p) =>
        /(?:README|generate-assets|validate-assets|validation-report|(?:scale-)?preview|\.(?:js|mjs|cjs|ts)$)/i.test(p),
      )
      expect(forbidden, `themes/${pack} 存在非运行时文件`).toEqual([])
    }
  })

  it('所有 SVG 路径（磁盘 + manifest 引用）必须通过 isSafeThemeAssetPath', () => {
    for (const pack of ['a', 'b', 'd'] as const) {
      for (const p of packRelativeFiles(pack)) {
        if (p.endsWith('.svg')) {
          expect(isSafeThemeAssetPath(toThemePath(pack, p)), `${pack} SVG 不安全: ${p}`).toBe(true)
        }
      }
      const m = readManifest(pack)
      for (const ref of collectManifestPaths(pack, m)) {
        expect(isSafeThemeAssetPath(toThemePath(pack, ref)), `${pack} manifest 引用不安全: ${ref}`).toBe(true)
      }
    }
  })

  it('PNG 必须具有合法 PNG 签名字节', () => {
    const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const expected = { a: 20, b: 16, d: 23 } as const
    for (const pack of ['a', 'b', 'd'] as const) {
      const pngFiles = packRelativeFiles(pack).filter((p) => p.toLowerCase().endsWith('.png'))
      expect(pngFiles, `themes/${pack} PNG 数量`).toHaveLength(expected[pack])
      for (const p of pngFiles) {
        const buf = readFileSync(resolve(THEMES_ROOT, pack, p))
        expect(buf.subarray(0, 8).equals(PNG_SIG), `${pack} PNG 签名非法: ${p}`).toBe(true)
      }
    }
  })

  it('测试只读 public/themes：索引与磁盘计数一致，不触碰 SaveData', () => {
    const total = (['a', 'b', 'd'] as const).reduce((n, pack) => n + diskThemePaths(pack).length, 0)
    expect(total).toBe(592)
    expect(BUILTIN_THEME_ASSETS.length).toBe(592)
    // 明确不在本测试内访问 SaveData / database.db（仅磁盘对账断言）
  })
})


describe('theme icon runtime coverage and manifest counts', () => {
  it('resolves every registered and future key at every supported size to an indexed physical asset', () => {
    const keys = [...new Set([...ICON_KEYS, ...FUTURE_THEME_ICON_KEYS])]
    for (const pack of ['a', 'b', 'd'] as const) {
      const disk = new Set(diskThemePaths(pack))
      for (const key of keys) for (const size of [14, 16, 20, 24, 32, 48]) {
        const asset = resolveRuntimeThemeIcon(pack, key, size)
        expect(asset.iconKey).toBe(key)
        expect(disk.has(asset.path), `${pack}/${key}/${size}`).toBe(true)
        expect(hasThemeAsset(asset.path)).toBe(true)
      }
      // Preserve the older public key alongside the registered action glyph.
      for (const key of ['more', 'more-horizontal']) {
        expect(resolveRuntimeThemeIcon(pack, key, 20).iconKey).toBe(key)
      }
    }
  })

  it('derives current manifest counts from physical files and the registry', () => {
    const a = readManifest('a')
    const aFiles = packRelativeFiles('a')
    expect(a.counts.coreIcons).toBe(ICON_KEYS.length)
    expect(a.counts.coreIcons).toBe(aFiles.filter(p => p.startsWith('icons/core/')).length)
    expect(a.counts.futureIcons).toBe(FUTURE_THEME_ICON_KEYS.length)
    expect(a.counts.functionalIcons).toBe(a.files.functional.length)
    expect(a.counts.svgTotal).toBe(aFiles.filter(p => p.endsWith('.svg')).length)
    expect(a.counts.rasterBackgrounds).toBe(a.files.raster.length)
    const b = readManifest('b')
    expect(b.sourceIconCount).toBe(ICON_KEYS.length)
    expect(b.functionalIconCount).toBe(packRelativeFiles('b').filter(p => p.startsWith('icons/')).length)
    const d = readManifest('d')
    expect(d.icons.count).toBe(d.icons.keys.length)
    expect(d.icons.count * d.icons.variants.length).toBe(packRelativeFiles('d').filter(p => p.startsWith('icons/')).length)
  })
})


describe('opt-in category artwork manifest closure', () => {
  it.each([['a', 2], ['b', 2], ['d', 4]] as const)('%s declares exactly its bundled illustrations', (pack, count) => {
    const paths = readManifest(pack).categoryArtwork as string[]
    expect(paths).toHaveLength(count)
    expect(new Set(paths).size).toBe(count)
    expect([...paths].sort()).toEqual(packRelativeFiles(pack).filter(path => path.startsWith('category-art/')).sort())
    for (const path of paths) {
      expect(hasThemeAsset(toThemePath(pack, path))).toBe(true)
      expect(isSafeThemeAssetPath(toThemePath(pack, path))).toBe(true)
    }
  })
})
