import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { tmpdir } from 'node:os'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

function source(id: string, name: string) {
  return {
    id,
    name,
    thumbnail: {
      isEmpty: () => false,
      toPNG: vi.fn(() => Buffer.from(id)),
      toJPEG: vi.fn(() => Buffer.from(id)),
    },
  }
}

type Capture = ReturnType<typeof source>
type Game = { id?: string; pid: number; gameName?: string; windowTitles?: string[] }
type CaptureResult = { success: boolean; error?: string; filepath?: string; gameId?: string; windowName?: string }
type CaptureSender = { executeJavaScriptInIsolatedWorld?: (worldId: number, scripts: { code: string }[]) => Promise<string> }

type GameCaptureOwner = { gameName: string | null; windowTitles: string[]; isCurrent: () => boolean }

function loadScreenshotHandlers(
  sources: Capture[], foreground: string, owners: Record<string, number>,
  resolveOwner: (id: string, pid: number) => GameCaptureOwner | null = () => ({
    gameName: null, windowTitles: [], isCurrent: () => true,
  }),
) {
  const getScreenshotGameOwner = vi.fn(resolveOwner)
  const handlers = new Map<string, (...args: any[]) => unknown>()
  const module = { exports: { registerIpcHandlers: (_ipc: unknown, _getMain: unknown, _app: unknown) => {} } }
  const desktopCapturer = { getSources: vi.fn(async () => sources) }
  const windows = {
    getWindowSourceOwners: vi.fn(async (ids: string[]) => ({
      owners: new Map(ids.flatMap(id => id in owners ? [[id, owners[id]] as const] : [])),
      foregroundSourceId: foreground,
    })),
  }
  const code = readFileSync('electron/services/screenshot.js', 'utf8')
  runInNewContext(code, {
    module,
    Buffer,
    process: { platform: 'win32' },
    Date: class FixedDate extends Date {
      constructor() { super(2026, 10, 14, 9, 30, 55) }
    },
    require(name: string) {
      if (name === 'electron') return { desktopCapturer }
      if (name === '../utils/ipc-gate') {
        return { secureHandle: (_ipc: unknown, channel: string, handler: (...args: any[]) => unknown) => handlers.set(channel, handler) }
      }
      if (name === 'fs') return fs
      if (name === 'path') return path
      if (name === './game-process') return { getScreenshotGameOwner }
      if (name === '../utils/windows-utils') return windows
      throw new Error('Unexpected screenshot dependency: ' + name)
    },
  })
  module.exports.registerIpcHandlers({}, () => null, {})
  const capture = handlers.get('take-screenshot')!
  return {
    take: (dir: string, games: Record<string, Game>, format = 'png', quality = 90, sender: CaptureSender = {}) =>
      capture({ sender }, dir, format, quality, games) as Promise<CaptureResult>,
    desktopCapturer,
    windows,
    getScreenshotGameOwner,
  }
}

