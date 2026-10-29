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
const QUERY_TIMEOUT_MS = 5000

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

function queryAttributes(paths) {
  const unique = []
  const seen = new Set()
  for (const filePath of paths) {
    const key = pathKey(filePath)
    if (!seen.has(key)) { seen.add(key); unique.push(filePath) }
  }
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
    if (item.state === 2) reject('ATTRIBUTE_QUERY_FAILED')
    byPath.set(pathKey(unique[index]), { state: item.state, attributes: item.attributes })
  }
  return byPath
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

  function makeBatch(filePaths) {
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

    const attributes = queryAttributes([...directories.values(), ...entries.values()])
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
    readSmallFile: readSmallFile,
    digestCapturedFile: digestCapturedFile,
    writeExclusiveFlushed: writeExclusiveFlushed,
    copyExclusiveFlushed: copyExclusiveFlushed,
    movePreservingNoReplace: movePreservingNoReplace,
  })
}

module.exports = { createDatabaseRestoreWindowsFiles }
