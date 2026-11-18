// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'

const source = fs.readFileSync(new URL('../../electron/ipc/settings-handlers.js', import.meta.url), 'utf8')

function harness(platform: string, isPackaged: boolean, redirected = false) {
  const callbacks: Record<string, (...args: any[]) => any> = {}
  const unexpectedDependency = vi.fn((id: string) => { throw new Error(`Unexpected dependency: ${id}`) })
  const roots = {
    isPackagedLinux: vi.fn(() => platform === 'linux' && isPackaged),
    usesRedirectedStorage: vi.fn(() => redirected),
    getSaveDataDir: vi.fn(() => '/synthetic/default/SaveData'),
  }
  const sqlite = { getSaveDataDirectory: vi.fn(() => '/synthetic/custom/SaveData') }
  const module = { exports: {} as any }
  vm.runInNewContext(source, {
    module, console, process: { platform },
    require: (id: string) => {
      if (id === '../utils/ipc-gate') return { secureHandle: (_ipc: unknown, channel: string, fn: any) => { callbacks[channel] = fn } }
      if (id === '../utils/data-root') return roots
      if (id === '../database/sqlite') return sqlite
      return unexpectedDependency(id)
    },
  })
  const dialog = { showOpenDialog: vi.fn(() => { throw new Error('No dialog allowed') }) }
  const getMainWindow = vi.fn()
  const app = { isPackaged, setLoginItemSettings: vi.fn(), getLoginItemSettings: vi.fn(() => ({ openAtLogin: true })) }
  module.exports.registerIpcHandlers({}, app, dialog, getMainWindow)
  return { callbacks, unexpectedDependency, roots, sqlite, dialog, getMainWindow, app }
}

describe('storage relocation is a side-effect-free refusal', () => {
  it.each([
    ['win32', true], ['win32', false], ['linux', true], ['linux', false], ['darwin', true], ['darwin', false],
  ])('refuses %s packaged=%s before touching dialogs, storage, or paths', async (platform, packaged) => {
    const h = harness(platform as string, packaged as boolean)
    const hostileDestination = new Proxy({}, { get() { throw new Error('Destination must not be inspected') } })
    for (const destination of [undefined, null, '../SaveData/inside', '/synthetic/existing-library', hostileDestination]) {
      expect(await h.callbacks['set-save-data-directory']({}, destination)).toMatchObject({
        success: false, code: 'STORAGE_RELOCATION_UNSUPPORTED', error: expect.any(String),
      })
    }
    expect(h.dialog.showOpenDialog).not.toHaveBeenCalled()
    expect(h.getMainWindow).not.toHaveBeenCalled()
    expect(h.unexpectedDependency).not.toHaveBeenCalled()
    for (const fn of Object.values(h.roots)) expect(fn).not.toHaveBeenCalled()
    expect(h.sqlite.getSaveDataDirectory).not.toHaveBeenCalled()
    expect(h.app.setLoginItemSettings).not.toHaveBeenCalled()
  })

  it.each([false, true])('preserves default and selected getter semantics with redirected=%s', (redirected) => {
    const h = harness('linux', true, redirected)
    expect(h.callbacks['get-save-data-directory']({})).toBe('/synthetic/default/SaveData')
    expect(h.callbacks['get-save-data-directory']({}, 'initialization')).toBe(redirected ? '/synthetic/custom/SaveData' : null)
    expect(h.sqlite.getSaveDataDirectory).toHaveBeenCalledTimes(redirected ? 1 : 0)
  })

  it('preserves unrelated auto-start settings', async () => {
    const h = harness('win32', true)
    expect(await h.callbacks['set-auto-start']({}, true)).toEqual({ success: true })
    expect(h.app.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true, openAsHidden: false })
    expect(await h.callbacks['get-auto-start']({})).toEqual({ success: true, enabled: true })
  })
})
