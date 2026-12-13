// @vitest-environment node
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'

type LaunchRequestResult =
  | { ok: true; mode: 'normal' }
  | { ok: true; mode: 'restore-request'; requestId: string }
  | { ok: false; code: 'INVALID_RESTORE_ARGUMENTS' }

type PackageMetadata = {
  main?: unknown
  appUserModelId?: unknown
  build?: { files?: unknown; portable?: { unpackDirName?: unknown } }
}

type RunOptions = {
  exitError?: Error
  mainError?: Error
  platform?: string
  isPackaged?: boolean
  executablePath?: string
  env?: Record<string, string>
  ownedProfileSelected?: boolean
  windowsStartError?: Error
  allowConsole?: boolean
}

type WindowsStartCall = {
  app: unknown
  launchRequest: unknown
  loadMain: () => unknown
}

type BootstrapRun = {
  entryArgv: unknown
  requireCalls: string[]
  trace: string[]
  parserArguments: unknown[]
  processReads: string[]
  cwdChanges: string[]
  exitCodes: unknown[]
  blockedOperations: string[]
  consoleOutput: unknown[][]
  mainLoads: number
  mainArgv: unknown
  windowsStartCalls: WindowsStartCall[]
  ownedStartupCalls: number
  earlyStartupCalls: number
  startupSettled: Promise<void>
  thrown: unknown
}

const logPipeSpecifier = './utils/standard-log-pipe'
const parserSpecifier = './services/database-restore-launch-request'
const startupSpecifier = './services/database-restore-startup'
const earlyStartupSpecifier = './services/electron-early-startup'
const windowsEntrySpecifier = './services/database-restore-windows-entry'
const windowsPortableSpecifier = './utils/windows-portable'
const electronSpecifier = 'electron'
const packageSpecifier = '../package.json'
const windowsIdentity = 'app.setAppUserModelId:io.github.sukeyase.myhub'
const mainSpecifier = './main'
const validRequestId = '123e4567-e89b-42d3-a456-426614174000'
const secondValidRequestId = 'fedcba98-7654-4321-b987-6543210bcdde'
const validRequestArgument = '--grm-restore-request=' + validRequestId
const invalidReservedArgument = '--grm-restore-other=unexpected'
const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const requireFromTest = createRequire(import.meta.url)
const realParser = requireFromTest('../../../electron/services/database-restore-launch-request') as {
  parseDatabaseRestoreLaunchRequest: (argv: unknown) => LaunchRequestResult
}
const realWindowsPortable = requireFromTest('../../../electron/utils/windows-portable') as {
  prepareWindowsStartupDirectory: (options: {
    platform: string
    isPackaged: boolean
    env: Record<string, string>
    getExecutablePath: () => string
    chdir: (directory: string) => void
  }) => unknown
}

function readPackageMetadata(): PackageMetadata {
  return JSON.parse(readFileSync(resolve(appRoot, 'package.json'), 'utf8')) as PackageMetadata
}

function readPublicBootstrap(metadata: PackageMetadata): string {
  if (metadata.main !== 'electron/bootstrap.js') {
    throw new Error('package.main must resolve to electron/bootstrap.js')
  }
  return readFileSync(resolve(appRoot, metadata.main), 'utf8')
}

function deniedNamespace(name: string, blockedOperations: string[]) {
  return new Proxy(Object.create(null) as Record<PropertyKey, unknown>, {
    get(_target, property) {
      blockedOperations.push(name + '.' + String(property))
      throw new Error('Denied bootstrap operation: ' + name + '.' + String(property))
    },
    set(_target, property) {
      blockedOperations.push(name + '.write.' + String(property))
      throw new Error('Denied bootstrap write: ' + name + '.' + String(property))
    },
    defineProperty(_target, property) {
      blockedOperations.push(name + '.define.' + String(property))
      throw new Error('Denied bootstrap definition: ' + name + '.' + String(property))
    },
    deleteProperty(_target, property) {
      blockedOperations.push(name + '.delete.' + String(property))
      throw new Error('Denied bootstrap deletion: ' + name + '.' + String(property))
    },
  })
}

