'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { createDatabaseSnapshotSourceFactory } = require('./database-snapshot-source')
const { inspectOpenDatabase } = require('./database-restore-semantic-inspection')
const ERROR = Symbol('restore-posix-error')
const CHUNK_BYTES = 64 * 1024
const MAX_METADATA_BYTES = 64 * 1024
const MAX_DATABASE_BYTES = 16 * 1024 * 1024 * 1024
const SIDECARS = ['-wal', '-shm', '-journal']

function reject(code) { const error = new Error(code); error[ERROR] = code; throw error }
function identity(stat) {
  return { dev: stat.dev, ino: stat.ino, size: stat.size, mtimeNs: stat.mtimeNs, ctimeNs: stat.ctimeNs, nlink: stat.nlink }
}
function same(left, right, fields = ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'nlink']) {
  return fields.every(field => left[field] === right[field])
}
function canonical(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.includes('\0') ||
      value.length > 4096 || value !== path.posix.normalize(value) ||
      (value.length > 1 && value.endsWith('/'))) reject('PATH_INVALID')
  return value
}
function regular(stat, links = 1n) {
  if (!stat.isFile() || stat.isSymbolicLink() || stat.dev === 0n || stat.ino === 0n ||
      stat.nlink !== links || stat.size < 0n || stat.size > BigInt(MAX_DATABASE_BYTES)) reject('FILE_INVALID')
}
function rootChain(directory) {
  const paths = ['/']
  let current = ''
  for (const part of directory.split('/').filter(Boolean)) { current += '/' + part; paths.push(current) }
  return paths.map(filePath => {
    const stat = fs.lstatSync(filePath, { bigint: true })
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.dev === 0n || stat.ino === 0n ||
        fs.realpathSync.native(filePath) !== filePath) reject('DIRECTORY_INVALID')
  return Object.freeze({ path: filePath, dev: stat.dev, ino: stat.ino })
  })
}
function chainCurrent(chain) {
  for (const expected of chain) {
    const stat = fs.lstatSync(expected.path, { bigint: true })
    if (!stat.isDirectory() || stat.isSymbolicLink() ||
        fs.realpathSync.native(expected.path) !== expected.path ||
        !same(stat, expected, ['dev', 'ino'])) reject('DIRECTORY_CHANGED')
  }
}

/**
 * Linux-only internal filesystem owner. No restore admission, process lock,
 * crash recovery, cleanup, UI or IPC. The caller must hold a verified offline
 * lease. Paths are confined to one existing trusted root; receipts are minted by
 * this instance and cannot be reconstructed from serialized/caller-supplied data.
 * Rechecks detect changes, but Node path syscalls do not provide a sandbox against
 * a hostile concurrent same-UID process. Never use this in a live library.
 */
