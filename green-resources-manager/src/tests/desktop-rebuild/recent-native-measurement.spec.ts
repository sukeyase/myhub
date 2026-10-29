// @vitest-environment node
import { createRequire } from 'node:module'
import * as path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const require = createRequire(import.meta.url)
const measurement = require(path.join(APP_ROOT, 'scripts', 'qa', 'measure-recent-native.cjs')) as {
  APP_ROOT: string
  APP_PAGE_PATH: string
  TEMP_DATA_ROOT: string
  USER_DATA_ROOT: string
  main: (argv: string[], dependencies?: { executeRun?: (input: unknown) => Promise<unknown> }) => Promise<{ status: string }>
  parseInvocation: (argv: string[]) => { status: string; evidenceSlug?: string }
  validateManifest: (manifest: Record<string, unknown>, now?: number) => Record<string, unknown>
  validateWebSocketUrl: (value: string) => string
  selectUniquePageTarget: (targets: Array<Record<string, unknown>>) => { id: string; url: string }
  verifyProcessIdentity: (manifest: Record<string, unknown>, metadata: Record<string, unknown>) => boolean
  adjustedBounds: (
    bounds: Record<string, unknown>,
    current: { width: number; height: number },
    target: { width: number; height: number },
  ) => Record<string, unknown>
  geometryFailures: (snapshot: Record<string, unknown>, expected: { width: number; height: number }) => string[]
  assertGeometry: (snapshot: Record<string, unknown>, expected: { width: number; height: number }) => { status: string }
  withBoundsRestored: (
    originalBounds: Record<string, unknown>,
    work: () => Promise<unknown>,
    restore: (bounds: Record<string, unknown>) => Promise<void>,
    onWorkError?: (error: Error) => Promise<void>,
  ) => Promise<unknown>
}

type ExpectedViewport = { width: number; height: number }

function manifest(now: number): Record<string, unknown> {
  return {
    schemaVersion: 1,
    purpose: 'recent-native-measurement',
    pid: 1234,
    port: 49269,
    appRoot: measurement.APP_ROOT,
    tempDataRoot: measurement.TEMP_DATA_ROOT,
    userDataRoot: measurement.USER_DATA_ROOT,
    createdAt: new Date(now).toISOString(),
  }
}

function rect(left: number, top: number, width: number, height: number) {
  return { left, top, right: left + width, bottom: top + height, width, height }
}

function geometrySnapshot(options: {
  availableWidth?: number
  columnCount?: number
  documentScrollWidth?: number
  cardOutsideGrid?: boolean
} = {}): Record<string, unknown> {
  const availableWidth = options.availableWidth ?? 520
  const columnCount = options.columnCount ?? 2
  const contentLeft = 20
  const contentRight = contentLeft + availableWidth
  const gap = 20
  const cardWidth = (availableWidth - (columnCount > 1 ? gap : 0)) / columnCount
  const cards = Array.from({ length: 6 }, (_, index) => {
    const column = index % columnCount
    const row = Math.floor(index / columnCount)
    const left = contentLeft + column * (cardWidth + gap) + (options.cardOutsideGrid && index === 0 ? -8 : 0)
    const top = 40 + row * 250
    return {
      rect: rect(left, top, cardWidth, 220),
      image: { complete: true, naturalWidth: 1254, rect: rect(left, top, cardWidth, 120) },
      title: { rect: rect(left + 12, top + 130, cardWidth - 24, 22), scrollWidth: cardWidth + 30, clientWidth: cardWidth - 24 },
    }
  })
  return {
    pageUrl: pathToFileURL(measurement.APP_PAGE_PATH).href + '#/recent',
    recentPresent: true,
    viewport: { width: 957, height: 760, devicePixelRatio: 1.25 },
    grid: {
      rect: rect(contentLeft, 24, availableWidth, 700),
      availableWidth,
      contentLeft,
      contentRight,
      templateColumns: columnCount === 1 ? String(availableWidth) + 'px' : '250px 250px',
      columnCount,
      columnPositions: columnCount === 1 ? [contentLeft] : [contentLeft, contentLeft + cardWidth + gap],
    },
    cardCount: cards.length,
    cards,
    scroll: {
      document: { scrollWidth: options.documentScrollWidth ?? 957, clientWidth: 957 },
      body: { scrollWidth: options.documentScrollWidth ?? 957, clientWidth: 957 },
      recent: { scrollWidth: 957, clientWidth: 957 },
      content: { scrollWidth: 957, clientWidth: 957 },
      grid: { scrollWidth: 957, clientWidth: 957 },
    },
  }
}

