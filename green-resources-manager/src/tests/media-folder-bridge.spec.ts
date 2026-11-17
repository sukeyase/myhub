import { createRequire } from 'node:module'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTempDir, type TempDir } from './helpers/temp-dir'

const require = createRequire(import.meta.url)
const modules = require('node:module')
const handlerPath = require.resolve('../../electron/ipc/media-handlers')
const trusted = require('../../electron/utils/trusted-webcontents')
const validation = require('../../electron/utils/validate-sender-frame')

let temp: TempDir | undefined

function setup() {
  const owned = createTempDir()
  temp = owned
  const sender = { id: 7181, isDestroyed: () => false }
  trusted.registerTrustedWebContents(sender, 'main')
  validation.configureSenderValidation({ isDev: true, indexPath: null })
  const event = { sender, senderFrame: { parent: null, url: 'http://localhost:5173/' } }
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const shell = { openPath: vi.fn<(path: string) => Promise<string>>() }
  const spawn = vi.fn()

  // The older Windows handler takes a subprocess fallback. Intercept it during
  // module load so the regression cannot start a real desktop file manager.
  const load = modules._load
  delete require.cache[handlerPath]
  modules._load = function (specifier: string, parent: unknown, isMain?: boolean) {
    if (specifier === 'electron') return { shell }
    if (specifier === 'child_process' || specifier === 'node:child_process') return { spawn }
    return load.call(this, specifier, parent, isMain)
  }
  try {
    require(handlerPath).registerIpcHandlers({
      handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
        handlers.set(channel, handler)
      },
    }, shell)
  } finally {
    modules._load = load
  }

  const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)!(event, ...args)
  return { owned, invoke, openPath: shell.openPath, spawn }
}

afterEach(() => {
  delete require.cache[handlerPath]
  trusted.clearTrustedWebContents()
  validation.configureSenderValidation({ isDev: false, indexPath: null })
  temp?.cleanup()
  temp = undefined
  vi.unstubAllEnvs()
})

describe('folder IPC', () => {
  it('reports file manager errors and opens an owned folder without a subprocess', async () => {
    const { owned, invoke, openPath, spawn } = setup()
    const directory = owned.mkdir('封面 #100%')
    openPath.mockResolvedValueOnce('无法打开此目录').mockResolvedValueOnce('')

    expect(await invoke('open-folder', directory)).toEqual({ success: false, error: '无法打开此目录' })
    expect(await invoke('open-folder', directory)).toEqual({ success: true })
    expect(openPath.mock.calls).toEqual([[directory], [directory]])
    expect(spawn).not.toHaveBeenCalled()
  })

  it('resolves application data aliases and skips launch for a file or missing directory', async () => {
    const { owned, invoke, openPath } = setup()
    const directory = owned.mkdir('SaveData/封面')
    vi.stubEnv('GRM_TEMP_DATA_ROOT', owned.path)
    openPath.mockResolvedValue('')

    expect(await invoke('open-folder', 'SaveData/封面')).toEqual({ success: true })
    expect(await invoke('open-folder', owned.writeFile('item.txt', 'test'))).toMatchObject({ success: false })
    expect(await invoke('open-folder', join(owned.path, 'absent'))).toMatchObject({ success: false })
    expect(await invoke('open-folder', '.')).toMatchObject({ success: false })
    expect(openPath.mock.calls).toEqual([[directory]])
  })

  it('renames the directory and preserves a destination that already exists', async () => {
    const { owned, invoke } = setup()
    const originalFile = owned.writeFile('原目录/fixture.txt', 'copy-free')
    const origin = join(owned.path, '原目录')
    const existing = owned.mkdir('现有目录')
    const destination = join(owned.path, '新父目录', '改名 #100%')

    expect(await invoke('rename-folder', origin, existing)).toMatchObject({ success: false })
    expect(await readFile(originalFile, 'utf8')).toBe('copy-free')
    expect(await invoke('rename-folder', origin, destination)).toEqual({ success: true })
    expect(await readFile(join(destination, 'fixture.txt'), 'utf8')).toBe('copy-free')
    await expect(stat(origin)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('lets the first rename claim an empty destination when calls overlap', async () => {
    const { owned, invoke } = setup()
    const first = owned.mkdir('first')
    const second = owned.mkdir('second')
    const destination = join(owned.path, 'chosen')

    const outcomes = await Promise.all([
      invoke('rename-folder', first, destination),
      invoke('rename-folder', second, destination),
    ])
    expect(outcomes).toEqual([{ success: true }, expect.objectContaining({ success: false })])
    expect((await stat(destination)).isDirectory()).toBe(true)
    expect((await stat(second)).isDirectory()).toBe(true)
  })
})
