// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync as readSourceFile } from 'node:fs'
import { dirname, resolve, win32 } from 'node:path'
import { Script, createContext } from 'node:vm'
import { fileURLToPath, pathToFileURL } from 'node:url'

// Native fs is read-only source loading; every filesystem call made by file-handlers uses MemoryFs.

type MemoryNode = {
  path: string
  kind: 'directory' | 'file'
  content?: string
  mtimeMs: number
}

type MemoryOperation =
  | { kind: 'mkdir'; path: string; recursive: boolean }
  | { kind: 'copy'; source: string; destination: string }
  | { kind: 'rm'; path: string; recursive: boolean; force: boolean }

type MemoryFs = {
  existsSync(filePath: string): boolean
  readdirSync(directoryPath: string): string[]
  statSync(filePath: string): {
    isDirectory(): boolean
    isFile(): boolean
    mtime: { getTime(): number }
  }
  mkdirSync(directoryPath: string, options?: { recursive?: boolean }): void
  copyFileSync(sourcePath: string, destinationPath: string): void
  rmSync(targetPath: string, options?: { recursive?: boolean; force?: boolean }): void
  operations: MemoryOperation[]
  seedDirectory(directoryPath: string): void
  seedFile(filePath: string, content: string): void
  hasPath(filePath: string): boolean
  readFile(filePath: string): string | undefined
}

type CapturedHandler = (...args: unknown[]) => unknown
type BackupOutcome = {
  success: boolean
  backupPath?: string
  backupNumber?: number
  copiedFiles?: number
  copiedFolders?: number
  error?: string
}

type BackupSeed = { name: string; content: string }
type SiblingSeed = { name: string; content?: string }

const TEST_DIRECTORY = dirname(fileURLToPath(import.meta.url))
const ELECTRON_DIRECTORY = resolve(TEST_DIRECTORY, '../../../electron')
const FILE_HANDLERS_SOURCE = resolve(ELECTRON_DIRECTORY, 'ipc/file-handlers.js')
const CONSTANTS_SOURCE = resolve(ELECTRON_DIRECTORY, 'utils/constants.js')
const BACKUP_SERVICE_SOURCE = resolve(ELECTRON_DIRECTORY, 'services/save-data-backup.js')
const PATH_UTILS_SOURCE = resolve(ELECTRON_DIRECTORY, 'utils/path-utils.js')

const silentConsole = Object.freeze({
  log: () => undefined,
  warn: () => undefined,
  error: () => undefined,
})

function memoryKey(filePath: string): string {
  return win32.normalize(filePath).toLowerCase()
}

