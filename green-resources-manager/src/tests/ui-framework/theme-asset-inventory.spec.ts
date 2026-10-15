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
import { BUILTIN_THEME_ASSETS, hasThemeAsset } from '../../utils/themeAssetIndex'
import { FUTURE_THEME_ICON_KEYS, isSafeThemeAssetPath } from '../../utils/themeAssetContract'
import { ICON_KEYS } from '../../utils/iconRegistry'
import { resolveRuntimeThemeIcon } from '../../utils/themeRuntime'

const PUBLIC_ROOT = resolve(process.cwd(), 'public')
const THEMES_ROOT = resolve(PUBLIC_ROOT, 'themes')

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
  return out
}

// ---------------------------------------------------------------------------
// 一、磁盘与索引
// ---------------------------------------------------------------------------

describe('theme asset inventory — 磁盘与冻结索引', () => {
  it('A 必须 146 项、B 147 项、D 270 项、总计 563 项', () => {
    const a = diskThemePaths('a')
    const b = diskThemePaths('b')
    const d = diskThemePaths('d')
    expect(a).toHaveLength(146)
    expect(b).toHaveLength(147)
    expect(d).toHaveLength(270)
    expect(a.length + b.length + d.length).toBe(563)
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

  it('A 总数：112 功能图标 + 25 SVG 非图标 + 6 PNG + 2 category illustrations + manifest = 146', () => {
    const m = readManifest('a')
    const functional = (m.files.functional as string[]).length
    const artifacts = (m.files.artifacts as string[]).length
    const raster = (m.files.raster as Array<{ file: string }>).length
    expect(functional).toBe(112)
    expect(artifacts).toBe(25)
    expect(raster).toBe(6)
    expect(functional + artifacts + raster + m.categoryArtwork.length + 1).toBe(146) // + manifest.json
    expect(packRelativeFiles('a')).toHaveLength(146)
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

  it('B 总数：112 图标 + 34 非图标资产 + manifest = 147', () => {
    const m = readManifest('b')
    const assets = m.assets
    const iconCount = packRelativeFiles('b').filter((p) => p.startsWith('icons/') && p.endsWith('.svg')).length
    const nonIcon =
      assets.logos.length + assets.emptyStates.length + assets.covers.length + assets.decor.length +
      assets.rasterBackgrounds.length + m.categoryArtwork.length
    expect(iconCount).toBe(112)
    expect(nonIcon).toBe(34)
    expect(iconCount + nonIcon + 1).toBe(147) // + manifest.json
    expect(packRelativeFiles('b')).toHaveLength(147)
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

  it('D 总数：224 图标 + 45 非图标资产 + manifest = 270', () => {
    const m = readManifest('d')
    const iconCount = packRelativeFiles('d').filter((p) => p.startsWith('icons/') && p.endsWith('.svg')).length
    const nonIcon = m.logo.length + m.emptyStates.length + m.covers.length + m.decorations.length + m.raster.length + m.categoryArtwork.length + m.experimentalCharacterMotion.layers.length
    expect(iconCount).toBe(224)
    expect(nonIcon).toBe(45)
    expect(iconCount + nonIcon + 1).toBe(270) // + manifest.json
    expect(packRelativeFiles('d')).toHaveLength(270)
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
    const expected = { a: 8, b: 8, d: 14 } as const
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
    expect(total).toBe(563)
    expect(BUILTIN_THEME_ASSETS.length).toBe(563)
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
