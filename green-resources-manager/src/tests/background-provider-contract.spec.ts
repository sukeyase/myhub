import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'

const { registerIpcHandlers } = require('../../electron/ipc/background-provider-handlers')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
const {
  clearTrustedWebContents,
  registerTrustedWebContents,
} = require('../../electron/utils/trusted-webcontents')

const CHANNEL = 'backgroundProvider:getStatus'
const APP_URL = 'file:///C:/app/dist/index.html'
const PRELOAD_SOURCE = fs.readFileSync(path.resolve(process.cwd(), 'electron/preload.js'), 'utf8')
const PRELOAD_MANIFEST = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'scripts/preload-semantic-contract.json'), 'utf8')) as Record<string, any>
const { analyzePreloadSemantics } = require('../../scripts/preload-semantic-contract.cjs') as {
  analyzePreloadSemantics: (source: string, manifest: Record<string, any>) => {
    ok: boolean
    errors: string[]
    keys: string[]
    expectedKeys: string[]
    noEagerInvoke: boolean
  }
}
const STATUS = {
  ok: true,
  provider: 'wallpaper-engine',
  phase: 'reserved',
  enabled: false,
  fallback: 'static',
  capabilities: { launch: false, embed: false },
} as const

type IpcHandler = (event: unknown, ...args: unknown[]) => unknown

function replaceExactlyOne(source: string, before: string, after: string): string {
  const start = source.indexOf(before)
  if (start < 0 || source.indexOf(before, start + before.length) >= 0) {
    throw new Error('expected one fixed in-memory preload fragment')
  }
  return source.slice(0, start) + after + source.slice(start + before.length)
}

function makeIpc() {
  const handlers = new Map<string, IpcHandler>()
  registerIpcHandlers({
    handle: (channel: string, handler: IpcHandler) => handlers.set(channel, handler),
  })
  return handlers
}

function makeTrustedEvent(id: number, role: 'main' | 'folder' = 'main') {
  const url = role === 'folder' ? `${APP_URL}#/folder/resources` : APP_URL
  const mainFrame = { url, parent: null }
  const sender = { id, mainFrame, isDestroyed: () => false }
  registerTrustedWebContents(sender, role)
  return { sender, senderFrame: mainFrame }
}

beforeEach(() => {
  clearTrustedWebContents()
  configureSenderValidation({ isDev: false, indexPath: 'C:/app/dist/index.html' })
})

afterEach(() => {
  clearTrustedWebContents()
})