function createMemoryFs(syntheticRoot: string, failCopyTo?: string): MemoryFs {
  const nodes = new Map<string, MemoryNode>()
  const operations: MemoryOperation[] = []
  const rootPath = win32.normalize(syntheticRoot)
  const rootKey = memoryKey(rootPath)
  let nextMtime = 1000

  function requireSyntheticPath(filePath: string): string {
    const normalized = win32.normalize(filePath)
    const key = memoryKey(normalized)
    if (key !== rootKey && !key.startsWith(`${rootKey}\\`)) {
      throw new Error(`Virtual filesystem rejected a path outside its synthetic root: ${normalized}`)
    }
    return normalized
  }

  function seedDirectory(directoryPath: string): void {
    const normalized = requireSyntheticPath(directoryPath)
    const key = memoryKey(normalized)
    if (nodes.get(key)?.kind === 'directory') return

    const parentPath = win32.dirname(normalized)
    const parentKey = memoryKey(parentPath)
    if (
      parentKey !== key &&
      parentKey.startsWith(`${rootKey}\\`) &&
      !nodes.has(parentKey)
    ) {
      seedDirectory(parentPath)
    }

    nodes.set(key, { path: normalized, kind: 'directory', mtimeMs: nextMtime++ })
  }

  function seedFile(filePath: string, content: string): void {
    const normalized = requireSyntheticPath(filePath)
    seedDirectory(win32.dirname(normalized))
    nodes.set(memoryKey(normalized), {
      path: normalized,
      kind: 'file',
      content,
      mtimeMs: nextMtime++,
    })
  }

  seedDirectory(rootPath)

  return {
    existsSync(filePath) {
      return nodes.has(memoryKey(requireSyntheticPath(filePath)))
    },
    readdirSync(directoryPath) {
      const normalized = requireSyntheticPath(directoryPath)
      const directory = nodes.get(memoryKey(normalized))
      if (!directory || directory.kind !== 'directory') {
        throw new Error(`ENOENT: virtual directory does not exist: ${normalized}`)
      }

      const directoryKey = memoryKey(normalized)
      return [...nodes.values()]
        .filter((node) => memoryKey(win32.dirname(node.path)) === directoryKey)
        .map((node) => win32.basename(node.path))
    },
    statSync(filePath) {
      const normalized = requireSyntheticPath(filePath)
      const node = nodes.get(memoryKey(normalized))
      if (!node) throw new Error(`ENOENT: virtual path does not exist: ${normalized}`)
      return {
        isDirectory: () => node.kind === 'directory',
        isFile: () => node.kind === 'file',
        mtime: { getTime: () => node.mtimeMs },
      }
    },
    mkdirSync(directoryPath, options = {}) {
      const normalized = requireSyntheticPath(directoryPath)
      const existing = nodes.get(memoryKey(normalized))
      if (existing?.kind === 'directory') return
      if (existing) throw new Error(`EEXIST: virtual path is a file: ${normalized}`)

      const parent = nodes.get(memoryKey(win32.dirname(normalized)))
      if (!parent || parent.kind !== 'directory') {
        if (!options.recursive) throw new Error(`ENOENT: virtual parent does not exist: ${normalized}`)
        seedDirectory(win32.dirname(normalized))
      }

      operations.push({ kind: 'mkdir', path: normalized, recursive: Boolean(options.recursive) })
      nodes.set(memoryKey(normalized), { path: normalized, kind: 'directory', mtimeMs: nextMtime++ })
    },
    copyFileSync(sourcePath, destinationPath) {
      const source = requireSyntheticPath(sourcePath)
      const destination = requireSyntheticPath(destinationPath)
      operations.push({ kind: 'copy', source, destination })

      if (failCopyTo && memoryKey(destination) === memoryKey(failCopyTo)) {
        throw new Error('synthetic copy failure')
      }

      const sourceNode = nodes.get(memoryKey(source))
      if (!sourceNode || sourceNode.kind !== 'file') {
        throw new Error(`ENOENT: virtual source file does not exist: ${source}`)
      }
      const destinationParent = nodes.get(memoryKey(win32.dirname(destination)))
      if (!destinationParent || destinationParent.kind !== 'directory') {
        throw new Error(`ENOENT: virtual destination directory does not exist: ${destination}`)
      }

      nodes.set(memoryKey(destination), {
        path: destination,
        kind: 'file',
        content: sourceNode.content,
        mtimeMs: nextMtime++,
      })
    },
    rmSync(targetPath, options = {}) {
      const normalized = requireSyntheticPath(targetPath)
      const targetKey = memoryKey(normalized)
      operations.push({
        kind: 'rm',
        path: normalized,
        recursive: Boolean(options.recursive),
        force: Boolean(options.force),
      })

      if (!nodes.has(targetKey) && options.force) return
      const isDirectory = nodes.get(targetKey)?.kind === 'directory'
      const childPrefix = `${targetKey}\\`
      for (const [key] of nodes) {
        if (key === targetKey || (isDirectory && key.startsWith(childPrefix))) nodes.delete(key)
      }
    },
    operations,
    seedDirectory,
    seedFile,
    hasPath(filePath) {
      return nodes.has(memoryKey(requireSyntheticPath(filePath)))
    },
    readFile(filePath) {
      const node = nodes.get(memoryKey(requireSyntheticPath(filePath)))
      return node?.kind === 'file' ? node.content : undefined
    },
  }
}