function deniedFunction(name: string, blockedOperations: string[]) {
  return (..._arguments: unknown[]) => {
    blockedOperations.push(name)
    throw new Error('Denied bootstrap operation: ' + name)
  }
}

function executeBootstrap(source: string, argv: unknown, options: RunOptions = {}): BootstrapRun {
  const requireCalls: string[] = []
  const trace: string[] = []
  const parserArguments: unknown[] = []
  const processReads: string[] = []
  const cwdChanges: string[] = []
  const exitCodes: unknown[] = []
  const blockedOperations: string[] = []
  const consoleOutput: unknown[][] = []
  const windowsStartCalls: WindowsStartCall[] = []
  const startupPromises: Promise<unknown>[] = []
  let ownedStartupCalls = 0
  let earlyStartupCalls = 0
  let mainLoads = 0
  let mainArgv: unknown

  const fakeProcess = new Proxy(Object.create(null) as Record<PropertyKey, unknown>, {
    get(_target, property) {
      if (property === 'argv') {
        processReads.push('argv')
        return argv
      }
      if (property === 'platform') {
        processReads.push('platform')
        return options.platform ?? 'linux'
      }
      if (property === 'env') {
        processReads.push('env')
        return options.env ?? {}
      }
      if (property === 'chdir') {
        processReads.push('chdir')
        return (directory: string) => {
          cwdChanges.push(directory)
          trace.push('process.chdir:' + directory)
        }
      }
      blockedOperations.push('process.' + String(property))
      throw new Error('Denied process property: ' + String(property))
    },
    set(_target, property) {
      blockedOperations.push('process.write.' + String(property))
      throw new Error('Denied process write: ' + String(property))
    },
    defineProperty(_target, property) {
      blockedOperations.push('process.define.' + String(property))
      throw new Error('Denied process definition: ' + String(property))
    },
    deleteProperty(_target, property) {
      blockedOperations.push('process.delete.' + String(property))
      throw new Error('Denied process deletion: ' + String(property))
    },
  })

  const appExit = (code: unknown) => {
    exitCodes.push(code)
    trace.push('app.exit:' + String(code))
    if (options.exitError) throw options.exitError
  }
  const app = new Proxy(Object.create(null) as Record<PropertyKey, unknown>, {
    get(_target, property) {
      if (property === 'exit') return appExit
      if (property === 'isPackaged') return options.isPackaged === true
      if (property === 'setAppUserModelId') return (id: string) => {
        trace.push('app.setAppUserModelId:' + id)
      }
      if (property === 'getPath' && options.executablePath) return (name: string) => {
        if (name !== 'exe') throw new Error('Unexpected Electron path: ' + name)
        trace.push('app.getPath:exe')
        return options.executablePath
      }
      blockedOperations.push('app.' + String(property))
      throw new Error('Denied Electron app property: ' + String(property))
    },
    set(_target, property) {
      blockedOperations.push('app.write.' + String(property))
      throw new Error('Denied Electron app write: ' + String(property))
    },
  })
  const electronModule = new Proxy(Object.create(null) as Record<PropertyKey, unknown>, {
    get(_target, property) {
      if (property === 'app') return app
      blockedOperations.push('electron.' + String(property))
      throw new Error('Denied Electron import property: ' + String(property))
    },
  })

  const guardedRequire = (specifier: string) => {
    requireCalls.push(specifier)
    trace.push('require:' + specifier)

    if (specifier === logPipeSpecifier) {
      return {
        guardStandardLogPipes(candidate: unknown) {
          if (candidate !== fakeProcess) throw new Error('Log pipe guard must receive the bootstrap process')
          trace.push('guardStandardLogPipes')
        },
      }
    }
    if (specifier === parserSpecifier) {
      return {
        parseDatabaseRestoreLaunchRequest(candidate: unknown) {
          parserArguments.push(candidate)
          trace.push('parseDatabaseRestoreLaunchRequest')
          return realParser.parseDatabaseRestoreLaunchRequest(candidate)
        },
      }
    }
    // This harness covers unenabled/default profiles. Owned-profile admission
    // and actual SQLite/lock behavior live in tests/restore-owned-startup.
    if (specifier === startupSpecifier) {
      return {
        isOwnedProfileSelected: () => options.ownedProfileSelected === true,
        startOwnedProfile() {
          ownedStartupCalls += 1
          trace.push('startOwnedProfile')
          const pending = Promise.resolve(true)
          startupPromises.push(pending)
          return pending
        },
      }
    }
    if (specifier === earlyStartupSpecifier) {
      return {
        configureEarlyStartup() {
          earlyStartupCalls += 1
          trace.push('configureEarlyStartup')
        },
      }
    }
    if (specifier === windowsPortableSpecifier) return realWindowsPortable
    if (specifier === windowsEntrySpecifier) {
      return {
        startWindowsProfile(app: unknown, launchRequest: unknown, startOptions: { loadMain: () => unknown }) {
          const call = { app, launchRequest, loadMain: startOptions.loadMain }
          windowsStartCalls.push(call)
          trace.push('startWindowsProfile')
          const pending = Promise.resolve().then(() => {
            if (options.windowsStartError) throw options.windowsStartError
            return call.loadMain()
          })
          startupPromises.push(pending)
          return pending
        },
      }
    }
    if (specifier === electronSpecifier) return electronModule
    if (specifier === packageSpecifier && options.platform === 'win32' && options.isPackaged === true) {
      // electron-builder removes build options from the packaged manifest.
      return { appUserModelId: readPackageMetadata().appUserModelId }
    }
    if (specifier === mainSpecifier) {
      mainLoads += 1
      mainArgv = argv
      if (options.mainError) throw options.mainError
      return Object.freeze({})
    }

    blockedOperations.push('require.' + specifier)
    throw new Error('Denied bootstrap module: ' + specifier)
  }

  const guardedConsole = new Proxy(Object.create(null) as Record<PropertyKey, unknown>, {
    get(_target, property) {
      return (...arguments_: unknown[]) => {
        consoleOutput.push(arguments_)
        if (options.allowConsole) return undefined
        blockedOperations.push('console.' + String(property))
        throw new Error('Denied bootstrap console call: ' + String(property))
      }
    },
    set(_target, property) {
      blockedOperations.push('console.write.' + String(property))
      throw new Error('Denied bootstrap console write: ' + String(property))
    },
  })

  const sandbox = {
    process: fakeProcess,
    require: guardedRequire,
    console: guardedConsole,
    Date: deniedFunction('Date', blockedOperations),
    Math: deniedNamespace('Math', blockedOperations),
    performance: deniedNamespace('performance', blockedOperations),
    crypto: deniedNamespace('crypto', blockedOperations),
    setTimeout: deniedFunction('setTimeout', blockedOperations),
    setInterval: deniedFunction('setInterval', blockedOperations),
    setImmediate: deniedFunction('setImmediate', blockedOperations),
    queueMicrotask: deniedFunction('queueMicrotask', blockedOperations),
    addEventListener: deniedFunction('addEventListener', blockedOperations),
    window: deniedNamespace('window', blockedOperations),
    document: deniedNamespace('document', blockedOperations),
    fetch: deniedFunction('fetch', blockedOperations),
    XMLHttpRequest: deniedFunction('XMLHttpRequest', blockedOperations),
    BrowserWindow: deniedFunction('BrowserWindow', blockedOperations),
    ipcMain: deniedNamespace('ipcMain', blockedOperations),
    database: deniedNamespace('database', blockedOperations),
    db: deniedNamespace('db', blockedOperations),
    sqlite: deniedNamespace('sqlite', blockedOperations),
    gpu: deniedNamespace('gpu', blockedOperations),
    GPU: deniedNamespace('GPU', blockedOperations),
    globalThis: deniedNamespace('globalThis', blockedOperations),
  }

  let thrown: unknown
  try {
    runInNewContext(source, sandbox)
  } catch (error) {
    thrown = error
  }

  return {
    entryArgv: argv,
    requireCalls,
    trace,
    parserArguments,
    processReads,
    cwdChanges,
    exitCodes,
    blockedOperations,
    consoleOutput,
    get mainLoads() { return mainLoads },
    get mainArgv() { return mainArgv },
    windowsStartCalls,
    ownedStartupCalls,
    earlyStartupCalls,
    startupSettled: Promise.all(startupPromises.map(pending => pending.then(() => undefined, () => undefined)))
      .then(() => Promise.resolve()),
    thrown,
  }
}

