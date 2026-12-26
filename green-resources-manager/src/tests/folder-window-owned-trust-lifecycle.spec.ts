import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import * as nodePath from 'node:path'
import { createContext, Script } from 'node:vm'
import { fileURLToPath, URL } from 'node:url'

type EventListener = (...args: unknown[]) => void

interface EventSource {
  on(event: string, listener: EventListener): void
  once(event: string, listener: EventListener): void
  removeListener(event: string, listener: EventListener): void
  emit(event: string, ...args: unknown[]): void
}

interface TrustedIdentity {
  id: number
  isDestroyed(): boolean
}

interface WebContentsDouble extends EventSource, TrustedIdentity {
  setWindowOpenHandler(handler: (...args: unknown[]) => unknown): void
}

interface BrowserWindowDouble extends EventSource {
  id: number
  webContents: WebContentsDouble
  close(): void
  isDestroyed(): boolean
  isMinimized(): boolean
  restore(): void
  show(): void
  focus(): void
  setTitle(title: string): void
  loadURL(url: string): Promise<void>
  loadFile(filePath: string, options: { hash: string }): Promise<void>
}

interface BrowserWindowConstructor {
  new (options: Record<string, unknown>): BrowserWindowDouble
}

interface FolderData {
  id: string
  name: string
  pageId: string
}

interface FolderRepository {
  getFolderById(folderId: string): Promise<{ ok: boolean; data?: FolderData }>
}

interface FolderWindowConfig {
  isDev: boolean
  appPath: string
  indexPath: string
  BrowserWindow: BrowserWindowConstructor
  repo: FolderRepository
}

interface OpenResult {
  ok: boolean
  existed?: boolean
  code?: string
}

interface FolderWindowManager {
  configure(config: FolderWindowConfig): void
  openOrFocusFolderWindow(folderId: string): Promise<OpenResult>
  closeFolderWindow(folderId: string): void
  cleanupAll(): void
}

interface TrustedEntry {
  wc: TrustedIdentity
  role: string
  page: { type: string; path: string | null }
}

interface TrustedWebContentsRegistry {
  registerTrustedWebContents(
    sender: TrustedIdentity,
    role: string,
    pageSpec?: { type?: string; path?: string | null },
  ): boolean
  unregisterTrustedWebContents(sender: TrustedIdentity): boolean
  getTrustedEntry(sender: TrustedIdentity): TrustedEntry | null
}

interface ElectronDouble {
  app: { getAppPath(): string }
  BrowserWindow: BrowserWindowConstructor
}

interface CommonJsModuleRecord {
  exports: unknown
}

interface FolderWindowHarness {
  manager: FolderWindowManager
  trusted: TrustedWebContentsRegistry
  windows: readonly BrowserWindowDouble[]
  cleanupOwned(): Error[]
}

class FolderWindowFixtureCleanupError extends Error {
  constructor(readonly errors: readonly unknown[]) {
    super('private folder-window fixture cleanup failed')
    this.name = 'FolderWindowFixtureCleanupError'
  }
}

const TEST_DIRECTORY = nodePath.dirname(fileURLToPath(import.meta.url))
const ELECTRON_ROOT = nodePath.resolve(TEST_DIRECTORY, '../../electron')
const SOURCE_PATHS = {
  folderWindow: nodePath.resolve(ELECTRON_ROOT, 'window/folder-window.js'),
  rendererRecovery: nodePath.resolve(ELECTRON_ROOT, 'window/renderer-recovery.js'),
  preloadResolver: nodePath.resolve(ELECTRON_ROOT, 'utils/resolve-preload-path.js'),
  trustedWebContents: nodePath.resolve(ELECTRON_ROOT, 'utils/trusted-webcontents.js'),
  senderValidation: nodePath.resolve(ELECTRON_ROOT, 'utils/validate-sender-frame.js'),
  ipcGate: nodePath.resolve(ELECTRON_ROOT, 'utils/ipc-gate.js'),
  denialObserver: nodePath.resolve(ELECTRON_ROOT, 'utils/round23-ipc-denial-observer.js'),
  smokeAdapter: nodePath.resolve(ELECTRON_ROOT, 'utils/round23-smoke-external-adapter.js'),
}
const APPROVED_SOURCE_PATHS = new Set<string>(Object.values(SOURCE_PATHS))