function createDatabaseRestorePosixFiles({ Database, rootDirectory } = {}) {
  // Unsupported hosts reject before probing any user path or opening SQLite.
  if (process.platform !== 'linux') throw new Error('UNSUPPORTED_PLATFORM')
  if (typeof Database !== 'function') throw new TypeError('DATABASE_REQUIRED')
  canonical(rootDirectory)
  if (rootDirectory === '/') throw new Error('ROOT_INVALID')
  const initialRoot = rootChain(rootDirectory)
  const rootDevice = initialRoot[initialRoot.length - 1].dev
  const files = new WeakMap()
  const directories = new WeakMap()

  function scoped(filePath, allowRoot = false) {
    canonical(filePath)
    if ((!allowRoot || filePath !== rootDirectory) && !filePath.startsWith(rootDirectory + '/')) reject('PATH_OUTSIDE_ROOT')
    chainCurrent(initialRoot)
    return filePath
  }
  function directoryChain(directory) {
    scoped(directory, true)
    const chain = rootChain(directory)
    if (chain.some(entry => entry.path.startsWith(rootDirectory) && entry.dev !== rootDevice)) reject('CROSS_DEVICE')
    return chain
  }
  function noSidecars(filePath) {
    for (const suffix of SIDECARS) {
      try { fs.lstatSync(filePath + suffix); reject('SIDECARS_PRESENT') }
      catch (error) { if (!error || error.code !== 'ENOENT') throw error }
    }
  }
  function readIdentity(filePath, links = 1n) {
    scoped(filePath)
    const stat = fs.lstatSync(filePath, { bigint: true })
    regular(stat, links)
    if (stat.dev !== rootDevice) reject('CROSS_DEVICE')
    if (fs.realpathSync.native(filePath) !== filePath) reject('FILE_INVALID')
    return identity(stat)
  }
  function minted(filePath, expected, chain) {
    const receipt = Object.freeze({ path: filePath, ...expected })
    files.set(receipt, { path: filePath, identity: expected, chain })
    return receipt
  }
  function captureFile(filePath) {
    const chain = directoryChain(path.dirname(scoped(filePath)))
    const before = readIdentity(filePath)
    let descriptor
    try {
      descriptor = fs.openSync(filePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
      const opened = fs.fstatSync(descriptor, { bigint: true }); regular(opened)
      if (!same(opened, before)) reject('FILE_CHANGED')
    } finally { if (descriptor !== undefined) fs.closeSync(descriptor) }
    chainCurrent(chain)
    if (!same(readIdentity(filePath), before)) reject('FILE_CHANGED')
    return minted(filePath, before, chain)
  }
  function assertFile(receipt) {
    const owned = receipt && typeof receipt === 'object' ? files.get(receipt) : null
    if (!owned) reject('IDENTITY_INVALID')
    chainCurrent(owned.chain)
    if (!same(readIdentity(owned.path), owned.identity)) reject('FILE_CHANGED')
    return owned
  }
  function syncDirectory(directory, chain) {
    chainCurrent(chain)
    let descriptor
    try {
      descriptor = fs.openSync(directory, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW)
      const stat = fs.fstatSync(descriptor, { bigint: true })
      if (!stat.isDirectory() || !same(stat, chain[chain.length - 1], ['dev', 'ino'])) reject('DIRECTORY_CHANGED')
      fs.fsyncSync(descriptor)
    } finally { if (descriptor !== undefined) fs.closeSync(descriptor) }
    chainCurrent(chain)
  }
  function inspectHeader(receipt) {
    const owned = assertFile(receipt)
    if (owned.identity.size < 100n) reject('DATABASE_HEADER_INVALID')
    const header = Buffer.alloc(100)
    let descriptor
    try {
      descriptor = fs.openSync(owned.path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
      if (!same(fs.fstatSync(descriptor, { bigint: true }), owned.identity)) reject('FILE_CHANGED')
      let offset = 0
      while (offset < header.length) {
        const count = fs.readSync(descriptor, header, offset, header.length - offset, offset)
        if (count <= 0) reject('DATABASE_HEADER_INVALID')
        offset += count
      }
      if (!same(fs.fstatSync(descriptor, { bigint: true }), owned.identity)) reject('FILE_CHANGED')
    } finally { if (descriptor !== undefined) fs.closeSync(descriptor) }
    assertFile(receipt)
    if (!header.subarray(0, 16).equals(Buffer.from('SQLite format 3\0', 'ascii'))) reject('DATABASE_HEADER_INVALID')
    // Even readonly SQLite can create WAL/SHM files for a sidecar-free WAL DB.
    // Reject WAL/unknown read and write formats BEFORE opening a native handle.
    if (header[18] !== 1 || header[19] !== 1) reject('DATABASE_JOURNAL_MODE_UNSAFE')
  }
  function inspect(receipt) {
    const owned = assertFile(receipt)
    noSidecars(owned.path)
    inspectHeader(receipt)
    noSidecars(owned.path)
    const open = createDatabaseSnapshotSourceFactory({ Database, resolveDatabasePath: () => owned.path })
    const database = open()
    let result
    try { result = inspectOpenDatabase(database) }
    finally { database.close() }
    assertFile(receipt); noSidecars(owned.path)
    if (!result || result.ok !== true) reject('DATABASE_INVALID')
    return result
  }
  function destination(filePath) {
    scoped(filePath)
    const chain = directoryChain(path.dirname(filePath))
    try { fs.lstatSync(filePath); reject('DESTINATION_EXISTS') }
    catch (error) { if (!error || error.code !== 'ENOENT') throw error }
    noSidecars(filePath)
    return chain
  }
  function run(operation) {
    const state = { destinationCreated: false, sourceRemovalAttempted: false, sourceRemoved: false, mutationAttempted: false }
    try { return { ok: true, ...operation(state) } }
    catch (error) {
      return {
        ok: false, code: error && error[ERROR] || 'FILESYSTEM_OPERATION_FAILED',
        destinationCreated: state.destinationCreated, sourceRemovalAttempted: state.sourceRemovalAttempted,
        sourceRemoved: state.sourceRemoved, recoveryRequired: state.mutationAttempted,
      }
    }
  }
  function writeAll(descriptor, bytes) {
    let offset = 0
    while (offset < bytes.length) {
      const written = fs.writeSync(descriptor, bytes, offset, bytes.length - offset)
      if (!Number.isSafeInteger(written) || written <= 0 || written > bytes.length - offset) reject('WRITE_FAILED')
      offset += written
    }
  }
  function hashDescriptor(descriptor, size) {
    const hash = crypto.createHash('sha256')
    const buffer = Buffer.alloc(CHUNK_BYTES)
    let offset = 0
    while (offset < size) {
      const count = fs.readSync(descriptor, buffer, 0, Math.min(buffer.length, size - offset), offset)
      if (count <= 0) reject('READ_FAILED')
      hash.update(buffer.subarray(0, count)); offset += count
    }
    return hash.digest('hex')
  }
  function digest(receipt) {
    const owned = assertFile(receipt)
    let descriptor
    let hash
    try {
      descriptor = fs.openSync(owned.path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
      if (!same(fs.fstatSync(descriptor, { bigint: true }), owned.identity)) reject('FILE_CHANGED')
      hash = hashDescriptor(descriptor, Number(owned.identity.size))
      if (!same(fs.fstatSync(descriptor, { bigint: true }), owned.identity)) reject('FILE_CHANGED')
    } finally { if (descriptor !== undefined) fs.closeSync(descriptor) }
    assertFile(receipt)
    return hash
  }

    function move(sourceReceipt, destinationPath, requireDatabase) {
      return run(state => {
        const source = assertFile(sourceReceipt)
        if (requireDatabase) inspect(sourceReceipt)
        const chain = destination(destinationPath)
        const originalHash = digest(sourceReceipt)
        chainCurrent(chain); assertFile(sourceReceipt); noSidecars(source.path)
        state.mutationAttempted = true
        // link is exclusive: unlike rename it cannot replace an existing name.
        fs.linkSync(source.path, destinationPath)
        state.destinationCreated = true
        function verifyPair() {
          chainCurrent(source.chain); chainCurrent(chain)
          const left = readIdentity(source.path, 2n)
          const right = readIdentity(destinationPath, 2n)
          if (!same(left, right) || !same(left, source.identity, ['dev', 'ino', 'size', 'mtimeNs'])) reject('FILE_CHANGED')
          noSidecars(source.path); noSidecars(destinationPath)
        }
        verifyPair()
        let descriptor
        try {
          descriptor = fs.openSync(source.path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
          const linked = fs.fstatSync(descriptor, { bigint: true }); regular(linked, 2n)
          if (!same(linked, source.identity, ['dev', 'ino', 'size', 'mtimeNs']) ||
              hashDescriptor(descriptor, Number(linked.size)) !== originalHash) reject('CONTENT_CHANGED')
          fs.fsyncSync(descriptor)
          if (!same(fs.fstatSync(descriptor, { bigint: true }), linked)) reject('FILE_CHANGED')
        } finally { if (descriptor !== undefined) fs.closeSync(descriptor) }
        // The retained name is durable before the source name can be removed.
        syncDirectory(path.dirname(destinationPath), chain)
        verifyPair()
        state.sourceRemovalAttempted = true
        fs.unlinkSync(source.path)
        state.sourceRemoved = true
        syncDirectory(path.dirname(source.path), source.chain)
        syncDirectory(path.dirname(destinationPath), chain)
        try { fs.lstatSync(source.path); reject('SOURCE_REAPPEARED') }
        catch (error) { if (!error || error.code !== 'ENOENT') throw error }
        const receipt = captureFile(destinationPath)
        if (!same(receipt, source.identity, ['dev', 'ino', 'size', 'mtimeNs']) || digest(receipt) !== originalHash) reject('FILE_CHANGED')
        if (requireDatabase) inspect(receipt)
        noSidecars(source.path)
        return { identity: receipt, sha256: originalHash, sourceRemoved: true }
      })
    }

  return Object.freeze({
    captureDirectoryChain(directory) {
      return run(() => {
        const chain = directoryChain(directory)
        const receipt = Object.freeze({ path: directory })
        directories.set(receipt, chain)
        return { identity: receipt }
      })
    },
    assertDirectoryChain(receipt) {
      return run(() => {
        const chain = receipt && typeof receipt === 'object' ? directories.get(receipt) : null
        if (!chain) reject('IDENTITY_INVALID')
        chainCurrent(initialRoot); chainCurrent(chain)
        return { identity: receipt }
      })
    },
    captureRegularFile(filePath) { return run(() => ({ identity: captureFile(filePath) })) },
    assertRegularFile(receipt) { return run(() => { assertFile(receipt); return { identity: receipt } }) },
    inspectSidecars(receipt) { return run(() => { const owned = assertFile(receipt); noSidecars(owned.path); assertFile(receipt); return { sidecars: 'clear' } }) },
    inspectDatabase(receipt) { return run(() => ({ inspection: inspect(receipt), identity: receipt })) },
    writeExclusiveDurable(filePath, bytes) {
      return run(state => {
        if (!Buffer.isBuffer(bytes) || bytes.length < 1 || bytes.length > MAX_METADATA_BYTES) reject('METADATA_INVALID')
        const captured = Buffer.from(bytes)
        const chain = destination(filePath)
        let descriptor
        let writtenIdentity
        try {
          chainCurrent(chain)
          state.mutationAttempted = true
          descriptor = fs.openSync(filePath, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600)
          state.destinationCreated = true
          const initial = fs.fstatSync(descriptor, { bigint: true }); regular(initial)
          if (initial.size !== 0n || initial.dev !== rootDevice) reject('FILE_INVALID')
          writeAll(descriptor, captured)
          fs.fsyncSync(descriptor)
          const final = fs.fstatSync(descriptor, { bigint: true }); regular(final)
          if (!same(initial, final, ['dev', 'ino']) || final.size !== BigInt(captured.length)) reject('FILE_CHANGED')
          writtenIdentity = identity(final)
        } finally { if (descriptor !== undefined) fs.closeSync(descriptor) }
        chainCurrent(chain)
        if (!same(readIdentity(filePath), writtenIdentity)) reject('FILE_CHANGED')
        const receipt = captureFile(filePath)
        if (digest(receipt) !== crypto.createHash('sha256').update(captured).digest('hex')) reject('CONTENT_CHANGED')
        syncDirectory(path.dirname(filePath), chain)
        assertFile(receipt)
        return { identity: receipt }
      })
    },
    copyExclusiveDurable(sourceReceipt, destinationPath) {
      return run(state => {
        const source = assertFile(sourceReceipt)
        inspect(sourceReceipt)
        const chain = destination(destinationPath)
        let input
        let output
        let copiedIdentity
        const hash = crypto.createHash('sha256')
        try {
          input = fs.openSync(source.path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
          if (!same(fs.fstatSync(input, { bigint: true }), source.identity)) reject('FILE_CHANGED')
          chainCurrent(chain); assertFile(sourceReceipt); noSidecars(source.path)
          state.mutationAttempted = true
          output = fs.openSync(destinationPath, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600)
          state.destinationCreated = true
          const initial = fs.fstatSync(output, { bigint: true }); regular(initial)
          if (initial.dev !== rootDevice || initial.size !== 0n) reject('FILE_INVALID')
          const buffer = Buffer.alloc(CHUNK_BYTES)
          let offset = 0
          while (offset < Number(source.identity.size)) {
            const count = fs.readSync(input, buffer, 0, Math.min(buffer.length, Number(source.identity.size) - offset), offset)
            if (count <= 0) reject('READ_FAILED')
            const chunk = buffer.subarray(0, count)
            writeAll(output, chunk); hash.update(chunk); offset += count
          }
          fs.fsyncSync(output)
          const final = fs.fstatSync(output, { bigint: true }); regular(final)
          if (!same(initial, final, ['dev', 'ino']) || final.size !== source.identity.size ||
              !same(fs.fstatSync(input, { bigint: true }), source.identity)) reject('FILE_CHANGED')
          copiedIdentity = identity(final)
        } finally {
          // Attempt both closes even when the first close fails.
          try { if (output !== undefined) fs.closeSync(output) }
          finally { if (input !== undefined) fs.closeSync(input) }
        }
        assertFile(sourceReceipt); noSidecars(source.path); chainCurrent(chain)
        if (!same(readIdentity(destinationPath), copiedIdentity)) reject('FILE_CHANGED')
        const receipt = captureFile(destinationPath)
        const expectedHash = hash.digest('hex')
        if (digest(receipt) !== expectedHash || digest(sourceReceipt) !== expectedHash) reject('CONTENT_CHANGED')
        inspect(receipt)
        syncDirectory(path.dirname(destinationPath), chain)
        assertFile(sourceReceipt); assertFile(receipt); noSidecars(source.path); noSidecars(destinationPath)
        return { identity: receipt, sha256: expectedHash }
      })
    },
    movePreservingNoReplace(sourceReceipt, destinationPath) { return move(sourceReceipt, destinationPath, true) },
    retainIncompleteCandidate(sourceReceipt, destinationPath) { return move(sourceReceipt, destinationPath, false) },
    digest(receipt) { return run(() => ({ sha256: digest(receipt) })) },
    readSmallFile(receipt) {
      return run(() => {
        const owned = assertFile(receipt)
        if (owned.identity.size > BigInt(MAX_METADATA_BYTES)) reject('METADATA_INVALID')
        let descriptor
        let bytes
        try {
          descriptor = fs.openSync(owned.path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
          if (!same(fs.fstatSync(descriptor, { bigint: true }), owned.identity)) reject('FILE_CHANGED')
          bytes = fs.readFileSync(descriptor)
          if (bytes.length > MAX_METADATA_BYTES || !same(fs.fstatSync(descriptor, { bigint: true }), owned.identity)) reject('FILE_CHANGED')
        } finally { if (descriptor !== undefined) fs.closeSync(descriptor) }
        assertFile(receipt)
        return { bytes }
      })
    },
    finishRetainedPair(sourcePath, retainedPath, expectedHash, incompleteCandidate = false) {
      return run(state => {
        if (typeof expectedHash !== 'string' || !/^[a-f0-9]{64}$/.test(expectedHash) || sourcePath === retainedPath) reject('PAIR_INVALID')
        const sourceChain = directoryChain(path.dirname(scoped(sourcePath)))
        const retainedChain = directoryChain(path.dirname(scoped(retainedPath)))
        function verify() {
          chainCurrent(sourceChain); chainCurrent(retainedChain)
          const a = readIdentity(sourcePath, 2n); const b = readIdentity(retainedPath, 2n)
          if (!same(a, b)) reject('PAIR_INVALID')
          noSidecars(sourcePath); noSidecars(retainedPath)
          let fd
          try {
            fd = fs.openSync(sourcePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
            if (!same(fs.fstatSync(fd, { bigint: true }), a) || hashDescriptor(fd, Number(a.size)) !== expectedHash) reject('PAIR_INVALID')
            fs.fsyncSync(fd)
            if (!same(fs.fstatSync(fd, { bigint: true }), a)) reject('FILE_CHANGED')
          } finally { if (fd !== undefined) fs.closeSync(fd) }
          return a
        }
        const expected = verify()
        syncDirectory(path.dirname(retainedPath), retainedChain)
        verify()
        state.mutationAttempted = true; state.destinationCreated = true; state.sourceRemovalAttempted = true
        fs.unlinkSync(sourcePath); state.sourceRemoved = true
        syncDirectory(path.dirname(sourcePath), sourceChain)
        syncDirectory(path.dirname(retainedPath), retainedChain)
        const receipt = captureFile(retainedPath)
        if (!same(receipt, expected, ['dev','ino','size','mtimeNs']) || digest(receipt) !== expectedHash) reject('PAIR_INVALID')
        if (!incompleteCandidate) inspect(receipt)
        return { identity: receipt, sourceRemoved: true }
      })
    },
  })
}

module.exports = { createDatabaseRestorePosixFiles }
