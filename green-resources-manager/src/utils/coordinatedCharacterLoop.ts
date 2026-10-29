import type { CharacterScenePack } from '../models/appearance'
import { hasThemeAsset } from './themeAssetIndex'
import { isSafeThemeAssetPath } from './themeAssetContract'

type Pair = readonly [number, number]
type Rect = readonly [number, number, number, number]

export interface CoordinatedCharacterPage {
  /** A page's unique identity is its trusted pack-local asset path. */
  readonly path: string
  readonly atlasSize: Pair
  readonly grid: Pair
  readonly firstFrame: number
  readonly frameCount: number
}
export interface CoordinatedCharacterTile {
  readonly id: string
  readonly rect: Rect
  readonly gutterPx: 2
  readonly cellSize: Pair
  readonly viewportRect: Rect
  readonly pages: readonly CoordinatedCharacterPage[]
}
export interface CoordinatedCharacterLoop {
  readonly schemaVersion: 1
  readonly kind: 'coordinated-loop'
  readonly pack: CharacterScenePack
  readonly sourceSize: readonly [360, 540]
  readonly frameCount: 96
  readonly durationMs: number
  readonly nominalIntervalMs: number
  readonly basePath: string
  readonly composite: 'plus-lighter-isolated'
  readonly tiles: readonly CoordinatedCharacterTile[]
  readonly groupClip: readonly [0, 0, 360, 540]
  readonly firstSample: 0
  readonly lastSample: 95
  readonly virtualEndpoint: Readonly<{ globalFrame: 96; reuseGlobalFrame: 0 }>
  readonly runtimeIntent: string
}

function deepFreeze<T extends object>(value: T): Readonly<T> {
  for (const child of Object.values(value as Record<string, unknown>)) {
    if (child !== null && typeof child === 'object') deepFreeze(child)
  }
  return Object.freeze(value)
}
type PageSpec = readonly [file: string, firstFrame: number, frameCount: number, grid: Pair]
type TileSpec = readonly [id: string, rect: Rect, pages: readonly PageSpec[]]
function makeLoop(pack: CharacterScenePack, durationMs: number, specs: readonly TileSpec[]): CoordinatedCharacterLoop {
  const prefix = `themes/${pack}/motion/coordinated-v1/`
  const loop: CoordinatedCharacterLoop = {
    schemaVersion: 1, kind: 'coordinated-loop', pack,
    sourceSize: [360, 540], frameCount: 96, durationMs, nominalIntervalMs: durationMs / 96,
    basePath: `${prefix}base.png`, composite: 'plus-lighter-isolated',
    tiles: specs.map(([id, rect, pages]): CoordinatedCharacterTile => {
      const cellSize: Pair = [rect[2] + 4, rect[3] + 4]
      return {
        id, rect, gutterPx: 2, cellSize,
        viewportRect: [rect[0] - 2, rect[1] - 2, cellSize[0], cellSize[1]] as Rect,
        pages: pages.map(([file, firstFrame, frameCount, grid]) => ({
          path: `${prefix}${file}`, grid, firstFrame, frameCount,
          atlasSize: [cellSize[0] * grid[0], cellSize[1] * grid[1]] as Pair,
        })),
      }
    }),
    groupClip: [0, 0, 360, 540], firstSample: 0, lastSample: 95,
    virtualEndpoint: { globalFrame: 96, reuseGlobalFrame: 0 },
    runtimeIntent: 'Shared startTime and global96 step phase; exactly one active page per tile; page0 only at reduced/static zero. Group opacity once.',
  }
  // Known literals only. Validation is deliberately deferred to decode attempts.
  return deepFreeze(loop)
}

export const COORDINATED_CHARACTER_LOOPS: Readonly<Record<CharacterScenePack, CoordinatedCharacterLoop>> = deepFreeze({
  a: makeLoop('a', 8000, [
    ['upper', [110, 3, 200, 137], [['upper-atlas.png', 0, 96, [8, 12]]]],
    ['middle', [0, 140, 360, 105], [['middle-0-atlas.png', 0, 48, [4, 12]], ['middle-1-atlas.png', 48, 48, [4, 12]]]],
    ['left', [0, 245, 145, 65], [['left-atlas.png', 0, 96, [8, 12]]]],
    ['right', [265, 245, 95, 110], [['right-atlas.png', 0, 96, [8, 12]]]],
  ]),
  b: makeLoop('b', 6000, [
    ['body', [119, 16, 118, 247], [['body-atlas.png', 0, 96, [12, 8]]]],
  ]),
  d: makeLoop('d', 8000, [
    ['upper', [120, 8, 126, 196], [['upper-atlas.png', 0, 96, [12, 8]]]],
    ['skirt', [116, 218, 42, 95], [['skirt-atlas.png', 0, 96, [12, 8]]]],
  ]),
})

function dataProperties(value: object): boolean {
  return Object.getOwnPropertySymbols(value).length === 0
    && Object.values(Object.getOwnPropertyDescriptors(value)).every(property => 'value' in property)
}
function record(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return (prototype === null || prototype === Object.prototype) && dataProperties(value)
}
function array(value: unknown): value is unknown[] {
  return Array.isArray(value) && value.length <= 96 && Object.getPrototypeOf(value) === Array.prototype && dataProperties(value)
}
function integer(value: unknown): value is number { return typeof value === 'number' && Number.isInteger(value) }
function tuple(value: unknown, length: 2): value is [number, number]
function tuple(value: unknown, length: 4): value is [number, number, number, number]
function tuple(value: unknown, length: 2 | 4): value is number[] {
  return array(value) && value.length === length && Array.from(value).every(integer)
}
function asset(value: unknown, pack: CharacterScenePack): value is string {
  if (typeof value !== 'string') return false
  const prefix = `themes/${pack}/motion/coordinated-v1/`
  return value.startsWith(prefix) && /^[a-z0-9]+(?:-[a-z0-9]+)*\.png$/.test(value.slice(prefix.length))
    && isSafeThemeAssetPath(value) && hasThemeAsset(value)
}

