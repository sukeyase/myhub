// @vitest-environment node
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const fs = require('node:fs') as typeof import('node:fs')
const { registerIpcHandlers } = require('../../electron/ipc/dialog-handlers')
const trusted = require('../../electron/utils/trusted-webcontents')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')

describe('native chooser directory presets through authorized IPC', () => {
  let fixture: string
  let handlers: Map<string, Function>
  let showOpenDialog: ReturnType<typeof vi.fn>
  const sender = { id: 88032, isDestroyed: () => false }
  const event = { sender, senderFrame: { parent: null, url: 'http://localhost:5173/' } }

  beforeEach(() => {
    fixture = fs.mkdtempSync(path.join(tmpdir(), 'myhub-native-chooser-'))
    handlers = new Map()
    trusted.registerTrustedWebContents(sender, 'main')
    configureSenderValidation({ isDev: true, indexPath: null })
    showOpenDialog = vi.fn().mockResolvedValue({ canceled: true, filePaths: [] })
    registerIpcHandlers({ handle: (name: string, handler: Function) => handlers.set(name, handler) },
      () => ({ fixtureParent: true }), { showOpenDialog })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    trusted.clearTrustedWebContents()
    fs.rmSync(fixture, { recursive: true, force: true })
  })

  async function preset(channel: string, requested: unknown) {
    const args = channel === 'select-file-with-extensions' ? [[], requested] : [requested]
    expect(await handlers.get(channel)!(event, ...args)).toBeNull()
    return showOpenDialog.mock.lastCall![1]
  }

  it.each(['select-image-file', 'select-file-with-extensions', 'select-screenshot-image'])(
    '%s uses an existing directory and a remembered file parent', async channel => {
      const directory = path.join(fixture, '截图 空格')
      fs.mkdirSync(directory)
      const file = path.join(directory, 'cover.png')
      fs.writeFileSync(file, 'owned synthetic cover')
      expect((await preset(channel, directory)).defaultPath).toBe(directory)
      expect((await preset(channel, file)).defaultPath).toBe(directory)
    })

  it.each(['select-image-file', 'select-file-with-extensions'])(
    '%s falls back only to the immediate parent and never creates a directory', async channel => {
      const mkdir = vi.spyOn(fs, 'mkdirSync')
      const absent = path.join(fixture, 'absent')
      expect((await preset(channel, absent)).defaultPath).toBe(fixture)
      expect(await preset(channel, path.join(absent, 'deeper'))).not.toHaveProperty('defaultPath')
      expect(mkdir).not.toHaveBeenCalled()
      expect(fs.existsSync(absent)).toBe(false)
    })

  it('resolves a relative remembered file against the working directory', async () => {
    const file = path.join(fixture, 'relative.png')
    fs.writeFileSync(file, 'owned')
    expect((await preset('select-image-file', path.relative(process.cwd(), file))).defaultPath).toBe(fixture)
  })

  it('creates nested screenshot destinations and passes the resulting directory to Electron', async () => {
    const destination = path.join(fixture, 'new screenshots', 'today')
    expect((await preset('select-screenshot-image', destination)).defaultPath).toBe(destination)
    expect(fs.statSync(destination).isDirectory()).toBe(true)
  })

  it('uses the parent when screenshot creation is denied and omits an unusable preset', async () => {
    vi.spyOn(fs, 'mkdirSync').mockImplementation(() => { throw Object.assign(new Error('read-only fixture'), { code: 'EACCES' }) })
    expect((await preset('select-screenshot-image', path.join(fixture, 'denied'))).defaultPath).toBe(fixture)
    expect(await preset('select-screenshot-image', path.join(fixture, 'absent', 'denied'))).not.toHaveProperty('defaultPath')
  })

  it('checks the created destination before using it when a race leaves it absent', async () => {
    vi.spyOn(fs, 'mkdirSync').mockImplementation(() => undefined)
    expect((await preset('select-screenshot-image', path.join(fixture, 'raced'))).defaultPath).toBe(fixture)
  })

  it('omits a preset on unexpected stat failure while still opening the native chooser', async () => {
    const stat = fs.statSync
    const blocked = path.join(fixture, 'blocked')
    vi.spyOn(fs, 'statSync').mockImplementation(((candidate: string, ...args: any[]) => {
      if (candidate === blocked) throw Object.assign(new Error('denied fixture metadata'), { code: 'EACCES' })
      return (stat as Function)(candidate, ...args)
    }) as any)
    expect(await preset('select-image-file', blocked)).not.toHaveProperty('defaultPath')
    expect(console.warn).toHaveBeenCalledOnce()
  })

  it.each([null, undefined, '', 17, {}, 'bad\0path'])(
    'ignores unusable preset %j without changing the cancellation result', async requested => {
      expect(await preset('select-image-file', requested)).not.toHaveProperty('defaultPath')
    })

  it.runIf(process.platform === 'win32')('uses the real Windows drive and backslash preset', async () => {
    const destination = path.join(fixture, 'windows\\nested')
    fs.mkdirSync(destination, { recursive: true })
    expect(path.win32.isAbsolute(destination)).toBe(true)
    expect((await preset('select-image-file', `${destination}\\.\\`)).defaultPath).toBe(destination)
  })

  it('keeps untrusted callers outside both filesystem resolution and the native dialog', async () => {
    const stat = vi.spyOn(fs, 'statSync')
    const mkdir = vi.spyOn(fs, 'mkdirSync')
    const untrusted = { ...event, sender: { ...sender, id: sender.id + 1 } }
    expect(await handlers.get('select-screenshot-image')!(untrusted, path.join(fixture, 'denied')))
      .toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
    expect(showOpenDialog).not.toHaveBeenCalled()
    expect(stat).not.toHaveBeenCalled()
    expect(mkdir).not.toHaveBeenCalled()
  })
})