function runPublicEntry(argv: unknown, options: RunOptions = {}): BootstrapRun {
  const metadata = readPackageMetadata()
  return executeBootstrap(readPublicBootstrap(metadata), argv, options)
}

function expectNormalEntry(run: BootstrapRun, argv: unknown): void {
  expect(run.thrown).toBeUndefined()
  expect(run.requireCalls).toEqual([logPipeSpecifier, parserSpecifier, startupSpecifier, mainSpecifier])
  expect(run.trace).toEqual([
    'require:' + logPipeSpecifier,
    'guardStandardLogPipes',
    'require:' + parserSpecifier,
    'parseDatabaseRestoreLaunchRequest',
    'require:' + startupSpecifier,
    'require:' + mainSpecifier,
  ])
  expect(run.parserArguments).toHaveLength(1)
  expect(run.parserArguments[0]).toBe(argv)
  expect(run.processReads).toEqual(['argv', 'platform'])
  expect(run.cwdChanges).toEqual([])
  expect(run.mainLoads).toBe(1)
  expect(run.mainArgv).toBe(argv)
  expect(run.exitCodes).toEqual([])
  expect(run.blockedOperations).toEqual([])
  expect(run.consoleOutput).toEqual([])
}

function expectRejectedEntry(run: BootstrapRun, argv: unknown, code: number): void {
  expect(run.thrown).toBeUndefined()
  expect(run.requireCalls).toEqual([logPipeSpecifier, parserSpecifier, startupSpecifier, electronSpecifier])
  expect(run.trace).toEqual([
    'require:' + logPipeSpecifier,
    'guardStandardLogPipes',
    'require:' + parserSpecifier,
    'parseDatabaseRestoreLaunchRequest',
    'require:' + startupSpecifier,
    'require:' + electronSpecifier,
    'app.exit:' + String(code),
  ])
  expect(run.parserArguments).toHaveLength(1)
  expect(run.parserArguments[0]).toBe(argv)
  expect(run.processReads).toEqual(code === 64 ? ['argv'] : ['argv', 'platform'])
  expect(run.cwdChanges).toEqual([])
  expect(run.exitCodes).toEqual([code])
  expect(run.mainLoads).toBe(0)
  expect(run.blockedOperations).toEqual([])
  expect(run.consoleOutput).toEqual([])
}

