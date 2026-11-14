import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

const source = readFileSync(resolve(process.cwd(), 'electron/services/shortcuts.js'), 'utf8')
type IpcHandler = (event: object, ...args: any[]) => Promise<any>

function loadShortcuts() {
  const handlers = new Map<string, IpcHandler>()
  const active = new Map<string, () => void>()
  const external = new Set(['F22'])
  const globalShortcut = {
    register: vi.fn((key: string, callback: () => void) => {
      if (active.has(key) || external.has(key)) return false
      active.set(key, callback)
      return true
    }),
    unregister: vi.fn((key: string) => active.delete(key)),
  }
  const openExternal = vi.fn().mockResolvedValue(undefined)
  const window = {
    minimize: vi.fn(),
    isDestroyed: () => false,
    isFocused: () => true,
    webContents: { send: vi.fn() },
  }
  const games = { getGameProcessesCount: () => 1, minimizeAllGameWindows: vi.fn().mockResolvedValue(undefined) }
  const focus = vi.fn()
  const module = { exports: {} } as { exports: {
    registerIpcHandlers: (ipc: object, getWindow: () => typeof window, getGames: () => typeof games, focus: () => void) => void
    unregisterAllShortcuts: () => void
  } }
  runInNewContext(source, {
    module,
    console,
    require: (name: string) => name === 'electron'
      ? { globalShortcut, shell: { openExternal } }
      : { secureHandle: (_ipc: object, channel: string, handler: IpcHandler) => handlers.set(channel, handler) },
  })
  module.exports.registerIpcHandlers({}, () => window, () => games, focus)
  return {
    active, focus, openExternal, window, games, globalShortcut,
    ipc: (channel: string, ...args: any[]) => handlers.get(channel)!({}, ...args),
    close: module.exports.unregisterAllShortcuts,
  }
}

it('keeps the previous show shortcut and its callback when reassignment fails', async () => {
  const fixture = loadShortcuts()
  await expect(fixture.ipc('update-show-window-shortcut', 'F24')).resolves.toMatchObject({ success: true })
  await expect(fixture.ipc('update-show-window-shortcut', 'F22')).resolves.toMatchObject({ success: false })
  await expect(fixture.ipc('check-global-shortcut-available', 'F24')).resolves.toEqual({ success: true, available: false })
  fixture.active.get('F24')?.()
  expect(fixture.focus).toHaveBeenCalledOnce()
  expect(fixture.globalShortcut.unregister).not.toHaveBeenCalled()
  fixture.close()
  expect(fixture.active.size).toBe(0)
})

it('assigns the custom safety key, refreshes its URL and leaves another role independent', async () => {
  const fixture = loadShortcuts()
  await fixture.ipc('update-global-shortcut', 'Escape')
  await expect(fixture.ipc('set-safety-key', true, '', 'Esc')).resolves.toMatchObject({ success: false })
  await expect(fixture.ipc('set-safety-key', true, '', 'Ctrl+F23')).resolves.toEqual({ success: true })
  await expect(fixture.ipc('set-safety-key', true, 'https://example.test/', 'Ctrl+F23')).resolves.toEqual({ success: true })
  fixture.active.get('Ctrl+F23')?.()
  await vi.waitFor(() => expect(fixture.window.webContents.send).toHaveBeenCalledWith('safety-key-triggered'))
  expect(fixture.window.minimize).toHaveBeenCalledOnce()
  expect(fixture.games.minimizeAllGameWindows).toHaveBeenCalledOnce()
  expect(fixture.openExternal).toHaveBeenCalledWith('https://example.test/')
  expect(fixture.window.webContents.send).toHaveBeenCalledWith('safety-key-triggered')

  await fixture.ipc('set-safety-key', false, '')
  expect(fixture.active.has('Ctrl+F23')).toBe(false)
  fixture.active.get('Escape')?.()
  expect(fixture.window.webContents.send).toHaveBeenCalledWith('global-screenshot-trigger')
})