class PrivateEventSource implements EventSource {
  private readonly listeners = new Map<string, Array<{ listener: EventListener; once: boolean }>>()

  on(event: string, listener: EventListener): void {
    const current = this.listeners.get(event) ?? []
    current.push({ listener, once: false })
    this.listeners.set(event, current)
  }

  once(event: string, listener: EventListener): void {
    const current = this.listeners.get(event) ?? []
    current.push({ listener, once: true })
    this.listeners.set(event, current)
  }

  removeListener(event: string, listener: EventListener): void {
    const current = this.listeners.get(event) ?? []
    this.listeners.set(event, current.filter((slot) => slot.listener !== listener))
  }

  emit(event: string, ...args: unknown[]): void {
    const snapshot = [...(this.listeners.get(event) ?? [])]
    for (const slot of snapshot) {
      if (slot.once) this.removeListener(event, slot.listener)
      slot.listener(...args)
    }
  }
}

class PrivateWebContents extends PrivateEventSource implements WebContentsDouble {
  constructor(
    readonly id: number,
    private readonly ownerIsDestroyed: () => boolean,
  ) {
    super()
  }

  isDestroyed(): boolean {
    return this.ownerIsDestroyed()
  }

  setWindowOpenHandler(_handler: (...args: unknown[]) => unknown): void {}
}

function readApprovedSource(filename: string): string {
  if (!APPROVED_SOURCE_PATHS.has(filename)) {
    throw new Error('private module graph rejected source path: ' + filename)
  }
  return readFileSync(filename, 'utf8')
}

function loadPrivateModules(electronDouble: ElectronDouble): {
  manager: FolderWindowManager
  trusted: TrustedWebContentsRegistry
} {
  const moduleTable = new Map<string, CommonJsModuleRecord>()
  const blockedFilesystem = new Proxy({}, {
    get(_target, property) {
      return () => {
        throw new Error('private module graph denied filesystem operation: ' + String(property))
      }
    },
  })
  const blockedOs = new Proxy({}, {
    get(_target, property) {
      return () => {
        throw new Error('private module graph denied OS operation: ' + String(property))
      }
    },
  })
  const processShim = Object.freeze({
    env: Object.freeze({}),
    pid: 1,
    platform: 'win32',
  })
  const consoleShim = Object.freeze({
    log: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  })
  const context = createContext({
    process: processShim,
    console: consoleShim,
    URL,
  }, {
    name: 'folder-window-owned-trust-private-module-graph',
    codeGeneration: { strings: false, wasm: false },
  })

  const requireFor = (parentFilename: string): ((request: string) => unknown) => {
    return (request: string): unknown => {
      if (parentFilename === SOURCE_PATHS.ipcGate && request === '../private/ordinary-boundary') {
        return Object.freeze({ ordinaryIpcPathCheck: () => null })
      }
      if (request === 'path' || request === 'node:path') return nodePath
      if (request === 'fs' || request === 'node:fs') return blockedFilesystem
      if (request === 'os' || request === 'node:os') return blockedOs
      if (request === 'electron') return electronDouble
      if (!request.startsWith('.')) {
        throw new Error('private module graph denied external module: ' + request)
      }

      const relativePath = request.endsWith('.js') ? request : request + '.js'
      const targetFilename = nodePath.resolve(nodePath.dirname(parentFilename), relativePath)
      if (!APPROVED_SOURCE_PATHS.has(targetFilename)) {
        throw new Error('private module graph denied local module: ' + request)
      }
      return load(targetFilename)
    }
  }

  const load = (filename: string): unknown => {
    if (!APPROVED_SOURCE_PATHS.has(filename)) {
      throw new Error('private module graph denied module path: ' + filename)
    }
    const cached = moduleTable.get(filename)
    if (cached) return cached.exports

    const moduleRecord: CommonJsModuleRecord = { exports: {} }
    moduleTable.set(filename, moduleRecord)
    const wrapperSource =
      '(function (require, module, exports, __filename, __dirname) {\n' +
      readApprovedSource(filename) +
      '\n})'
    const factory = new Script(wrapperSource, { filename }).runInContext(context)
    if (typeof factory !== 'function') {
      throw new Error('private module graph did not produce a CommonJS factory: ' + filename)
    }
    Reflect.apply(factory, undefined, [
      requireFor(filename),
      moduleRecord,
      moduleRecord.exports,
      filename,
      nodePath.dirname(filename),
    ])
    return moduleRecord.exports
  }

  return {
    manager: load(SOURCE_PATHS.folderWindow) as FolderWindowManager,
    trusted: load(SOURCE_PATHS.trustedWebContents) as TrustedWebContentsRegistry,
  }
}