async function withScreenshotDirectory(run: (directory: string) => Promise<void>) {
  const directory = mkdtempSync(path.join(tmpdir(), 'myhub-owned-screenshot-'))
  try {
    await run(directory)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

describe('game screenshot service', () => {
  it('chooses the foreground game by its native window owner and does not overwrite same-second captures', async () => {
    await withScreenshotDirectory(async directory => {
      const foreground = source('window:12:0', '第二个游戏')
      const unrelated = source('window:99:0', 'Other application')
      const { take, desktopCapturer } = loadScreenshotHandlers(
        [unrelated, source('window:11:0', 'First Game'), foreground],
        'window:12:0',
        { 'window:11:0': 11, 'window:12:0': 12, 'window:99:0': 99 },
      )
      mkdirSync(path.join(directory, 'second_旧名称'))
      const games = {
        first: { pid: 11, gameName: 'First', windowTitles: ['First Game'] },
        second: { pid: 12, gameName: '新名称', windowTitles: ['第二个游戏'] },
      }

      const first = await take(directory, games)
      const second = await take(directory, games)
      expect(first).toMatchObject({ success: true, gameId: 'second', windowName: '第二个游戏' })
      expect(second).toMatchObject({ success: true, gameId: 'second' })
      expect(first.filepath).not.toBe(second.filepath)
      expect(path.dirname(first.filepath!)).toBe(path.join(directory, 'second_新名称'))
      expect(readFileSync(first.filepath!, 'utf8')).toBe('window:12:0')
      expect(readFileSync(second.filepath!, 'utf8')).toBe('window:12:0')
      expect(unrelated.thumbnail.toPNG).not.toHaveBeenCalled()
      expect(desktopCapturer.getSources).toHaveBeenCalledWith({
        types: ['window'],
        thumbnailSize: { width: 1920, height: 1080 },
      })
    })
  })

  it('declines matching titles owned by unrelated processes without creating a folder', async () => {
    await withScreenshotDirectory(async directory => {
      const unrelated = source('window:99:0', 'Known Game')
      const { take } = loadScreenshotHandlers([unrelated], 'window:99:0', { 'window:99:0': 99 })
      expect(await take(directory, { game: { pid: 12, windowTitles: ['Known Game'] } })).toEqual({
        success: false, error: '未找到任何运行中游戏的窗口',
      })
      const ambiguous = loadScreenshotHandlers(
        [source('window:20:0', 'Known Game'), source('window:21:0', 'Known Game')],
        'window:20:0', { 'window:20:0': 20, 'window:21:0': 21 },
      )
      expect((await ambiguous.take(directory, { game: { pid: 12 } })).success).toBe(false)
      expect(readdirSync(directory)).toEqual([])
      expect(unrelated.thumbnail.toPNG).not.toHaveBeenCalled()
    })
  })

  it('rejects a renderer-selected PID and checks the real ID when a lookup key is synthetic', async () => {
    await withScreenshotDirectory(async directory => {
      const owned = source('window:12:0', 'Owned Game')
      const unrelated = source('window:99:0', 'Other App')
      const { take, desktopCapturer, getScreenshotGameOwner } = loadScreenshotHandlers(
        [owned, unrelated], 'window:99:0', { 'window:12:0': 12, 'window:99:0': 99 },
        (id, pid) => id === 'game' && pid === 12
          ? { gameName: 'Game', windowTitles: ['Owned Game'], isCurrent: () => true }
          : null,
      )

      expect(await take(directory, { game: { id: 'game', pid: 99 } })).toEqual({
        success: false, error: '没有运行中的游戏',
      })
      expect(await take(directory, { game: { id: 'spoofed', pid: 12 } })).toEqual({
        success: false, error: '没有运行中的游戏',
      })
      expect(desktopCapturer.getSources).not.toHaveBeenCalled()
      expect(readdirSync(directory)).toEqual([])
      expect(await take(directory, { syntheticLookupKey: { id: 'game', pid: 12 } })).toMatchObject({
        success: true, gameId: 'game', windowName: 'Owned Game',
      })
      expect(getScreenshotGameOwner).toHaveBeenLastCalledWith('game', 12)
    })
  })

  it('does not write a capture after its game session ends during WebP encoding', async () => {
    await withScreenshotDirectory(async directory => {
      const owned = source('window:12:0', 'Owned Game')
      let running = true
      const { take } = loadScreenshotHandlers(
        [owned], 'window:12:0', { 'window:12:0': 12 },
        () => ({ gameName: 'Game', windowTitles: [], isCurrent: () => running }),
      )
      const encode = vi.fn(async () => {
        running = false
        return Buffer.from('RIFF0000WEBP', 'ascii').toString('base64')
      })
      expect(await take(directory, { game: { pid: 12 } }, 'webp', 90, {
        executeJavaScriptInIsolatedWorld: encode,
      })).toEqual({ success: false, error: '未找到任何运行中游戏的窗口' })
      expect(encode).toHaveBeenCalledOnce()
      expect(readdirSync(directory)).toEqual([])
    })
  })
  it('uses the invoking renderer isolated world to encode WebP', async () => {
    await withScreenshotDirectory(async directory => {
      const { take } = loadScreenshotHandlers([source('window:12:0', 'Known Game')], 'window:12:0', { 'window:12:0': 12 })
      const webp = Buffer.from('RIFF\u0000\u0000\u0000\u0000WEBP', 'latin1')
      const executeJavaScriptInIsolatedWorld = vi.fn(async () => webp.toString('base64'))
      const result = await take(directory, { game: { pid: 12 } }, 'webp', 82, { executeJavaScriptInIsolatedWorld })
      expect(result.success).toBe(true)
      expect(path.extname(result.filepath!)).toBe('.webp')
      expect(readFileSync(result.filepath!)).toEqual(webp)
      expect(executeJavaScriptInIsolatedWorld).toHaveBeenCalledWith(1001, [{ code: expect.stringContaining('0.82)') }])
      expect(executeJavaScriptInIsolatedWorld).toHaveBeenCalledWith(1001, [{ code: expect.stringContaining('OffscreenCanvas') }])
    })
  })
})
