import { describe, expect, it } from 'vitest'
import {
  COORDINATED_CHARACTER_LOOPS,
  coordinatedLoopAssetPaths,
  coordinatedPageKeyframes,
  validateCoordinatedCharacterLoop,
  type CoordinatedCharacterPage,
} from '../utils/coordinatedCharacterLoop'

type Pack = 'a' | 'b' | 'd'
type LoopMutation = (candidate: Record<string, unknown>) => void
type PageExpectation = readonly [string, readonly [number, number], readonly [number, number], number, number]
type TileExpectation = readonly [
  string,
  readonly [number, number, number, number],
  readonly [number, number],
  readonly [number, number, number, number],
  readonly PageExpectation[],
]

const PACKS = ['a', 'b', 'd'] as const

const EXPECTED_TILES: Record<Pack, readonly TileExpectation[]> = {
  a: [
    ['upper', [110, 3, 200, 137], [204, 141], [108, 1, 204, 141], [
      ['themes/a/motion/coordinated-v1/upper-atlas.png', [1632, 1692], [8, 12], 0, 96],
    ]],
    ['middle', [0, 140, 360, 105], [364, 109], [-2, 138, 364, 109], [
      ['themes/a/motion/coordinated-v1/middle-0-atlas.png', [1456, 1308], [4, 12], 0, 48],
      ['themes/a/motion/coordinated-v1/middle-1-atlas.png', [1456, 1308], [4, 12], 48, 48],
    ]],
    ['left', [0, 245, 145, 65], [149, 69], [-2, 243, 149, 69], [
      ['themes/a/motion/coordinated-v1/left-atlas.png', [1192, 828], [8, 12], 0, 96],
    ]],
    ['right', [265, 245, 95, 110], [99, 114], [263, 243, 99, 114], [
      ['themes/a/motion/coordinated-v1/right-atlas.png', [792, 1368], [8, 12], 0, 96],
    ]],
  ],
  b: [
    ['body', [119, 16, 118, 247], [122, 251], [117, 14, 122, 251], [
      ['themes/b/motion/coordinated-v1/body-atlas.png', [1464, 2008], [12, 8], 0, 96],
    ]],
  ],
  d: [
    ['upper', [120, 8, 126, 196], [130, 200], [118, 6, 130, 200], [
      ['themes/d/motion/coordinated-v1/upper-atlas.png', [1560, 1600], [12, 8], 0, 96],
    ]],
    ['skirt', [116, 218, 42, 95], [46, 99], [114, 216, 46, 99], [
      ['themes/d/motion/coordinated-v1/skirt-atlas.png', [552, 792], [12, 8], 0, 96],
    ]],
  ],
}

const EXPECTED_PATHS: Record<Pack, readonly string[]> = {
  a: [
    'themes/a/motion/coordinated-v1/base.png',
    'themes/a/motion/coordinated-v1/upper-atlas.png',
    'themes/a/motion/coordinated-v1/middle-0-atlas.png',
    'themes/a/motion/coordinated-v1/middle-1-atlas.png',
    'themes/a/motion/coordinated-v1/left-atlas.png',
    'themes/a/motion/coordinated-v1/right-atlas.png',
  ],
  b: [
    'themes/b/motion/coordinated-v1/base.png',
    'themes/b/motion/coordinated-v1/body-atlas.png',
  ],
  d: [
    'themes/d/motion/coordinated-v1/base.png',
    'themes/d/motion/coordinated-v1/upper-atlas.png',
    'themes/d/motion/coordinated-v1/skirt-atlas.png',
  ],
}

function recordValue(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Expected a record')
  }
  return value as Record<string, unknown>
}

function arrayValue(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new TypeError('Expected an array')
  return value
}

function mutableLoop(pack: Pack): Record<string, unknown> {
  const serialized = JSON.stringify(COORDINATED_CHARACTER_LOOPS[pack])
  if (typeof serialized !== 'string') throw new TypeError('Could not clone the known loop')
  const copy: unknown = JSON.parse(serialized)
  return recordValue(copy)
}

function expectRejected(input: unknown): void {
  let result: boolean | undefined
  expect(() => { result = validateCoordinatedCharacterLoop(input) }).not.toThrow()
  expect(result).toBe(false)
}

function expectDeepFrozen(value: unknown): void {
  if (value === null || typeof value !== 'object') return
  expect(Object.isFrozen(value)).toBe(true)
  for (const child of Object.values(value)) expectDeepFrozen(child)
}