/** Fail closed without throwing, including malformed/accessor-bearing inputs. */
export function validateCoordinatedCharacterLoop(input: unknown): input is CoordinatedCharacterLoop {
  try {
    if (!record(input)) return false
    const pack = input.pack
    if (pack !== 'a' && pack !== 'b' && pack !== 'd') return false
    if (input.schemaVersion !== 1 || input.kind !== 'coordinated-loop' || input.composite !== 'plus-lighter-isolated') return false
    if (!tuple(input.sourceSize, 2) || input.sourceSize[0] !== 360 || input.sourceSize[1] !== 540 || input.frameCount !== 96) return false
    if (typeof input.durationMs !== 'number' || !Number.isFinite(input.durationMs) || input.durationMs !== (pack === 'b' ? 6000 : 8000)) return false
    if (input.nominalIntervalMs !== input.durationMs / 96 || !asset(input.basePath, pack)) return false
    if (!tuple(input.groupClip, 4) || input.groupClip.some((value, index) => value !== [0, 0, 360, 540][index])) return false
    if (input.firstSample !== 0 || input.lastSample !== 95 || !record(input.virtualEndpoint)
      || input.virtualEndpoint.globalFrame !== 96 || input.virtualEndpoint.reuseGlobalFrame !== 0) return false
    if (typeof input.runtimeIntent !== 'string' || input.runtimeIntent.length > 512) return false
    if (!array(input.tiles) || input.tiles.length === 0 || input.tiles.length > 16) return false
    const ids = new Set<string>(), paths = new Set<string>([input.basePath]), rects: Rect[] = []
    for (const tile of input.tiles) {
      if (!record(tile) || typeof tile.id !== 'string' || !/^[a-z][a-z0-9-]{0,47}$/.test(tile.id) || ids.has(tile.id)) return false
      ids.add(tile.id)
      if (!tuple(tile.rect, 4) || tile.gutterPx !== 2 || !tuple(tile.cellSize, 2) || !tuple(tile.viewportRect, 4)) return false
      const [x, y, width, height] = tile.rect
      if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 360 || y + height > 540) return false
      if (rects.some(([rx, ry, rw, rh]) => x < rx + rw && rx < x + width && y < ry + rh && ry < y + height)) return false
      rects.push(tile.rect)
      if (tile.cellSize[0] !== width + 4 || tile.cellSize[1] !== height + 4) return false
      if (tile.viewportRect[0] !== x - 2 || tile.viewportRect[1] !== y - 2
        || tile.viewportRect[2] !== width + 4 || tile.viewportRect[3] !== height + 4) return false
      if (!array(tile.pages) || tile.pages.length === 0 || tile.pages.length > 16) return false
      const coverage = Array<number>(96).fill(0)
      for (const page of tile.pages) {
        if (!record(page) || !asset(page.path, pack) || paths.has(page.path)) return false
        paths.add(page.path)
        if (!tuple(page.atlasSize, 2) || !tuple(page.grid, 2) || !integer(page.firstFrame) || !integer(page.frameCount)) return false
        if (page.firstFrame < 0 || page.frameCount <= 0 || page.firstFrame + page.frameCount > 96) return false
        if (page.grid.some(value => value <= 0 || value > 96) || page.frameCount > page.grid[0] * page.grid[1]) return false
        if (page.atlasSize.some(value => value <= 0 || value > 2048)
          || page.atlasSize[0] !== tile.cellSize[0] * page.grid[0] || page.atlasSize[1] !== tile.cellSize[1] * page.grid[1]) return false
        for (let frame = page.firstFrame; frame < page.firstFrame + page.frameCount; frame++) coverage[frame] = (coverage[frame] ?? 0) + 1
      }
      if (coverage.some(count => count !== 1)) return false
    }
    return true
  } catch { return false }
}

/** Includes base once, then every page once, in frozen declaration order. */
export function coordinatedLoopAssetPaths(loop: CoordinatedCharacterLoop): string[] {
  if (!validateCoordinatedCharacterLoop(loop)) return []
  return [loop.basePath, ...loop.tiles.flatMap(tile => tile.pages.map(page => page.path))]
}

/** 97 global steps, with inactive pages invisible and the endpoint at frame0. */
export function coordinatedPageKeyframes(loop: CoordinatedCharacterLoop, page: CoordinatedCharacterPage): Keyframe[] {
  if (!validateCoordinatedCharacterLoop(loop) || !record(page)) return []
  const owned = loop.tiles.flatMap(tile => tile.pages).find(candidate => candidate.path === page.path)
  if (!owned || owned.firstFrame !== page.firstFrame || owned.frameCount !== page.frameCount
    || !tuple(page.grid, 2) || !tuple(page.atlasSize, 2)
    || owned.grid.some((value, index) => value !== page.grid[index])
    || owned.atlasSize.some((value, index) => value !== page.atlasSize[index])) return []
  return Array.from({ length: 97 }, (_, index) => {
    const frame = index % 96
    const active = frame >= owned.firstFrame && frame < owned.firstFrame + owned.frameCount
    const local = active ? frame - owned.firstFrame : 0
    return {
      offset: index / 96, opacity: active ? 1 : 0, easing: 'steps(1,end)',
      transform: active ? `translate(${-(local % owned.grid[0]) * 100 / owned.grid[0]}%, ${-Math.floor(local / owned.grid[0]) * 100 / owned.grid[1]}%)` : 'translate(0%, 0%)',
    }
  })
}