function createFolderWindowHarness(webContentsIds: readonly number[] = []): FolderWindowHarness {
  const windows: BrowserWindowDouble[] = []
  let nextId = 1000
  let nextRequestedId = 0

  class PrivateBrowserWindow extends PrivateEventSource implements BrowserWindowDouble {
    readonly id: number
    readonly webContents: PrivateWebContents
    private destroyed = false
    private minimized = false

    constructor(_options: Record<string, unknown>) {
      super()
      this.id = nextRequestedId < webContentsIds.length
        ? webContentsIds[nextRequestedId++]
        : nextId++
      this.webContents = new PrivateWebContents(this.id, () => this.destroyed)
      windows.push(this)
    }

    close(): void {
      if (this.destroyed) return
      this.destroyed = true
      this.emit('closed')
    }

    isDestroyed(): boolean {
      return this.destroyed
    }

    isMinimized(): boolean {
      return this.minimized
    }

    restore(): void {
      this.minimized = false
    }

    show(): void {}

    focus(): void {}

    setTitle(_title: string): void {}

    loadURL(_url: string): Promise<void> {
      return Promise.resolve()
    }

    loadFile(_filePath: string, _options: { hash: string }): Promise<void> {
      return Promise.resolve()
    }
  }

  const graph = loadPrivateModules({
    app: { getAppPath: () => 'C:\\grm-stage-a-owned' },
    BrowserWindow: PrivateBrowserWindow,
  })
  const repo: FolderRepository = {
    async getFolderById(folderId) {
      return {
        ok: true,
        data: { id: folderId, name: 'Fixture ' + folderId, pageId: 'games' },
      }
    },
  }
  graph.manager.configure({
    isDev: true,
    appPath: 'C:\\grm-stage-a-owned',
    indexPath: 'C:\\grm-stage-a-owned\\dist\\index.html',
    BrowserWindow: PrivateBrowserWindow,
    repo,
  })

  return {
    ...graph,
    windows,
    cleanupOwned(): Error[] {
      const errors: Error[] = []
      for (const window of windows) {
        if (!window.isDestroyed()) {
          try {
            window.close()
          } catch (error) {
            errors.push(error instanceof Error ? error : new Error(String(error)))
          }
        }
        try {
          graph.trusted.unregisterTrustedWebContents(window.webContents)
        } catch (error) {
          errors.push(error instanceof Error ? error : new Error(String(error)))
        }
      }
      return errors
    },
  }
}

async function withFolderWindowHarness(
  run: (harness: FolderWindowHarness) => Promise<void>,
  webContentsIds: readonly number[] = [],
): Promise<void> {
  const harness = createFolderWindowHarness(webContentsIds)
  let bodyFailed = false
  let bodyError: unknown
  try {
    await run(harness)
  } catch (error) {
    bodyFailed = true
    bodyError = error
  }

  const cleanupErrors = harness.cleanupOwned()
  if (cleanupErrors.length > 0) {
    const errors = bodyFailed ? [bodyError, ...cleanupErrors] : cleanupErrors
    throw new FolderWindowFixtureCleanupError(errors)
  }
  if (bodyFailed) throw bodyError
}

