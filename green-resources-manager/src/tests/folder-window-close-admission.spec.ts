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

interface CancellableCloseEvent {
  defaultPrevented: boolean
  preventDefault(): void
}

interface TrustedIdentity {
  id: number
  isDestroyed(): boolean
}

interface WebContentsDouble extends EventSource, TrustedIdentity {
  setWindowOpenHandler(handler: (...args: unknown[]) => unknown): void
}

interface BrowserWindowDouble extends EventSource {
  readonly id: number
  readonly webContents: WebContentsDouble
  readonly closeRequestCount: number
  readonly closedEventCount: number
  readonly lastCloseEvent: CancellableCloseEvent | null
  readonly showCount: number
  readonly focusCount: number
  readonly title: string
  readonly titleChanges: readonly string[]
  close(): void
  completeClose(): void
  isClosePending(): boolean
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

interface FolderRepositoryResult {
  ok: boolean
  data?: FolderData
  code?: string
  message?: string
}

type NextRepositoryOutcome =
  | { type: 'result'; result: FolderRepositoryResult }
  | { type: 'throw'; error: unknown }

interface FolderRepository {
  getFolderById(folderId: string): Promise<FolderRepositoryResult>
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
  updateFolderWindowTitle(folderId: string, newName: string): void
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

interface SenderValidation {
  configureSenderValidation(config: { isDev?: boolean; indexPath?: string | null }): void
  isPageAllowedForRole(senderUrl: string, role: string): boolean
  validateSenderFrame(event: {
    sender: TrustedIdentity
    senderFrame: { parent: unknown; url: string }
  }): boolean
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
  validation: SenderValidation
  windows: readonly BrowserWindowDouble[]
  registerExternalOwner(id: number): TrustedIdentity
  setNextRepositoryResult(result: FolderRepositoryResult): void
  setNextRepositoryFailure(error: unknown): void
  getRepositoryCallCount(): number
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
  validation: SenderValidation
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
    name: 'folder-window-close-admission-private-module-graph',
    codeGeneration: { strings: false, wasm: false },
  })

  let load: (filename: string) => unknown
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