describe('coordinated character loop constants', () => {
  it.each(PACKS)('%s exposes the contracted immutable loop geometry and pages', pack => {
    const loop = COORDINATED_CHARACTER_LOOPS[pack]
    const durationMs = pack === 'b' ? 6000 : 8000
    expect(loop).toMatchObject({
      schemaVersion: 1,
      kind: 'coordinated-loop',
      pack,
      sourceSize: [360, 540],
      frameCount: 96,
      durationMs,
      nominalIntervalMs: pack === 'b' ? 62.5 : 83.33333333333333,
      basePath: `themes/${pack}/motion/coordinated-v1/base.png`,
      composite: 'plus-lighter-isolated',
      groupClip: [0, 0, 360, 540],
      firstSample: 0,
      lastSample: 95,
      virtualEndpoint: { globalFrame: 96, reuseGlobalFrame: 0 },
    })
    expect(loop.tiles.map(tile => [
      tile.id,
      tile.rect,
      tile.cellSize,
      tile.viewportRect,
      tile.pages.map(page => [page.path, page.atlasSize, page.grid, page.firstFrame, page.frameCount]),
    ])).toEqual(EXPECTED_TILES[pack])
    for (const tile of loop.tiles) expect(tile.gutterPx).toBe(2)
    expectDeepFrozen(loop)
    expect(validateCoordinatedCharacterLoop(loop)).toBe(true)
  })

  it('freezes the top-level package table and every nested loop value', () => {
    expectDeepFrozen(COORDINATED_CHARACTER_LOOPS)
  })

  it.each(PACKS)('%s lists its exact base and atlas paths once in declaration order', pack => {
    const paths = coordinatedLoopAssetPaths(COORDINATED_CHARACTER_LOOPS[pack])
    expect(paths).toEqual(EXPECTED_PATHS[pack])
    expect(new Set(paths).size).toBe(paths.length)
  })
})

describe('coordinated loop validation', () => {
  it.each(PACKS)('accepts the known %s loop through the unknown-input type guard', pack => {
    const input: unknown = COORDINATED_CHARACTER_LOOPS[pack]
    expect(validateCoordinatedCharacterLoop(input)).toBe(true)
  })

  it('fails closed on non-record and inherited inputs', () => {
    expectRejected(null)
    expectRejected([])
    expectRejected(new Date(0))
    expectRejected(Object.create({ pack: 'a' }) as unknown)
  })

  const invalidScalars: readonly { label: string; mutate: LoopMutation }[] = [
    { label: 'unknown pack', mutate: loop => { loop.pack = 'x' } },
    { label: 'wrong schema version', mutate: loop => { loop.schemaVersion = 2 } },
    { label: 'non-finite duration', mutate: loop => { loop.durationMs = Number.POSITIVE_INFINITY } },
    { label: 'wrong package duration', mutate: loop => { loop.durationMs = 6000 } },
    { label: 'wrong nominal interval', mutate: loop => { loop.nominalIntervalMs = 1 } },
    { label: 'oversized runtime intent', mutate: loop => { loop.runtimeIntent = 'x'.repeat(513) } },
  ]
  it.each(invalidScalars)('rejects $label without throwing', ({ mutate }) => {
    const candidate = mutableLoop('a')
    mutate(candidate)
    expectRejected(candidate)
  })

  it('rejects accessor-bearing and symbol-bearing records without evaluating getters', () => {
    let getterCalls = 0
    const accessorInput = Object.create(null) as Record<string, unknown>
    Object.defineProperty(accessorInput, 'pack', {
      enumerable: true,
      get() {
        getterCalls += 1
        throw new Error('accessor must not be evaluated')
      },
    })
    expectRejected(accessorInput)
    expect(getterCalls).toBe(0)

    const symbolInput = mutableLoop('a')
    Object.defineProperty(symbolInput, Symbol('hidden'), { value: true })
    expectRejected(symbolInput)
  })

  it('rejects sparse and malformed fixed tuples', () => {
    const candidate = mutableLoop('a')
    const sparseSize = new Array<unknown>(2)
    sparseSize[1] = 540
    candidate.sourceSize = sparseSize
    expectRejected(candidate)

    const malformed = mutableLoop('a')
    malformed.groupClip = [0, 0, 360]
    expectRejected(malformed)
  })

  const invalidGeometry: readonly { label: string; mutate: LoopMutation }[] = [
    { label: 'out-of-bounds tile rectangle', mutate: loop => {
      const tile = recordValue(arrayValue(loop.tiles)[0])
      tile.rect = [359, 0, 2, 10]
    } },
    { label: 'overlapping tile rectangles', mutate: loop => {
      const tiles = arrayValue(loop.tiles)
      recordValue(tiles[1]).rect = [110, 3, 200, 137]
    } },
    { label: 'duplicate tile identifiers', mutate: loop => {
      const tiles = arrayValue(loop.tiles)
      recordValue(tiles[1]).id = recordValue(tiles[0]).id
    } },
    { label: 'a page coverage gap or overlap', mutate: loop => {
      const middle = recordValue(arrayValue(loop.tiles)[1])
      recordValue(arrayValue(middle.pages)[1]).firstFrame = 47
    } },
    { label: 'an unsafe page path', mutate: loop => {
      const middle = recordValue(arrayValue(loop.tiles)[1])
      recordValue(arrayValue(middle.pages)[1]).path = 'themes/a/motion/coordinated-v1/../escape.png'
    } },
    { label: 'duplicate page paths', mutate: loop => {
      const middle = recordValue(arrayValue(loop.tiles)[1])
      const pages = arrayValue(middle.pages)
      recordValue(pages[1]).path = recordValue(pages[0]).path
    } },
    { label: 'incorrect atlas dimensions', mutate: loop => {
      const tile = recordValue(arrayValue(loop.tiles)[0])
      recordValue(arrayValue(tile.pages)[0]).atlasSize = [1, 1]
    } },
    { label: 'atlas dimensions above the supported limit', mutate: loop => {
      const tile = recordValue(arrayValue(loop.tiles)[0])
      recordValue(arrayValue(tile.pages)[0]).atlasSize = [2049, 1692]
    } },
  ]
  it.each(invalidGeometry)('rejects $label without throwing', ({ mutate }) => {
    const candidate = mutableLoop('a')
    mutate(candidate)
    expectRejected(candidate)
  })
})