function createFixture(options: {
  id: string
  saveDataName: string
  sourceFiles?: Array<{ path: string; content: string }>
  backups?: BackupSeed[]
  siblings?: SiblingSeed[]
  failCopyRelativePath?: string
}): { memoryFs: MemoryFs; parentPath: string; saveDataPath: string } {
  const syntheticRoot = win32.join(
    'C:\\__grm_synthetic__',
    'backup-directory-literal-retention',
    options.id,
  )
  const parentPath = win32.join(syntheticRoot, 'profile')
  const saveDataPath = win32.join(parentPath, options.saveDataName)
  const failCopyTo = options.failCopyRelativePath
    ? win32.join(parentPath, `${options.saveDataName}_3`, options.failCopyRelativePath)
    : undefined
  const memoryFs = createMemoryFs(syntheticRoot, failCopyTo)

  memoryFs.seedDirectory(parentPath)
  memoryFs.seedDirectory(saveDataPath)
  for (const file of options.sourceFiles ?? [
    { path: 'state.json', content: `current-${options.id}` },
    { path: 'nested/preferences.json', content: `preferences-${options.id}` },
  ]) {
    memoryFs.seedFile(win32.join(saveDataPath, file.path), file.content)
  }

  for (const backup of options.backups ?? []) {
    const backupPath = win32.join(parentPath, backup.name)
    memoryFs.seedDirectory(backupPath)
    memoryFs.seedFile(win32.join(backupPath, 'state.json'), backup.content)
    memoryFs.seedFile(win32.join(backupPath, '.grm-backup.json'), JSON.stringify({
      format: 'grm-save-data-backup', version: 1, source: saveDataPath,
      number: Number(backup.name.slice(options.saveDataName.length + 1)),
    }))
  }

  for (const sibling of options.siblings ?? []) {
    const siblingPath = win32.join(parentPath, sibling.name)
    memoryFs.seedDirectory(siblingPath)
    if (sibling.content !== undefined) {
      memoryFs.seedFile(win32.join(siblingPath, 'state.json'), sibling.content)
    }
  }

  return { memoryFs, parentPath, saveDataPath }
}

function evaluateActualCommonJs(
  filePath: string,
  memoryFs: MemoryFs,
  handlers: Map<string, CapturedHandler>,
): unknown {
  const source = readSourceFile(filePath, 'utf8')
  const cjsModule: { exports: unknown } = { exports: {} }
  const electronStub = Object.freeze({
    app: Object.freeze({
      getPath: () => { throw new Error('The unused Electron app entrance was invoked') },
    }),
    shell: Object.freeze({
      showItemInFolder: () => { throw new Error('The unused Electron shell entrance was invoked') },
    }),
  })
  class UnusedAdmZip {
    constructor() {
      throw new Error('The unused AdmZip entrance was invoked')
    }
  }

  const localRequire = (request: string): unknown => {
    if (request === 'fs') return memoryFs
    if (request === 'node:fs') return { promises: {
      readdir: async (p: string) => memoryFs.readdirSync(p),
      realpath: async (p: string) => win32.normalize(p),
      lstat: async (p: string) => ({ ...memoryFs.statSync(p), isSymbolicLink: () => false }),
      mkdir: async (p: string) => {
        if (memoryFs.existsSync(p)) throw Object.assign(new Error('exists'), { code: 'EEXIST' })
        memoryFs.mkdirSync(p)
      },
      copyFile: async (a: string, b: string) => memoryFs.copyFileSync(a, b),
      rm: async (p: string, opts: object) => memoryFs.rmSync(p, opts),
      readFile: async (p: string) => {
        const content = memoryFs.readFile(p)
        if (content === undefined) throw new Error('missing')
        return content
      },
      writeFile: async (p: string, content: string) => memoryFs.seedFile(p, content),
    } }
    if (request === 'node:path') return win32
    if (filePath === PATH_UTILS_SOURCE && request === 'node:fs/promises') return { readFile: async () => { throw new Error('Unexpected file read in backup fixture') } }
    if (filePath === PATH_UTILS_SOURCE && request === 'node:url') return { pathToFileURL }
    if (filePath === FILE_HANDLERS_SOURCE && request === '../services/save-data-backup') {
      return evaluateActualCommonJs(BACKUP_SERVICE_SOURCE, memoryFs, handlers)
    }
    if (filePath === FILE_HANDLERS_SOURCE && request === '../utils/comic-page-list') {
      return { sortComicPageNames: () => { throw new Error('Unexpected comic page sort in backup fixture') } }
    }
    if (filePath === FILE_HANDLERS_SOURCE && request === '../utils/data-root') {
      return { resolveAppDataPath: (value: string) => {
        // This Windows fixture uses only absolute selected backup sources.
        expect(win32.isAbsolute(value)).toBe(true)
        return value
      } }
    }
    if (request === 'path') return win32
    if (request === 'electron') return electronStub
    if (request === 'adm-zip') return UnusedAdmZip

    if (filePath === FILE_HANDLERS_SOURCE && request === '../utils/ipc-gate') {
      return {
        secureHandle: (_ipcMain: object, channel: string, callback: CapturedHandler) => {
          if (handlers.has(channel)) throw new Error(`Duplicate IPC handler registration: ${channel}`)
          handlers.set(channel, callback)
        },
      }
    }
    if (filePath === FILE_HANDLERS_SOURCE && request === '../utils/constants') {
      return evaluateActualCommonJs(CONSTANTS_SOURCE, memoryFs, handlers)
    }
    if (filePath === FILE_HANDLERS_SOURCE && request === '../utils/path-utils') {
      return evaluateActualCommonJs(PATH_UTILS_SOURCE, memoryFs, handlers)
    }

    throw new Error(`Unexpected require from the real file-handlers module: ${request}`)
  }

  const wrapper = new Script(
    `(function (require, module, exports) {\n${source}\n})`,
    { filename: filePath },
  ).runInContext(createContext({ console: silentConsole })) as (
    require: (request: string) => unknown,
    module: { exports: unknown },
    exports: unknown,
  ) => void

  wrapper(localRequire, cjsModule, cjsModule.exports)
  return cjsModule.exports
}