it('resolves and executes the actual package entry while retaining the existing Electron file glob', () => {
  const metadata = readPackageMetadata()
  expect(metadata.main).toBe('electron/bootstrap.js')
  expect(metadata.build?.files).toEqual(expect.arrayContaining(['electron/**/*']))
  expect(metadata.build?.portable?.unpackDirName).toBe(true)

  const argv = ['ordinary-public-entry-control']
  const original = [...argv]
  const run = executeBootstrap(readPublicBootstrap(metadata), argv)
  expectNormalEntry(run, argv)
  expect(argv).toEqual(original)
})

it('loads the parser, disabled ownership gate and legacy Main once for an empty argv', () => {
  const argv: string[] = []
  const run = runPublicEntry(argv)
  expectNormalEntry(run, argv)
})

it('keeps ordinary executable, root, GPU, and business arguments unchanged', () => {
  const argv = [
    'C:\\Program Files\\GreenResourcesManager\\GreenResourcesManager.exe',
    'C:\\Fixture\\AppData\\GreenResourcesManager',
    '--disable-gpu',
    '--enable-gpu-compositing',
    '--open-resource',
    'D:\\收藏\\资料',
  ]
  const original = [...argv]
  const run = runPublicEntry(argv)

  expectNormalEntry(run, argv)
  expect(argv).toEqual(original)
})

it('preserves separators and unknown arguments through the ordinary Main load', () => {
  const argv = [
    'GreenResourcesManager.exe',
    '--',
    '--open-resource',
    '资料目录',
    '--unknown-switch=value',
  ]
  const original = [...argv]
  const run = runPublicEntry(argv)

  expectNormalEntry(run, argv)
  expect(argv).toEqual(original)
})

