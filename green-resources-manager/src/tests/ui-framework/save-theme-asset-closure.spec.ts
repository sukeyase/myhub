import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ICON_REGISTRY, ICON_KEYS } from '../../utils/iconRegistry'
import { FUTURE_THEME_ICON_KEYS, isSafeThemeAssetPath } from '../../utils/themeAssetContract'
import { BUILTIN_THEME_ASSETS } from '../../utils/themeAssetIndex'

const PUBLIC_ROOT = resolve(process.cwd(), 'public')
const THEMES_ROOT = resolve(PUBLIC_ROOT, 'themes')
const ALL_ICON_KEYS = [...new Set([...ICON_KEYS, ...FUTURE_THEME_ICON_KEYS])].sort()

const SAVE_ASSETS = [
  { pack: 'a', path: 'icons/core/save.svg', styleTarget: 'svg' },
  { pack: 'b', path: 'icons/save.svg', styleTarget: 'svg' },
  { pack: 'd', path: 'icons/compact/save.svg', styleTarget: 'g' },
  { pack: 'd', path: 'icons/decorated/save.svg', styleTarget: 'g' },
] as const

function walkFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = resolve(dir, entry.name)
    return entry.isDirectory() ? walkFiles(full) : [full]
  })
}

function expectedIconPaths(pack: 'a' | 'b' | 'd'): string[] {
  const registered = new Set<string>(ICON_KEYS)
  if (pack === 'a') {
    return ALL_ICON_KEYS.map((key) =>
      `icons/${registered.has(key) ? 'core' : 'future'}/${key}.svg`,
    ).sort()
  }
  if (pack === 'b') return ALL_ICON_KEYS.map((key) => `icons/${key}.svg`).sort()
  return [
    ...ALL_ICON_KEYS.map((key) => `icons/compact/${key}.svg`),
    ...ALL_ICON_KEYS.map((key) => `icons/decorated/${key}.svg`),
  ].sort()
}

function actualIconPaths(pack: 'a' | 'b' | 'd'): string[] {
  const packRoot = resolve(THEMES_ROOT, pack)
  return walkFiles(packRoot)
    .map((file) => relative(packRoot, file).split('\\').join('/'))
    .filter((path) => path.startsWith('icons/') && path.endsWith('.svg'))
    .sort()
}

function indexedIconPaths(pack: 'a' | 'b' | 'd'): string[] {
  return BUILTIN_THEME_ASSETS
    .filter((path) => path.startsWith(`themes/${pack}/icons/`))
    .map((path) => path.slice(`themes/${pack}/`.length))
    .sort()
}

function readManifest(pack: 'a' | 'b' | 'd'): Record<string, any> {
  return JSON.parse(readFileSync(resolve(THEMES_ROOT, pack, 'manifest.json'), 'utf8'))
}

function parseAttributes(source: string): Record<string, string> {
  return Object.fromEntries(
    [...source.matchAll(/([A-Za-z_:][A-Za-z0-9_.:-]*)\s*=\s*"([^"]*)"/g)].map((match) => [
      match[1],
      match[2],
    ]),
  )
}

function openingAttributes(source: string, tag: string): Record<string, string> {
  const match = source.match(new RegExp(`<${tag}\\b([^>]*)>`, 'i'))
  return parseAttributes(match?.[1] ?? '')
}

function shapeSignatures(source: string): string[] {
  return [...source.matchAll(/<(path|rect)\b([^>]*)>/gi)].map((match) => {
    const tag = match[1].toLowerCase()
    const attrs = parseAttributes(match[2])
    const keys = tag === 'path' ? ['d'] : ['x', 'y', 'width', 'height', 'rx']
    return [tag, ...keys.map((key) => attrs[key] ?? '')].join('|')
  })
}

function registeredSaveGeometry(): string[] {
  return ICON_REGISTRY.save.nodes.map((node) => {
    const attrs = node.attrs
    const keys = node.tag === 'path' ? ['d'] : ['x', 'y', 'width', 'height', 'rx']
    return [node.tag, ...keys.map((key) => String(attrs[key] ?? ''))].join('|')
  })
}