function captureBackupHandler(memoryFs: MemoryFs): CapturedHandler {
  const handlers = new Map<string, CapturedHandler>()
  const exports = evaluateActualCommonJs(FILE_HANDLERS_SOURCE, memoryFs, handlers) as {
    registerIpcHandlers?: (ipcMain: object, fileUtils: object, pathUtils: object) => void
  }
  if (typeof exports.registerIpcHandlers !== 'function') {
    throw new Error('The complete real file-handlers CJS did not export registerIpcHandlers')
  }

  // This secureHandle seam only records the registered channel and callback; it does not authorize IPC.
  exports.registerIpcHandlers(Object.freeze({}), Object.freeze({}), Object.freeze({}))
  const handler = handlers.get('backup-save-data-directory')
  if (!handler) throw new Error('The real backup-save-data-directory handler was not registered')
  return handler
}

async function invokeBackup(
  handler: CapturedHandler,
  saveDataPath: string,
  maxBackups: number,
): Promise<BackupOutcome> {
  return await handler(Object.freeze({ synthetic: true }), saveDataPath, maxBackups) as BackupOutcome
}

function operationsOfKind<T extends MemoryOperation['kind']>(
  memoryFs: MemoryFs,
  kind: T,
): Array<Extract<MemoryOperation, { kind: T }>> {
  return memoryFs.operations.filter((operation): operation is Extract<MemoryOperation, { kind: T }> =>
    operation.kind === kind,
  )
}

