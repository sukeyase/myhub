// @vitest-environment node
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it, vi } from 'vitest'

const nodeRequire = createRequire(import.meta.url)
const moduleApi = nodeRequire('node:module')
const originalLoad = moduleApi._load
const temporaryDirectories: string[] = []

afterEach(() => {
  vi.useRealTimers()
  moduleApi._load = originalLoad
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true })
  const target = nodeRequire.resolve('../../electron/window/video-window')
  delete nodeRequire.cache[target]
})

describe('playback-bound video window close handshake', () => {
  it('binds the canonical resource ID and waits for renderer readiness before closing', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'myhub-video-playback-'))
    temporaryDirectories.push(directory)
    const videoPath = join(directory, 'movie.mp4')
    writeFileSync(videoPath, 'synthetic-video')
    const secondDirectory = join(directory, 'other-directory')
    mkdirSync(secondDirectory)
    const nextPath = join(secondDirectory, 'episode-2.mp4')
    const subtitlePath = join(secondDirectory, 'episode-2.zh.vtt')
    writeFileSync(nextPath, 'synthetic-video')
    writeFileSync(subtitlePath, 'WEBVTT\n\n00:00.500 --> 00:02.000\n<b>第二集</b>\n')

    const windows: any[] = []
    class MockBrowserWindow extends EventEmitter {
      destroyed = false
      webContents: any
      options: any

      constructor(options: any) {
        super()
        this.options = options
        const contents = new EventEmitter() as any
        contents.id = 6021
        contents.isDestroyed = () => this.destroyed
        contents.getURL = () => 'file:///owned/video-player.html'
        contents.setWindowOpenHandler = () => {}
        contents.send = vi.fn()
        this.webContents = contents
        windows.push(this)
      }

      isDestroyed() { return this.destroyed }
      loadURL() { return Promise.resolve() }
      close() {
        let prevented = false
        this.emit('close', { preventDefault: () => { prevented = true } })
        if (prevented) return
        this.destroyed = true
        this.emit('closed')
      }
      destroy() {
        this.destroyed = true
        this.emit('destroyed')
      }
    }

    const showOpenDialog = vi.fn(async () => ({ canceled: false, filePaths: [subtitlePath] }))
    moduleApi._load = function (request: string, parent: unknown, isMain: boolean) {
      if (request === 'electron') return { app: { getAppPath: () => process.cwd() }, BrowserWindow: MockBrowserWindow, dialog: { showOpenDialog } }
      return originalLoad.call(this, request, parent, isMain)
    }
    const target = nodeRequire.resolve('../../electron/window/video-window')
    delete nodeRequire.cache[target]
    const videoWindow = nodeRequire('../../electron/window/video-window')
    const closeOwner = vi.fn()
    const handlers = new Map<string, (...args: any[]) => Promise<any>>()
    const libraryId = 'b5ab3f48-d20f-4dbc-8a39-9c82d7d2fd11'
    let activeLibrary = libraryId
    const update = vi.fn<() => { ok: boolean; code?: string }>(() => ({ ok: true }))
    const close = vi.fn(() => ({ ok: true }))
    const hasActiveLeaseForOwner = vi.fn(() => true)
    const readScope = vi.fn(async () => [
      { file: videoPath, resourceId: 'canonical-movie' },
      { file: nextPath, resourceId: 'second-canonical-movie' },
    ])
    videoWindow.registerIpcHandlers({ handle: (channel: string, handler: any) => handlers.set(channel, handler) }, true, {
      verifyResourcePath: vi.fn(async ({ filePath }) => ({
        ok: true,
        libraryId,
        reference: { resourceType: 'video', resourceId: filePath === videoPath ? 'canonical-movie' : 'second-canonical-movie' },
      })),
      getLibraryId: () => ({ ok: true, libraryId: activeLibrary }),
      hasActiveLeaseForOwner,
      update, close, closeOwner,
    }, { readScope })

    expect(await videoWindow.openVideoWindow(videoPath, {
      resourceId: 'canonical-movie', episodeScope: { kind: 'group', id: 'group-1' },
    }, true)).toEqual({ success: true })
    const window = windows[0]
    const binding = videoWindow.getPlaybackBinding(window.webContents)
    expect(binding).toEqual({
      resourceType: 'video',
      resourceId: 'canonical-movie',
      libraryId: 'b5ab3f48-d20f-4dbc-8a39-9c82d7d2fd11',
    })

    const trusted = nodeRequire('../../electron/utils/trusted-webcontents').getTrustedEntry(window.webContents)
    const event = { sender: window.webContents, senderFrame: { parent: null, url: pathToFileURL(trusted.page.path).href } }
    const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)!(event, ...args)
    const list = await invoke('video:list-episodes')
    expect(list.entries).toEqual([
      { id: list.activeId, label: 'movie.mp4' },
      { id: expect.any(String), label: 'episode-2.mp4' },
    ])
    const nextId = list.entries[1].id
    expect(nextId).not.toContain('canonical')
    expect(await invoke('video:switch-episode', nextPath)).toMatchObject({ ok: false, code: 'NOT_FOUND' })
    expect(await invoke('video:switch-episode', nextId)).toMatchObject({ ok: false, code: 'FINAL_SAMPLE_REQUIRED' })
    const sample = { lease: 'a'.repeat(43), sequence: 1, positionMs: 150, durationMs: 1000, completed: false }
    readScope.mockResolvedValueOnce([])
    expect(await invoke('video:switch-episode', nextId, sample)).toMatchObject({ ok: false, code: 'MEDIA_SCOPE_CHANGED' })
    expect(update).not.toHaveBeenCalled()
    const remainingMember = { file: nextPath, resourceId: 'second-canonical-movie' }
    readScope.mockResolvedValueOnce([remainingMember]).mockResolvedValueOnce([remainingMember])
    expect(await invoke('video:switch-episode', nextId, sample)).toMatchObject({ ok: false, code: 'MEDIA_SCOPE_CHANGED' })
    expect(update).not.toHaveBeenCalled()
    expect(videoWindow.getPlaybackBinding(window.webContents)).toEqual(binding)
    update.mockReturnValueOnce({ ok: false })
    expect(await invoke('video:switch-episode', nextId, sample)).toMatchObject({ ok: false })
    expect(close).not.toHaveBeenCalled()
    expect(videoWindow.getPlaybackBinding(window.webContents)).toEqual(binding)
    update.mockReturnValueOnce({ ok: false, code: 'STALE_LEASE' })
    expect(await invoke('video:switch-episode', nextId, sample)).toMatchObject({ ok: false, code: 'STALE_LEASE' })
    expect(close).not.toHaveBeenCalled()
    const switching = invoke('video:switch-episode', nextId, sample)
    expect(await invoke('video:switch-episode', nextId, sample)).toMatchObject({ ok: false, code: 'BUSY' })
    expect(await switching).toEqual({
      ok: true, activeId: nextId, label: 'episode-2.mp4', mediaUrl: pathToFileURL(nextPath).href, hasPlayback: true,
    })
    expect(update).toHaveBeenLastCalledWith(sample, 'electron:video:6021')
    expect(close).toHaveBeenCalledWith({ lease: sample.lease }, 'electron:video:6021')
    expect(videoWindow.getPlaybackBinding(window.webContents).resourceId).toBe('second-canonical-movie')
    const tracks = [{ label: 'episode-2.zh.vtt', cues: [{ start: 0.5, end: 2, text: '第二集' }] }]
    expect(await invoke('video:load-subtitles')).toEqual({ ok: true, tracks })
    expect(await invoke('video:pick-subtitles', subtitlePath)).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
    expect(showOpenDialog).not.toHaveBeenCalled()
    expect(await invoke('video:pick-subtitles')).toEqual({ ok: true, tracks })
    expect(await handlers.get('video:list-episodes')!({ ...event, senderFrame: { ...event.senderFrame, parent: {} } }))
      .toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
    expect(await handlers.get('video:list-episodes')!({
      ...event, senderFrame: { parent: null, url: pathToFileURL(join(directory, 'video-player.html')).href },
    })).toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
    expect(await handlers.get('video:list-episodes')!({ ...event, sender: { ...event.sender } }))
      .toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
    activeLibrary = 'changed-library'
    expect(await invoke('video:list-episodes')).toMatchObject({ ok: false, code: 'MEDIA_SCOPE_CHANGED' })
    activeLibrary = libraryId
    readScope.mockResolvedValueOnce([{ file: nextPath, resourceId: 'second-canonical-movie' }])
    expect(await invoke('video:list-episodes')).toMatchObject({ ok: true, entries: [list.entries[1]] })
    update.mockReturnValueOnce({ ok: false, code: 'STALE_LEASE' })
    hasActiveLeaseForOwner.mockReturnValueOnce(false)
    expect(await invoke('video:switch-episode', list.activeId, sample)).toMatchObject({ ok: true, activeId: list.activeId })
    expect(close).toHaveBeenCalledTimes(1)

    window.close()
    expect(await invoke('video:switch-episode', list.activeId, sample)).toMatchObject({ ok: false, code: 'MEDIA_SCOPE_CHANGED' })
    expect(window.webContents.send).toHaveBeenCalledWith('playback:prepare-video-close')
    expect(window.destroyed).toBe(false)
    expect(videoWindow.getAllVideoWindows()).toHaveLength(1)

    expect(videoWindow.acknowledgePlaybackClose(window.webContents)).toEqual({ ok: true })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(window.destroyed).toBe(true)
    expect(videoWindow.getAllVideoWindows()).toHaveLength(0)
    expect(closeOwner).toHaveBeenCalledWith('electron:video:6021')
    expect(videoWindow.getPlaybackBinding(window.webContents)).toBeNull()
    expect(videoWindow.acknowledgePlaybackClose(window.webContents)).toEqual({ ok: false, code: 'NOT_READY' })

    const sibling = join(directory, 'not-a-group-member.mp4')
    writeFileSync(sibling, 'synthetic-video')
    readScope.mockResolvedValue([])
    expect(await videoWindow.openVideoWindow(videoPath, {
      resourceId: 'canonical-movie', episodeScope: { kind: 'group', id: 'removed-group' },
    }, true)).toEqual({ success: true })
    const staleWindow = windows[1]
    expect(await handlers.get('video:list-episodes')!({ ...event, sender: staleWindow.webContents }))
      .toMatchObject({ ok: false, code: 'MEDIA_SCOPE_CHANGED' })
    vi.useFakeTimers()
    staleWindow.webContents.send.mockImplementation(() => { throw new Error('renderer closed') })
    expect(() => staleWindow.close()).not.toThrow()
    await vi.advanceTimersByTimeAsync(499)
    expect(staleWindow.destroyed).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(staleWindow.destroyed).toBe(true)
  })
})