it('keeps the existing Linux owned-profile startup ahead of the ordinary entry', async () => {
  const run = runPublicEntry([], { platform: 'linux', ownedProfileSelected: true })
  await run.startupSettled

  expect(run.ownedStartupCalls).toBe(1)
  expect(run.windowsStartCalls).toHaveLength(0)
  expect(run.earlyStartupCalls).toBe(1)
  expect(run.mainLoads).toBe(1)
  expect(run.exitCodes).toEqual([])
  expect(run.blockedOperations).toEqual([])
})

it('routes both ordinary and restore-request Windows boots through the single profile owner', async () => {
  const cases = [
    { argv: [] as string[], mode: 'normal', ownedProfileSelected: false },
    { argv: [validRequestArgument], mode: 'restore-request', ownedProfileSelected: true },
  ]

  for (const { argv, mode, ownedProfileSelected } of cases) {
    const original = [...argv]
    const run = runPublicEntry(argv, { platform: 'win32', ownedProfileSelected })
    await run.startupSettled

    expect(run.thrown).toBeUndefined()
    expect(run.windowsStartCalls).toHaveLength(1)
    expect(run.ownedStartupCalls).toBe(0)
    expect(run.windowsStartCalls[0]?.launchRequest).toMatchObject({ ok: true, mode })
    expect(run.earlyStartupCalls).toBe(1)
    expect(run.trace.indexOf('configureEarlyStartup')).toBeLessThan(run.trace.indexOf('startWindowsProfile'))
    expect(run.mainLoads).toBe(1)
    expect(run.mainArgv).toBe(argv)
    expect(run.processReads).toEqual(['argv', 'platform', 'env'])
    expect(run.cwdChanges).toEqual([])
    expect(run.exitCodes).toEqual([])
    expect(run.blockedOperations).toEqual([])
    expect(run.consoleOutput).toEqual([])
    expect(argv).toEqual(original)
  }
})

it('moves packaged portable startup to the outer renamed executable folder before Windows profile admission', async () => {
  const outerDirectory = 'D:\\收藏资料\\便携版'
  const outerExecutable = outerDirectory + '\\藏宝箱 移动版.exe'
  const run = runPublicEntry([], {
    platform: 'win32',
    isPackaged: true,
    env: {
      PORTABLE_EXECUTABLE_DIR: outerDirectory,
      PORTABLE_EXECUTABLE_FILE: outerExecutable,
    },
  })
  await run.startupSettled

  expect(run.thrown).toBeUndefined()
  expect(run.trace).toContain(windowsIdentity)
  expect(run.trace.indexOf(windowsIdentity)).toBeLessThan(run.trace.indexOf('startWindowsProfile'))
  expect(run.cwdChanges).toEqual([outerDirectory])
  expect(run.trace.indexOf('process.chdir:' + outerDirectory)).toBeLessThan(run.trace.indexOf('startWindowsProfile'))
  expect(run.windowsStartCalls).toHaveLength(1)
  expect(run.mainLoads).toBe(1)
  expect(run.processReads).toEqual(['argv', 'platform', 'env', 'chdir'])
  expect(run.exitCodes).toEqual([])
  expect(run.blockedOperations).toEqual([])
})

it('anchors a packaged installation to the executable before opening its default library', async () => {
  const folder = 'D:\\收藏工具\\myhub'
  const run = runPublicEntry([], { platform: 'win32', isPackaged: true, executablePath: folder + '\\藏宝箱.exe' })
  await run.startupSettled

  expect(run.trace).toContain(windowsIdentity)
  expect(run.trace.indexOf(windowsIdentity)).toBeLessThan(run.trace.indexOf('startWindowsProfile'))
  expect(run.cwdChanges).toEqual([folder])
  expect(run.trace.indexOf('process.chdir:' + folder)).toBeLessThan(run.trace.indexOf('startWindowsProfile'))
  expect(run.mainLoads).toBe(1)
  expect(run.exitCodes).toEqual([])
  expect(run.blockedOperations).toEqual([])
})