describe('backup-save-data-directory literal retention Stage A', () => {
  it('creates SaveData_3, retains the newest two, and preserves an unrelated sibling', async () => {
    const { memoryFs, parentPath, saveDataPath } = createFixture({
      id: 'ordinary-control',
      saveDataName: 'SaveData',
      backups: [
        { name: 'SaveData_1', content: 'older-backup-1' },
        { name: 'SaveData_2', content: 'older-backup-2' },
      ],
      siblings: [{ name: 'Unrelated', content: 'unrelated-sibling' }],
    })
    const handler = captureBackupHandler(memoryFs)
    const backup3Path = win32.join(parentPath, 'SaveData_3')
    const result = await invokeBackup(handler, saveDataPath, 2)

    expect(result).toEqual({
      success: true,
      backupPath: backup3Path,
      backupNumber: 3,
      copiedFiles: 2,
      copiedFolders: 2,
    })
    expect(operationsOfKind(memoryFs, 'copy')).toEqual([
      {
        kind: 'copy',
        source: win32.join(saveDataPath, 'state.json'),
        destination: win32.join(backup3Path, 'state.json'),
      },
      {
        kind: 'copy',
        source: win32.join(saveDataPath, 'nested/preferences.json'),
        destination: win32.join(backup3Path, 'nested/preferences.json'),
      },
    ])
    expect(operationsOfKind(memoryFs, 'rm').map(({ path }) => path)).toEqual([
      win32.join(parentPath, 'SaveData_1'),
    ])
    expect(memoryFs.hasPath(win32.join(parentPath, 'SaveData_1'))).toBe(false)
    expect(memoryFs.readFile(win32.join(parentPath, 'SaveData_2/state.json'))).toBe('older-backup-2')
    expect(memoryFs.readFile(win32.join(saveDataPath, 'state.json'))).toBe('current-ordinary-control')
    expect(memoryFs.readFile(win32.join(backup3Path, 'state.json'))).toBe('current-ordinary-control')
    expect(memoryFs.readFile(win32.join(parentPath, 'Unrelated/state.json'))).toBe('unrelated-sibling')
  })

  it('treats the dot in Data.v1 literally during numbering and retention', async () => {
    const { memoryFs, parentPath, saveDataPath } = createFixture({
      id: 'literal-dot',
      saveDataName: 'Data.v1',
      backups: [
        { name: 'Data.v1_10', content: 'literal-backup-10' },
        { name: 'Data.v1_11', content: 'literal-backup-11' },
      ],
      siblings: [{ name: 'DataXv1_9', content: 'foreign-backup-9' }],
    })
    const handler = captureBackupHandler(memoryFs)
    const backup12Path = win32.join(parentPath, 'Data.v1_12')
    const result = await invokeBackup(handler, saveDataPath, 2)

    expect(result).toEqual({
      success: true,
      backupPath: backup12Path,
      backupNumber: 12,
      copiedFiles: 2,
      copiedFolders: 2,
    })
    expect(operationsOfKind(memoryFs, 'copy').map(({ destination }) => destination)).toEqual([
      win32.join(backup12Path, 'state.json'),
      win32.join(backup12Path, 'nested/preferences.json'),
    ])
    expect(operationsOfKind(memoryFs, 'rm').map(({ path }) => path)).toEqual([
      win32.join(parentPath, 'Data.v1_10'),
    ])
    expect(memoryFs.hasPath(win32.join(parentPath, 'Data.v1_10'))).toBe(false)
    expect(memoryFs.readFile(win32.join(parentPath, 'Data.v1_11/state.json'))).toBe('literal-backup-11')
    expect(memoryFs.readFile(win32.join(parentPath, 'DataXv1_9/state.json'))).toBe('foreign-backup-9')
    expect(memoryFs.readFile(win32.join(backup12Path, 'state.json'))).toBe('current-literal-dot')
  })

  it('does not reuse or overwrite a numbered backup when the directory name has parentheses', async () => {
    const { memoryFs, parentPath, saveDataPath } = createFixture({
      id: 'literal-parentheses',
      saveDataName: 'Data (A)',
      sourceFiles: [{ path: 'state.json', content: 'current-parentheses' }],
      backups: [
        { name: 'Data (A)_1', content: 'older-parentheses-1' },
        { name: 'Data (A)_2', content: 'older-parentheses-2' },
      ],
    })
    const handler = captureBackupHandler(memoryFs)
    const backup3Path = win32.join(parentPath, 'Data (A)_3')
    const result = await invokeBackup(handler, saveDataPath, 3)

    expect(result).toEqual({
      success: true,
      backupPath: backup3Path,
      backupNumber: 3,
      copiedFiles: 1,
      copiedFolders: 1,
    })
    expect(operationsOfKind(memoryFs, 'copy')).toEqual([
      {
        kind: 'copy',
        source: win32.join(saveDataPath, 'state.json'),
        destination: win32.join(backup3Path, 'state.json'),
      },
    ])
    expect(operationsOfKind(memoryFs, 'rm')).toEqual([])
    expect(memoryFs.readFile(win32.join(parentPath, 'Data (A)_1/state.json'))).toBe('older-parentheses-1')
    expect(memoryFs.readFile(win32.join(parentPath, 'Data (A)_2/state.json'))).toBe('older-parentheses-2')
    expect(memoryFs.readFile(win32.join(backup3Path, 'state.json'))).toBe('current-parentheses')
  })

  it('returns a copy failure before pruning any existing backup or sibling', async () => {
    const { memoryFs, parentPath, saveDataPath } = createFixture({
      id: 'copy-failure',
      saveDataName: 'SaveData',
      backups: [
        { name: 'SaveData_1', content: 'older-backup-1' },
        { name: 'SaveData_2', content: 'older-backup-2' },
      ],
      siblings: [{ name: 'Unrelated', content: 'unrelated-sibling' }],
      failCopyRelativePath: 'state.json',
    })
    const handler = captureBackupHandler(memoryFs)
    const backup3Path = win32.join(parentPath, 'SaveData_3')
    const result = await invokeBackup(handler, saveDataPath, 2)

    expect(result).toEqual({ success: false, error: 'synthetic copy failure' })
    expect(operationsOfKind(memoryFs, 'copy')).toEqual([
      {
        kind: 'copy',
        source: win32.join(saveDataPath, 'state.json'),
        destination: win32.join(backup3Path, 'state.json'),
      },
    ])
    expect(operationsOfKind(memoryFs, 'rm').map(({ path }) => path)).toEqual([backup3Path])
    expect(memoryFs.readFile(win32.join(parentPath, 'SaveData_1/state.json'))).toBe('older-backup-1')
    expect(memoryFs.readFile(win32.join(parentPath, 'SaveData_2/state.json'))).toBe('older-backup-2')
    expect(memoryFs.readFile(win32.join(parentPath, 'Unrelated/state.json'))).toBe('unrelated-sibling')
  })

  it('matches plus and bracket characters literally while retaining only the newest matching backups', async () => {
    const { memoryFs, parentPath, saveDataPath } = createFixture({
      id: 'literal-plus-brackets',
      saveDataName: 'Data+[x]',
      backups: [
        { name: 'Data+[x]_1', content: 'literal-plus-brackets-backup-1' },
        { name: 'Data+[x]_2', content: 'literal-plus-brackets-backup-2' },
      ],
      siblings: [{ name: 'Datax_9', content: 'regex-neighbor-9' }],
    })
    const handler = captureBackupHandler(memoryFs)
    const backup3Path = win32.join(parentPath, 'Data+[x]_3')
    const result = await invokeBackup(handler, saveDataPath, 2)

    expect(result).toEqual({
      success: true,
      backupPath: backup3Path,
      backupNumber: 3,
      copiedFiles: 2,
      copiedFolders: 2,
    })
    expect(operationsOfKind(memoryFs, 'copy')).toEqual([
      {
        kind: 'copy',
        source: win32.join(saveDataPath, 'state.json'),
        destination: win32.join(backup3Path, 'state.json'),
      },
      {
        kind: 'copy',
        source: win32.join(saveDataPath, 'nested/preferences.json'),
        destination: win32.join(backup3Path, 'nested/preferences.json'),
      },
    ])
    expect(operationsOfKind(memoryFs, 'rm').map(({ path }) => path)).toEqual([
      win32.join(parentPath, 'Data+[x]_1'),
    ])
    expect(memoryFs.hasPath(win32.join(parentPath, 'Data+[x]_1'))).toBe(false)
    expect(memoryFs.readFile(win32.join(parentPath, 'Data+[x]_2/state.json'))).toBe('literal-plus-brackets-backup-2')
    expect(memoryFs.readFile(win32.join(saveDataPath, 'state.json'))).toBe('current-literal-plus-brackets')
    expect(memoryFs.readFile(win32.join(backup3Path, 'state.json'))).toBe('current-literal-plus-brackets')
    expect(memoryFs.readFile(win32.join(parentPath, 'Datax_9/state.json'))).toBe('regex-neighbor-9')
  })

  it('preserves dollar, braces, and caret characters literally without overwriting or pruning backups', async () => {
    const { memoryFs, parentPath, saveDataPath } = createFixture({
      id: 'literal-dollar-braces-caret',
      saveDataName: 'Data${A}^',
      backups: [
        { name: 'Data${A}^_1', content: 'literal-metacharacters-backup-1' },
        { name: 'Data${A}^_2', content: 'literal-metacharacters-backup-2' },
      ],
      siblings: [{ name: 'DataA_9', content: 'regex-neighbor-9' }],
    })
    const handler = captureBackupHandler(memoryFs)
    const backup3Path = win32.join(parentPath, 'Data${A}^_3')
    const result = await invokeBackup(handler, saveDataPath, 3)

    expect(result).toEqual({
      success: true,
      backupPath: backup3Path,
      backupNumber: 3,
      copiedFiles: 2,
      copiedFolders: 2,
    })
    expect(operationsOfKind(memoryFs, 'copy')).toEqual([
      {
        kind: 'copy',
        source: win32.join(saveDataPath, 'state.json'),
        destination: win32.join(backup3Path, 'state.json'),
      },
      {
        kind: 'copy',
        source: win32.join(saveDataPath, 'nested/preferences.json'),
        destination: win32.join(backup3Path, 'nested/preferences.json'),
      },
    ])
    expect(operationsOfKind(memoryFs, 'rm')).toEqual([])
    expect(memoryFs.readFile(win32.join(parentPath, 'Data${A}^_1/state.json'))).toBe('literal-metacharacters-backup-1')
    expect(memoryFs.readFile(win32.join(parentPath, 'Data${A}^_2/state.json'))).toBe('literal-metacharacters-backup-2')
    expect(memoryFs.readFile(win32.join(saveDataPath, 'state.json'))).toBe('current-literal-dollar-braces-caret')
    expect(memoryFs.readFile(win32.join(backup3Path, 'state.json'))).toBe('current-literal-dollar-braces-caret')
    expect(memoryFs.readFile(win32.join(parentPath, 'DataA_9/state.json'))).toBe('regex-neighbor-9')
  })
})

