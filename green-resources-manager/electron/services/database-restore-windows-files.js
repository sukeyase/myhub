'use strict'

const fs = require('node:fs')
const path = require('node:path')
const childProcess = require('node:child_process')
const crypto = require('node:crypto')

const ERROR = Symbol('restore-windows-files-error')
const FILE_ATTRIBUTE_REPARSE_POINT = 0x400
const SIDECARS = ['-wal', '-shm', '-journal']
const IDENTITY_FIELDS = ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'nlink']
const READ_CHUNK_BYTES = 64 * 1024
const MAX_SMALL_FILE_BYTES = 64 * 1024
const MAX_QUERY_PATHS = 256
const MAX_QUERY_INPUT_BYTES = 32 * 1024
const MAX_QUERY_OUTPUT_BYTES = 32 * 1024
// The fixed response contains only version plus one {state, attributes} row per path.
// Reserve 96 bytes per row and 1 KiB framing so directory batching has output headroom.
const QUERY_RESPONSE_ROW_BUDGET_BYTES = 96
const QUERY_RESPONSE_FIXED_BUDGET_BYTES = 1024
const QUERY_TIMEOUT_MS = 5000
const DIRECTORY_SCAN_BUDGET_MS = 30_000
const DIRECTORY_SCAN_MAX_DEPTH = 8
const DIRECTORY_SCAN_MAX_DIRECTORIES = 200
const DIRECTORY_SCAN_MAX_FILES = 5000