describe('Recent native measurement tool', () => {
  it('stays inert when --run is absent', async () => {
    const executeRun = vi.fn(async () => ({ status: 'complete' }))
    await expect(measurement.main([], { executeRun })).resolves.toEqual({
      status: 'disabled',
      runner: 'recent-native-measurement',
    })
    await expect(measurement.main(['--evidence', 'no-run'], { executeRun })).resolves.toMatchObject({
      status: 'disabled',
    })
    expect(executeRun).not.toHaveBeenCalled()
  })

  it('accepts only a fresh lowercase evidence slug when explicitly activated', () => {
    expect(measurement.parseInvocation(['--run', '--evidence', 'recent-narrow-r1'])).toEqual({
      status: 'run',
      evidenceSlug: 'recent-narrow-r1',
    })
    expect(() => measurement.parseInvocation(['--run', '--evidence', '../outside'])).toThrow('INVALID_EVIDENCE_SLUG')
    expect(() => measurement.parseInvocation(['--run', '--evidence', 'Recent-Narrow'])).toThrow('INVALID_EVIDENCE_SLUG')
    expect(() => measurement.parseInvocation(['--run', '--evidence', 'safe', '--port', '49268'])).toThrow('INVALID_ARGUMENTS')
  })

  it('rejects non-loopback or wrong-port CDP URLs and a manifest for another profile', () => {
    expect(() => measurement.validateWebSocketUrl('ws://example.com:49269/devtools/page/1')).toThrow('CDP_WEBSOCKET_URL_INVALID')
    expect(() => measurement.validateWebSocketUrl('ws://127.0.0.1:49268/devtools/page/1')).toThrow('CDP_WEBSOCKET_URL_INVALID')
    const now = Date.now()
    const wrongProfile = { ...manifest(now), userDataRoot: path.join(path.dirname(measurement.USER_DATA_ROOT), 'other-profile') }
    expect(() => measurement.validateManifest(wrongProfile, now)).toThrow('MANIFEST_SCOPE_MISMATCH')
    const wrongPort = { ...manifest(now), port: 49268 }
    expect(() => measurement.validateManifest(wrongPort, now)).toThrow('MANIFEST_SCOPE_MISMATCH')
  })

  it('selects only the unique exact application file page and permits a route hash', () => {
    const url = pathToFileURL(measurement.APP_PAGE_PATH).href + '#/recent'
    const selected = measurement.selectUniquePageTarget([
      {
        id: 'unrelated',
        type: 'page',
        url: 'file:///C:/unrelated/index.html',
        webSocketDebuggerUrl: 'ws://127.0.0.1:49269/devtools/page/unrelated',
      },
      {
        id: 'devtools',
        type: 'other',
        url: 'devtools://devtools/bundled/inspector.html',
        webSocketDebuggerUrl: 'ws://127.0.0.1:49269/devtools/page/devtools',
      },
      {
        id: 'application',
        type: 'page',
        url,
        webSocketDebuggerUrl: 'ws://127.0.0.1:49269/devtools/page/application',
      },
    ])
    expect(selected).toMatchObject({ id: 'application', url })
    expect(() => measurement.selectUniquePageTarget([
      { id: 'one', type: 'page', url, webSocketDebuggerUrl: 'ws://127.0.0.1:49269/devtools/page/one' },
      { id: 'two', type: 'page', url, webSocketDebuggerUrl: 'ws://127.0.0.1:49269/devtools/page/two' },
    ])).toThrow('APP_PAGE_TARGET_NOT_UNIQUE')
  })

  it('validates the fixed session manifest and rejects stale timestamps', () => {
    const now = Date.now()
    expect(measurement.validateManifest(manifest(now), now).pid).toBe(1234)
    expect(() => measurement.validateManifest(manifest(now - 86_400_000), now)).toThrow('MANIFEST_TIME_INVALID')
    expect(() => measurement.validateManifest({ ...manifest(now), extra: true }, now)).toThrow('INVALID_MANIFEST')
  })

  it('requires the exact manifest process to own the fixed CDP port', () => {
    const session = manifest(Date.now())
    const metadata = {
      listeners: [{ localAddress: '127.0.0.1', processId: 1234 }],
      process: {
        processId: 1234,
        name: 'electron.exe',
        commandLine: 'electron.exe "' + path.join(measurement.APP_ROOT, 'electron', 'main.js') +
          '" --user-data-dir="' + measurement.USER_DATA_ROOT + '"',
      },
    }
    expect(measurement.verifyProcessIdentity(session, metadata)).toBe(true)
    expect(() => measurement.verifyProcessIdentity(session, {
      ...metadata,
      listeners: [{ localAddress: '0.0.0.0', processId: 1234 }],
    }))
      .toThrow('PROCESS_IDENTITY_MISMATCH')
  })

  it('derives native bounds correction from measured CSS viewport deltas', () => {
    expect(measurement.adjustedBounds(
      { left: 60, top: 40, width: 1200, height: 820, windowState: 'normal' },
      { width: 1188, height: 760 },
      { width: 1180, height: 760 },
    )).toEqual({ left: 60, top: 40, width: 1192, height: 820, windowState: 'normal' })
  })

  it('rejects a single-column grid when the measured grid itself is wide enough for two cards', () => {
    const snapshot = geometrySnapshot({ availableWidth: 420, columnCount: 1 })
    expect(measurement.geometryFailures(snapshot, { width: 957, height: 760 })).toContain('WIDE_GRID_SINGLE_COLUMN')
    expect(() => measurement.assertGeometry(snapshot, { width: 957, height: 760 })).toThrow('GEOMETRY_ASSERTION_FAILED')
  })

  it('accepts a measured two-column grid and a narrow single-column grid', () => {
    const expected: ExpectedViewport = { width: 957, height: 760 }
    expect(measurement.assertGeometry(geometrySnapshot({ availableWidth: 520, columnCount: 2 }), expected)).toEqual({
      status: 'pass',
      failures: [],
    })
    expect(measurement.assertGeometry(geometrySnapshot({ availableWidth: 360, columnCount: 1 }), expected)).toEqual({
      status: 'pass',
      failures: [],
    })
  })

  it('reports document horizontal overflow and cards that cross the measured grid boundary', () => {
    const overflow = measurement.geometryFailures(
      geometrySnapshot({ availableWidth: 520, columnCount: 2, documentScrollWidth: 1000 }),
      { width: 957, height: 760 },
    )
    expect(overflow).toContain('DOCUMENT_HORIZONTAL_OVERFLOW')
    const outOfBounds = measurement.geometryFailures(
      geometrySnapshot({ availableWidth: 520, columnCount: 2, cardOutsideGrid: true }),
      { width: 957, height: 760 },
    )
    expect(outOfBounds).toContain('CARD_OUTSIDE_GRID_1')
    const brokenImage = geometrySnapshot({ availableWidth: 520, columnCount: 2 })
    const cards = brokenImage.cards as Array<{ image: { complete: boolean; naturalWidth: number } }>
    cards[0].image = { complete: true, naturalWidth: 0 }
    expect(measurement.geometryFailures(brokenImage, { width: 957, height: 760 })).toContain('CARD_IMAGE_NOT_LOADED_1')
  })

  it('captures the first cell failure before restoring the exact original native bounds', async () => {
    const original = { left: 60, top: 40, width: 1200, height: 820, windowState: 'normal' }
    const calls: string[] = []
    const mismatch = Object.assign(new Error('first mismatch'), { code: 'GEOMETRY_ASSERTION_FAILED' })
    await expect(measurement.withBoundsRestored(
      original,
      async () => {
        calls.push('measure')
        throw mismatch
      },
      async (bounds) => {
        calls.push('restore')
        expect(bounds).toBe(original)
      },
      async () => { calls.push('capture-first-failure') },
    )).rejects.toBe(mismatch)
    expect(calls).toEqual(['measure', 'capture-first-failure', 'restore'])
  })

  it('preserves a measurement failure and separately reports a failed restore', async () => {
    const mismatch = Object.assign(new Error('first mismatch'), { code: 'GEOMETRY_ASSERTION_FAILED' })
    await expect(measurement.withBoundsRestored(
      { left: 0, top: 0, width: 1180, height: 760 },
      async () => { throw mismatch },
      async () => { throw Object.assign(new Error('restore'), { code: 'NATIVE_BOUNDS_RESTORE_FAILED' }) },
    )).rejects.toBe(mismatch)
    expect((mismatch as Error & { restoreFailure?: string }).restoreFailure).toBe('NATIVE_BOUNDS_RESTORE_FAILED')
  })
})