  load = (filename: string): unknown => {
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
    Reflect.apply(factory as (...args: unknown[]) => unknown, undefined, [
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
    validation: load(SOURCE_PATHS.senderValidation) as SenderValidation,
  }
}

function createFolderWindowHarness(): FolderWindowHarness {
  const windows: BrowserWindowDouble[] = []
  const externalOwners: TrustedIdentity[] = []
  let nextId = 50000
  let repositoryCalls = 0
  let nextRepositoryOutcome: NextRepositoryOutcome | null = null

  class PrivateBrowserWindow extends PrivateEventSource implements BrowserWindowDouble {
    readonly id: number
    readonly webContents: PrivateWebContents
    closeRequestCount = 0
    closedEventCount = 0
    lastCloseEvent: CancellableCloseEvent | null = null
    showCount = 0
    focusCount = 0
    title: string
    readonly titleChanges: string[] = []
    private destroyed = false
    private minimized = false
    private closePending = false

    constructor(options: Record<string, unknown>) {
      super()
      this.id = nextId++
      this.title = typeof options.title === 'string' ? options.title : ''
      this.webContents = new PrivateWebContents(this.id, () => this.destroyed)
      this.on('closed', () => {
        this.closedEventCount += 1
      })
      windows.push(this)
    }

    close(): void {
      this.closeRequestCount += 1
      const event: CancellableCloseEvent = {
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true
        },
      }
      this.lastCloseEvent = event
      this.emit('close', event)
      if (!event.defaultPrevented) this.closePending = true
    }

    completeClose(): void {
      if (this.destroyed) return
      this.closePending = false
      this.destroyed = true
      this.emit('closed')
    }

    isClosePending(): boolean {
      return this.closePending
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

    show(): void {
      this.showCount += 1
    }

    focus(): void {
      this.focusCount += 1
    }

    setTitle(title: string): void {
      this.title = title
      this.titleChanges.push(title)
    }

    loadURL(_url: string): Promise<void> {
      return Promise.resolve()
    }

    loadFile(_filePath: string, _options: { hash: string }): Promise<void> {
      return Promise.resolve()
    }
  }

  const graph = loadPrivateModules({
    app: { getAppPath: () => 'C:\\grm-close-admission' },
    BrowserWindow: PrivateBrowserWindow,
  })
  const appPath = 'C:\\grm-close-admission'
  const indexPath = nodePath.join(appPath, 'dist', 'index.html')
  const repo: FolderRepository = {
    async getFolderById(folderId) {
      repositoryCalls += 1
      const outcome = nextRepositoryOutcome
      nextRepositoryOutcome = null
      if (outcome?.type === 'throw') throw outcome.error
      if (outcome?.type === 'result') return outcome.result
      return {
        ok: true,
        data: { id: folderId, name: 'Fixture ' + folderId, pageId: 'games' },
      }
    },
  }

  graph.validation.configureSenderValidation({ isDev: true, indexPath })
  graph.manager.configure({
    isDev: true,
    appPath,
    indexPath,
    BrowserWindow: PrivateBrowserWindow,
    repo,
  })

  return {
    ...graph,
    windows,
    registerExternalOwner(id: number): TrustedIdentity {
      const owner = createExternalOwner(id)
      if (!graph.trusted.registerTrustedWebContents(owner, 'main', { type: 'main' })) {
        throw new Error('private external owner registration failed')
      }
      externalOwners.push(owner)
      return owner
    },
    setNextRepositoryResult(result: FolderRepositoryResult): void {
      nextRepositoryOutcome = { type: 'result', result }
    },
    setNextRepositoryFailure(error: unknown): void {
      nextRepositoryOutcome = { type: 'throw', error }
    },
    getRepositoryCallCount(): number {
      return repositoryCalls
    },
    cleanupOwned(): Error[] {
      const errors: Error[] = []
      try {
        graph.manager.cleanupAll()
      } catch (error) {
        errors.push(error instanceof Error ? error : new Error(String(error)))
      }
      for (const window of windows) {
        if (!window.isDestroyed()) {
          try {
            window.completeClose()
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
      for (const owner of externalOwners) {
        try {
          if (!graph.trusted.unregisterTrustedWebContents(owner)) {
            errors.push(new Error('owned external owner was not registered during cleanup'))
          }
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
): Promise<void> {
  const harness = createFolderWindowHarness()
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

function requireWindow(
  windows: readonly BrowserWindowDouble[],
  index: number,
): BrowserWindowDouble {
  const window = windows[index]
  if (!window) throw new Error('owned BrowserWindow fixture was not created')
  return window
}

function createExternalOwner(id: number): TrustedIdentity {
  return { id, isDestroyed: () => false }
}

function cancelNextClose(window: BrowserWindowDouble): void {
  window.once('close', (value) => {
    const event = value as CancellableCloseEvent
    event.preventDefault()
  })
}

function emitWillNavigate(window: BrowserWindowDouble, url: string): boolean {
  let defaultPrevented = false
  window.webContents.emit('will-navigate', {
    preventDefault() {
      defaultPrevented = true
    },
  }, url)
  return defaultPrevented
}

const FOLDER_ROUTE = 'http://localhost:5173/#/folder/foldera?pageId=games'
const EXTERNAL_URL = 'https://outside.invalid/'

describe('folder-window asynchronous and cancelled close admission', () => {
  it('keeps the original trusted sender until the asynchronous closed event arrives', async () => {
    let externalOwnerAfterCleanup: (() => TrustedEntry | null) | null = null
    await withFolderWindowHarness(async ({ manager, trusted, windows, registerExternalOwner }) => {
      const opened = await manager.openOrFocusFolderWindow('foldera')
      expect(opened).toEqual({ ok: true, existed: false })

      const window = requireWindow(windows, 0)
      const sender = window.webContents
      const externalOwner = registerExternalOwner(59001)
      externalOwnerAfterCleanup = () => trusted.getTrustedEntry(externalOwner)
      expect(trusted.getTrustedEntry(sender)?.wc).toBe(sender)

      manager.closeFolderWindow('foldera')

      expect({
        closeRequests: window.closeRequestCount,
        closePending: window.isClosePending(),
        destroyed: window.isDestroyed(),
        closedEvents: window.closedEventCount,
        trustedBeforeClosed: trusted.getTrustedEntry(sender)?.wc === sender,
        externalOwnerPreserved: trusted.getTrustedEntry(externalOwner)?.wc === externalOwner,
      }).toEqual({
        closeRequests: 1,
        closePending: true,
        destroyed: false,
        closedEvents: 0,
        trustedBeforeClosed: true,
        externalOwnerPreserved: true,
      })

      window.completeClose()

      expect({
        destroyed: window.isDestroyed(),
        closedEvents: window.closedEventCount,
        originalSenderRevoked: trusted.getTrustedEntry(sender) === null,
        externalOwnerPreserved: trusted.getTrustedEntry(externalOwner)?.wc === externalOwner,
      }).toEqual({
        destroyed: true,
        closedEvents: 1,
        originalSenderRevoked: true,
        externalOwnerPreserved: true,
      })
    })
    if (!externalOwnerAfterCleanup) throw new Error('external owner cleanup observer was not installed')
    expect(externalOwnerAfterCleanup()).toBeNull()
  })

  it('reuses one window and updates its title when a programmatic close is cancelled', async () => {
    await withFolderWindowHarness(async ({ manager, trusted, windows }) => {
      const opened = await manager.openOrFocusFolderWindow('foldera')
      expect(opened.ok).toBe(true)
      const window = requireWindow(windows, 0)
      const sender = window.webContents
      cancelNextClose(window)

      manager.closeFolderWindow('foldera')

      expect(window.lastCloseEvent?.defaultPrevented).toBe(true)
      expect(window.isDestroyed()).toBe(false)
      expect(window.isClosePending()).toBe(false)
      expect(window.closedEventCount).toBe(0)
      expect(trusted.getTrustedEntry(sender)?.wc).toBe(sender)

      const reopened = await manager.openOrFocusFolderWindow('foldera')
      expect(reopened).toEqual({ ok: true, existed: true })
      expect(windows).toHaveLength(1)
      expect(window.showCount).toBe(1)
      expect(window.focusCount).toBe(1)

      manager.updateFolderWindowTitle('foldera', '  Renamed folder  ')
      expect(window.title).toBe('Renamed folder')
      expect(window.titleChanges).toEqual(['Renamed folder'])
    })
  })

  it('keeps the real folder navigation guard after a cancelled close', async () => {
    await withFolderWindowHarness(async ({ manager, trusted, validation, windows }) => {
      const opened = await manager.openOrFocusFolderWindow('foldera')
      expect(opened.ok).toBe(true)
      const window = requireWindow(windows, 0)
      const sender = window.webContents

      expect(validation.isPageAllowedForRole(FOLDER_ROUTE, 'folder')).toBe(true)
      expect(validation.isPageAllowedForRole(EXTERNAL_URL, 'folder')).toBe(false)
      expect(validation.validateSenderFrame({
        sender,
        senderFrame: { parent: null, url: FOLDER_ROUTE },
      })).toBe(true)
      expect(validation.validateSenderFrame({
        sender,
        senderFrame: { parent: null, url: EXTERNAL_URL },
      })).toBe(false)
      expect(emitWillNavigate(window, FOLDER_ROUTE)).toBe(false)
      expect(emitWillNavigate(window, EXTERNAL_URL)).toBe(true)

      cancelNextClose(window)
      manager.closeFolderWindow('foldera')

      expect(window.lastCloseEvent?.defaultPrevented).toBe(true)
      expect(window.isDestroyed()).toBe(false)
      expect(window.closedEventCount).toBe(0)
      expect(trusted.getTrustedEntry(sender)?.wc).toBe(sender)
      expect(validation.validateSenderFrame({
        sender,
        senderFrame: { parent: null, url: FOLDER_ROUTE },
      })).toBe(true)
      expect(validation.validateSenderFrame({
        sender,
        senderFrame: { parent: null, url: EXTERNAL_URL },
      })).toBe(false)
      expect(emitWillNavigate(window, FOLDER_ROUTE)).toBe(false)
      expect(emitWillNavigate(window, EXTERNAL_URL)).toBe(true)
    })
  })

  it('revokes each manager sender only after shutdown windows emit closed', async () => {
    let externalOwnerAfterCleanup: (() => TrustedEntry | null) | null = null
    await withFolderWindowHarness(async ({ manager, trusted, windows, registerExternalOwner }) => {
      expect((await manager.openOrFocusFolderWindow('foldera')).ok).toBe(true)
      expect((await manager.openOrFocusFolderWindow('folderb')).ok).toBe(true)

      const firstWindow = requireWindow(windows, 0)
      const secondWindow = requireWindow(windows, 1)
      const firstSender = firstWindow.webContents
      const secondSender = secondWindow.webContents
      const externalOwner = registerExternalOwner(59002)
      externalOwnerAfterCleanup = () => trusted.getTrustedEntry(externalOwner)
      expect(trusted.getTrustedEntry(firstSender)?.wc).toBe(firstSender)
      expect(trusted.getTrustedEntry(secondSender)?.wc).toBe(secondSender)

      manager.cleanupAll()

      expect({
        firstClosePending: firstWindow.isClosePending(),
        secondClosePending: secondWindow.isClosePending(),
        firstDestroyed: firstWindow.isDestroyed(),
        secondDestroyed: secondWindow.isDestroyed(),
        firstClosedEvents: firstWindow.closedEventCount,
        secondClosedEvents: secondWindow.closedEventCount,
        firstStillTrusted: trusted.getTrustedEntry(firstSender)?.wc === firstSender,
        secondStillTrusted: trusted.getTrustedEntry(secondSender)?.wc === secondSender,
        externalOwnerPreserved: trusted.getTrustedEntry(externalOwner)?.wc === externalOwner,
      }).toEqual({
        firstClosePending: true,
        secondClosePending: true,
        firstDestroyed: false,
        secondDestroyed: false,
        firstClosedEvents: 0,
        secondClosedEvents: 0,
        firstStillTrusted: true,
        secondStillTrusted: true,
        externalOwnerPreserved: true,
      })

      const openAfterShutdown = await manager.openOrFocusFolderWindow('folderc')
      expect(openAfterShutdown.ok).toBe(false)
      expect(openAfterShutdown.code).toBe('MANAGER_CLOSED')
      expect(windows).toHaveLength(2)

      firstWindow.completeClose()
      expect(firstWindow.isDestroyed()).toBe(true)
      expect(firstWindow.closedEventCount).toBe(1)
      expect(trusted.getTrustedEntry(firstSender)).toBeNull()
      expect(trusted.getTrustedEntry(secondSender)?.wc).toBe(secondSender)
      expect(trusted.getTrustedEntry(externalOwner)?.wc).toBe(externalOwner)

      secondWindow.completeClose()
      expect(secondWindow.isDestroyed()).toBe(true)
      expect(secondWindow.closedEventCount).toBe(1)
      expect(trusted.getTrustedEntry(firstSender)).toBeNull()
      expect(trusted.getTrustedEntry(secondSender)).toBeNull()
      expect(trusted.getTrustedEntry(externalOwner)?.wc).toBe(externalOwner)
    })
    if (!externalOwnerAfterCleanup) throw new Error('external owner cleanup observer was not installed')
    expect(externalOwnerAfterCleanup()).toBeNull()
  })

  it('does not refocus or create a window when the repository reports a deleted folder after close', async () => {
    await withFolderWindowHarness(async ({
      manager,
      trusted,
      windows,
      setNextRepositoryResult,
      getRepositoryCallCount,
    }) => {
      expect((await manager.openOrFocusFolderWindow('foldera')).ok).toBe(true)
      const window = requireWindow(windows, 0)
      const sender = window.webContents

      manager.closeFolderWindow('foldera')
      setNextRepositoryResult({
        ok: false,
        code: 'FOLDER_NOT_FOUND',
        message: '文件夹不存在',
      })

      const reopened = await manager.openOrFocusFolderWindow('foldera')

      expect(reopened.ok).toBe(false)
      expect(reopened.code).toBe('FOLDER_NOT_FOUND')
      expect(getRepositoryCallCount()).toBe(2)
      expect(windows).toHaveLength(1)
      expect(window.showCount).toBe(0)
      expect(window.focusCount).toBe(0)
      expect(window.isDestroyed()).toBe(false)
      expect(window.isClosePending()).toBe(true)
      expect(trusted.getTrustedEntry(sender)?.wc).toBe(sender)
    })
  })

  it('does not refocus or create a window when repository revalidation fails after close', async () => {
    await withFolderWindowHarness(async ({
      manager,
      trusted,
      windows,
      setNextRepositoryFailure,
      getRepositoryCallCount,
    }) => {
      expect((await manager.openOrFocusFolderWindow('foldera')).ok).toBe(true)
      const window = requireWindow(windows, 0)
      const sender = window.webContents

      manager.closeFolderWindow('foldera')
      setNextRepositoryFailure(new Error('controlled repository read failure'))

      const reopened = await manager.openOrFocusFolderWindow('foldera')

      expect(reopened.ok).toBe(false)
      expect(reopened.code).toBe('DATABASE_ERROR')
      expect(getRepositoryCallCount()).toBe(2)
      expect(windows).toHaveLength(1)
      expect(window.showCount).toBe(0)
      expect(window.focusCount).toBe(0)
      expect(window.isDestroyed()).toBe(false)
      expect(window.isClosePending()).toBe(true)
      expect(trusted.getTrustedEntry(sender)?.wc).toBe(sender)
    })
  })
})