const ATTRIBUTE_QUERY_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
try {
  $utf8NoBom = New-Object -TypeName System.Text.UTF8Encoding -ArgumentList @($false)
  [Console]::InputEncoding = $utf8NoBom
  [Console]::OutputEncoding = $utf8NoBom
  $raw = [Console]::In.ReadToEnd()
  if ($raw.Length -lt 2 -or $raw[0] -ne '[' -or $raw[$raw.Length - 1] -ne ']') { exit 21 }
  $paths = ConvertFrom-Json -InputObject $raw -ErrorAction Stop
  if ($paths -isnot [System.Array] -or $paths.Length -lt 1 -or $paths.Length -gt 256) { exit 21 }
  $items = New-Object 'System.Collections.Generic.List[object]'
  foreach ($item in $paths) {
    if ($item -isnot [string]) { exit 22 }
    try {
      $attributes = [System.IO.File]::GetAttributes($item)
      $items.Add([pscustomobject]@{ state = 1; attributes = [int]$attributes })
    } catch [System.IO.FileNotFoundException] {
      $items.Add([pscustomobject]@{ state = 0; attributes = $null })
    } catch [System.IO.DirectoryNotFoundException] {
      $items.Add([pscustomobject]@{ state = 0; attributes = $null })
    } catch {
      $items.Add([pscustomobject]@{ state = 2; attributes = $null })
    }
  }
  $payload = [ordered]@{ version = 1; items = [object[]]$items.ToArray() }
  $serialized = ConvertTo-Json -InputObject $payload -Compress -Depth 3
  [Console]::Out.WriteLine($serialized)
  exit 0
} catch {
  [Console]::Error.WriteLine('ATTRIBUTE_QUERY_FAILED')
  exit 23
}
`

function reject(code) {
  const error = new Error(code)
  error[ERROR] = code
  throw error
}

function errorCode(error, fallback = 'FILESYSTEM_OPERATION_FAILED') {
  try {
    if (error && typeof error === 'object' && typeof error[ERROR] === 'string') return error[ERROR]
  } catch (_) {}
  return fallback
}

function normalizeAbsoluteLocalPath(value) {
  if (typeof value !== 'string' || value.length < 3 || value.length > 30000 || /[\u0000-\u001f]/.test(value)) {
    reject('PATH_INVALID')
  }
  if (!/^[a-z]:[\\/]/i.test(value) || value.startsWith('\\\\') || value.startsWith('//')) reject('PATH_INVALID')

  const segments = value.slice(3).split(/[\\/]+/)
  for (const segment of segments) {
    if (segment === '.' || segment === '..' || segment.includes(':') || /[<>"|?*]/.test(segment) || /[ .]$/.test(segment)) {
      reject('PATH_INVALID')
    }
    const deviceName = segment.replace(/[ .]+$/g, '').split('.')[0]
    if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])$/i.test(deviceName)) reject('PATH_INVALID')
  }

  const normalized = path.win32.normalize(value)
  if (!/^[a-z]:\\/i.test(normalized) || normalized.startsWith('\\\\')) reject('PATH_INVALID')
  const parsed = path.win32.parse(normalized)
  return normalized.length > parsed.root.length ? normalized.replace(/[\\/]+$/g, '') : normalized
}

function pathKey(value) {
  return value.replace(/\//g, '\\').toLowerCase()
}

function samePath(left, right) {
  return pathKey(left) === pathKey(right)
}

function strictChild(rootDirectory, filePath) {
  const relative = path.win32.relative(rootDirectory.toLowerCase(), filePath.toLowerCase())
  return relative !== '' && relative !== '..' && !relative.startsWith('..\\') && !path.win32.isAbsolute(relative)
}

function regularIdentity(stat, links = 1n) {
  if (!stat || !stat.isFile() || stat.isSymbolicLink() ||
      typeof stat.dev !== 'bigint' || typeof stat.ino !== 'bigint' ||
      typeof stat.size !== 'bigint' || typeof stat.mtimeNs !== 'bigint' ||
      typeof stat.ctimeNs !== 'bigint' || typeof stat.nlink !== 'bigint' ||
      stat.dev === 0n || stat.ino === 0n || stat.size < 0n ||
      stat.size > BigInt(Number.MAX_SAFE_INTEGER) || stat.nlink !== links) {
    reject('FILE_INVALID')
  }
  return {
    dev: stat.dev,
    ino: stat.ino,
    size: stat.size,
    mtimeNs: stat.mtimeNs,
    ctimeNs: stat.ctimeNs,
    nlink: stat.nlink,
  }
}

function sameIdentity(left, right) {
  return IDENTITY_FIELDS.every(field => left[field] === right[field])
}

function sameObject(left, right) {
  return left.dev === right.dev && left.ino === right.ino &&
    left.size === right.size && left.mtimeNs === right.mtimeNs
}

function directoryIdentity(stat) {
  if (!stat || !stat.isDirectory() || stat.isSymbolicLink() ||
      typeof stat.dev !== 'bigint' || typeof stat.ino !== 'bigint' ||
      stat.dev === 0n || stat.ino === 0n) reject('DIRECTORY_INVALID')
  return { dev: stat.dev, ino: stat.ino }
}

function systemPowerShellPath() {
  const systemRoot = process.env.SystemRoot
  if (typeof systemRoot !== 'string' || !/^[a-z]:[\\/]/i.test(systemRoot)) reject('ATTRIBUTE_QUERY_FAILED')
  const normalizedRoot = normalizeAbsoluteLocalPath(systemRoot)
  return path.win32.join(normalizedRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

function jsonAsAscii(value) {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, character => {
    return '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0')
  })
}

function assertAttributeQueryBudgets(paths, code = 'ATTRIBUTE_QUERY_LIMIT') {
  if (paths.length < 1 || paths.length > MAX_QUERY_PATHS) reject(code)
  const encodedInputBytes = Buffer.byteLength(jsonAsAscii(paths), 'utf8')
  const estimatedOutputBytes = QUERY_RESPONSE_FIXED_BUDGET_BYTES +
    paths.length * QUERY_RESPONSE_ROW_BUDGET_BYTES
  if (encodedInputBytes > MAX_QUERY_INPUT_BYTES || estimatedOutputBytes > MAX_QUERY_OUTPUT_BYTES) reject(code)
}

function uniqueAttributePaths(paths) {
  const unique = []
  const seen = new Set()
  for (const filePath of paths) {
    const key = pathKey(filePath)
    if (!seen.has(key)) { seen.add(key); unique.push(filePath) }
  }
  return unique
}

function parseAttributeQueryResult(result, unique, allowIndividualErrors = false) {
  if (!result || result.error || result.status !== 0 || result.signal !== null ||
      typeof result.stdout !== 'string' || typeof result.stderr !== 'string' || result.stderr !== '' ||
      result.stdout.length < 2 || Buffer.byteLength(result.stdout, 'utf8') > MAX_QUERY_OUTPUT_BYTES ||
      /[^\x00-\x7f]/.test(result.stdout)) {
    reject('ATTRIBUTE_QUERY_FAILED')
  }

  let payload
  try { payload = JSON.parse(result.stdout) } catch (_) { reject('ATTRIBUTE_QUERY_OUTPUT_INVALID') }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
      Object.keys(payload).sort().join(',') !== 'items,version' ||
      payload.version !== 1 || !Array.isArray(payload.items) || payload.items.length !== unique.length) {
    reject('ATTRIBUTE_QUERY_OUTPUT_INVALID')
  }

  const byPath = new Map()
  for (let index = 0; index < unique.length; index += 1) {
    const item = payload.items[index]
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        Object.keys(item).sort().join(',') !== 'attributes,state' ||
        !Number.isInteger(item.state) || item.state < 0 || item.state > 2) {
      reject('ATTRIBUTE_QUERY_OUTPUT_INVALID')
    }
    if (item.state === 1) {
      if (!Number.isSafeInteger(item.attributes) || item.attributes < 0 || item.attributes > 0xffffffff) {
        reject('ATTRIBUTE_QUERY_OUTPUT_INVALID')
      }
    } else if (item.attributes !== null) {
      reject('ATTRIBUTE_QUERY_OUTPUT_INVALID')
    }
    if (item.state === 2 && !allowIndividualErrors) reject('ATTRIBUTE_QUERY_FAILED')
    byPath.set(pathKey(unique[index]), { state: item.state, attributes: item.attributes })
  }
  return byPath
}

function queryAttributes(paths, allowIndividualErrors = false) {
  const unique = uniqueAttributePaths(paths)
  if (unique.length < 1 || unique.length > MAX_QUERY_PATHS) reject('ATTRIBUTE_QUERY_LIMIT')

  const input = jsonAsAscii(unique)
  if (Buffer.byteLength(input, 'utf8') > MAX_QUERY_INPUT_BYTES) reject('ATTRIBUTE_QUERY_LIMIT')

  let result
  try {
    result = childProcess.spawnSync(systemPowerShellPath(), [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', ATTRIBUTE_QUERY_SCRIPT,
    ], {
      input,
      encoding: 'utf8',
      windowsHide: true,
      shell: false,
      timeout: QUERY_TIMEOUT_MS,
      maxBuffer: MAX_QUERY_OUTPUT_BYTES,
    })
  } catch (_) {
    reject('ATTRIBUTE_QUERY_FAILED')
  }
  return parseAttributeQueryResult(result, unique, allowIndividualErrors)
}

function runAttributeQueryAsync(input, dependencies = {}) {
  const execFile = dependencies.execFile || childProcess.execFile
  let executable
  try { executable = (dependencies.systemPowerShellPath || systemPowerShellPath)() } catch (_) {
    const error = new Error('ATTRIBUTE_QUERY_FAILED')
    error[ERROR] = 'ATTRIBUTE_QUERY_FAILED'
    return Promise.reject(error)
  }

  return new Promise((resolve, rejectPromise) => {
    let child
    let settled = false
    const failQuery = () => {
      if (settled) return
      settled = true
      try { if (child && typeof child.kill === 'function') child.kill() } catch (_) {}
      const error = new Error('ATTRIBUTE_QUERY_FAILED')
      error[ERROR] = 'ATTRIBUTE_QUERY_FAILED'
      rejectPromise(error)
    }

    try {
      child = execFile(executable, [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', ATTRIBUTE_QUERY_SCRIPT,
      ], {
        encoding: 'utf8',
        windowsHide: true,
        shell: false,
        timeout: QUERY_TIMEOUT_MS,
        maxBuffer: MAX_QUERY_OUTPUT_BYTES,
      }, (error, stdout, stderr) => {
        if (settled) return
        settled = true
        resolve({
          error: error || null,
          status: error ? (typeof error.code === 'number' ? error.code : null) : 0,
          signal: error && typeof error.signal === 'string' ? error.signal : null,
          stdout: typeof stdout === 'string' ? stdout : '',
          stderr: typeof stderr === 'string' ? stderr : '',
        })
      })
    } catch (_) {
      failQuery()
      return
    }

    if (!child || !child.stdin || typeof child.stdin.end !== 'function') {
      failQuery()
      return
    }
    child.stdin.on('error', failQuery)
    try { child.stdin.end(input, 'utf8') } catch (_) { failQuery() }
  })
}

async function queryAttributesAsync(paths, dependencies = {}) {
  const unique = uniqueAttributePaths(paths)
  assertAttributeQueryBudgets(unique, 'DIRECTORY_SCAN_LIMIT')
  const input = jsonAsAscii(unique)
  const result = await runAttributeQueryAsync(input, dependencies)
  return parseAttributeQueryResult(result, unique)
}

function requiredAttribute(attributes, filePath) {
  const value = attributes.get(pathKey(filePath))
  if (!value) reject('ATTRIBUTE_QUERY_OUTPUT_INVALID')
  return value
}

function observeDirectory(filePath, attributes, expectedCode = 'DIRECTORY_CHANGED') {
  const observed = requiredAttribute(attributes, filePath)
  if (observed.state !== 1 || (observed.attributes & FILE_ATTRIBUTE_REPARSE_POINT) !== 0) reject(expectedCode)

  let stat
  let resolved
  try {
    stat = fs.lstatSync(filePath, { bigint: true })
    resolved = fs.realpathSync.native(filePath)
  } catch (_) {
    reject(expectedCode)
  }
  if (!samePath(resolved, filePath)) reject(expectedCode)
  const identity = directoryIdentity(stat)
  return { path: filePath, ...identity }
}

function observeFile(filePath, attributes, rootDevice, links = 1n, missingCode = 'FILE_CHANGED') {
  const observed = requiredAttribute(attributes, filePath)
  if (observed.state === 0) reject(missingCode)
  if ((observed.attributes & FILE_ATTRIBUTE_REPARSE_POINT) !== 0) reject('REPARSE_POINT')

  let stat
  let resolved
  try {
    stat = fs.lstatSync(filePath, { bigint: true })
    resolved = fs.realpathSync.native(filePath)
  } catch (_) {
    reject(missingCode)
  }
  if (!samePath(resolved, filePath)) reject('REPARSE_POINT')
  const identity = regularIdentity(stat, links)
  if (identity.dev !== rootDevice) reject('CROSS_DEVICE')
  return identity
}

function rootDirectoryPaths(rootDirectory) {
  const driveRoot = rootDirectory.slice(0, 3)
  const paths = [driveRoot]
  let current = driveRoot
  const relative = path.win32.relative(driveRoot, rootDirectory)
  for (const segment of relative.split(/[\\/]+/).filter(Boolean)) {
    current = path.win32.join(current, segment)
    paths.push(current)
  }
  return paths
}

function directoryEntryIdentity(stat, kind) {
  if (!stat || stat.isSymbolicLink() ||
      (kind === 'directory' ? !stat.isDirectory() : !stat.isFile()) ||
      typeof stat.dev !== 'bigint' || typeof stat.ino !== 'bigint' ||
      typeof stat.size !== 'bigint' || typeof stat.mtimeNs !== 'bigint' ||
      typeof stat.ctimeNs !== 'bigint' || typeof stat.nlink !== 'bigint' ||
      stat.dev === 0n || stat.ino === 0n || stat.size < 0n ||
      stat.nlink < 1n) {
    reject(kind === 'directory' ? 'DIRECTORY_INVALID' : 'SPECIAL_FILE')
  }
  if (stat.size > BigInt(Number.MAX_SAFE_INTEGER)) reject('DIRECTORY_SCAN_LIMIT')
  if (kind === 'file' && stat.nlink !== 1n) reject('HARDLINK_NOT_SUPPORTED')
  return {
    dev: stat.dev,
    ino: stat.ino,
    size: stat.size,
    mtimeNs: stat.mtimeNs,
    ctimeNs: stat.ctimeNs,
    nlink: stat.nlink,
  }
}

function createDirectoryBudget(options) {
  const clock = typeof options.now === 'function'
    ? options.now
    : () => Number(process.hrtime.bigint() / 1_000_000n)
  const requestedBudget = options.budgetMs
  const budgetMs = Number.isFinite(requestedBudget) && requestedBudget > 0
    ? Math.min(requestedBudget, DIRECTORY_SCAN_BUDGET_MS)
    : DIRECTORY_SCAN_BUDGET_MS
  const startedAt = clock()
  if (!Number.isFinite(startedAt)) reject('DIRECTORY_SCAN_LIMIT')
  return function checkDirectoryBudget() {
    const current = clock()
    if (!Number.isFinite(current) || current < startedAt || current - startedAt >= budgetMs) {
      reject('DIRECTORY_SCAN_LIMIT')
    }
  }
}

function directoryLimit(value, fallback, minimum = 1) {
  return Number.isSafeInteger(value) && value >= minimum ? Math.min(value, fallback) : fallback
}

async function queryDirectoryAttributes(paths, queryAttributes, checkBudget) {
  const unique = uniqueAttributePaths(paths)
  const result = new Map()
  let batch = []

  async function flushBatch() {
    if (batch.length === 0) return
    checkBudget()
    const observed = await queryAttributes(batch)
    checkBudget()
    if (!(observed instanceof Map)) reject('ATTRIBUTE_QUERY_OUTPUT_INVALID')
    for (const filePath of batch) {
      result.set(pathKey(filePath), requiredAttribute(observed, filePath))
    }
    batch = []
  }

  for (const filePath of unique) {
    const candidate = [...batch, filePath]
    const tooManyPaths = candidate.length > MAX_QUERY_PATHS
    const tooManyBytes = Buffer.byteLength(jsonAsAscii(candidate), 'utf8') > MAX_QUERY_INPUT_BYTES
    const estimatedOutputBytes = QUERY_RESPONSE_FIXED_BUDGET_BYTES +
      candidate.length * QUERY_RESPONSE_ROW_BUDGET_BYTES
    const tooMuchOutput = estimatedOutputBytes > MAX_QUERY_OUTPUT_BYTES
    if (tooManyPaths || tooManyBytes || tooMuchOutput) {
      if (batch.length === 0) reject('DIRECTORY_SCAN_LIMIT')
      await flushBatch()
      batch = [filePath]
      if (Buffer.byteLength(jsonAsAscii(batch), 'utf8') > MAX_QUERY_INPUT_BYTES ||
          QUERY_RESPONSE_FIXED_BUDGET_BYTES + QUERY_RESPONSE_ROW_BUDGET_BYTES > MAX_QUERY_OUTPUT_BYTES) {
        reject('DIRECTORY_SCAN_LIMIT')
      }
    } else {
      batch = candidate
    }
  }
  await flushBatch()
  return result
}

async function observeDirectoryPathAsync(filePath, attributes, fsApi, rootDevice, expectedCode = 'DIRECTORY_CHANGED') {
  const observed = requiredAttribute(attributes, filePath)
  if (observed.state !== 1) reject(expectedCode)
  if ((observed.attributes & FILE_ATTRIBUTE_REPARSE_POINT) !== 0) reject('REPARSE_POINT')

  let stat
  let resolved
  try {
    stat = await fsApi.lstat(filePath, { bigint: true })
    resolved = await fsApi.realpath(filePath)
  } catch (_) {
    reject(expectedCode)
  }
  if (!samePath(resolved, filePath)) reject('REPARSE_POINT')
  if (!stat.isDirectory()) reject(expectedCode === 'DIRECTORY_TARGET' ? 'DIRECTORY_TARGET' : 'DIRECTORY_CHANGED')
  const identity = directoryEntryIdentity(stat, 'directory')
  if (rootDevice !== null && identity.dev !== rootDevice) reject('CROSS_DEVICE')
  return { path: filePath, identity }
}

async function observeDirectoryEntryAsync(filePath, attributes, fsApi, rootDevice) {
  const observed = requiredAttribute(attributes, filePath)
  if (observed.state === 0) reject('FILE_MISSING')
  if ((observed.attributes & FILE_ATTRIBUTE_REPARSE_POINT) !== 0) reject('REPARSE_POINT')

  let stat
  let resolved
  try {
    stat = await fsApi.lstat(filePath, { bigint: true })
    resolved = await fsApi.realpath(filePath)
  } catch (_) {
    reject('FILE_MISSING')
  }
  if (!samePath(resolved, filePath) || stat.isSymbolicLink()) reject('REPARSE_POINT')

  const kind = stat.isDirectory() ? 'directory' : (stat.isFile() ? 'file' : null)
  if (!kind) reject('SPECIAL_FILE')
  const identity = directoryEntryIdentity(stat, kind)
  if (identity.dev !== rootDevice) reject('CROSS_DEVICE')
  return { kind, identity }
}

function compareDirectoryNames(left, right) {
  const leftKey = left.toLowerCase()
  const rightKey = right.toLowerCase()
  if (leftKey < rightKey) return -1
  if (leftKey > rightKey) return 1
  return left < right ? -1 : (left > right ? 1 : 0)
}

function validateDirectoryName(name) {
  if (typeof name !== 'string' || name.length === 0 || name === '.' || name === '..' ||
      /[\\/:\u0000-\u001f\u007f<>"|?*]/.test(name) || /[ .]$/.test(name)) {
    reject('PATH_INVALID')
  }
  const deviceName = name.replace(/[ .]+$/g, '').split('.')[0]
  if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])$/i.test(deviceName)) reject('PATH_INVALID')
}

async function readDirectoryNames(directoryPath, fsApi, maximumEntries, checkBudget) {
  let directory
  try {
    directory = await fsApi.opendir(directoryPath)
  } catch (_) {
    reject('DIRECTORY_CHANGED')
  }

  const names = []
  try {
    for await (const entry of directory) {
      checkBudget()
      if (!entry || typeof entry.name !== 'string') reject('DIRECTORY_ENUMERATION_FAILED')
      names.push(entry.name)
      if (names.length > maximumEntries) reject('DIRECTORY_SCAN_LIMIT')
    }
  } catch (error) {
    if (errorCode(error, '') === 'DIRECTORY_SCAN_LIMIT' ||
        errorCode(error, '') === 'DIRECTORY_ENUMERATION_FAILED') throw error
    reject('DIRECTORY_CHANGED')
  } finally {
    try { if (directory && typeof directory.close === 'function') await directory.close() } catch (_) {}
  }
  names.sort(compareDirectoryNames)
  return names
}

function buildManifestRelativePath(parentRelativePath, name) {
  const relativePath = parentRelativePath ? `${parentRelativePath}/${name}` : name
  if (relativePath.length > 30000) reject('DIRECTORY_SCAN_LIMIT')
  return relativePath
}

/**
 * Read-only, bounded breadth-first manifest inspection for an ordinary local
 * Windows directory. The optional adapters are internal test seams; production
 * defaults use the fixed PowerShell attribute query above and Node read APIs.
 */
async function inspectWindowsDirectoryManifest(value, options = {}) {
  const platform = options.platform || process.platform
  if (platform !== 'win32') return { ok: false, code: 'UNSUPPORTED_PLATFORM' }

  try {
    const directoryPath = normalizeAbsoluteLocalPath(value)
    const root = path.win32.parse(directoryPath).root
    if (directoryPath.length <= root.length) reject('VOLUME_ROOT')

    const checkBudget = createDirectoryBudget(options)
    const fsApi = options.fsApi || fs.promises
    const queryAttributes = options.queryAttributes || queryAttributesAsync
    const maxDepth = directoryLimit(options.maxDepth, DIRECTORY_SCAN_MAX_DEPTH, 0)
    const maxDirectories = directoryLimit(options.maxDirectories, DIRECTORY_SCAN_MAX_DIRECTORIES)
    const maxFiles = directoryLimit(options.maxFiles, DIRECTORY_SCAN_MAX_FILES, 0)
    const parentPaths = rootDirectoryPaths(path.win32.dirname(directoryPath))

    const parentChain = []
    const expectedDirectories = new Map()
    let rootDevice = null
    for (const parentPath of parentPaths) {
      const attributes = await queryDirectoryAttributes([parentPath], queryAttributes, checkBudget)
      const observed = await observeDirectoryPathAsync(parentPath, attributes, fsApi, rootDevice)
      if (rootDevice === null) rootDevice = observed.identity.dev
      else if (observed.identity.dev !== rootDevice) reject('CROSS_DEVICE')
      expectedDirectories.set(pathKey(parentPath), observed)
      parentChain.push(observed)
    }

    const rootAttributes = await queryDirectoryAttributes([directoryPath], queryAttributes, checkBudget)
    const rootObservation = await observeDirectoryPathAsync(directoryPath, rootAttributes, fsApi, rootDevice, 'DIRECTORY_TARGET')
    if (rootObservation.identity.dev !== rootDevice) reject('CROSS_DEVICE')
    expectedDirectories.set(pathKey(directoryPath), rootObservation)

    let directoryCount = 1
    let fileCount = 0
    let sizeBytes = 0
    const manifest = []
    const manifestPaths = new Set()
    let layer = [{ path: directoryPath, relativePath: '', depth: 0, identity: rootObservation.identity }]

    while (layer.length > 0) {
      checkBudget()
      // Every directory in this BFS layer has already had its parent layer verified.
      // Query only same-depth siblings together; never ask GetAttributes about a
      // deeper path before its ancestor directory has passed this layer's checks.
      const layerAttributes = await queryDirectoryAttributes(layer.map(directory => directory.path), queryAttributes, checkBudget)
      for (const directory of layer) {
        const current = await observeDirectoryPathAsync(directory.path, layerAttributes, fsApi, rootDevice)
        const expected = expectedDirectories.get(pathKey(directory.path))
        if (!expected || !sameIdentity(current.identity, expected.identity) ||
            !sameIdentity(directory.identity, expected.identity)) {
          reject('DIRECTORY_CHANGED')
        }
      }

      let remainingEntries = (maxFiles - fileCount) + (maxDirectories - directoryCount)
      const namesByDirectory = []
      for (const directory of layer) {
        const names = await readDirectoryNames(directory.path, fsApi, remainingEntries, checkBudget)
        remainingEntries -= names.length
        namesByDirectory.push({ directory, names })
      }

      const postReadAttributes = await queryDirectoryAttributes(layer.map(directory => directory.path), queryAttributes, checkBudget)
      for (const directory of layer) {
        const current = await observeDirectoryPathAsync(directory.path, postReadAttributes, fsApi, rootDevice)
        if (!sameIdentity(current.identity, directory.identity)) reject('DIRECTORY_CHANGED')
      }

      const children = []
      for (const { directory, names } of namesByDirectory) {
        for (const name of names) {
          validateDirectoryName(name)
          const childPath = normalizeAbsoluteLocalPath(path.win32.join(directory.path, name))
          if (!strictChild(directory.path, childPath)) reject('PATH_INVALID')
          const relativePath = buildManifestRelativePath(directory.relativePath, name)
          const relativeKey = relativePath.toLowerCase()
          if (manifestPaths.has(relativeKey)) reject('PATH_INVALID')
          manifestPaths.add(relativeKey)
          children.push({ path: childPath, relativePath, depth: directory.depth + 1 })
        }
      }

      const childAttributes = await queryDirectoryAttributes(children.map(child => child.path), queryAttributes, checkBudget)
      const nextLayer = []
      for (const child of children) {
        checkBudget()
        const observed = await observeDirectoryEntryAsync(child.path, childAttributes, fsApi, rootDevice)
        const manifestEntry = { relativePath: child.relativePath, kind: observed.kind, ...observed.identity }
        manifest.push(manifestEntry)
        if (observed.kind === 'directory') {
          if (child.depth > maxDepth || directoryCount >= maxDirectories) reject('DIRECTORY_SCAN_LIMIT')
          directoryCount += 1
          const directory = { path: child.path, identity: observed.identity }
          expectedDirectories.set(pathKey(child.path), directory)
          nextLayer.push({ ...directory, relativePath: child.relativePath, depth: child.depth })
        } else {
          fileCount += 1
          if (fileCount > maxFiles) reject('DIRECTORY_SCAN_LIMIT')
          const bytes = Number(observed.identity.size)
          if (!Number.isSafeInteger(bytes) || sizeBytes > Number.MAX_SAFE_INTEGER - bytes) reject('DIRECTORY_SCAN_LIMIT')
          sizeBytes += bytes
        }
      }
      layer = nextLayer
    }

    for (const parentPath of [...parentPaths, directoryPath]) {
      const attributes = await queryDirectoryAttributes([parentPath], queryAttributes, checkBudget)
      const current = await observeDirectoryPathAsync(parentPath, attributes, fsApi, rootDevice)
      const expected = expectedDirectories.get(pathKey(parentPath))
      // Siblings can change an ancestor's timestamps without replacing the ancestor.
      // Keep the full content identity for the target itself and every descendant.
      const same = samePath(parentPath, directoryPath)
        ? expected && sameIdentity(current.identity, expected.identity)
        : expected && current.identity.dev === expected.identity.dev && current.identity.ino === expected.identity.ino
      if (!same) reject('DIRECTORY_CHANGED')
    }
    const manifestDepths = [...new Set(manifest.map(entry => entry.relativePath.split('/').length))].sort((a, b) => a - b)
    for (const depth of manifestDepths) {
      const entries = manifest.filter(entry => entry.relativePath.split('/').length === depth)
      const entryPaths = entries.map(entry =>
        path.win32.resolve(directoryPath, entry.relativePath.replace(/\//g, '\\')))
      const attributes = await queryDirectoryAttributes(entryPaths, queryAttributes, checkBudget)
      for (let index = 0; index < entries.length; index += 1) {
        const entry = entries[index]
        const current = await observeDirectoryEntryAsync(entryPaths[index], attributes, fsApi, rootDevice)
        if (current.kind !== entry.kind || !sameIdentity(current.identity, entry)) reject('FILE_CHANGED')
      }
    }

    checkBudget()
    manifest.sort((left, right) => compareDirectoryNames(left.relativePath, right.relativePath))
    return {
      ok: true,
      targetKind: 'directory',
      path: directoryPath,
      rootIdentity: rootObservation.identity,
      parentChain,
      manifest,
      fileCount,
      sizeBytes,
    }
  } catch (error) {
    return { ok: false, code: errorCode(error, 'DIRECTORY_SCAN_FAILED') }
  }
}

/**
 * Internal Windows file owner only. The caller must hold a verified offline
 * lease. This does not integrate startup, IPC, recovery or the coordinator.
 * Path and handle rechecks are not atomic against a hostile same-user process.
 * `fileFlushed` means only that fsync succeeded on the destination file FD;
 * this owner does not flush parent directories or claim power-loss durability.
 */
function createDatabaseRestoreWindowsFiles(options) {
  // Platform refusal must happen before inspecting options or any filesystem path.
  if (process.platform !== 'win32') throw new Error('UNSUPPORTED_PLATFORM')
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error('ROOT_INVALID')

  let rootDirectory
  let initialRootChain
  let rootDevice
  try {
    rootDirectory = normalizeAbsoluteLocalPath(options.rootDirectory)
    const initialRootPaths = rootDirectoryPaths(rootDirectory)
    const initialAttributes = queryAttributes(initialRootPaths)
    initialRootChain = initialRootPaths.map(filePath => observeDirectory(filePath, initialAttributes, 'ROOT_INVALID'))
    rootDevice = initialRootChain[initialRootChain.length - 1].dev
    if (initialRootChain.some(entry => entry.dev !== rootDevice)) reject('CROSS_DEVICE')
  } catch (error) {
    throw new Error(errorCode(error, 'ROOT_INVALID'))
  }

  const rootPaths = rootDirectoryPaths(rootDirectory)
  const identities = new WeakMap()

  function scopedPath(value, allowRoot = false) {
    const filePath = normalizeAbsoluteLocalPath(value)
    if (!strictChild(rootDirectory, filePath) && !(allowRoot && samePath(rootDirectory, filePath))) reject('PATH_OUTSIDE_ROOT')
    return filePath
  }

  function directoryPaths(directoryPath) {
    const normalized = scopedPath(directoryPath, true)
    const relative = path.win32.relative(rootDirectory, normalized)
    const paths = rootPaths.slice()
    let current = rootDirectory
    for (const segment of relative.split(/[\\/]+/).filter(Boolean)) {
      current = path.win32.join(current, segment)
      paths.push(current)
    }
    return paths
  }

  function collectBatchPaths(filePaths) {
    const files = filePaths.map(filePath => scopedPath(filePath))
    const directories = new Map()
    for (const rootPath of rootPaths) directories.set(pathKey(rootPath), rootPath)
    for (const filePath of files) {
      for (const directoryPath of directoryPaths(path.win32.dirname(filePath))) {
        directories.set(pathKey(directoryPath), directoryPath)
      }
    }

    const entries = new Map()
    for (const filePath of files) {
      entries.set(pathKey(filePath), filePath)
      for (const suffix of SIDECARS) {
        const sidecar = scopedPath(filePath + suffix)
        entries.set(pathKey(sidecar), sidecar)
      }
    }

    return { files, directories, entries }
  }

  function makeBatch(filePaths, sharedAttributes = null) {
    const { files, directories, entries } = collectBatchPaths(filePaths)
    const allPaths = [...directories.values(), ...entries.values()]
    const attributes = sharedAttributes || queryAttributes(allPaths)
    if (sharedAttributes) {
      for (const filePath of allPaths) {
        if (requiredAttribute(attributes, filePath).state === 2) reject('ATTRIBUTE_QUERY_FAILED')
      }
    }
    const directoryMap = new Map()
    for (const directoryPath of directories.values()) {
      const current = observeDirectory(directoryPath, attributes)
      if (current.dev !== rootDevice) reject('CROSS_DEVICE')
      const initial = initialRootChain.find(entry => samePath(entry.path, current.path))
      if (initial && (initial.dev !== current.dev || initial.ino !== current.ino)) reject('DIRECTORY_CHANGED')
      directoryMap.set(pathKey(directoryPath), current)
    }
    return { files, attributes, directoryMap }
  }

  function chainFor(directoryPath, batch) {
    return directoryPaths(directoryPath).map(filePath => {
      const current = batch.directoryMap.get(pathKey(filePath))
      if (!current) reject('ATTRIBUTE_QUERY_OUTPUT_INVALID')
      return current
    })
  }

  function sameDirectoryChain(left, right) {
    return left.length === right.length && left.every((entry, index) => {
      return samePath(entry.path, right[index].path) && entry.dev === right[index].dev && entry.ino === right[index].ino
    })
  }

  function assertNoSidecars(filePath, batch) {
    for (const suffix of SIDECARS) {
      const sidecar = scopedPath(filePath + suffix)
      if (requiredAttribute(batch.attributes, sidecar).state !== 0) reject('SIDECARS_PRESENT')
    }
  }

  function assertDestinationAbsent(filePath, batch) {
    if (requiredAttribute(batch.attributes, filePath).state !== 0) reject('DESTINATION_EXISTS')
  }

  function readCurrentFile(filePath, batch, links = 1n) {
    return observeFile(filePath, batch.attributes, rootDevice, links)
  }

  function ownedRecord(identity) {
    const record = identity && typeof identity === 'object' ? identities.get(identity) : null
    if (!record || record.moved) reject('IDENTITY_INVALID')
    return record
  }

  function assertCurrent(identity, batch) {
    const record = ownedRecord(identity)
    const currentChain = chainFor(path.win32.dirname(record.path), batch)
    if (!sameDirectoryChain(record.chain, currentChain)) reject('DIRECTORY_CHANGED')
    const currentIdentity = readCurrentFile(record.path, batch)
    if (!sameIdentity(currentIdentity, record.identity)) reject('FILE_CHANGED')
    return { record, currentIdentity, currentChain }
  }

  function mintIdentity(filePath, fileIdentity, chain) {
    const token = Object.freeze(Object.create(null))
    identities.set(token, {
      path: filePath,
      identity: fileIdentity,
      chain: chain.map(entry => ({ ...entry })),
      moved: false,
    })
    return token
  }

  function closeDescriptors(descriptors) {
    let failed = false
    const closed = new Set()
    for (const descriptor of descriptors) {
      if (descriptor === undefined || closed.has(descriptor)) continue
      closed.add(descriptor)
      try { fs.closeSync(descriptor) } catch (_) { failed = true }
    }
    return failed
  }

  function readFlags() {
    return fs.constants.O_RDONLY | (fs.constants.O_BINARY || 0)
  }

  function writeAll(descriptor, bytes) {
    let offset = 0
    while (offset < bytes.length) {
      let written
      try { written = fs.writeSync(descriptor, bytes, offset, bytes.length - offset) } catch (_) { reject('WRITE_FAILED') }
      if (!Number.isSafeInteger(written) || written <= 0 || written > bytes.length - offset) reject('WRITE_FAILED')
      offset += written
    }
  }

  function descriptorIdentity(descriptor, links = 1n) {
    let stat
    try { stat = fs.fstatSync(descriptor, { bigint: true }) } catch (_) { reject('FILE_CHANGED') }
    const identity = regularIdentity(stat, links)
    if (identity.dev !== rootDevice) reject('CROSS_DEVICE')
    return identity
  }

  function captureRegularFile(filePathInput) {
    return run(state => {
      const filePath = scopedPath(filePathInput)
      const beforeBatch = makeBatch([filePath])
      assertNoSidecars(filePath, beforeBatch)
      const beforeIdentity = readCurrentFile(filePath, beforeBatch)
      const beforeChain = chainFor(path.win32.dirname(filePath), beforeBatch)

      let descriptor
      let descriptorIdentityValue
      let operationError
      try {
        descriptor = fs.openSync(filePath, readFlags())
        descriptorIdentityValue = descriptorIdentity(descriptor)
        if (!sameIdentity(descriptorIdentityValue, beforeIdentity)) reject('FILE_CHANGED')
      } catch (error) {
        operationError = error
      }
      if (closeDescriptors([descriptor])) operationError = Object.assign(new Error('CLOSE_FAILED'), { [ERROR]: 'CLOSE_FAILED' })
      if (operationError) throw operationError

      const afterBatch = makeBatch([filePath])
      assertNoSidecars(filePath, afterBatch)
      const afterIdentity = readCurrentFile(filePath, afterBatch)
      const afterChain = chainFor(path.win32.dirname(filePath), afterBatch)
      if (!sameIdentity(beforeIdentity, afterIdentity) || !sameDirectoryChain(beforeChain, afterChain)) reject('FILE_CHANGED')
      return { identity: mintIdentity(filePath, afterIdentity, afterChain) }
    })
  }

  function verifyCapturedFile(identity) {
    return run(() => {
      const record = ownedRecord(identity)
      const batch = makeBatch([record.path])
      assertNoSidecars(record.path, batch)
      assertCurrent(identity, batch)
      return {}
    })
  }

  // Verify only within this synchronous observation; never retain the shared attributes.
  // A per-path query failure must not hide an independently valid rollback receipt.
  function verifyCapturedFiles(identitiesInput) {
    if (!Array.isArray(identitiesInput) || identitiesInput.length !== 2) {
      return { ok: false, code: 'INVALID_ARGUMENT' }
    }
    const results = new Array(2)
    const valid = []
    for (let index = 0; index < 2; index += 1) {
      try {
        const identity = identitiesInput[index]
        const record = ownedRecord(identity)
        const plan = collectBatchPaths([record.path])
        valid.push({ index, identity, record, plan })
      } catch (error) {
        results[index] = run(() => { throw error })
      }
    }
    if (valid.length < 2) {
      for (const item of valid) results[item.index] = verifyCapturedFile(item.identity)
      return { ok: true, results }
    }

    const paths = uniqueAttributePaths(valid.flatMap(item => [
      ...item.plan.directories.values(), ...item.plan.entries.values(),
    ]))
    if (paths.length > MAX_QUERY_PATHS || Buffer.byteLength(jsonAsAscii(paths), 'utf8') > MAX_QUERY_INPUT_BYTES) {
      for (const item of valid) results[item.index] = verifyCapturedFile(item.identity)
      return { ok: true, results }
    }

    let attributes
    try { attributes = queryAttributes(paths, true) } catch (error) {
      for (const item of valid) results[item.index] = run(() => { throw error })
      return { ok: true, results }
    }
    for (const item of valid) {
      results[item.index] = run(() => {
        const batch = makeBatch([item.record.path], attributes)
        assertNoSidecars(item.record.path, batch)
        assertCurrent(item.identity, batch)
        return {}
      })
    }
    return { ok: true, results }
  }

  function readSmallFile(identity) {
    return run(() => {
      const record = ownedRecord(identity)
      if (record.identity.size > BigInt(MAX_SMALL_FILE_BYTES)) reject('FILE_TOO_LARGE')

      const beforeBatch = makeBatch([record.path])
      assertNoSidecars(record.path, beforeBatch)
      const before = assertCurrent(identity, beforeBatch)
      const bytes = Buffer.alloc(Number(record.identity.size))

      let descriptor
      let operationError
      try {
        try { descriptor = fs.openSync(record.path, readFlags()) } catch (_) { reject('OPEN_FAILED') }
        const openedIdentity = descriptorIdentity(descriptor)
        if (!sameIdentity(openedIdentity, before.currentIdentity)) reject('FILE_CHANGED')

        let offset = 0
        while (offset < bytes.length) {
          let count
          try { count = fs.readSync(descriptor, bytes, offset, bytes.length - offset, offset) } catch (_) { reject('READ_FAILED') }
          if (!Number.isSafeInteger(count) || count <= 0 || count > bytes.length - offset) reject('READ_FAILED')
          offset += count
        }

        const afterReadIdentity = descriptorIdentity(descriptor)
        if (!sameIdentity(afterReadIdentity, record.identity)) reject('FILE_CHANGED')
      } catch (error) {
        operationError = error
      }

      if (closeDescriptors([descriptor])) operationError = Object.assign(new Error('CLOSE_FAILED'), { [ERROR]: 'CLOSE_FAILED' })
      if (operationError) throw operationError

      const afterBatch = makeBatch([record.path])
      assertNoSidecars(record.path, afterBatch)
      const after = assertCurrent(identity, afterBatch)
      if (!sameIdentity(before.currentIdentity, after.currentIdentity) ||
          !sameDirectoryChain(before.currentChain, after.currentChain)) reject('FILE_CHANGED')

      return { bytes }
    })
  }

  function digestCapturedFile(identity) {
    return run(() => {
      const record = ownedRecord(identity)
      const beforeBatch = makeBatch([record.path])
      assertNoSidecars(record.path, beforeBatch)
      const before = assertCurrent(identity, beforeBatch)

      let descriptor
      let operationError
      let sha256
      const hash = crypto.createHash('sha256')
      const buffer = Buffer.alloc(READ_CHUNK_BYTES)
      try {
        try { descriptor = fs.openSync(record.path, readFlags()) } catch (_) { reject('OPEN_FAILED') }
        const openedIdentity = descriptorIdentity(descriptor)
        if (!sameIdentity(openedIdentity, before.currentIdentity)) reject('FILE_CHANGED')

        let offset = 0
        const expectedSize = Number(record.identity.size)
        while (offset < expectedSize) {
          const requested = Math.min(buffer.length, expectedSize - offset)
          let count
          try { count = fs.readSync(descriptor, buffer, 0, requested, offset) } catch (_) { reject('READ_FAILED') }
          if (!Number.isSafeInteger(count) || count <= 0 || count > requested) reject('READ_FAILED')
          hash.update(buffer.subarray(0, count))
          offset += count
        }

        const afterReadIdentity = descriptorIdentity(descriptor)
        if (!sameIdentity(afterReadIdentity, record.identity)) reject('FILE_CHANGED')
      } catch (error) {
        operationError = error
      }

      if (closeDescriptors([descriptor])) operationError = Object.assign(new Error('CLOSE_FAILED'), { [ERROR]: 'CLOSE_FAILED' })
      if (operationError) throw operationError

      const afterBatch = makeBatch([record.path])
      assertNoSidecars(record.path, afterBatch)
      const after = assertCurrent(identity, afterBatch)
      if (!sameIdentity(before.currentIdentity, after.currentIdentity) ||
          !sameDirectoryChain(before.currentChain, after.currentChain)) reject('FILE_CHANGED')

      sha256 = hash.digest('hex')
      return { sha256 }
    })
  }

  function writeExclusiveFlushed(destinationInput, bytes) {
    return run(state => {
      if (!Buffer.isBuffer(bytes) || bytes.length < 1 || bytes.length > MAX_SMALL_FILE_BYTES) reject('BYTES_INVALID')

      const destinationPath = scopedPath(destinationInput)
      const initialBatch = makeBatch([destinationPath])
      assertNoSidecars(destinationPath, initialBatch)
      assertDestinationAbsent(destinationPath, initialBatch)
      const initialDestinationChain = chainFor(path.win32.dirname(destinationPath), initialBatch)

      const beforeCreateBatch = makeBatch([destinationPath])
      assertNoSidecars(destinationPath, beforeCreateBatch)
      assertDestinationAbsent(destinationPath, beforeCreateBatch)
      if (!sameDirectoryChain(initialDestinationChain, chainFor(path.win32.dirname(destinationPath), beforeCreateBatch))) {
        reject('DIRECTORY_CHANGED')
      }

      let output
      let destinationInitialIdentity
      let destinationFinalIdentity
      let operationError
      try {
        try {
          output = fs.openSync(destinationPath,
            fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_BINARY || 0),
            0o600)
        } catch (error) {
          if (error && error.code === 'EEXIST') reject('DESTINATION_EXISTS')
          reject('CREATE_FAILED')
        }
        state.destinationCreated = true

        destinationInitialIdentity = descriptorIdentity(output)
        if (destinationInitialIdentity.size !== 0n || destinationInitialIdentity.nlink !== 1n) reject('FILE_INVALID')

        writeAll(output, bytes)
        try { fs.fsyncSync(output) } catch (_) { reject('FLUSH_FAILED') }

        destinationFinalIdentity = descriptorIdentity(output)
        if (destinationFinalIdentity.dev !== destinationInitialIdentity.dev ||
            destinationFinalIdentity.ino !== destinationInitialIdentity.ino ||
            destinationFinalIdentity.size !== BigInt(bytes.length) || destinationFinalIdentity.nlink !== 1n) {
          reject('FILE_CHANGED')
        }
      } catch (error) {
        operationError = error
      }

      if (closeDescriptors([output])) operationError = Object.assign(new Error('CLOSE_FAILED'), { [ERROR]: 'CLOSE_FAILED' })
      if (operationError) throw operationError

      const finalBatch = makeBatch([destinationPath])
      assertNoSidecars(destinationPath, finalBatch)
      const finalDestinationIdentity = readCurrentFile(destinationPath, finalBatch)
      const finalDestinationChain = chainFor(path.win32.dirname(destinationPath), finalBatch)
      if (!sameIdentity(finalDestinationIdentity, destinationFinalIdentity) ||
          !sameDirectoryChain(initialDestinationChain, finalDestinationChain)) reject('FILE_CHANGED')

      return {
        identity: mintIdentity(destinationPath, finalDestinationIdentity, finalDestinationChain),
        fileFlushed: true,
      }
    })
  }

  function copyExclusiveFlushed(identity, destinationInput) {
    return run(state => {
      const sourceRecord = ownedRecord(identity)
      const destinationPath = scopedPath(destinationInput)
      const initialBatch = makeBatch([sourceRecord.path, destinationPath])
      const source = assertCurrent(identity, initialBatch)
      assertNoSidecars(sourceRecord.path, initialBatch)
      assertNoSidecars(destinationPath, initialBatch)
      assertDestinationAbsent(destinationPath, initialBatch)
      const initialDestinationChain = chainFor(path.win32.dirname(destinationPath), initialBatch)

      let input
      let output
      let sourceFdIdentity
      let destinationInitialIdentity
      let destinationFinalIdentity
      let copiedBytes = 0
      let operationError
      const buffer = Buffer.alloc(READ_CHUNK_BYTES)
      try {
        input = fs.openSync(sourceRecord.path, readFlags())
        sourceFdIdentity = descriptorIdentity(input)
        if (!sameIdentity(sourceFdIdentity, source.currentIdentity)) reject('FILE_CHANGED')

        const beforeCreateBatch = makeBatch([sourceRecord.path, destinationPath])
        const currentSource = assertCurrent(identity, beforeCreateBatch)
        assertNoSidecars(sourceRecord.path, beforeCreateBatch)
        assertNoSidecars(destinationPath, beforeCreateBatch)
        assertDestinationAbsent(destinationPath, beforeCreateBatch)
        if (!sameDirectoryChain(initialDestinationChain, chainFor(path.win32.dirname(destinationPath), beforeCreateBatch))) {
          reject('DIRECTORY_CHANGED')
        }
        if (!sameIdentity(sourceFdIdentity, currentSource.currentIdentity)) reject('FILE_CHANGED')

        try {
          output = fs.openSync(destinationPath,
            fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_BINARY || 0),
            0o600)
        } catch (error) {
          if (error && error.code === 'EEXIST') reject('DESTINATION_EXISTS')
          reject('CREATE_FAILED')
        }
        state.destinationCreated = true

        destinationInitialIdentity = descriptorIdentity(output)
        if (destinationInitialIdentity.size !== 0n || destinationInitialIdentity.nlink !== 1n) reject('FILE_INVALID')

        let offset = 0
        const sourceSize = Number(sourceRecord.identity.size)
        while (offset < sourceSize) {
          let count
          try { count = fs.readSync(input, buffer, 0, Math.min(buffer.length, sourceSize - offset), offset) } catch (_) { reject('READ_FAILED') }
          if (!Number.isSafeInteger(count) || count <= 0 || count > sourceSize - offset) reject('READ_FAILED')
          writeAll(output, buffer.subarray(0, count))
          offset += count
          copiedBytes += count
        }

        try { fs.fsyncSync(output) } catch (_) { reject('FLUSH_FAILED') }
        destinationFinalIdentity = descriptorIdentity(output)
        const sourceAfterRead = descriptorIdentity(input)
        if (!sameIdentity(sourceAfterRead, sourceRecord.identity) ||
            destinationFinalIdentity.dev !== destinationInitialIdentity.dev ||
            destinationFinalIdentity.ino !== destinationInitialIdentity.ino ||
            destinationFinalIdentity.size !== BigInt(copiedBytes) || copiedBytes !== sourceSize ||
            destinationFinalIdentity.nlink !== 1n) reject('FILE_CHANGED')
      } catch (error) {
        operationError = error
      }

      if (closeDescriptors([output, input])) operationError = Object.assign(new Error('CLOSE_FAILED'), { [ERROR]: 'CLOSE_FAILED' })
      if (operationError) throw operationError

      const finalBatch = makeBatch([sourceRecord.path, destinationPath])
      const finalSource = assertCurrent(identity, finalBatch)
      assertNoSidecars(sourceRecord.path, finalBatch)
      assertNoSidecars(destinationPath, finalBatch)
      const finalDestinationIdentity = readCurrentFile(destinationPath, finalBatch)
      if (!sameIdentity(finalDestinationIdentity, destinationFinalIdentity) ||
          !sameDirectoryChain(initialDestinationChain, chainFor(path.win32.dirname(destinationPath), finalBatch)) ||
          !sameDirectoryChain(source.currentChain, finalSource.currentChain)) reject('FILE_CHANGED')

      return {
        identity: mintIdentity(destinationPath, finalDestinationIdentity, chainFor(path.win32.dirname(destinationPath), finalBatch)),
        fileFlushed: true,
      }
    })
  }

  function movePreservingNoReplace(identity, destinationInput) {
    return run(state => {
      const sourceRecord = ownedRecord(identity)
      const destinationPath = scopedPath(destinationInput)
      const initialBatch = makeBatch([sourceRecord.path, destinationPath])
      const source = assertCurrent(identity, initialBatch)
      assertNoSidecars(sourceRecord.path, initialBatch)
      assertNoSidecars(destinationPath, initialBatch)
      assertDestinationAbsent(destinationPath, initialBatch)
      const destinationChain = chainFor(path.win32.dirname(destinationPath), initialBatch)

      try { fs.linkSync(sourceRecord.path, destinationPath) } catch (error) {
        if (error && error.code === 'EEXIST') reject('DESTINATION_EXISTS')
        reject('LINK_FAILED')
      }
      state.destinationCreated = true

      function verifyPair(batch) {
        assertNoSidecars(sourceRecord.path, batch)
        assertNoSidecars(destinationPath, batch)
        const left = readCurrentFile(sourceRecord.path, batch, 2n)
        const right = readCurrentFile(destinationPath, batch, 2n)
        if (!sameIdentity(left, right) || !sameObject(left, sourceRecord.identity)) reject('FILE_CHANGED')
        return left
      }

      let pairBatch = makeBatch([sourceRecord.path, destinationPath])
      let pairIdentity = verifyPair(pairBatch)
      if (!sameDirectoryChain(destinationChain, chainFor(path.win32.dirname(destinationPath), pairBatch))) reject('DIRECTORY_CHANGED')

      let descriptor
      let descriptorError
      try {
        descriptor = fs.openSync(sourceRecord.path, readFlags())
        const openedIdentity = descriptorIdentity(descriptor, 2n)
        if (!sameIdentity(openedIdentity, pairIdentity)) reject('FILE_CHANGED')
      } catch (error) {
        descriptorError = error
      }
      if (closeDescriptors([descriptor])) descriptorError = Object.assign(new Error('CLOSE_FAILED'), { [ERROR]: 'CLOSE_FAILED' })
      if (descriptorError) throw descriptorError

      pairBatch = makeBatch([sourceRecord.path, destinationPath])
      pairIdentity = verifyPair(pairBatch)
      if (!sameDirectoryChain(destinationChain, chainFor(path.win32.dirname(destinationPath), pairBatch))) reject('DIRECTORY_CHANGED')

      try {
        fs.unlinkSync(sourceRecord.path)
        state.sourceRemoved = true
        sourceRecord.moved = true
      } catch (_) {
        try {
          fs.lstatSync(sourceRecord.path, { bigint: true })
          state.sourceRemoved = false
        } catch (error) {
          if (error && error.code === 'ENOENT') {
            state.sourceRemoved = true
            sourceRecord.moved = true
          } else {
            state.sourceRemoved = null
          }
        }
        reject(state.sourceRemoved === null ? 'UNLINK_OUTCOME_UNKNOWN' : 'UNLINK_FAILED')
      }

      const finalBatch = makeBatch([sourceRecord.path, destinationPath])
      assertNoSidecars(sourceRecord.path, finalBatch)
      assertNoSidecars(destinationPath, finalBatch)
      if (requiredAttribute(finalBatch.attributes, sourceRecord.path).state !== 0) reject('SOURCE_REAPPEARED')
      const finalDestinationIdentity = readCurrentFile(destinationPath, finalBatch, 1n)
      if (!sameObject(finalDestinationIdentity, pairIdentity)) reject('FILE_CHANGED')
      if (!sameDirectoryChain(destinationChain, chainFor(path.win32.dirname(destinationPath), finalBatch))) reject('DIRECTORY_CHANGED')

      return {
        identity: mintIdentity(destinationPath, finalDestinationIdentity, chainFor(path.win32.dirname(destinationPath), finalBatch)),
      }
    })
  }

  function run(operation) {
    const state = { destinationCreated: false, sourceRemoved: false }
    try {
      return { ok: true, ...operation(state) }
    } catch (error) {
      return {
        ok: false,
        code: errorCode(error),
        destinationCreated: state.destinationCreated,
        sourceRemoved: state.sourceRemoved,
        recoveryRequired: state.destinationCreated || state.sourceRemoved === true || state.sourceRemoved === null,
      }
    }
  }

  return Object.freeze({
    captureRegularFile: captureRegularFile,
    verifyCapturedFile: verifyCapturedFile,
    verifyCapturedFiles: verifyCapturedFiles,
    readSmallFile: readSmallFile,
    digestCapturedFile: digestCapturedFile,
    writeExclusiveFlushed: writeExclusiveFlushed,
    copyExclusiveFlushed: copyExclusiveFlushed,
    movePreservingNoReplace: movePreservingNoReplace,
  })
}

/**
 * Read-only inspection for a single ordinary file on a local Windows volume.
 * Reuses the restore module's bounded attribute query and its existing path,
 * directory-chain, file-identity and reparse-point checks. This helper does
 * not create a restore owner and never opens or mutates the inspected file.
 *
 * @param {string} value
 * @returns {{ ok: true, path: string, size: number, identity: object } | { ok: false, code: string }}
 */
function inspectWindowsRegularFilePath(value) {
  if (process.platform !== 'win32') return { ok: false, code: 'UNSUPPORTED_PLATFORM' }

  try {
    const filePath = normalizeAbsoluteLocalPath(value)
    const parsed = path.win32.parse(filePath)
    if (filePath.length <= parsed.root.length) reject('VOLUME_ROOT')

    const directoryPaths = rootDirectoryPaths(path.win32.dirname(filePath))
    const attributes = queryAttributes([...directoryPaths, filePath])
    const directoryChain = directoryPaths.map(directoryPath =>
      observeDirectory(directoryPath, attributes, 'DIRECTORY_CHANGED'))
    const rootDevice = directoryChain[0].dev
    if (directoryChain.some(entry => entry.dev !== rootDevice)) reject('CROSS_DEVICE')

    const observed = requiredAttribute(attributes, filePath)
    if (observed.state === 0) reject('FILE_MISSING')
    if ((observed.attributes & FILE_ATTRIBUTE_REPARSE_POINT) !== 0) reject('REPARSE_POINT')

    let stat
    try { stat = fs.lstatSync(filePath, { bigint: true }) } catch (_) { reject('FILE_MISSING') }
    if (stat.isDirectory()) reject('DIRECTORY_TARGET')

    const identity = observeFile(filePath, attributes, rootDevice, 1n, 'FILE_MISSING')
    return { ok: true, path: filePath, size: Number(identity.size), identity }
  } catch (error) {
    return { ok: false, code: errorCode(error, 'FILE_INVALID') }
  }
}

module.exports = {
  createDatabaseRestoreWindowsFiles,
  inspectWindowsRegularFilePath,
  inspectWindowsDirectoryManifest,
}
