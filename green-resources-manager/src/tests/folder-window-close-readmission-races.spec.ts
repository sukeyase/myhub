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
  close(): void
  completeClose(): void
  isClosePending(): boolean
  isDestroyed(): boolean
  isMinimized(): boolean
  restore(): void
  show(): void
  focus(): void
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
  message?: string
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

interface DeferredValue<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(error: unknown): void
  isSettled(): boolean
}

interface DeferredRepositoryRead {
  folderId: string
  value: DeferredValue<FolderRepositoryResult>
}

interface FolderWindowHarness {
  manager: FolderWindowManager
  trusted: TrustedWebContentsRegistry
  validation: SenderValidation
  windows: readonly BrowserWindowDouble[]
  open(folderId: string): Promise<OpenResult>
  deferRepositoryRead(folderId: string): DeferredValue<FolderRepositoryResult>
  getRepositoryCallCount(): number
  registerExternalOwner(id: number): TrustedIdentity
  cleanupOwned(): Promise<Error[]>
}

class FolderWindowHarnessCleanupError extends Error {
  constructor(readonly errors: readonly unknown[]) {
    super('private folder-window fixture cleanup failed')
    this.name = 'FolderWindowHarnessCleanupError'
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
    name: 'folder-window-close-readmission-races-private-module-graph',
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

function createDeferredValue<T>(): DeferredValue<T> {
  let resolvePromise: (value: T) => void = () => undefined
  let rejectPromise: (error: unknown) => void = () => undefined
  let settled = false
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

  return {
    promise,
    resolve(value) {
      if (settled) return
      settled = true
      resolvePromise(value)
    },
    reject(error) {
      if (settled) return
      settled = true
      rejectPromise(error)
    },
    isSettled() {
      return settled
    },
  }
}

function folderData(folderId: string): FolderData {
  return { id: folderId, name: 'Fixture ' + folderId, pageId: 'games' }
}

function createFolderWindowHarness(): FolderWindowHarness {
  const windows: BrowserWindowDouble[] = []
  const externalOwners: TrustedIdentity[] = []
  const pendingOperations: Promise<OpenResult>[] = []
  const allRepositoryReads: DeferredRepositoryRead[] = []
  const nextRepositoryReads: DeferredRepositoryRead[] = []
  let nextWindowId = 50000
  let repositoryCalls = 0

  class PrivateBrowserWindow extends PrivateEventSource implements BrowserWindowDouble {
    readonly id: number
    readonly webContents: WebContentsDouble
    closeRequestCount = 0
    closedEventCount = 0
    lastCloseEvent: CancellableCloseEvent | null = null
    showCount = 0
    focusCount = 0
    private destroyed = false
    private minimized = false
    private closePending = false

    constructor(options: Record<string, unknown>) {
      super()
      this.id = nextWindowId++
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

    loadURL(_url: string): Promise<void> {
      return Promise.resolve()
    }

    loadFile(_filePath: string, _options: { hash: string }): Promise<void> {
      return Promise.resolve()
    }
  }

  const appPath = 'C:/grm-close-readmission'
  const indexPath = nodePath.join(appPath, 'dist', 'index.html')
  const graph = loadPrivateModules({
    app: { getAppPath: () => appPath },
    BrowserWindow: PrivateBrowserWindow,
  })
  const repo: FolderRepository = {
    getFolderById(folderId) {
      repositoryCalls += 1
      const nextRead = nextRepositoryReads.shift()
      if (!nextRead) {
        return Promise.resolve({ ok: true, data: folderData(folderId) })
      }
      if (nextRead.folderId !== folderId) {
        return Promise.reject(new Error('controlled repository read folder mismatch'))
      }
      return nextRead.value.promise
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

  function open(folderId: string): Promise<OpenResult> {
    const operation = graph.manager.openOrFocusFolderWindow(folderId)
    void operation.catch(() => undefined)
    pendingOperations.push(operation)
    return operation
  }

  return {
    ...graph,
    windows,
    open,
    deferRepositoryRead(folderId) {
      const value = createDeferredValue<FolderRepositoryResult>()
      const read = { folderId, value }
      nextRepositoryReads.push(read)
      allRepositoryReads.push(read)
      return value
    },
    getRepositoryCallCount() {
      return repositoryCalls
    },
    registerExternalOwner(id) {
      const owner: TrustedIdentity = { id, isDestroyed: () => false }
      if (!graph.trusted.registerTrustedWebContents(owner, 'main', { type: 'main' })) {
        throw new Error('private external owner registration failed')
      }
      externalOwners.push(owner)
      return owner
    },
    async cleanupOwned() {
      const errors: Error[] = []
      for (const read of allRepositoryReads) {
        if (!read.value.isSettled()) {
          read.value.resolve({ ok: true, data: folderData(read.folderId) })
        }
      }

      // The repo reads are controlled outcomes whose public operations are
      // asserted by each case. Drain them here without reporting an expected
      // repository rejection a second time as a fixture cleanup failure.
      await Promise.allSettled(allRepositoryReads.map((read) => read.value.promise))

      const operationSettlements = await Promise.allSettled(pendingOperations)
      for (const settlement of operationSettlements) {
        if (settlement.status === 'rejected') {
          errors.push(settlement.reason instanceof Error ? settlement.reason : new Error(String(settlement.reason)))
        }
      }

      try {
        graph.manager.cleanupAll()
      } catch (error) {
        errors.push(error instanceof Error ? error : new Error(String(error)))
      }

      for (const window of windows) {
        try {
          if (!window.isDestroyed()) window.completeClose()
          if (graph.trusted.getTrustedEntry(window.webContents) !== null) {
            if (!graph.trusted.unregisterTrustedWebContents(window.webContents)) {
              errors.push(new Error('owned window sender identity could not be revoked during cleanup'))
            }
          }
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
  let cleanupErrors: Error[] = []
  try {
    await run(harness)
  } catch (error) {
    bodyFailed = true
    bodyError = error
  } finally {
    cleanupErrors = await harness.cleanupOwned()
  }

  if (cleanupErrors.length > 0) {
    const errors = bodyFailed ? [bodyError, ...cleanupErrors] : cleanupErrors
    throw new FolderWindowHarnessCleanupError(errors)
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

describe('folder-window close and readmission races', () => {
  it('coalesces concurrent reopens behind one repository read and restores the cancelled window once', async () => {
    await withFolderWindowHarness(async (harness) => {
      expect(await harness.open('foldera')).toEqual({ ok: true, existed: false })
      const window = requireWindow(harness.windows, 0)
      cancelNextClose(window)
      harness.manager.closeFolderWindow('foldera')

      const showBefore = window.showCount
      const focusBefore = window.focusCount
      const read = harness.deferRepositoryRead('foldera')
      let firstSettled = false
      let secondSettled = false
      const first = harness.open('foldera').then((result) => {
        firstSettled = true
        return result
      })
      const second = harness.open('foldera').then((result) => {
        secondSettled = true
        return result
      })

      expect(harness.getRepositoryCallCount()).toBe(2)
      expect(firstSettled).toBe(false)
      expect(secondSettled).toBe(false)
      expect(harness.windows).toHaveLength(1)
      expect(window.showCount).toBe(showBefore)
      expect(window.focusCount).toBe(focusBefore)

      read.resolve({ ok: true, data: folderData('foldera') })
      const results = await Promise.all([first, second])

      expect(results).toEqual([
        { ok: true, existed: true },
        { ok: true, existed: true },
      ])
      expect(harness.getRepositoryCallCount()).toBe(2)
      expect(harness.windows).toHaveLength(1)
      expect(window.showCount - showBefore).toBe(1)
      expect(window.focusCount - focusBefore).toBe(1)
    })
  })

  it('creates one replacement when the original closes during repository revalidation', async () => {
    await withFolderWindowHarness(async (harness) => {
      expect(await harness.open('foldera')).toEqual({ ok: true, existed: false })
      const originalWindow = requireWindow(harness.windows, 0)
      const originalSender = originalWindow.webContents
      harness.manager.closeFolderWindow('foldera')

      const read = harness.deferRepositoryRead('foldera')
      const reopening = harness.open('foldera')
      expect(harness.getRepositoryCallCount()).toBe(2)
      expect(harness.windows).toHaveLength(1)

      originalWindow.completeClose()
      expect(originalWindow.isDestroyed()).toBe(true)
      expect(harness.trusted.getTrustedEntry(originalSender)).toBeNull()

      read.resolve({ ok: true, data: folderData('foldera') })
      expect(await reopening).toEqual({ ok: true, existed: false })

      const replacement = requireWindow(harness.windows, 1)
      const replacementSender = replacement.webContents
      expect(harness.getRepositoryCallCount()).toBe(2)
      expect(harness.windows).toHaveLength(2)
      expect(replacement).not.toBe(originalWindow)
      expect(originalWindow.isDestroyed()).toBe(true)
      expect(originalWindow.focusCount).toBe(0)
      expect(harness.trusted.getTrustedEntry(originalSender)).toBeNull()
      expect(harness.trusted.getTrustedEntry(replacementSender)?.wc).toBe(replacementSender)
    })
  })

  it('rejects a stale revalidation after a second cancelled close, then reuses the live window on fresh admission', async () => {
    await withFolderWindowHarness(async (harness) => {
      expect(await harness.open('foldera')).toEqual({ ok: true, existed: false })
      const window = requireWindow(harness.windows, 0)
      cancelNextClose(window)
      harness.manager.closeFolderWindow('foldera')

      const staleRead = harness.deferRepositoryRead('foldera')
      const showBefore = window.showCount
      const focusBefore = window.focusCount
      const staleReopen = harness.open('foldera')
      expect(harness.getRepositoryCallCount()).toBe(2)

      cancelNextClose(window)
      harness.manager.closeFolderWindow('foldera')
      expect(window.lastCloseEvent?.defaultPrevented).toBe(true)
      expect(window.isDestroyed()).toBe(false)
      expect(window.closedEventCount).toBe(0)

      staleRead.resolve({ ok: true, data: folderData('foldera') })
      expect(await staleReopen).toEqual({
        ok: false,
        code: 'WINDOW_CREATE_FAILED',
        message: '无法创建文件夹窗口',
      })
      expect(harness.windows).toHaveLength(1)
      expect(window.showCount).toBe(showBefore)
      expect(window.focusCount).toBe(focusBefore)

      const freshRead = harness.deferRepositoryRead('foldera')
      const freshReopen = harness.open('foldera')
      expect(harness.getRepositoryCallCount()).toBe(3)
      freshRead.resolve({ ok: true, data: folderData('foldera') })

      expect(await freshReopen).toEqual({ ok: true, existed: true })
      expect(harness.getRepositoryCallCount()).toBe(3)
      expect(harness.windows).toHaveLength(1)
      expect(requireWindow(harness.windows, 0)).toBe(window)
      expect(window.showCount - showBefore).toBe(1)
      expect(window.focusCount - focusBefore).toBe(1)
    })
  })

  it('returns manager closed when successful repository data arrives after cleanup', async () => {
    let externalOwnerAfterCleanup: (() => TrustedEntry | null) | null = null
    await withFolderWindowHarness(async (harness) => {
      expect(await harness.open('foldera')).toEqual({ ok: true, existed: false })
      const window = requireWindow(harness.windows, 0)
      const sender = window.webContents
      cancelNextClose(window)
      harness.manager.closeFolderWindow('foldera')

      const externalOwner = harness.registerExternalOwner(59004)
      externalOwnerAfterCleanup = () => harness.trusted.getTrustedEntry(externalOwner)
      const read = harness.deferRepositoryRead('foldera')
      const showBefore = window.showCount
      const focusBefore = window.focusCount
      const reopening = harness.open('foldera')
      expect(harness.getRepositoryCallCount()).toBe(2)

      harness.manager.cleanupAll()
      expect(window.isClosePending()).toBe(true)
      expect(window.isDestroyed()).toBe(false)
      expect(harness.trusted.getTrustedEntry(sender)?.wc).toBe(sender)
      expect(harness.trusted.getTrustedEntry(externalOwner)?.wc).toBe(externalOwner)

      read.resolve({ ok: true, data: folderData('foldera') })
      expect(await reopening).toEqual({
        ok: false,
        code: 'MANAGER_CLOSED',
        message: '窗口管理器已关闭',
      })
      expect(harness.windows).toHaveLength(1)
      expect(window.showCount).toBe(showBefore)
      expect(window.focusCount).toBe(focusBefore)
      expect(harness.trusted.getTrustedEntry(sender)?.wc).toBe(sender)
      expect(harness.trusted.getTrustedEntry(externalOwner)?.wc).toBe(externalOwner)

      window.completeClose()
      expect(harness.trusted.getTrustedEntry(sender)).toBeNull()
      expect(harness.trusted.getTrustedEntry(externalOwner)?.wc).toBe(externalOwner)
    })
    if (!externalOwnerAfterCleanup) throw new Error('external owner cleanup observer was not installed')
    expect(externalOwnerAfterCleanup()).toBeNull()
  })

  it('keeps manager closed and drains a late repository rejection after cleanup', async () => {
    let externalOwnerAfterCleanup: (() => TrustedEntry | null) | null = null
    await withFolderWindowHarness(async (harness) => {
      expect(await harness.open('foldera')).toEqual({ ok: true, existed: false })
      const window = requireWindow(harness.windows, 0)
      const sender = window.webContents
      cancelNextClose(window)
      harness.manager.closeFolderWindow('foldera')

      const externalOwner = harness.registerExternalOwner(59005)
      externalOwnerAfterCleanup = () => harness.trusted.getTrustedEntry(externalOwner)
      const read = harness.deferRepositoryRead('foldera')
      const repositoryDrain = read.promise.then(() => undefined, () => undefined)
      const showBefore = window.showCount
      const focusBefore = window.focusCount
      const reopening = harness.open('foldera')
      expect(harness.getRepositoryCallCount()).toBe(2)

      harness.manager.cleanupAll()
      expect(window.isClosePending()).toBe(true)
      expect(window.isDestroyed()).toBe(false)
      expect(harness.trusted.getTrustedEntry(sender)?.wc).toBe(sender)
      expect(harness.trusted.getTrustedEntry(externalOwner)?.wc).toBe(externalOwner)

      read.reject(new Error('controlled repository rejection'))
      const [result] = await Promise.all([reopening, repositoryDrain])

      expect(result).toEqual({
        ok: false,
        code: 'MANAGER_CLOSED',
        message: '窗口管理器已关闭',
      })
      expect(harness.windows).toHaveLength(1)
      expect(window.showCount).toBe(showBefore)
      expect(window.focusCount).toBe(focusBefore)
      expect(harness.trusted.getTrustedEntry(sender)?.wc).toBe(sender)
      expect(harness.trusted.getTrustedEntry(externalOwner)?.wc).toBe(externalOwner)

      window.completeClose()
      expect(harness.trusted.getTrustedEntry(sender)).toBeNull()
      expect(harness.trusted.getTrustedEntry(externalOwner)?.wc).toBe(externalOwner)
    })
    if (!externalOwnerAfterCleanup) throw new Error('external owner cleanup observer was not installed')
    expect(externalOwnerAfterCleanup()).toBeNull()
  })

  it('rejects a successful result without folder data and keeps the live window guard until closed', async () => {
    await withFolderWindowHarness(async (harness) => {
      expect(await harness.open('foldera')).toEqual({ ok: true, existed: false })
      const window = requireWindow(harness.windows, 0)
      const sender = window.webContents
      harness.manager.closeFolderWindow('foldera')

      const read = harness.deferRepositoryRead('foldera')
      const showBefore = window.showCount
      const focusBefore = window.focusCount
      const reopening = harness.open('foldera')
      read.resolve({ ok: true })

      expect(await reopening).toEqual({
        ok: false,
        code: 'FOLDER_NOT_FOUND',
        message: '文件夹不存在',
      })
      expect(harness.getRepositoryCallCount()).toBe(2)
      expect(harness.windows).toHaveLength(1)
      expect(window.isDestroyed()).toBe(false)
      expect(window.isClosePending()).toBe(true)
      expect(window.showCount).toBe(showBefore)
      expect(window.focusCount).toBe(focusBefore)
      expect(harness.trusted.getTrustedEntry(sender)?.wc).toBe(sender)
      expect(harness.validation.validateSenderFrame({
        sender,
        senderFrame: { parent: null, url: FOLDER_ROUTE },
      })).toBe(true)
      expect(harness.validation.validateSenderFrame({
        sender,
        senderFrame: { parent: null, url: EXTERNAL_URL },
      })).toBe(false)
      expect(emitWillNavigate(window, FOLDER_ROUTE)).toBe(false)
      expect(emitWillNavigate(window, EXTERNAL_URL)).toBe(true)

      window.completeClose()
      expect(harness.trusted.getTrustedEntry(sender)).toBeNull()
    })
  })
})