describe('save theme asset closure', () => {
  it('keeps the registered 75 core + 37 future icon paths consistent across disk and index', () => {
    expect(ICON_KEYS).toEqual(expect.arrayContaining(['save', 'more']))
    expect(ICON_KEYS).toHaveLength(75)
    expect(FUTURE_THEME_ICON_KEYS).toHaveLength(37)
    expect(ALL_ICON_KEYS).toHaveLength(112)

    const differences: string[] = []
    for (const pack of ['a', 'b', 'd'] as const) {
      const expected = expectedIconPaths(pack)
      const disk = actualIconPaths(pack)
      const indexed = indexedIconPaths(pack)
      if (JSON.stringify(disk) !== JSON.stringify(expected)) {
        differences.push(`${pack}: disk icon paths differ from the 112-key manifest contract`)
      }
      if (JSON.stringify(indexed) !== JSON.stringify(expected)) {
        differences.push(`${pack}: resolver index differs from the 112-key manifest contract`)
      }
      for (const path of expected) {
        if (!existsSync(resolve(THEMES_ROOT, pack, path))) differences.push(`${pack}/${path}: missing`)
        if (!BUILTIN_THEME_ASSETS.includes(`themes/${pack}/${path}`)) {
          differences.push(`${pack}/${path}: absent from BUILTIN_THEME_ASSETS`)
        }
      }
    }
    expect(differences).toEqual([])
  })

  it.each(SAVE_ASSETS)('$pack/$path is a safe 24x24 SVG with its approved theme stroke', (asset) => {
    const absolutePath = resolve(THEMES_ROOT, asset.pack, asset.path)
    expect(existsSync(absolutePath), `${asset.pack}/${asset.path} exists`).toBe(true)
    if (!existsSync(absolutePath)) return

    const source = readFileSync(absolutePath, 'utf8')
    const svg = openingAttributes(source, 'svg')
    const styled = openingAttributes(source, asset.styleTarget)

    expect(svg.viewBox).toBe('0 0 24 24')
    expect(svg.fill).toBe('none')
    expect(source).not.toMatch(/<\s*(script|foreignObject|image)\b/i)
    expect(source).not.toMatch(/\bon[a-z]+\s*=/i)
    expect([...source.matchAll(/\b(?:href|xlink:href)\s*=\s*"([^"]*)"/gi)].every((match) =>
      match[1].startsWith('#'),
    )).toBe(true)
    expect([...source.matchAll(/url\(\s*"?([^)'"\s]+)\s*"?\s*\)/gi)].every((match) =>
      match[1].startsWith('#'),
    )).toBe(true)
    expect(isSafeThemeAssetPath(`themes/${asset.pack}/${asset.path}`)).toBe(true)

    if (asset.pack === 'a') {
      expect(svg.color).toBe('#3976cf')
      expect(svg.stroke).toBe('currentColor')
      expect(svg['stroke-width']).toBe('1.8')
      expect(svg['stroke-linecap']).toBe('round')
      expect(svg['stroke-linejoin']).toBe('round')
    } else if (asset.pack === 'b') {
      expect(svg.stroke).toBe('#746858')
      expect(svg['stroke-width']).toBe('1.75')
      expect(svg['stroke-linecap']).toBe('round')
      expect(svg['stroke-linejoin']).toBe('round')
    } else if (asset.path.includes('/compact/')) {
      expect(styled.stroke).toBe('#4b86df')
      expect(styled['stroke-width']).toBe('1.75')
      expect(styled['stroke-linecap']).toBe('round')
      expect(styled['stroke-linejoin']).toBe('round')
    } else {
      expect(styled.stroke).toBe('url(#save-gradient)')
      expect(styled['stroke-width']).toBe('1.65')
      expect(styled['stroke-linecap']).toBe('round')
      expect(styled['stroke-linejoin']).toBe('round')
      expect(source).toContain('<stop stop-color="#5ea6f2"')
      expect(source).toContain('<stop offset="1" stop-color="#8175df"')
      expect(source).toContain('fill="#88bdf4"')
      expect(source).toContain('fill="#efa9c6"')
    }
  })

  it('uses the registered save outline in all four variants without changing its 24x24 geometry', () => {
    const expected = registeredSaveGeometry()
    expect(expected).toHaveLength(3)
    const missing = SAVE_ASSETS
      .filter((asset) => !existsSync(resolve(THEMES_ROOT, asset.pack, asset.path)))
      .map((asset) => `${asset.pack}/${asset.path}`)
    expect(missing).toEqual([])
    for (const asset of SAVE_ASSETS) {
      const absolutePath = resolve(THEMES_ROOT, asset.pack, asset.path)
      if (!existsSync(absolutePath)) continue
      const actual = shapeSignatures(readFileSync(absolutePath, 'utf8'))
      for (const signature of expected) {
        expect(actual.filter((candidate) => candidate === signature), `${asset.pack}/${asset.path}`).toHaveLength(1)
      }
    }
  })

  it('A manifest lists all 112 functional paths, including registered save', () => {
    const manifest = readManifest('a')
    const functional = manifest.files.functional as string[]
    expect(functional).toHaveLength(ALL_ICON_KEYS.length)
    expect(functional).toContain('icons/core/save.svg')
    expect([...functional].sort()).toEqual(expectedIconPaths('a'))
  })

  it('B manifest reports 112 functional icons without changing its heterogeneous schema', () => {
    const manifest = readManifest('b')
    expect(manifest.sourceIconCount).toBe(ICON_KEYS.length)
    expect(manifest.functionalIconCount).toBe(ALL_ICON_KEYS.length)
    expect(manifest.icons).toBeUndefined()
  })

  it('D manifest lists all 112 logical keys for both existing variants', () => {
    const manifest = readManifest('d')
    expect(manifest.icons.count).toBe(ALL_ICON_KEYS.length)
    expect(manifest.icons.keys).toHaveLength(ALL_ICON_KEYS.length)
    expect(manifest.icons.keys).toContain('save')
    expect([...manifest.icons.keys].sort()).toEqual(ALL_ICON_KEYS)
    expect(manifest.icons.variants).toEqual(['compact', 'decorated'])
  })

  it.each([
    ['a', 146],
    ['b', 147],
    ['d', 268],
  ] as const)('%s pack has the approved complete file count %i', (pack, count) => {
    expect(walkFiles(resolve(THEMES_ROOT, pack))).toHaveLength(count)
  })

  it('keeps the complete theme inventory at 561 files (553 retained + eight opt-in category illustrations)', () => {
    const total = (['a', 'b', 'd'] as const).reduce(
      (count, pack) => count + walkFiles(resolve(THEMES_ROOT, pack)).length,
      0,
    )
    expect(total).toBe(561)
    expect(BUILTIN_THEME_ASSETS).toHaveLength(561)
  })
})
