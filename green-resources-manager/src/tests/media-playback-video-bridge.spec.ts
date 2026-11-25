// @vitest-environment node
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, it, vi } from 'vitest'

const nodeRequire = createRequire(import.meta.url)
const moduleApi = nodeRequire('node:module')
const originalLoad = moduleApi._load
const temporaryDirectories: string[] = []

afterEach(() => {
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

    moduleApi._load = function (request: string, parent: unknown, isMain: boolean) {
      if (request === 'electron') return { app: { getAppPath: () => process.cwd() }, BrowserWindow: MockBrowserWindow }
      return originalLoad.call(this, request, parent, isMain)
    }
    const target = nodeRequire.resolve('../../electron/window/video-window')
    delete nodeRequire.cache[target]
    const videoWindow = nodeRequire('../../electron/window/video-window')
    const closeOwner = vi.fn()
    videoWindow.registerIpcHandlers({ handle: () => {} }, true, {
      verifyResourcePath: vi.fn(async () => ({
        ok: true,
        libraryId: 'b5ab3f48-d20f-4dbc-8a39-9c82d7d2fd11',
        reference: { resourceType: 'video', resourceId: 'canonical-movie', databasePath: 'fixture.db' },
      })),
      closeOwner,
    })

    expect(await videoWindow.openVideoWindow(videoPath, { resourceId: 'canonical-movie' }, true))
      .toEqual({ success: true })
    const window = windows[0]
    const binding = videoWindow.getPlaybackBinding(window.webContents)
    expect(binding).toEqual({
      resourceType: 'video',
      resourceId: 'canonical-movie',
      libraryId: 'b5ab3f48-d20f-4dbc-8a39-9c82d7d2fd11',
    })

    window.close()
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
  })
})