describe('Wallpaper Engine reserved background-provider IPC', () => {
  it('matches the zero-argument semantic preload contract and rejects in-memory channel or argument drift', () => {
    const accepted = analyzePreloadSemantics(PRELOAD_SOURCE, PRELOAD_MANIFEST)
    expect(accepted.ok, accepted.errors.join('\n')).toBe(true)
    expect(accepted.keys.filter(key => key === 'getBackgroundProviderStatus')).toEqual(['getBackgroundProviderStatus'])
    expect(PRELOAD_MANIFEST.defaultApis.invokes.filter((row: unknown) =>
      Array.isArray(row) && row[0] === 'getBackgroundProviderStatus'
    )).toEqual([['getBackgroundProviderStatus', CHANNEL, 0]])

    const method = "getBackgroundProviderStatus: () => ipcRenderer.invoke('backgroundProvider:getStatus')"
    const wrongChannel = replaceExactlyOne(
      PRELOAD_SOURCE,
      method,
      "getBackgroundProviderStatus: () => ipcRenderer.invoke('backgroundProvider:otherStatus')",
    )
    const extraArgument = replaceExactlyOne(
      PRELOAD_SOURCE,
      method,
      "getBackgroundProviderStatus: () => ipcRenderer.invoke('backgroundProvider:getStatus', undefined)",
    )

    expect(analyzePreloadSemantics(wrongChannel, PRELOAD_MANIFEST).ok).toBe(false)
    expect(analyzePreloadSemantics(extraArgument, PRELOAD_MANIFEST).ok).toBe(false)
  })

  it('registers one read-only status channel and reports only reserved, disabled capability', async () => {
    const handlers = makeIpc()
    expect([...handlers.keys()]).toEqual([CHANNEL])

    const event = makeTrustedEvent(1)
    const status = await handlers.get(CHANNEL)!(event)

    expect(status).toEqual(STATUS)
  })

  it('returns the existing unauthorized envelope to unregistered senders', async () => {
    const handlers = makeIpc()
    const result = await handlers.get(CHANNEL)!({
      sender: { id: 20, isDestroyed: () => false, mainFrame: { url: APP_URL, parent: null } },
      senderFrame: { url: APP_URL, parent: null },
    }) as any

    expect(result).toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
    expect(JSON.stringify(result)).not.toMatch(/[A-Z]:[/\\]|Error|at /)
  })

  it('rejects a trusted but non-main role and a child frame', async () => {
    const handlers = makeIpc()
    const handler = handlers.get(CHANNEL)!

    const folderResult = await handler(makeTrustedEvent(2, 'folder')) as any
    expect(folderResult).toMatchObject({ ok: false, code: 'UNAUTHORIZED' })

    const root = { url: APP_URL, parent: null }
    const sender = { id: 3, mainFrame: root, isDestroyed: () => false }
    registerTrustedWebContents(sender, 'main')
    const childFrame = { url: APP_URL, parent: root }
    const childResult = await handler({ sender, senderFrame: childFrame }) as any
    expect(childResult).toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
  })

  it('exposes a zero-argument status method through both preloads', async () => {
    for (const preloadPath of ['electron/preload.js', 'public/preload.js']) {
      const invoke = vi.fn(async (..._args: unknown[]) => STATUS)
      let exposedName = ''
      let exposedApi: Record<string, (...args: unknown[]) => unknown> | undefined
      const fakeElectron = {
        contextBridge: {
          exposeInMainWorld: (name: string, api: Record<string, (...args: unknown[]) => unknown>) => {
            exposedName = name
            exposedApi = api
          },
        },
        ipcRenderer: {
          invoke,
          on: vi.fn(),
          removeListener: vi.fn(),
        },
      }
      const moduleApi = require('node:module') as { _load: (...args: any[]) => any }
      const originalLoad = moduleApi._load
      const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
      const resolvedPath = path.resolve(process.cwd(), preloadPath)
      const cached = require.cache[resolvedPath]
      delete require.cache[resolvedPath]
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: { addEventListener: vi.fn() },
      })
      moduleApi._load = function (this: unknown, request: string, ...args: any[]) {
        if (request === 'electron') return fakeElectron
        return originalLoad.call(this, request, ...args)
      }

      try {
        require(resolvedPath)
        expect(exposedName).toBe('electronAPI')
        expect(exposedApi?.getBackgroundProviderStatus).toBeTypeOf('function')
        await exposedApi!.getBackgroundProviderStatus()
        expect(invoke.mock.calls).toEqual([[CHANNEL]])
      } finally {
        moduleApi._load = originalLoad
        delete require.cache[resolvedPath]
        if (cached) require.cache[resolvedPath] = cached
        if (previousWindow) {
          Object.defineProperty(globalThis, 'window', previousWindow)
        } else {
          delete (globalThis as any).window
        }
      }
    }
  })

  it('does not import filesystem or process-launch APIs', () => {
    const source = fs.readFileSync(path.resolve(process.cwd(), 'electron/ipc/background-provider-handlers.js'), 'utf8')
    expect(source).not.toMatch(/require\(['"](?:node:)?(?:fs|child_process)(?:\/[^'"]*)?['"]\)/)
    expect(source).not.toMatch(/\b(?:spawn|execFile|execSync|readFile|writeFile|statSync)\s*\(/)
  })

  it('wires registration in main without importing the application entry', () => {
    const main = fs.readFileSync(path.resolve(process.cwd(), 'electron/main.js'), 'utf8')
    const importAt = main.indexOf("require('./ipc/background-provider-handlers')")
    const registrationAt = main.indexOf('backgroundProviderHandlers.registerIpcHandlers(ipcMain)')
    const themeRegistrationAt = main.indexOf('themePackageHandlers.registerIpcHandlers(ipcMain, {')

    expect(importAt).toBeGreaterThanOrEqual(0)
    expect(registrationAt).toBeGreaterThan(themeRegistrationAt)
    expect(main.indexOf('backgroundProviderHandlers.registerIpcHandlers(ipcMain)', registrationAt + 1)).toBe(-1)
  })

  it('declares the public result type and matching Window API', () => {
    const globalTypes = fs.readFileSync(path.resolve(process.cwd(), 'src/global.d.ts'), 'utf8')
    const statusTypes = fs.readFileSync(path.resolve(process.cwd(), 'src/types/backgroundProvider.ts'), 'utf8')

    expect(globalTypes).toContain("import type { BackgroundProviderStatusResult } from './types/backgroundProvider'")
    expect(globalTypes).toContain('getBackgroundProviderStatus: () => Promise<BackgroundProviderStatusResult>')
    expect(statusTypes).toContain("provider: 'wallpaper-engine'")
    expect(statusTypes).toContain("phase: 'reserved'")
    expect(statusTypes).toContain("code: 'UNAUTHORIZED'")
  })
})
