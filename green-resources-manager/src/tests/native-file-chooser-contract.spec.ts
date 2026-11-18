import { createRequire } from 'node:module'
import { afterEach, describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const { registerIpcHandlers } = require('../../electron/ipc/dialog-handlers')
const trusted = require('../../electron/utils/trusted-webcontents')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')

function setup(parent: object | null = {}) {
  const sender = { id: 88031, isDestroyed: () => false }
  trusted.registerTrustedWebContents(sender, 'main')
  configureSenderValidation({ isDev: true, indexPath: null })
  const event = { sender, senderFrame: { parent: null, url: 'http://localhost:5173/' } }
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const showOpenDialog = vi.fn()
  registerIpcHandlers({ handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
    handlers.set(channel, handler)
  } }, () => parent, { showOpenDialog })
  const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)!(event, ...args)
  return { invoke, showOpenDialog, parent }
}

afterEach(() => trusted.clearTrustedWebContents())

describe('desktop file chooser channels', () => {
  it('normalizes custom extensions once and uses the native parent', async () => {
    const { invoke, showOpenDialog, parent } = setup()
    showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['owned.txt', 'second.txt'] })
    expect(await invoke('select-file-with-extensions', [
      { name: 'Text', extensions: ['.TXT', '*', 42] },
      { name: 'Any', extensions: ['其他'] },
    ], null, 'Choose an owned file')).toBe('owned.txt')
    expect(showOpenDialog).toHaveBeenCalledWith(parent, {
      title: 'Choose an owned file',
      filters: [{ name: 'Text', extensions: ['txt'] }, { name: '所有文件', extensions: ['*'] }],
      properties: ['openFile'],
    })
  })

  it('supports an unparented dialog and preserves the folder cancellation envelope', async () => {
    const { invoke, showOpenDialog } = setup(null)
    showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] })
    expect(await invoke('select-folder')).toEqual({ success: false, error: '未选择文件夹' })
    expect(showOpenDialog).toHaveBeenCalledWith({ title: '选择文件夹', properties: ['openDirectory'] })
    expect(await invoke('select-novel-file')).toBeNull()
  })
})