describe('folder-window owned trusted identity lifecycle', () => {
  it('a natural closed event unregisters the exact folder webContents object', async () => {
    await withFolderWindowHarness(async ({ manager, trusted, windows }) => {
      const opened = await manager.openOrFocusFolderWindow('foldera')
      expect(opened.ok).toBe(true)
      expect(opened.existed).toBe(false)

      const window = windows[0]
      const sender = window.webContents
      const beforeClose = trusted.getTrustedEntry(sender)
      expect(beforeClose?.wc).toBe(sender)
      expect(beforeClose?.role).toBe('folder')
      expect(beforeClose?.page.type).toBe('folder')
      expect(beforeClose?.page.path).toBeNull()

      window.close()

      expect(trusted.getTrustedEntry(sender)).toBeNull()
    })
  })

  it('closeFolderWindow revokes its own trusted sender after programmatic close', async () => {
    await withFolderWindowHarness(async ({ manager, trusted, windows }) => {
      await manager.openOrFocusFolderWindow('foldera')
      const sender = windows[0].webContents
      expect(trusted.getTrustedEntry(sender)?.wc).toBe(sender)

      manager.closeFolderWindow('foldera')

      expect(trusted.getTrustedEntry(sender)).toBeNull()
    })
  })

  it('cleanupAll revokes its windows while preserving another registered owner', async () => {
    await withFolderWindowHarness(async ({ manager, trusted, windows }) => {
      await manager.openOrFocusFolderWindow('foldera')
      await manager.openOrFocusFolderWindow('folderb')
      const firstSender = windows[0].webContents
      const secondSender = windows[1].webContents
      const externalOwner: TrustedIdentity = {
        id: 9000,
        isDestroyed: () => false,
      }
      expect(trusted.getTrustedEntry(firstSender)?.wc).toBe(firstSender)
      expect(trusted.getTrustedEntry(secondSender)?.wc).toBe(secondSender)
      expect(trusted.registerTrustedWebContents(externalOwner, 'main', { type: 'main' })).toBe(true)

      manager.cleanupAll()

      const externalEntry = trusted.getTrustedEntry(externalOwner)
      const openAfterShutdown = await manager.openOrFocusFolderWindow('folderc')
      expect({
        firstClosed: windows[0].isDestroyed(),
        secondClosed: windows[1].isDestroyed(),
        firstSenderRevoked: trusted.getTrustedEntry(firstSender) === null,
        secondSenderRevoked: trusted.getTrustedEntry(secondSender) === null,
        otherOwnerPreserved: externalEntry?.wc === externalOwner &&
          externalEntry.role === 'main' &&
          externalEntry.page.type === 'main',
        reopenCode: openAfterShutdown.code,
        createdWindows: windows.length,
      }).toEqual({
        firstClosed: true,
        secondClosed: true,
        firstSenderRevoked: true,
        secondSenderRevoked: true,
        otherOwnerPreserved: true,
        reopenCode: 'MANAGER_CLOSED',
        createdWindows: 2,
      })
    })
  })

  it('a stale closed callback cannot unregister a new object that reuses the id', async () => {
    await withFolderWindowHarness(async ({ manager, trusted, windows }) => {
      await manager.openOrFocusFolderWindow('foldera')
      const oldWindow = windows[0]
      const oldSender = oldWindow.webContents
      expect(trusted.getTrustedEntry(oldSender)?.wc).toBe(oldSender)

      oldWindow.close()
      expect(trusted.getTrustedEntry(oldSender)).toBeNull()

      const reopened = await manager.openOrFocusFolderWindow('foldera')
      const newWindow = windows[1]
      const newSender = newWindow.webContents
      expect(reopened.ok).toBe(true)
      expect(reopened.existed).toBe(false)
      expect(newSender).not.toBe(oldSender)
      expect(newSender.id).toBe(oldSender.id)
      expect(trusted.getTrustedEntry(newSender)?.wc).toBe(newSender)

      oldWindow.emit('closed')

      const currentEntry = trusted.getTrustedEntry(newSender)
      expect({
        oldObjectRejected: trusted.getTrustedEntry(oldSender) === null,
        newObjectStillTrusted: currentEntry?.wc === newSender,
        newObjectRole: currentEntry?.role,
      }).toEqual({
        oldObjectRejected: true,
        newObjectStillTrusted: true,
        newObjectRole: 'folder',
      })
    }, [42001, 42001])
  })
})