it('keeps the explicit packaged QA data root independent of the executable', async () => {
  const run = runPublicEntry([], {
    platform: 'win32',
    isPackaged: true,
    env: { GRM_TEMP_DATA_ROOT: 'D:\\owned-qa' },
  })
  await run.startupSettled
  expect(run.cwdChanges).toEqual([])
  expect(run.mainLoads).toBe(1)
  expect(run.blockedOperations).toEqual([])
})

it('does not change cwd for development or invalid portable wrapper paths', async () => {
  const cases: RunOptions[] = [
    {
      platform: 'win32',
      isPackaged: false,
      env: {
        PORTABLE_EXECUTABLE_DIR: 'D:\\收藏资料\\便携版',
        PORTABLE_EXECUTABLE_FILE: 'D:\\收藏资料\\便携版\\藏宝箱 移动版.exe',
      },
    },
    {
      platform: 'win32',
      isPackaged: true,
      env: {
        PORTABLE_EXECUTABLE_DIR: 'relative\\portable',
        PORTABLE_EXECUTABLE_FILE: 'relative\\portable\\app.exe',
      },
    },
    {
      platform: 'win32',
      isPackaged: true,
      env: {
        PORTABLE_EXECUTABLE_DIR: 'D:\\收藏资料\\便携版',
        PORTABLE_EXECUTABLE_FILE: 'E:\\别处\\藏宝箱.exe',
      },
    },
  ]

  for (const options of cases) {
    const run = runPublicEntry([], options)
    await run.startupSettled
    expect(run.trace.includes(windowsIdentity)).toBe(options.isPackaged === true)
    expect(run.cwdChanges).toEqual([])
    expect(run.windowsStartCalls).toHaveLength(1)
    expect(run.mainLoads).toBe(1)
    expect(run.exitCodes).toEqual([])
    expect(run.blockedOperations).toEqual([])
  }
})

it('keeps a failed Windows pre-main admission blocked without loading Main or falling back', async () => {
  const argv = [validRequestArgument]
  const run = runPublicEntry(argv, {
    platform: 'win32',
    windowsStartError: new Error('SOURCE_UNAVAILABLE'),
    allowConsole: true,
  })
  await run.startupSettled

  expect(run.thrown).toBeUndefined()
  expect(run.windowsStartCalls).toHaveLength(1)
  expect(run.mainLoads).toBe(0)
  expect(run.exitCodes).toEqual([78])
  expect(run.consoleOutput).toEqual([
    ['[GRM-WINDOWS-STARTUP]' + JSON.stringify({ event: 'blocked', code: 'STARTUP_BLOCKED' })],
  ])
  expect(run.blockedOperations).toEqual([])
})

it('rejects one valid restore request with exit code 78 before loading Main', () => {
  const argv = [validRequestArgument]
  const run = runPublicEntry(argv)

  expectRejectedEntry(run, argv, 78)
})

it('rejects a valid request on either side of the separator with isolated execution state', () => {
  const argvCases = [
    [validRequestArgument, '--', 'ordinary-after'],
    ['ordinary-before', '--', validRequestArgument],
    ['--', validRequestArgument],
  ]
  const runs = argvCases.map((argv) => ({ argv, run: runPublicEntry(argv) }))

  for (const { argv, run } of runs) {
    expectRejectedEntry(run, argv, 78)
  }
  expect(runs.map(({ run }) => run.exitCodes)).toEqual([[78], [78], [78]])
  expect(runs[0].run.trace).not.toBe(runs[1].run.trace)
  expect(runs[0].run.exitCodes).not.toBe(runs[1].run.exitCodes)
  runs[0].run.exitCodes.push(64)
  expect(runs[1].run.exitCodes).toEqual([78])
})

it('rejects missing, empty, case-variant, and malformed reserved arguments with code 64 and no output', () => {
  const malformedArguments = [
    '--grm-restore-request',
    '--grm-restore-request=',
    '--GRM-RESTORE-REQUEST=' + validRequestId,
    '--grm-restore=enabled',
    '--grm-restore-request-extra=' + validRequestId,
  ]

  for (const argument of malformedArguments) {
    const argv = [argument]
    const run = runPublicEntry(argv)
    expectRejectedEntry(run, argv, 64)
    expect(run.consoleOutput).toEqual([])
  }
})

