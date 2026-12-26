// @vitest-environment node

import { describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import * as nodePath from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

type Deferred<T> = {
  promise: Promise<T>
  resolve(value: T): void
}

type ArchiveHandlerResult = {
  success?: boolean
  passwordCorrect?: boolean
  [key: string]: unknown
}

type CapturedHandler = (event: unknown, ...args: unknown[]) => unknown

type SpawnRecord = {
  command: string
  args: unknown[]
  options: unknown
}

type ControlledChild = EventEmitter & {
  stdout: EventEmitter
  stderr: EventEmitter
}

type SpawnedChild = {
  child: ControlledChild
  record: SpawnRecord
}

type ConsoleCall = {
  method: string
  args: unknown[]
}

type HandlerCase = {
  channel: 'compress-file' | 'extract-archive' | 'test-archive-password'
  args: unknown[]
  command: string
  expectedSource: string
  probesVersion: boolean
}

const testDirectory = nodePath.dirname(fileURLToPath(import.meta.url))
const appRoot = nodePath.resolve(testDirectory, '../..')
const systemHandlersPath = nodePath.join(appRoot, 'electron/ipc/system-handlers.js')
const round23AdapterPath = nodePath.join(appRoot, 'electron/utils/round23-smoke-external-adapter.js')
const externalUrlPolicyPath = nodePath.join(appRoot, 'electron/utils/external-url-policy.js')
const ipcGatePath = nodePath.join(appRoot, 'electron/utils/ipc-gate.js')
const trustedWebContentsPath = nodePath.join(appRoot, 'electron/utils/trusted-webcontents.js')
const senderValidationPath = nodePath.join(appRoot, 'electron/utils/validate-sender-frame.js')
const round23DenialObserverPath = nodePath.join(appRoot, 'electron/utils/round23-ipc-denial-observer.js')
const systemHandlersSource = readFileSync(systemHandlersPath, 'utf8')
const round23AdapterSource = readFileSync(round23AdapterPath, 'utf8')
const externalUrlPolicySource = readFileSync(externalUrlPolicyPath, 'utf8')
const ipcGateSource = readFileSync(ipcGatePath, 'utf8')
const trustedWebContentsSource = readFileSync(trustedWebContentsPath, 'utf8')
const senderValidationSource = readFileSync(senderValidationPath, 'utf8')
const round23DenialObserverSource = readFileSync(round23DenialObserverPath, 'utf8')
const hostRequire = createRequire(systemHandlersPath)

const DEV_MAIN_URL = 'http://localhost:5173/'
const SOURCE_FILE = 'C:\\Owned Archive VM Fixture\\notes.txt'
const ARCHIVE_FILE = 'C:\\Owned Archive VM Fixture\\bundle.zip'
const ARCHIVE_OUTPUT = 'C:\\Owned Archive VM Fixture\\notes.txt.zip'
const OUTPUT_DIRECTORY = 'C:\\Owned Archive VM Fixture\\bundle'
const WINRAR_EXECUTABLE = 'C:\\Program Files\\WinRAR\\WinRAR.exe'
const SEVEN_ZIP_EXECUTABLE = 'C:\\Program Files\\7-Zip\\7z.exe'
const CONTROL_PASSWORD = 'synthetic-control-password-only'
const PASSWORD_SENTINEL = 'SYNTHETIC_ARCHIVE_PASSWORD_SENTINEL_20261028'

const archiveHandlerCases: HandlerCase[] = [
  {
    channel: 'compress-file',
    args: [SOURCE_FILE, ARCHIVE_OUTPUT],
    command: WINRAR_EXECUTABLE,
    expectedSource: 'notes.txt',
    probesVersion: false,
  },
  {
    channel: 'extract-archive',
    args: [ARCHIVE_FILE, OUTPUT_DIRECTORY, CONTROL_PASSWORD],
    command: SEVEN_ZIP_EXECUTABLE,
    expectedSource: ARCHIVE_FILE,
    probesVersion: true,
  },
  {
    channel: 'test-archive-password',
    args: [ARCHIVE_FILE, CONTROL_PASSWORD],
    command: SEVEN_ZIP_EXECUTABLE,
    expectedSource: ARCHIVE_FILE,
    probesVersion: true,
  },
]

function createDeferred<T>(): Deferred<T> {
  let resolvePromise!: (value: T) => void
  const promise = new Promise<T>((resolve) => { resolvePromise = resolve })
  return {
    promise,
    resolve(value) { resolvePromise(value) },
  }
}

function normalizedWindowsPath(value: unknown): string {
  return String(value).replace(/[\\/]+/g, '\\').toLowerCase()
}

function createStats(isFile: boolean, isDirectory: boolean, size: number) {
  return {
    size,
    mtimeMs: 100,
    ino: 1,
    isFile: () => isFile,
    isDirectory: () => isDirectory,
    isSymbolicLink: () => false,
    isReparsePoint: false,
  }
}

function createHandlerFixture() {
  const trustedSender = { id: 93821, isDestroyed: () => false }
  const handlers = new Map<string, CapturedHandler>()
  const consoleCalls: ConsoleCall[] = []
  const spawnCalls: SpawnedChild[] = []
  const spawnWaiters = new Map<number, Deferred<SpawnedChild>>()
  const filesystemWrites: string[] = []
  const fileContents = new Map<string, string>()
  const files = new Map<string, number>([
    [normalizedWindowsPath(SOURCE_FILE), 32],
    [normalizedWindowsPath(ARCHIVE_FILE), 64],
    [normalizedWindowsPath(WINRAR_EXECUTABLE), 4096],
    [normalizedWindowsPath(SEVEN_ZIP_EXECUTABLE), 8192],
  ])
  const directories = new Set<string>([
    normalizedWindowsPath(nodePath.dirname(SOURCE_FILE)),
  ])
  const fsBoundary = {
    existsSync(pathValue: unknown) {
      const key = normalizedWindowsPath(pathValue)
      return files.has(key) || directories.has(key)
    },
    statSync(pathValue: unknown) {
      const key = normalizedWindowsPath(pathValue)
      if (files.has(key)) return createStats(true, false, files.get(key) || 0)
      if (directories.has(key)) return createStats(false, true, 0)
      const error = Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      throw error
    },
    lstatSync(pathValue: unknown) {
      return this.statSync(pathValue)
    },
    realpathSync(pathValue: unknown) {
      const key = normalizedWindowsPath(pathValue)
      if (!files.has(key) && !directories.has(key)) {
        const error = Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
        throw error
      }
      return String(pathValue)
    },
    mkdirSync(pathValue: unknown) {
      const key = normalizedWindowsPath(pathValue)
      if (files.has(key) || directories.has(key)) {
        if (arguments.length > 1 && (arguments[1] as { recursive?: boolean })?.recursive) return
        throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' })
      }
      directories.add(key)
      filesystemWrites.push('mkdir:' + String(pathValue))
    },
    accessSync(pathValue: unknown) {
      const key = normalizedWindowsPath(pathValue)
      if (!directories.has(key)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    },
    copyFileSync(sourcePath: unknown, outputPath: unknown, flags: unknown) {
      const sourceKey = normalizedWindowsPath(sourcePath)
      const outputKey = normalizedWindowsPath(outputPath)
      if (!files.has(sourceKey)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      if (files.has(outputKey) || directories.has(outputKey)) {
        if (flags === 1) throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' })
        throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' })
      }
      files.set(outputKey, files.get(sourceKey) || 0)
      filesystemWrites.push('copy:' + String(sourcePath) + ':' + String(outputPath))
    },
    unlinkSync(pathValue: unknown) {
      const key = normalizedWindowsPath(pathValue)
      if (!files.delete(key)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      fileContents.delete(key)
      filesystemWrites.push('unlink:' + String(pathValue))
    },
    rmdirSync(pathValue: unknown) {
      const key = normalizedWindowsPath(pathValue)
      const prefix = key + '\\'
      const hasChildren = [...files.keys()].some(file => file.startsWith(prefix)) || [...directories].some(dir => dir.startsWith(prefix))
      if (hasChildren) throw Object.assign(new Error('ENOTEMPTY'), { code: 'ENOTEMPTY' })
      if (!directories.delete(key)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      filesystemWrites.push('rmdir:' + String(pathValue))
    },
    readdirSync(pathValue: unknown) {
      const key = normalizedWindowsPath(pathValue)
      const prefix = key + '\\'
      const entries = new Set<string>()
      for (const file of files.keys()) {
        if (file.startsWith(prefix)) entries.add(file.slice(prefix.length).split('\\')[0])
      }
      for (const directory of directories) {
        if (directory.startsWith(prefix)) entries.add(directory.slice(prefix.length).split('\\')[0])
      }
      return [...entries]
    },
    readFileSync(pathValue: unknown) {
      const key = normalizedWindowsPath(pathValue)
      if (!fileContents.has(key)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      return fileContents.get(key)
    },
    writeFileSync(pathValue: unknown, content: unknown) {
      const key = normalizedWindowsPath(pathValue)
      files.set(key, String(content).length)
      fileContents.set(key, String(content))
      filesystemWrites.push('write:' + String(pathValue))
    },
    constants: { COPYFILE_EXCL: 1, W_OK: 2 },
  }

  const consoleBoundary = new Proxy({}, {
    get(_target, property) {
      if (typeof property !== 'string') return undefined
      return (...args: unknown[]) => consoleCalls.push({ method: property, args })
    },
  })

  const childProcessBoundary = {
    spawn(command: unknown, args: unknown, options: unknown) {
      const child = new EventEmitter() as ControlledChild
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      const record: SpawnRecord = {
        command: String(command),
        args: Array.isArray(args) ? [...args] : [],
        options,
      }
      const spawned = { child, record }
      const spawnIndex = spawnCalls.length
      spawnCalls.push(spawned)
      spawnWaiters.get(spawnIndex)?.resolve(spawned)
      return child
    },
    execSync() {
      throw new Error('The controlled WinRAR fixture must use the actual standard-path selection before registry fallback')
    },
  }

  const vmProcess = {
    platform: 'win32',
    arch: 'x64',
    version: process.version,
    versions: { electron: '29.4.6' },
    pid: 93821,
    env: {
      ProgramFiles: 'C:\\Program Files',
      'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    },
  }

  const vmSources = new Map<string, string>([
    [normalizedWindowsPath(systemHandlersPath), systemHandlersSource],
    [normalizedWindowsPath(round23AdapterPath), round23AdapterSource],
    [normalizedWindowsPath(externalUrlPolicyPath), externalUrlPolicySource],
    [normalizedWindowsPath(ipcGatePath), ipcGateSource],
    [normalizedWindowsPath(trustedWebContentsPath), trustedWebContentsSource],
    [normalizedWindowsPath(senderValidationPath), senderValidationSource],
    [normalizedWindowsPath(round23DenialObserverPath), round23DenialObserverSource],
  ])
  const vmModules = new Map<string, { exports: Record<string, unknown> }>()

  function loadVmModule(filename: string): Record<string, unknown> {
    const absolutePath = nodePath.resolve(filename)
    const key = normalizedWindowsPath(absolutePath)
    const cached = vmModules.get(key)
    if (cached) return cached.exports

    const source = vmSources.get(key)
    if (source === undefined) throw new Error(`Unexpected application module in archive VM: ${absolutePath}`)
    const module = { exports: {} as Record<string, unknown> }
    vmModules.set(key, module)

    runInNewContext(source, {
      module,
      exports: module.exports,
      process: vmProcess,
      console: consoleBoundary,
      URL,
      __dirname: nodePath.dirname(absolutePath),
      require(request: string) {
        if (key === normalizedWindowsPath(ipcGatePath) && request === '../private/ordinary-boundary') {
          return Object.freeze({ ordinaryIpcPathCheck: () => null })
        }
        if (request === 'fs') return fsBoundary
        if (request === 'crypto') return { randomUUID: () => 'owned-archive-job' }
        if (request === 'child_process') return childProcessBoundary
        if (request === 'path') return nodePath
        if (request === 'os') return hostRequire('os')
        if (request === 'electron') return hostRequire('electron')
        if (request === '../utils/data-root') {
          return {
            usesRedirectedStorage: () => false,
            getTempDataRoot: () => 'C:\\Owned Archive VM Fixture',
            getSaveDataDir: () => 'C:\\Owned Archive VM Fixture\\SaveData',
          }
        }
        if (request === '../services/resource-open-with') {
          return {
            createResourceOpenWithService: () => ({
              getResourceOpenWithOptions: () => {
                throw new Error('Open-with options are outside the archive VM fixture')
              },
              openResourceWith: () => {
                throw new Error('Open-with dispatch is outside the archive VM fixture')
              },
            }),
          }
        }
        if (request.startsWith('.')) {
          const dependencyPath = nodePath.resolve(nodePath.dirname(absolutePath), request)
          const dependencyFile = nodePath.extname(dependencyPath) ? dependencyPath : `${dependencyPath}.js`
          return loadVmModule(dependencyFile)
        }
        throw new Error(`Unexpected archive VM dependency: ${request}`)
      },
    }, { filename: absolutePath })

    return module.exports
  }

  // These are actual source modules in the same VM, including secureHandle,
  // trusted-webcontents, and validate-sender-frame. Only fs, child_process,
  // and the synthetic process platform/environment are controlled boundaries.
  const trusted = loadVmModule(trustedWebContentsPath) as {
    registerTrustedWebContents(webContents: object, role: 'main'): boolean
  }
  const senderValidation = loadVmModule(senderValidationPath) as {
    configureSenderValidation(config: { isDev: boolean; indexPath: null; pagesRoot: null }): void
  }
  const ipcGate = loadVmModule(ipcGatePath) as { secureHandle: (...args: unknown[]) => void }
  if (typeof ipcGate.secureHandle !== 'function') throw new Error('The actual ipc-gate source did not export secureHandle')
  senderValidation.configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
  if (!trusted.registerTrustedWebContents(trustedSender, 'main')) {
    throw new Error('The controlled main sender did not register with the real trusted-webcontents source')
  }

  const ipcMain = {
    handle(channel: string, handler: CapturedHandler) {
      if (handlers.has(channel)) throw new Error(`Duplicate IPC handler registration: ${channel}`)
      handlers.set(channel, handler)
    },
  }
  const systemHandlers = loadVmModule(systemHandlersPath)
  const registerIpcHandlers = (systemHandlers as {
    registerIpcHandlers?: (...args: unknown[]) => void
  }).registerIpcHandlers
  if (typeof registerIpcHandlers !== 'function') {
    throw new Error('The actual system-handlers source did not export registerIpcHandlers')
  }

  registerIpcHandlers(
    ipcMain as never,
    { getVersion: () => '0.7.5' } as never,
    {} as never,
    { openExternal: async () => undefined, openPath: async () => '' } as never,
    (() => null) as never,
  )

  return {
    event: { sender: trustedSender, senderFrame: { parent: null, url: DEV_MAIN_URL } },
    handlers,
    consoleCalls,
    spawnCalls,
    filesystemWrites,
    stopArchiveOperationsAndWait() {
      const stop = (systemHandlers as { stopArchiveOperationsAndWait?: () => Promise<{ ok: boolean }> }).stopArchiveOperationsAndWait
      if (typeof stop !== 'function') throw new Error('The actual system-handlers source did not export the archive drain')
      return stop()
    },
    waitForSpawn(index: number) {
      if (spawnCalls[index]) return Promise.resolve(spawnCalls[index])
      const deferred = createDeferred<SpawnedChild>()
      spawnWaiters.set(index, deferred)
      return deferred.promise
    },
    markFileExists(pathValue: string, size = 64) {
      files.set(normalizedWindowsPath(pathValue), size)
    },
    markDirectoryExists(pathValue: string) {
      directories.add(normalizedWindowsPath(pathValue))
    },
  }
}

async function waitForSpawn(fixture: ReturnType<typeof createHandlerFixture>, index: number): Promise<SpawnedChild> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      fixture.waitForSpawn(index),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('The real IPC handler did not reach its child-process boundary')), 1000)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function invokeHandler(fixture: ReturnType<typeof createHandlerFixture>, testCase: HandlerCase) {
  const registeredHandler = fixture.handlers.get(testCase.channel)
  if (!registeredHandler) throw new Error(`secureHandle did not register ${testCase.channel}`)
  return Promise.resolve(registeredHandler(fixture.event, ...testCase.args)) as Promise<ArchiveHandlerResult>
}

function inspectValue(value: unknown, seen = new Set<object>()): string {
  if (typeof value === 'string') return value
  if (typeof value === 'symbol') return value.toString()
  if (value === null || typeof value !== 'object') return String(value)
  if (seen.has(value)) return '[Circular]'
  seen.add(value)
  if (value instanceof Error) return `${value.name}: ${value.message}\n${value.stack || ''}`
  if (Array.isArray(value)) return value.map(entry => inspectValue(entry, seen)).join('\n')
  return Object.getOwnPropertyNames(value)
    .map(key => `${key}=${inspectValue((value as Record<string, unknown>)[key], seen)}`)
    .join('\n')
}

function serializeConsoleCalls(calls: ConsoleCall[]): string {
  return calls.map(call => `${call.method}: ${call.args.map(value => inspectValue(value)).join(' ')}`).join('\n')
}

async function approveSevenZipVersionProbe(fixture: ReturnType<typeof createHandlerFixture>, index: number) {
  const probe = await waitForSpawn(fixture, index)
  expect(probe.record.command).toBe(SEVEN_ZIP_EXECUTABLE)
  expect(probe.record.args).toEqual(['i'])
  probe.child.stdout.emit('data', Buffer.from('7-Zip 26.05 (x64)\nFormats:\n  zip\n  7z\n', 'utf8'))
  probe.child.emit('close', 0, null)
}

function archiveListingOutput(archivePath = ARCHIVE_FILE, format = 'zip', memberPath = 'note.txt', attributes = 'A') {
  return [
    `Path = ${archivePath}`,
    `Type = ${format}`,
    'Physical Size = 64',
    '',
    '----------',
    `Path = ${memberPath}`,
    'Folder = -',
    'Size = 32',
    `Attributes = ${attributes}`,
    '',
  ].join('\n')
}

describe('archive system-handlers first repros through secureHandle', () => {
  for (const testCase of archiveHandlerCases) {
    it(`${testCase.channel} reaches the registered handler and accepts a normal code-zero close control`, async () => {
      const fixture = createHandlerFixture()
      const operation = invokeHandler(fixture, testCase)
      let nextIndex = 0
      if (testCase.probesVersion) {
        await approveSevenZipVersionProbe(fixture, nextIndex)
        nextIndex += 1
      }

      const spawned = await waitForSpawn(fixture, nextIndex)
      expect(spawned.record.command).toBe(testCase.command)
      expect((spawned.record.options as { shell?: unknown }).shell).toBe(false)
      expect((spawned.record.options as { windowsHide?: unknown }).windowsHide).toBe(true)
      expect((spawned.record.options as { stdio?: unknown[] }).stdio?.[0]).toBe('ignore')
      expect(spawned.record.args.map(String)).toContain(testCase.expectedSource)
      expect(fixture.handlers.has(testCase.channel)).toBe(true)

      if (testCase.channel === 'compress-file') {
        const temporaryArchive = spawned.record.args.map(String).find(argument => argument.includes('.grm-archive-') && argument.endsWith('archive.zip'))
        expect(temporaryArchive).toBeTruthy()
        expect(spawned.record.args.map(String)).toContain('a')
        expect(spawned.record.args.map(String)).toContain('-ibck')
        fixture.markFileExists(temporaryArchive!, 128)
        spawned.child.emit('close', 0, null)
      } else if (testCase.channel === 'test-archive-password') {
        expect(spawned.record.args.map(String)).toContain('-tzip')
        expect(spawned.record.args.map(String)).toContain(`-p${CONTROL_PASSWORD}`)
        spawned.child.emit('close', 0, null)
      } else {
        expect(spawned.record.args.map(String)).toContain('-tzip')
        expect(spawned.record.args.map(String)).toContain(`-p${CONTROL_PASSWORD}`)
        spawned.child.emit('close', 0, null)

        const listing = await waitForSpawn(fixture, nextIndex + 1)
        expect(listing.record.args.map(String)).toContain('-slt')
        listing.child.stdout.emit('data', Buffer.from(archiveListingOutput(), 'utf8'))
        listing.child.emit('close', 0, null)

        const extraction = await waitForSpawn(fixture, nextIndex + 2)
        expect(extraction.record.args.map(String)).toContain('-aos')
        expect(extraction.record.args.map(String)).toContain(`-o${OUTPUT_DIRECTORY}`)
        expect(extraction.record.args.map(String)).toContain(`-p${CONTROL_PASSWORD}`)
        fixture.markFileExists(`${OUTPUT_DIRECTORY}\\note.txt`, 32)
        extraction.child.emit('close', 0, null)
      }

      const result = await operation
      expect(result.success).toBe(true)
      if (testCase.channel === 'test-archive-password') expect(result.passwordCorrect).toBe(true)
      if (testCase.channel === 'compress-file') expect(result.archivePath).toBe(ARCHIVE_OUTPUT)
      if (testCase.channel === 'extract-archive') expect(result.outputDir).toBe(OUTPUT_DIRECTORY)
      expect(fixture.spawnCalls).toHaveLength(testCase.channel === 'compress-file' ? 1 : testCase.channel === 'extract-archive' ? 4 : 2)
    })
  }

  for (const testCase of archiveHandlerCases) {
    it(`${testCase.channel} treats close(null, signal) as a failed or incomplete process`, async () => {
      const fixture = createHandlerFixture()
      const operation = invokeHandler(fixture, testCase)
      let nextIndex = 0
      if (testCase.probesVersion) {
        await approveSevenZipVersionProbe(fixture, nextIndex)
        nextIndex += 1
      }
      const spawned = await waitForSpawn(fixture, nextIndex)

      expect(spawned.record.command).toBe(testCase.command)
      spawned.child.emit('close', null, 'SIGTERM')
      const result = await operation

      expect(result.success).toBe(false)
      expect(result.code).toBe('PROCESS_TERMINATED')
      expect(result.exitCode).toBeNull()
      expect(result.signal).toBe('SIGTERM')
      expect(result.passwordCorrect).not.toBe(true)
      expect(fixture.spawnCalls).toHaveLength(testCase.probesVersion ? 2 : 1)
    })
  }

  for (const channel of ['extract-archive', 'test-archive-password'] as const) {
    it(`${channel} keeps a synthetic password sentinel out of logs and the returned envelope when child output contains it`, async () => {
      const fixture = createHandlerFixture()
      const args = channel === 'extract-archive'
        ? [ARCHIVE_FILE, OUTPUT_DIRECTORY, PASSWORD_SENTINEL]
        : [ARCHIVE_FILE, PASSWORD_SENTINEL]
      const registeredHandler = fixture.handlers.get(channel)
      if (!registeredHandler) throw new Error(`secureHandle did not register ${channel}`)
      const operation = Promise.resolve(registeredHandler(fixture.event, ...args)) as Promise<ArchiveHandlerResult>
      await approveSevenZipVersionProbe(fixture, 0)
      const spawned = await waitForSpawn(fixture, 1)

      expect(spawned.record.command).toBe(SEVEN_ZIP_EXECUTABLE)
      expect(spawned.record.args.some(argument => String(argument).includes(PASSWORD_SENTINEL))).toBe(true)
      spawned.child.stdout.emit('data', Buffer.from(PASSWORD_SENTINEL, 'utf8'))
      spawned.child.stderr.emit('data', Buffer.from(PASSWORD_SENTINEL, 'utf8'))
      spawned.child.emit('close', 2, null)

      const result = await operation
      expect(result.success).toBe(false)
      expect(JSON.stringify(result)).not.toContain(PASSWORD_SENTINEL)
      expect(serializeConsoleCalls(fixture.consoleCalls)).not.toContain(PASSWORD_SENTINEL)
    })

    it(`${channel} keeps a synthetic password sentinel out of logs and the returned envelope on spawn error`, async () => {
      const fixture = createHandlerFixture()
      const args = channel === 'extract-archive'
        ? [ARCHIVE_FILE, OUTPUT_DIRECTORY, PASSWORD_SENTINEL]
        : [ARCHIVE_FILE, PASSWORD_SENTINEL]
      const registeredHandler = fixture.handlers.get(channel)
      if (!registeredHandler) throw new Error(`secureHandle did not register ${channel}`)
      const operation = Promise.resolve(registeredHandler(fixture.event, ...args)) as Promise<ArchiveHandlerResult>
      await approveSevenZipVersionProbe(fixture, 0)
      const spawned = await waitForSpawn(fixture, 1)

      expect(spawned.record.command).toBe(SEVEN_ZIP_EXECUTABLE)
      expect(spawned.record.args.some(argument => String(argument).includes(PASSWORD_SENTINEL))).toBe(true)
      spawned.child.emit('error', new Error(PASSWORD_SENTINEL))
      spawned.child.emit('close', null, 'SIGTERM')

      const result = await operation
      expect(result.success).toBe(false)
      expect(JSON.stringify(result)).not.toContain(PASSWORD_SENTINEL)
      expect(serializeConsoleCalls(fixture.consoleCalls)).not.toContain(PASSWORD_SENTINEL)
    })
  }

  it('does not start compression when the final ZIP already exists', async () => {
    const fixture = createHandlerFixture()
    fixture.markFileExists(ARCHIVE_OUTPUT)
    const result = await invokeHandler(fixture, archiveHandlerCases[0])

    expect(result.success).toBe(false)
    expect(result.code).toBe('OUTPUT_EXISTS')
    expect(fixture.spawnCalls).toHaveLength(0)
    expect(fixture.filesystemWrites).toHaveLength(0)
  })

  it('reports the actual temporary directory when cleanup leaves an unexpected file', async () => {
    const fixture = createHandlerFixture()
    const operation = invokeHandler(fixture, archiveHandlerCases[0])
    const spawned = await waitForSpawn(fixture, 0)
    const temporaryArchive = spawned.record.args.map(String).find(argument => argument.includes('.grm-archive-') && argument.endsWith('archive.zip'))
    expect(temporaryArchive).toBeTruthy()
    const temporaryDirectory = temporaryArchive!.slice(0, temporaryArchive!.lastIndexOf('\\'))
    fixture.markFileExists(`${temporaryDirectory}\\unexpected.tmp`, 8)
    spawned.child.emit('close', 0, null)

    const result = await operation
    expect(result).toMatchObject({ success: false, code: 'OUTPUT_INVALID', partialOutput: temporaryDirectory })
    expect(fixture.filesystemWrites).toContain(`mkdir:${temporaryDirectory}`)
    expect(fixture.filesystemWrites).not.toContain(`rmdir:${temporaryDirectory}`)
  })

  it('keeps a directory ZIP outside the source directory', async () => {
    const fixture = createHandlerFixture()
    const sourceDirectory = 'C:\\Owned Archive VM Fixture\\selected'
    fixture.markDirectoryExists(sourceDirectory)
    const handler = fixture.handlers.get('compress-file')!
    const result = await handler(fixture.event, sourceDirectory, `${sourceDirectory}\\selected.zip`) as ArchiveHandlerResult

    expect(result).toMatchObject({ success: false, code: 'OUTPUT_INSIDE_SOURCE' })
    expect(fixture.spawnCalls).toHaveLength(0)
    expect(fixture.filesystemWrites).toHaveLength(0)
  })

  it('rejects archive traversal names before creating an output directory or starting x', async () => {
    const fixture = createHandlerFixture()
    const operation = invokeHandler(fixture, archiveHandlerCases[1])
    await approveSevenZipVersionProbe(fixture, 0)
    const test = await waitForSpawn(fixture, 1)
    test.child.emit('close', 0, null)
    const listing = await waitForSpawn(fixture, 2)
    listing.child.stdout.emit('data', Buffer.from(archiveListingOutput(ARCHIVE_FILE, 'zip', '..\\outside.txt'), 'utf8'))
    listing.child.emit('close', 0, null)

    const result = await operation
    expect(result).toMatchObject({ success: false, code: 'UNSUPPORTED_FORMAT' })
    expect(fixture.spawnCalls).toHaveLength(3)
    expect(fixture.filesystemWrites).toHaveLength(0)
  })

  it('rejects symbolic-link entries before starting x', async () => {
    const fixture = createHandlerFixture()
    const operation = invokeHandler(fixture, archiveHandlerCases[1])
    await approveSevenZipVersionProbe(fixture, 0)
    const test = await waitForSpawn(fixture, 1)
    test.child.emit('close', 0, null)
    const listing = await waitForSpawn(fixture, 2)
    listing.child.stdout.emit('data', Buffer.from(archiveListingOutput(ARCHIVE_FILE, 'zip', 'safe-link', 'A lrwxrwxrwx'), 'utf8'))
    listing.child.emit('close', 0, null)

    const result = await operation
    expect(result).toMatchObject({ success: false, code: 'UNSUPPORTED_FORMAT' })
    expect(fixture.spawnCalls).toHaveLength(3)
    expect(fixture.filesystemWrites).toHaveLength(0)
  })

  it('rejects symbolic-link mode metadata before starting x', async () => {
    const fixture = createHandlerFixture()
    const operation = invokeHandler(fixture, archiveHandlerCases[1])
    await approveSevenZipVersionProbe(fixture, 0)
    const test = await waitForSpawn(fixture, 1)
    test.child.emit('close', 0, null)
    const listing = await waitForSpawn(fixture, 2)
    const listingWithMode = archiveListingOutput(ARCHIVE_FILE, 'zip', 'safe-link', 'A')
      .replace('Attributes = A', 'Attributes = A\nMode = lrwxrwxrwx')
    listing.child.stdout.emit('data', Buffer.from(listingWithMode, 'utf8'))
    listing.child.emit('close', 0, null)

    const result = await operation
    expect(result).toMatchObject({ success: false, code: 'UNSUPPORTED_FORMAT' })
    expect(fixture.spawnCalls).toHaveLength(3)
    expect(fixture.filesystemWrites).toHaveLength(0)
  })

  it('uses matching 7z capability arguments for a 7Z archive', async () => {
    const fixture = createHandlerFixture()
    const archivePath = 'C:\\Owned Archive VM Fixture\\book.7z'
    const outputDir = 'C:\\Owned Archive VM Fixture\\book'
    fixture.markFileExists(archivePath)
    const handler = fixture.handlers.get('extract-archive')!
    const operation = Promise.resolve(handler(fixture.event, archivePath, outputDir)) as Promise<ArchiveHandlerResult>
    await approveSevenZipVersionProbe(fixture, 0)
    const test = await waitForSpawn(fixture, 1)
    expect(test.record.args.map(String)).toContain('-t7z')
    test.child.emit('close', 0, null)
    const listing = await waitForSpawn(fixture, 2)
    expect(listing.record.args.map(String)).toContain('-t7z')
    listing.child.stdout.emit('data', Buffer.from(archiveListingOutput(archivePath, '7z', 'book.txt'), 'utf8'))
    listing.child.emit('close', 0, null)
    const extraction = await waitForSpawn(fixture, 3)
    expect(extraction.record.args.map(String)).toContain('-t7z')
    fixture.markFileExists(`${outputDir}\\book.txt`, 32)
    extraction.child.emit('close', 0, null)

    const result = await operation
    expect(result).toMatchObject({ success: true, code: 'OK', outputDir })
    expect(fixture.spawnCalls).toHaveLength(4)
  })

  it('does not start archive tools for RAR candidates that are not enabled in this backend batch', async () => {
    const fixture = createHandlerFixture()
    const rarPath = 'C:\\Owned Archive VM Fixture\\legacy.rar'
    fixture.markFileExists(rarPath)
    const handler = fixture.handlers.get('test-archive-password')!
    const result = await handler(fixture.event, rarPath)

    expect(result).toMatchObject({ success: false, code: 'UNSUPPORTED_FORMAT', passwordCorrect: false })
    expect(fixture.spawnCalls).toHaveLength(0)
  })

  it('keeps archive password probing read-only while preserving the legacy no-argument setup behavior', async () => {
    const noWriteFixture = createHandlerFixture()
    const readPasswords = noWriteFixture.handlers.get('read-archive-passwords')!
    const noWriteResult = await readPasswords(noWriteFixture.event, { createIfMissing: false }) as ArchiveHandlerResult

    expect(noWriteResult).toMatchObject({ success: true, passwords: [], fileCreated: false })
    expect(noWriteFixture.filesystemWrites).toHaveLength(0)

    const legacyFixture = createHandlerFixture()
    const legacyResult = await legacyFixture.handlers.get('read-archive-passwords')!(legacyFixture.event) as ArchiveHandlerResult
    expect(legacyResult).toMatchObject({ success: true, fileCreated: true })
    expect(legacyResult.passwords).toHaveLength(10)
    expect(legacyFixture.filesystemWrites.some(write => write.startsWith('write:'))).toBe(true)
  })

  it('does not settle an archive drain or admit a second tool after shutdown starts until close', async () => {
    const fixture = createHandlerFixture()
    const operation = invokeHandler(fixture, archiveHandlerCases[0])
    const spawned = await waitForSpawn(fixture, 0)
    const draining = fixture.stopArchiveOperationsAndWait()
    let drainSettled = false
    void draining.then(() => { drainSettled = true })
    await Promise.resolve()
    await Promise.resolve()
    expect(drainSettled).toBe(false)

    const rejected = await invokeHandler(fixture, archiveHandlerCases[0])
    expect(rejected).toMatchObject({ success: false, code: 'STOPPING' })
    expect(fixture.spawnCalls).toHaveLength(1)

    const temporaryArchive = spawned.record.args.map(String).find(argument => argument.includes('.grm-archive-') && argument.endsWith('archive.zip'))!
    fixture.markFileExists(temporaryArchive, 128)
    spawned.child.emit('close', 0, null)
    expect((await operation).success).toBe(true)
    expect(await draining).toEqual({ ok: true })
    expect(drainSettled).toBe(true)
  })

  it('keeps an erroring child operation active until its close event', async () => {
    const fixture = createHandlerFixture()
    const operation = invokeHandler(fixture, archiveHandlerCases[0])
    const spawned = await waitForSpawn(fixture, 0)
    let operationSettled = false
    void operation.then(() => { operationSettled = true })

    spawned.child.emit('error', new Error(PASSWORD_SENTINEL))
    await Promise.resolve()
    await Promise.resolve()
    expect(operationSettled).toBe(false)
    spawned.child.emit('close', null, 'SIGTERM')
    const result = await operation
    expect(result.code).toBe('SPAWN_FAILED')
    expect(JSON.stringify(result)).not.toContain(PASSWORD_SENTINEL)
    expect(serializeConsoleCalls(fixture.consoleCalls)).not.toContain(PASSWORD_SENTINEL)
  })

  it('fails closed when the fixed 7-Zip capability probe reports an older version', async () => {
    const fixture = createHandlerFixture()
    const operation = invokeHandler(fixture, archiveHandlerCases[2])
    const probe = await waitForSpawn(fixture, 0)
    probe.child.stdout.emit('data', Buffer.from('7-Zip 25.01 (x64)\n', 'utf8'))
    probe.child.emit('close', 0, null)
    const result = await operation

    expect(result).toMatchObject({ success: false, code: 'UNSUPPORTED_ENVIRONMENT', passwordCorrect: false })
    expect(fixture.spawnCalls).toHaveLength(1)
  })

  it('does not retry or label ambiguous encrypted-data corruption as a wrong password', async () => {
    const fixture = createHandlerFixture()
    const operation = invokeHandler(fixture, archiveHandlerCases[2])
    await approveSevenZipVersionProbe(fixture, 0)
    const test = await waitForSpawn(fixture, 1)
    test.child.stderr.emit('data', Buffer.from('Data Error in encrypted file. Wrong password?', 'utf8'))
    test.child.emit('close', 2, null)
    const result = await operation

    expect(result).toMatchObject({ success: false, code: 'ARCHIVE_FAILED', passwordCorrect: false })
    expect(result.code).not.toBe('PASSWORD_INCORRECT')
  })

  it('identifies only an explicit incorrect-password result from the test command', async () => {
    const fixture = createHandlerFixture()
    const operation = invokeHandler(fixture, archiveHandlerCases[2])
    await approveSevenZipVersionProbe(fixture, 0)
    const test = await waitForSpawn(fixture, 1)
    test.child.stderr.emit('data', Buffer.from('The specified password is incorrect', 'utf8'))
    test.child.emit('close', 2, null)
    const result = await operation

    expect(result).toMatchObject({ success: true, code: 'PASSWORD_INCORRECT', passwordCorrect: false, requiresPassword: true })
  })
})