describe('coordinated page keyframes', () => {
  it.each(PACKS)('%s produces 97 discrete samples with one page visible per tile', pack => {
    const loop = COORDINATED_CHARACTER_LOOPS[pack]
    for (const tile of loop.tiles) {
      const pageFrames = tile.pages.map(page => coordinatedPageKeyframes(loop, page))
      expect(pageFrames.every(frames => frames.length === 97)).toBe(true)
      expect(pageFrames.every(frames => frames.every(frame => frame.easing === 'steps(1,end)'))).toBe(true)
      for (let sample = 0; sample < 96; sample++) {
        expect(
          pageFrames.filter(frames => frames[sample]?.opacity === 1).length,
          `${pack}/${tile.id} has one visible page at global frame ${sample}`,
        ).toBe(1)
      }
      for (const frames of pageFrames) {
        expect(frames[96]).toMatchObject({
          offset: 1,
          opacity: frames[0]?.opacity,
          transform: frames[0]?.transform,
          easing: frames[0]?.easing,
        })
      }
    }

    const firstPage = loop.tiles[0]!.pages[0]!
    const frames = coordinatedPageKeyframes(loop, firstPage)
    expect([frames[0]?.offset, frames[48]?.offset, frames[95]?.offset, frames[96]?.offset])
      .toEqual([0, 0.5, 0.9895833333333334, 1])
    expect(frames[0]).toMatchObject({ opacity: 1, transform: 'translate(0%, 0%)' })
    expect(frames[1]?.transform).toBe(pack === 'a' ? 'translate(-12.5%, 0%)' : 'translate(-8.333333333333334%, 0%)')
  })

  it('switches A middle pages exclusively at 47/48 and reuses page zero at 95/96', () => {
    const loop = COORDINATED_CHARACTER_LOOPS.a
    const middle = loop.tiles.find(tile => tile.id === 'middle')
    if (!middle) throw new Error('A middle tile is missing')
    const firstPage = middle.pages[0]!
    const secondPage = middle.pages[1]!
    const firstFrames = coordinatedPageKeyframes(loop, firstPage)
    const secondFrames = coordinatedPageKeyframes(loop, secondPage)

    expect(firstFrames[47]).toMatchObject({
      offset: 0.4895833333333333, opacity: 1, easing: 'steps(1,end)',
      transform: 'translate(-75%, -91.66666666666667%)',
    })
    expect(firstFrames[48]).toMatchObject({ offset: 0.5, opacity: 0, transform: 'translate(0%, 0%)' })
    expect(secondFrames[47]).toMatchObject({ offset: 0.4895833333333333, opacity: 0, transform: 'translate(0%, 0%)' })
    expect(secondFrames[48]).toMatchObject({ offset: 0.5, opacity: 1, transform: 'translate(0%, 0%)' })
    expect(secondFrames[95]).toMatchObject({
      offset: 0.9895833333333334, opacity: 1, easing: 'steps(1,end)',
      transform: 'translate(-75%, -91.66666666666667%)',
    })
    expect(firstFrames[96]).toMatchObject({ offset: 1, opacity: 1, transform: 'translate(0%, 0%)' })
    expect(secondFrames[96]).toMatchObject({ offset: 1, opacity: 0, transform: 'translate(0%, 0%)' })
  })

  it('accepts a page with matching data and rejects unknown or tampered page metadata', () => {
    const loop = COORDINATED_CHARACTER_LOOPS.a
    const page = loop.tiles[0]!.pages[0]!
    const serializedPage = JSON.stringify(page)
    if (typeof serializedPage !== 'string') throw new TypeError('Could not clone the known page')
    const matchingCopy: CoordinatedCharacterPage = JSON.parse(serializedPage) as CoordinatedCharacterPage
    expect(coordinatedPageKeyframes(loop, matchingCopy)).toEqual(coordinatedPageKeyframes(loop, page))

    const foreignPage = COORDINATED_CHARACTER_LOOPS.b.tiles[0]!.pages[0]!
    expect(coordinatedPageKeyframes(loop, foreignPage)).toEqual([])
    expect(coordinatedPageKeyframes(loop, {
      ...page,
      path: 'themes/a/motion/coordinated-v1/not-a-page.png',
    })).toEqual([])
    expect(coordinatedPageKeyframes(loop, { ...page, firstFrame: page.firstFrame + 1 })).toEqual([])
    expect(coordinatedPageKeyframes(loop, { ...page, atlasSize: [1, 1] })).toEqual([])
  })
})