it('rejects duplicate reserved identifiers whether they match or differ', () => {
  const duplicateCases = [
    [validRequestArgument, validRequestArgument],
    [validRequestArgument, '--grm-restore-request=' + secondValidRequestId],
  ]

  for (const argv of duplicateCases) {
    const run = runPublicEntry(argv)
    expectRejectedEntry(run, argv, 64)
  }
})

it('uses the real parser to reject malformed argv, NUL, oversized values, and accessors without reading getters', () => {
  let getterCalls = 0
  const getterArgv = [validRequestArgument, 'ordinary']
  Object.defineProperty(getterArgv, '1', {
    configurable: true,
    enumerable: true,
    get() {
      getterCalls += 1
      throw new Error('private argv getter detail')
    },
  })
  class DerivedArgv extends Array<string> {}
  const malformedArgv: unknown[] = [
    null,
    {},
    new DerivedArgv(validRequestArgument),
    getterArgv,
    ['ordinary\u0000value'],
    ['x'.repeat(4097)],
  ]

  for (const argv of malformedArgv) {
    const run = runPublicEntry(argv)
    expectRejectedEntry(run, argv, 64)
  }
  expect(getterCalls).toBe(0)
})

it('propagates the original legacy Main error without retrying or switching to Electron exit', () => {
  const argv = ['ordinary']
  const mainError = new Error('legacy Main sentinel')
  const run = runPublicEntry(argv, { mainError })

  expect(run.thrown).toBe(mainError)
  expect(run.requireCalls).toEqual([logPipeSpecifier, parserSpecifier, startupSpecifier, mainSpecifier])
  expect(run.trace).toEqual([
    'require:' + logPipeSpecifier,
    'guardStandardLogPipes',
    'require:' + parserSpecifier,
    'parseDatabaseRestoreLaunchRequest',
    'require:' + startupSpecifier,
    'require:' + mainSpecifier,
  ])
  expect(run.parserArguments).toHaveLength(1)
  expect(run.parserArguments[0]).toBe(argv)
  expect(run.processReads).toEqual(['argv', 'platform'])
  expect(run.mainLoads).toBe(1)
  expect(run.mainArgv).toBe(argv)
  expect(run.exitCodes).toEqual([])
  expect(run.blockedOperations).toEqual([])
  expect(run.consoleOutput).toEqual([])
})

it('does not continue after app.exit returns for either rejected route', () => {
  const cases = [
    { argv: [invalidReservedArgument], code: 64 },
    { argv: [validRequestArgument], code: 78 },
  ]

  for (const { argv, code } of cases) {
    const run = runPublicEntry(argv)
    expectRejectedEntry(run, argv, code)
  }
})

it('propagates an app.exit error without loading Main or falling back to process.exit', () => {
  const cases = [
    { argv: [invalidReservedArgument], code: 64 },
    { argv: [validRequestArgument], code: 78 },
  ]

  for (const { argv, code } of cases) {
    const exitError = new Error('app.exit sentinel')
    const run = runPublicEntry(argv, { exitError })

    expect(run.thrown).toBe(exitError)
    expect(run.requireCalls).toEqual([logPipeSpecifier, parserSpecifier, startupSpecifier, electronSpecifier])
    expect(run.trace).toEqual([
      'require:' + logPipeSpecifier,
      'guardStandardLogPipes',
      'require:' + parserSpecifier,
      'parseDatabaseRestoreLaunchRequest',
    'require:' + startupSpecifier,
      'require:' + electronSpecifier,
      'app.exit:' + String(code),
    ])
    expect(run.parserArguments).toHaveLength(1)
    expect(run.parserArguments[0]).toBe(argv)
    expect(run.processReads).toEqual(code === 64 ? ['argv'] : ['argv', 'platform'])
    expect(run.exitCodes).toEqual([code])
    expect(run.mainLoads).toBe(0)
    expect(run.blockedOperations).toEqual([])
    expect(run.consoleOutput).toEqual([])
  }
})
