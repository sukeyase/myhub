// @vitest-environment node
import { createHash, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const requireFromTest = createRequire(import.meta.url)
const fs = requireFromTest('node:fs') as any
const childProcess = requireFromTest('node:child_process') as any
const { createDatabaseRestoreWindowsFiles, inspectWindowsDirectoryManifest } = requireFromTest(
  '../../../electron/services/database-restore-windows-files',
) as {
  createDatabaseRestoreWindowsFiles: (options: unknown) => any
  inspectWindowsDirectoryManifest: (value: string, options?: Record<string, unknown>) => Promise<any>
}
const { createResourceTrashService } = requireFromTest('../../../electron/ipc/resource-trash-handlers') as {
  createResourceTrashService: (options: Record<string, unknown>) => any
}

const fixturePrefix = 'grm-database-restore-windows-files-20261024-'
const markerName = '.grm-owned-fixture'
const syntheticBytes = Buffer.from('synthetic restore fixture bytes\n')
const reparsePoint = 0x400
const diagnosticEnabled = process.env.GRM_WINDOWS_RESTORE_FILES_DIAGNOSTIC === '1'
const diagnosticPrefix = 'GRM_WINDOWS_RESTORE_FILES_DIAGNOSTIC '

describe.runIf(process.platform === 'win32')('Windows restore file owner (unwired)', () => {
  let root = ''
  let marker = ''
  let markerValue = ''
  let source = ''
  let destination = ''
  let owner: any
  let attributeOverrides: Map<string, number>
  let attributeSpy: any
  let systemSpawnCalls: any[]
  let activeDiagnostic: {
    case: string
    publicCode: string | null
    spawns: Array<{
      status: number | null
      signal: string | null
      errorCode: string | null
      stderr: string
      stdoutSummary: {
        validJson: boolean
        version: number | null
        itemsCount: number | null
        state0: number
        state1: number
        state2: number
        hasBOM: boolean
        hasNonAscii: boolean
        hasLeadingJunk: boolean
        hasTrailingJunk: boolean
      }
    }>
  } | null = null

  function samePath(left: string, right: string): boolean {
    return path.win32.normalize(left).toLowerCase() === path.win32.normalize(right).toLowerCase()
  }

  function pathKey(value: string): string {
    return path.win32.normalize(value).toLowerCase()
  }

  function jsonAsAscii(value: unknown): string {
    return JSON.stringify(value).replace(/[\u007f-\uffff]/g, character => {
      return '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0')
    })
  }

  function createOwnedRoot(): string {
    const created = fs.mkdtempSync(path.join(tmpdir(), fixturePrefix))
    const absolute = path.resolve(created)
    if (!path.basename(absolute).startsWith(fixturePrefix)) throw new Error('Unexpected fixture directory name.')
    marker = path.join(absolute, markerName)
    markerValue = randomUUID()
    fs.writeFileSync(marker, markerValue, { flag: 'wx' })
    return absolute
  }

  function assertOwnedRoot(directory: string): void {
    const absolute = path.resolve(directory)
    if (!path.basename(absolute).startsWith(fixturePrefix) ||
        !samePath(path.dirname(absolute), path.resolve(tmpdir()))) {
      throw new Error('Refusing cleanup outside the owned Windows fixture root.')
    }
    const rootStat = fs.lstatSync(absolute)
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || !samePath(fs.realpathSync.native(absolute), absolute)) {
      throw new Error('The owned Windows fixture root is no longer an ordinary directory.')
    }
    const markerStat = fs.lstatSync(marker)
    if (!markerStat.isFile() || markerStat.isSymbolicLink() || fs.readFileSync(marker, 'utf8') !== markerValue) {
      throw new Error('The owned Windows fixture marker does not match.')
    }
  }

  function mockedAttributeRows(input: string): string {
    const requested = JSON.parse(input) as string[]
    const items = requested.map(filePath => {
      const override = attributeOverrides.get(pathKey(filePath))
      if (override !== undefined) return { state: 1, attributes: override }
      try {
        const stat = fs.lstatSync(filePath, { bigint: true })
        return { state: 1, attributes: stat.isDirectory() ? 0x10 : 0x20 }
      } catch (error: any) {
        if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return { state: 0, attributes: null }
        return { state: 2, attributes: null }
      }
    })
    return JSON.stringify({ version: 1, items })
  }

  function mockedAttributeMap(paths: string[]): Map<string, { state: number; attributes: number | null }> {
    const rows = JSON.parse(mockedAttributeRows(JSON.stringify(paths))) as {
      items: Array<{ state: number; attributes: number | null }>
    }
    return new Map(paths.map((filePath, index) => [pathKey(filePath), rows.items[index]]))
  }

  function installMockAttributeBridge(): void {
    attributeSpy = vi.spyOn(childProcess, 'spawnSync')
    attributeSpy.mockImplementation((_command: string, _args: string[], options: any) => {
      return {
        pid: 1234,
        output: [],
        stdout: mockedAttributeRows(String(options.input)),
        stderr: '',
        status: 0,
        signal: null,
        error: undefined,
      }
    })
  }

  function useSystemPowerShell(): void {
    if (attributeSpy) {
      attributeSpy.mockRestore()
      attributeSpy = null
    }
    const realSpawnSync = childProcess.spawnSync.bind(childProcess)
    attributeSpy = vi.spyOn(childProcess, 'spawnSync')
    attributeSpy.mockImplementation((...args: any[]) => {
      const call = { command: args[0], args: args[1], options: args[2], result: null as any }
      systemSpawnCalls.push(call)
      try {
        const result = realSpawnSync(...args)
        call.result = result
        recordSpawnDiagnostic(result)
        return result
      } catch (error: any) {
        call.result = { error }
        recordSpawnDiagnostic({ status: null, signal: null, error, stderr: '' })
        throw error
      }
    })
  }

  function token(filePath = source): object {
    const result = owner.captureRegularFile(filePath)
    expect(result).toMatchObject({ ok: true })
    return result.identity
  }

  function injected(): Error {
    return Object.assign(new Error('injected filesystem failure'), { code: 'EIO' })
  }

  function boundedPathFreeStderr(value: unknown): string {
    let text = typeof value === 'string' ? value : ''
    const knownValues = [
      root,
      source,
      destination,
      marker,
      path.basename(source),
      path.basename(destination),
      "资料 folder $(throw 'must-remain-data').db",
      'protocol-single-not-created.db',
      'protocol-many-a-not-created.db',
      'protocol-many-b-not-created.db',
      'protocol-nested-not-created.db',
      syntheticBytes.toString('utf8'),
      markerValue,
    ].filter(Boolean).sort((left, right) => right.length - left.length)
    for (const knownValue of knownValues) text = text.split(knownValue).join('<redacted>')
    text = text
      .replace(/\b(?:systemroot|path|temp|tmp|userprofile)\s*=[^\r\n]*/gi, '<environment redacted>')
      .replace(/[a-z]:[\\/][^\r\n"'<>]*/gi, '<path>')
      .replace(/\\\\[^\r\n"'<>]*/g, '<path>')
      .replace(/[\r\n\t]+/g, ' ')
    return text.slice(0, 240)
  }

  function summarizeDiagnosticStdout(value: unknown) {
    const raw = typeof value === 'string' ? value : ''
    let parsed: any = null
    let validJson = false
    try {
      parsed = JSON.parse(raw)
      validJson = true
    } catch (_) {}
    const rows = parsed && Array.isArray(parsed.items) ? parsed.items : []
    const visible = raw.replace(/^\uFEFF/, '').trim()
    return {
      validJson,
      version: parsed && Number.isInteger(parsed.version) ? parsed.version : null,
      itemsCount: Array.isArray(parsed?.items) ? parsed.items.length : null,
      state0: rows.filter((item: any) => item && item.state === 0).length,
      state1: rows.filter((item: any) => item && item.state === 1).length,
      state2: rows.filter((item: any) => item && item.state === 2).length,
      hasBOM: raw.charCodeAt(0) === 0xfeff,
      hasNonAscii: /[^\x00-\x7f]/.test(raw),
      hasLeadingJunk: visible.length > 0 && visible[0] !== '{',
      hasTrailingJunk: visible.length > 0 && visible[visible.length - 1] !== '}',
    }
  }

  function recordSpawnDiagnostic(result: any): void {
    if (!diagnosticEnabled || !activeDiagnostic) return
    activeDiagnostic.spawns.push({
      status: typeof result?.status === 'number' ? result.status : null,
      signal: typeof result?.signal === 'string' ? result.signal : null,
      errorCode: typeof result?.error?.code === 'string' ? result.error.code : null,
      stderr: boundedPathFreeStderr(result?.stderr),
      stdoutSummary: summarizeDiagnosticStdout(result?.stdout),
    })
  }

  function withDiagnosticCase<T>(caseName: string, operation: () => T): T {
    if (!diagnosticEnabled) return operation()
    const record: NonNullable<typeof activeDiagnostic> = { case: caseName, publicCode: null, spawns: [] }
    activeDiagnostic = record
    try {
      const result: any = operation()
      record.publicCode = typeof result?.code === 'string' ? result.code : null
      return result
    } finally {
      activeDiagnostic = null
      process.stderr.write(diagnosticPrefix + JSON.stringify(record) + '\n')
    }
  }

  beforeEach(() => {
    root = createOwnedRoot()
    source = path.join(root, 'source.db')
    destination = path.join(root, 'destination.db')
    fs.writeFileSync(source, syntheticBytes, { flag: 'wx' })
    attributeOverrides = new Map()
    systemSpawnCalls = []
    installMockAttributeBridge()
    owner = createDatabaseRestoreWindowsFiles({ rootDirectory: root })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (root) {
      assertOwnedRoot(root)
      fs.rmSync(root, { recursive: true, force: false })
    }
  })

  it('reads ordinary owned fixture attributes through one fixed hidden PowerShell command', () => {
    useSystemPowerShell()
    const capture = withDiagnosticCase('ordinary-attribute-capture', () => owner.captureRegularFile(source))
    expect(capture.ok).toBe(true)
    expect(systemSpawnCalls.length).toBeGreaterThan(0)
    const powerShellPath = path.win32.join(
      process.env.SystemRoot as string,
      'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe',
    )
    for (const call of systemSpawnCalls) {
      expect(call.command).toBe(powerShellPath)
      expect(call.args.slice(0, 4)).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-Command'])
      expect(call.args[4]).not.toContain(root)
      expect(call.options).toMatchObject({
        encoding: 'utf8',
        windowsHide: true,
        shell: false,
        timeout: 5000,
        maxBuffer: 32 * 1024,
      })
      expect(typeof call.options.input).toBe('string')
      expect(call.options.input).toMatch(/^[\x00-\x7f]*$/)
    }
    const requested = systemSpawnCalls.map(call => JSON.parse(call.options.input) as string[])
    expect(requested.flat().some(filePath => samePath(filePath, source))).toBe(true)
  })

  it('verifies only its current opaque receipt and rejects replaced or foreign receipts', () => {
    const captured = owner.captureRegularFile(source)
    expect(captured).toMatchObject({ ok: true })
    expect(owner.verifyCapturedFile(captured.identity)).toEqual({ ok: true })

    const otherOwner = createDatabaseRestoreWindowsFiles({ rootDirectory: root })
    const foreign = otherOwner.captureRegularFile(source)
    expect(foreign).toMatchObject({ ok: true })
    expect(owner.verifyCapturedFile(foreign.identity)).toMatchObject({
      ok: false,
      code: 'IDENTITY_INVALID',
      recoveryRequired: false,
    })

    const replacement = Buffer.from('replacement synthetic restore fixture bytes\n')
    fs.writeFileSync(source, replacement)
    expect(owner.verifyCapturedFile(captured.identity)).toMatchObject({
      ok: false,
      code: 'FILE_CHANGED',
      recoveryRequired: false,
    })
    expect(fs.readFileSync(source)).toEqual(replacement)
  })

  it('checks two current receipts in one query and observes later changes afresh', () => {
    fs.writeFileSync(destination, syntheticBytes, { flag: 'wx' })
    const first = token(source)
    const second = token(destination)
    const callsBefore = attributeSpy.mock.calls.length

    expect(owner.verifyCapturedFiles([first, second])).toEqual({
      ok: true, results: [{ ok: true }, { ok: true }],
    })
    expect(attributeSpy.mock.calls.length - callsBefore).toBe(1)
    expect(fs.readFileSync(source)).toEqual(syntheticBytes)
    expect(fs.readFileSync(destination)).toEqual(syntheticBytes)

    fs.writeFileSync(source, Buffer.from('changed owned synthetic bytes'))
    const next = owner.verifyCapturedFiles([first, second])
    expect(attributeSpy.mock.calls.length - callsBefore).toBe(2)
    expect(next.results[0]).toMatchObject({ ok: false, code: 'FILE_CHANGED', recoveryRequired: false })
    expect(next.results[1]).toEqual({ ok: true })
  })

  it('keeps another receipt usable when one identity, sidecar, or reparse point fails', () => {
    fs.writeFileSync(destination, syntheticBytes, { flag: 'wx' })
    const first = token(source)
    const second = token(destination)
    const foreignOwner = createDatabaseRestoreWindowsFiles({ rootDirectory: root })
    const foreign = foreignOwner.captureRegularFile(source).identity

    let result = owner.verifyCapturedFiles([foreign, second])
    expect(result.results[0]).toMatchObject({ ok: false, code: 'IDENTITY_INVALID' })
    expect(result.results[1]).toEqual({ ok: true })

    attributeOverrides.set(pathKey(source), 0x20 | reparsePoint)
    result = owner.verifyCapturedFiles([first, second])
    expect(result.results[0]).toMatchObject({ ok: false, code: 'REPARSE_POINT' })
    expect(result.results[1]).toEqual({ ok: true })
    attributeOverrides.delete(pathKey(source))

    fs.writeFileSync(source + '-wal', Buffer.from('synthetic sidecar'), { flag: 'wx' })
    result = owner.verifyCapturedFiles([first, second])
    expect(result.results[0]).toMatchObject({ ok: false, code: 'SIDECARS_PRESENT' })
    expect(result.results[1]).toEqual({ ok: true })
  })

  it('isolates an unavailable attribute row while failing both receipts for a shared ancestor', () => {
    fs.writeFileSync(destination, syntheticBytes, { flag: 'wx' })
    const first = token(source)
    const second = token(destination)
    let unavailable = source
    attributeSpy.mockImplementation((_command: string, _args: string[], options: any) => {
      const input = String(options.input)
      const paths = JSON.parse(input) as string[]
      const response = JSON.parse(mockedAttributeRows(input))
      const index = paths.findIndex(filePath => samePath(filePath, unavailable))
      if (index < 0) throw new Error('Expected queried path was absent')
      response.items[index] = { state: 2, attributes: null }
      return { pid: 1234, output: [], stdout: JSON.stringify(response), stderr: '', status: 0, signal: null }
    })

    let result = owner.verifyCapturedFiles([first, second])
    expect(result.results[0]).toMatchObject({ ok: false, code: 'ATTRIBUTE_QUERY_FAILED' })
    expect(result.results[1]).toEqual({ ok: true })
    unavailable = root
    result = owner.verifyCapturedFiles([first, second])
    expect(result.results[0]).toMatchObject({ ok: false, code: 'ATTRIBUTE_QUERY_FAILED' })
    expect(result.results[1]).toMatchObject({ ok: false, code: 'ATTRIBUTE_QUERY_FAILED' })
  })

  it('fails both receipts closed when their shared attribute response is invalid', () => {
    fs.writeFileSync(destination, syntheticBytes, { flag: 'wx' })
    const first = token(source)
    const second = token(destination)
    attributeSpy.mockImplementation(() => ({ pid: 1234, output: [], stdout: '{}', stderr: '', status: 0, signal: null }))

    const result = owner.verifyCapturedFiles([first, second])
    expect(result.results[0]).toMatchObject({ ok: false, code: 'ATTRIBUTE_QUERY_OUTPUT_INVALID' })
    expect(result.results[1]).toMatchObject({ ok: false, code: 'ATTRIBUTE_QUERY_OUTPUT_INVALID' })
    expect(owner.verifyCapturedFiles([first])).toEqual({ ok: false, code: 'INVALID_ARGUMENT' })
  })

  it('reads bytes only from a current identity minted by this owner', () => {
    const captured = owner.captureRegularFile(source)
    expect(captured).toMatchObject({ ok: true })

    const result = owner.readSmallFile(captured.identity)

    expect(result.ok).toBe(true)
    expect(Buffer.isBuffer(result.bytes)).toBe(true)
    expect(result.bytes).toEqual(syntheticBytes)

    const otherOwner = createDatabaseRestoreWindowsFiles({ rootDirectory: root })
    const foreign = otherOwner.captureRegularFile(source)
    expect(foreign).toMatchObject({ ok: true })
    const callsBeforeInvalidIdentity = attributeSpy.mock.calls.length
    expect(owner.readSmallFile(foreign.identity)).toMatchObject({
      ok: false,
      code: 'IDENTITY_INVALID',
      recoveryRequired: false,
    })
    expect(owner.readSmallFile(Object.freeze({}))).toMatchObject({
      ok: false,
      code: 'IDENTITY_INVALID',
      recoveryRequired: false,
    })
    expect(owner.digestCapturedFile(foreign.identity)).toMatchObject({
      ok: false,
      code: 'IDENTITY_INVALID',
      recoveryRequired: false,
    })
    expect(owner.digestCapturedFile(Object.freeze({}))).toMatchObject({
      ok: false,
      code: 'IDENTITY_INVALID',
      recoveryRequired: false,
    })
    expect(owner.readSmallFile(foreign.identity)).not.toHaveProperty('bytes')
    expect(owner.digestCapturedFile(foreign.identity)).not.toHaveProperty('sha256')
    expect(attributeSpy.mock.calls.length).toBe(callsBeforeInvalidIdentity)
  })

  it('rejects an oversized captured file before querying its path', () => {
    const oversized = path.join(root, 'oversized-small-file.bin')
    fs.writeFileSync(oversized, Buffer.alloc(64 * 1024 + 1, 0x61), { flag: 'wx' })
    const captured = owner.captureRegularFile(oversized)
    expect(captured).toMatchObject({ ok: true })
    const callsBeforeRead = attributeSpy.mock.calls.length

    const result = owner.readSmallFile(captured.identity)

    expect(result).toMatchObject({
      ok: false,
      code: 'FILE_TOO_LARGE',
      destinationCreated: false,
      sourceRemoved: false,
      recoveryRequired: false,
    })
    expect(result).not.toHaveProperty('bytes')
    expect(attributeSpy.mock.calls.length).toBe(callsBeforeRead)
  })

  it('rejects a small-file read when the captured source has changed', () => {
    const captured = token()
    fs.writeFileSync(source, 'replacement bytes', { flag: 'w' })
    const openSpy = vi.spyOn(fs, 'openSync')

    const result = owner.readSmallFile(captured)

    expect(result).toMatchObject({ ok: false, code: 'FILE_CHANGED', recoveryRequired: false })
    expect(result).not.toHaveProperty('bytes')
    expect(openSpy).not.toHaveBeenCalled()
    expect(fs.readFileSync(source, 'utf8')).toBe('replacement bytes')
  })

  it('streams a large captured file in bounded chunks to produce its SHA-256 digest', () => {
    const contents = Buffer.alloc(64 * 1024 * 3 + 17, 0x61)
    fs.writeFileSync(source, contents, { flag: 'w' })
    const captured = token()
    const requestedLengths: number[] = []
    const originalRead = fs.readSync.bind(fs)
    const readSpy = vi.spyOn(fs, 'readSync').mockImplementation((
      descriptor: number,
      buffer: Buffer,
      offset: number,
      length: number,
      position: number,
    ) => {
      requestedLengths.push(length)
      return originalRead(descriptor, buffer, offset, length, position)
    })

    const result = owner.digestCapturedFile(captured)
    readSpy.mockRestore()

    expect(result).toEqual({ ok: true, sha256: createHash('sha256').update(contents).digest('hex') })
    expect(requestedLengths.length).toBeGreaterThan(1)
    expect(Math.max(...requestedLengths)).toBeLessThanOrEqual(64 * 1024)
  })

  it('does not return a digest after the captured source changes', () => {
    const captured = token()
    fs.writeFileSync(source, 'changed bytes', { flag: 'w' })

    const result = owner.digestCapturedFile(captured)

    expect(result).toMatchObject({ ok: false, code: 'FILE_CHANGED', recoveryRequired: false })
    expect(result).not.toHaveProperty('sha256')
  })

  it('returns no read bytes or digest when descriptor reads fail', () => {
    const captured = token()
    const readSmallSpy = vi.spyOn(fs, 'readSync').mockImplementation(() => { throw injected() })

    const smallResult = owner.readSmallFile(captured)
    readSmallSpy.mockRestore()

    expect(smallResult).toMatchObject({ ok: false, code: 'READ_FAILED', recoveryRequired: false })
    expect(smallResult).not.toHaveProperty('bytes')

    const digestSpy = vi.spyOn(fs, 'readSync').mockImplementation(() => { throw injected() })
    const digestResult = owner.digestCapturedFile(captured)
    digestSpy.mockRestore()

    expect(digestResult).toMatchObject({ ok: false, code: 'READ_FAILED', recoveryRequired: false })
    expect(digestResult).not.toHaveProperty('sha256')
  })

  it('does not return small-file bytes when closing its descriptor fails', () => {
    const captured = token()
    const originalClose = fs.closeSync
    const closeSpy = vi.spyOn(fs, 'closeSync').mockImplementation((descriptor: number) => {
      originalClose(descriptor)
      throw injected()
    })

    const result = owner.readSmallFile(captured)
    closeSpy.mockRestore()

    expect(result).toMatchObject({ ok: false, code: 'CLOSE_FAILED', recoveryRequired: false })
    expect(result).not.toHaveProperty('bytes')
  })

  it('writes a small file exclusively, flushes it, and returns its captured identity', () => {
    const metadata = Buffer.from('{"requestId":"synthetic-owned-request"}')

    const result = owner.writeExclusiveFlushed(destination, metadata)

    expect(result).toMatchObject({ ok: true, fileFlushed: true })
    expect(result.identity).toBeDefined()
    expect(fs.readFileSync(destination)).toEqual(metadata)
    expect(owner.verifyCapturedFile(result.identity)).toEqual({ ok: true })
  })

  it('rejects invalid write buffers and preserves an existing destination', () => {
    const openSpy = vi.spyOn(fs, 'openSync')
    const callsBeforeInvalidBytes = attributeSpy.mock.calls.length

    for (const invalidBytes of [new Uint8Array([1]), Buffer.alloc(0), Buffer.alloc(64 * 1024 + 1)]) {
      expect(owner.writeExclusiveFlushed(destination, invalidBytes)).toMatchObject({
        ok: false,
        code: 'BYTES_INVALID',
        destinationCreated: false,
        recoveryRequired: false,
      })
    }
    expect(openSpy).not.toHaveBeenCalled()
    expect(attributeSpy.mock.calls.length).toBe(callsBeforeInvalidBytes)
    expect(fs.existsSync(destination)).toBe(false)

    const existingBytes = Buffer.from('keep existing synthetic file')
    fs.writeFileSync(destination, existingBytes, { flag: 'wx' })
    const noReplace = owner.writeExclusiveFlushed(destination, Buffer.from('replacement'))

    expect(noReplace).toMatchObject({
      ok: false,
      code: 'DESTINATION_EXISTS',
      destinationCreated: false,
      sourceRemoved: false,
      recoveryRequired: false,
    })
    expect(fs.readFileSync(destination)).toEqual(existingBytes)
  })

  it('does not create a missing parent directory for a write', () => {
    const missingParent = path.join(root, 'missing-parent')
    const nestedDestination = path.join(missingParent, 'record.json')

    const result = owner.writeExclusiveFlushed(nestedDestination, Buffer.from('synthetic metadata'))

    expect(result).toMatchObject({ ok: false, code: 'DIRECTORY_CHANGED', recoveryRequired: false })
    expect(fs.existsSync(missingParent)).toBe(false)
    expect(fs.existsSync(nestedDestination)).toBe(false)
  })

  it('does not replace a destination that appears after preflight', () => {
    const existingBytes = Buffer.from('arrived during synthetic create')
    const originalOpen = fs.openSync
    let inserted = false
    const openSpy = vi.spyOn(fs, 'openSync').mockImplementation((filePath: string, flags: number, ...args: any[]) => {
      if (!inserted && samePath(filePath, destination)) {
        inserted = true
        fs.writeFileSync(destination, existingBytes, { flag: 'wx' })
      }
      return originalOpen(filePath, flags, ...args)
    })

    const result = owner.writeExclusiveFlushed(destination, Buffer.from('replacement'))
    openSpy.mockRestore()

    expect(inserted).toBe(true)
    expect(result).toMatchObject({
      ok: false,
      code: 'DESTINATION_EXISTS',
      destinationCreated: false,
      sourceRemoved: false,
      recoveryRequired: false,
    })
    expect(fs.readFileSync(destination)).toEqual(existingBytes)
  })

  it('retains a partially created destination when a write fails', () => {
    const writeSpy = vi.spyOn(fs, 'writeSync').mockImplementation(() => { throw injected() })

    const result = owner.writeExclusiveFlushed(destination, Buffer.from('synthetic metadata'))
    writeSpy.mockRestore()

    expect(result).toMatchObject({
      ok: false,
      code: 'WRITE_FAILED',
      destinationCreated: true,
      sourceRemoved: false,
      recoveryRequired: true,
    })
    expect(fs.existsSync(destination)).toBe(true)
    expect(fs.readFileSync(destination)).toEqual(Buffer.alloc(0))
  })

  it('retains the created destination when its file fsync fails', () => {
    const flushSpy = vi.spyOn(fs, 'fsyncSync').mockImplementation(() => { throw injected() })
    const metadata = Buffer.from('synthetic metadata')

    const result = owner.writeExclusiveFlushed(destination, metadata)
    flushSpy.mockRestore()

    expect(result).toMatchObject({
      ok: false,
      code: 'FLUSH_FAILED',
      destinationCreated: true,
      sourceRemoved: false,
      recoveryRequired: true,
    })
    expect(fs.readFileSync(destination)).toEqual(metadata)
  })

  it('reports write close failure and leaves the created destination intact', () => {
    const originalClose = fs.closeSync
    const closeSpy = vi.spyOn(fs, 'closeSync').mockImplementation((descriptor: number) => {
      originalClose(descriptor)
      throw injected()
    })
    const metadata = Buffer.from('synthetic metadata')

    const result = owner.writeExclusiveFlushed(destination, metadata)
    closeSpy.mockRestore()

    expect(result).toMatchObject({
      ok: false,
      code: 'CLOSE_FAILED',
      destinationCreated: true,
      sourceRemoved: false,
      recoveryRequired: true,
    })
    expect(fs.readFileSync(destination)).toEqual(metadata)
  })

  it('transports Unicode and PowerShell metacharacters as UTF-8 JSON path data', () => {
    const specialPath = path.join(root, "资料 folder $(throw 'must-remain-data').db")
    fs.writeFileSync(specialPath, syntheticBytes, { flag: 'wx' })
    useSystemPowerShell()
    const result = withDiagnosticCase('unicode-metacharacter-capture', () => owner.captureRegularFile(specialPath))

    expect(result.ok).toBe(true)
    expect(fs.readFileSync(specialPath).equals(syntheticBytes)).toBe(true)
    expect(systemSpawnCalls.length).toBeGreaterThan(0)
    for (const call of systemSpawnCalls) {
      expect(call.options).toMatchObject({ encoding: 'utf8', windowsHide: true, shell: false })
      expect(call.options.input).toMatch(/^[\x00-\x7f]*$/)
      expect(call.options.input).toContain("$(throw 'must-remain-data')")
      expect(call.args[4]).not.toContain('must-remain-data')
    }
    const requested = systemSpawnCalls.map(call => JSON.parse(call.options.input) as string[])
    expect(requested.flat().some(filePath => samePath(filePath, specialPath))).toBe(true)
  })

  it('preserves PowerShell 5.1 single and multiple result arrays and rejects empty, non-string, and nested input', () => {
    useSystemPowerShell()

    const captured = withDiagnosticCase('powershell51-array-protocol', () => {
      const receipt = owner.captureRegularFile(source)
      expect(receipt.ok).toBe(true)
      expect(systemSpawnCalls.length).toBeGreaterThan(0)
      const template = systemSpawnCalls[0]
      const runInput = (input: unknown) => childProcess.spawnSync(template.command, template.args, {
        ...template.options,
        input: jsonAsAscii(input),
      })
      const missingOne = path.join(root, 'protocol-single-not-created.db')
      const missingA = path.join(root, 'protocol-many-a-not-created.db')
      const missingB = path.join(root, 'protocol-many-b-not-created.db')

      const one = runInput([missingOne])
      expect(one.error).toBeUndefined()
      expect(one.status).toBe(0)
      expect(one.signal).toBeNull()
      expect(one.stderr).toBe('')
      const onePayload = JSON.parse(one.stdout)
      expect(onePayload.version).toBe(1)
      expect(Array.isArray(onePayload.items)).toBe(true)
      expect(onePayload.items).toHaveLength(1)
      expect(onePayload.items[0]).toMatchObject({ state: 0, attributes: null })

      const many = runInput([missingA, missingB])
      expect(many.error).toBeUndefined()
      expect(many.status).toBe(0)
      expect(many.signal).toBeNull()
      expect(many.stderr).toBe('')
      const manyPayload = JSON.parse(many.stdout)
      expect(manyPayload.version).toBe(1)
      expect(Array.isArray(manyPayload.items)).toBe(true)
      expect(manyPayload.items).toHaveLength(2)
      expect(manyPayload.items).toEqual([
        { state: 0, attributes: null },
        { state: 0, attributes: null },
      ])

      const empty = runInput([])
      expect(empty.status).toBe(21)
      expect(empty.signal).toBeNull()
      expect(empty.stderr).toBe('')
      expect(empty.stdout).toBe('')

      const nonString = runInput([42])
      expect(nonString.status).toBe(22)
      expect(nonString.signal).toBeNull()
      expect(nonString.stderr).toBe('')
      expect(nonString.stdout).toBe('')

      const nested = runInput([[path.join(root, 'protocol-nested-not-created.db')]])
      expect(nested.status).toBe(22)
      expect(nested.signal).toBeNull()
      expect(nested.stderr).toBe('')
      expect(nested.stdout).toBe('')
      return receipt
    })

    expect(captured.ok).toBe(true)
  })

  it('copies from the captured source, keeps it intact, and reports file-FD flush only', () => {
    const receipt = token()
    useSystemPowerShell()

    const result = withDiagnosticCase('copy-success', () => owner.copyExclusiveFlushed(receipt, destination))

    expect(result).toMatchObject({ ok: true, fileFlushed: true })
    expect(fs.readFileSync(source).equals(syntheticBytes)).toBe(true)
    expect(fs.readFileSync(destination).equals(syntheticBytes)).toBe(true)
  })

  it('moves by a no-replace hard link and preserves the synthetic bytes', () => {
    const receipt = token()
    useSystemPowerShell()

    const result = withDiagnosticCase('move-success', () => owner.movePreservingNoReplace(receipt, destination))

    expect(result.ok).toBe(true)
    expect(fs.existsSync(source)).toBe(false)
    expect(fs.readFileSync(destination).equals(syntheticBytes)).toBe(true)
    expect(fs.lstatSync(destination, { bigint: true }).nlink).toBe(1n)
  })

  it.each(['copy', 'move'])('does not replace an existing %s destination', operation => {
    fs.writeFileSync(destination, 'keep-existing-destination', { flag: 'wx' })
    const receipt = token()
    const before = fs.readFileSync(destination)

    const result = operation === 'copy'
      ? owner.copyExclusiveFlushed(receipt, destination)
      : owner.movePreservingNoReplace(receipt, destination)

    expect(result).toMatchObject({ ok: false, code: 'DESTINATION_EXISTS', destinationCreated: false, sourceRemoved: false, recoveryRequired: false })
    expect(fs.readFileSync(destination).equals(before)).toBe(true)
    expect(fs.readFileSync(source).equals(syntheticBytes)).toBe(true)
  })

  it('refuses a source replaced after capture before opening or copying it', () => {
    const receipt = token()
    const retained = path.join(root, 'retained-source.db')
    fs.renameSync(source, retained)
    fs.writeFileSync(source, 'replacement bytes', { flag: 'wx' })
    const openSpy = vi.spyOn(fs, 'openSync')

    const result = owner.copyExclusiveFlushed(receipt, destination)

    expect(result).toMatchObject({ ok: false, code: 'FILE_CHANGED', destinationCreated: false, sourceRemoved: false, recoveryRequired: false })
    expect(openSpy).not.toHaveBeenCalled()
    expect(fs.existsSync(destination)).toBe(false)
    expect(fs.readFileSync(retained).equals(syntheticBytes)).toBe(true)
    expect(fs.readFileSync(source, 'utf8')).toBe('replacement bytes')
  })

  it('rejects another owner token and a forged identity without querying or mutating paths', () => {
    const otherOwner = createDatabaseRestoreWindowsFiles({ rootDirectory: root })
    const foreign = otherOwner.captureRegularFile(source).identity
    const callsBefore = attributeSpy.mock.calls.length
    const forged = Object.freeze({})

    const foreignResult = owner.copyExclusiveFlushed(foreign, destination)
    const forgedResult = owner.movePreservingNoReplace(forged, destination)

    expect(foreignResult).toMatchObject({ ok: false, code: 'IDENTITY_INVALID', recoveryRequired: false })
    expect(forgedResult).toMatchObject({ ok: false, code: 'IDENTITY_INVALID', recoveryRequired: false })
    expect(attributeSpy.mock.calls.length).toBe(callsBefore)
    expect(fs.readFileSync(source).equals(syntheticBytes)).toBe(true)
    expect(fs.existsSync(destination)).toBe(false)
  })

  it.each(['copy', 'move'])('rejects a source database sidecar before %s', operation => {
    const receipt = token()
    const suffix = '-wal'
    fs.writeFileSync(source + suffix, 'synthetic sidecar', { flag: 'wx' })

    const result = operation === 'copy'
      ? owner.copyExclusiveFlushed(receipt, destination)
      : owner.movePreservingNoReplace(receipt, destination)

    expect(result).toMatchObject({ ok: false, code: 'SIDECARS_PRESENT', destinationCreated: false, sourceRemoved: false, recoveryRequired: false })
    expect(fs.existsSync(destination)).toBe(false)
    expect(fs.readFileSync(source).equals(syntheticBytes)).toBe(true)
  })

  it.each(['copy', 'move'])('rejects a destination sidecar before %s', operation => {
    fs.writeFileSync(destination + '-wal', 'synthetic sidecar', { flag: 'wx' })
    const receipt = token()

    const result = operation === 'copy'
      ? owner.copyExclusiveFlushed(receipt, destination)
      : owner.movePreservingNoReplace(receipt, destination)

    expect(result).toMatchObject({ ok: false, code: 'SIDECARS_PRESENT', destinationCreated: false, recoveryRequired: false })
    expect(fs.existsSync(destination)).toBe(false)
    expect(fs.readFileSync(source).equals(syntheticBytes)).toBe(true)
  })

  it('rejects a source with the Windows reparse attribute before capture opens it', () => {
    attributeOverrides.set(pathKey(source), 0x20 | reparsePoint)
    const openSpy = vi.spyOn(fs, 'openSync')

    const result = owner.captureRegularFile(source)

    expect(result).toMatchObject({ ok: false, code: 'REPARSE_POINT', destinationCreated: false, sourceRemoved: false, recoveryRequired: false })
    expect(openSpy).not.toHaveBeenCalled()
    expect(fs.readFileSync(source).equals(syntheticBytes)).toBe(true)
  })

  it.each(['copy', 'move'])('rejects a reparse-marked source before %s/link/unlink', operation => {
    const receipt = token()
    attributeOverrides.set(pathKey(source), 0x20 | reparsePoint)
    const openSpy = vi.spyOn(fs, 'openSync')
    const linkSpy = vi.spyOn(fs, 'linkSync')
    const unlinkSpy = vi.spyOn(fs, 'unlinkSync')

    const result = operation === 'copy'
      ? owner.copyExclusiveFlushed(receipt, destination)
      : owner.movePreservingNoReplace(receipt, destination)

    expect(result).toMatchObject({ ok: false, code: 'REPARSE_POINT', destinationCreated: false, sourceRemoved: false, recoveryRequired: false })
    expect(openSpy).not.toHaveBeenCalled()
    expect(linkSpy).not.toHaveBeenCalled()
    expect(unlinkSpy).not.toHaveBeenCalled()
    expect(fs.readFileSync(source).equals(syntheticBytes)).toBe(true)
    expect(fs.existsSync(destination)).toBe(false)
  })

  it.each(['copy', 'move'])('fails closed on unavailable attribute query before %s/link/unlink', operation => {
    const receipt = token()
    attributeSpy.mockImplementation(() => ({ pid: 1234, output: [], stdout: '', stderr: '', status: 1, signal: null }))
    const openSpy = vi.spyOn(fs, 'openSync')
    const linkSpy = vi.spyOn(fs, 'linkSync')
    const unlinkSpy = vi.spyOn(fs, 'unlinkSync')

    const result = operation === 'copy'
      ? owner.copyExclusiveFlushed(receipt, destination)
      : owner.movePreservingNoReplace(receipt, destination)

    expect(result).toMatchObject({ ok: false, code: 'ATTRIBUTE_QUERY_FAILED', destinationCreated: false, sourceRemoved: false, recoveryRequired: false })
    expect(openSpy).not.toHaveBeenCalled()
    expect(linkSpy).not.toHaveBeenCalled()
    expect(unlinkSpy).not.toHaveBeenCalled()
    expect(fs.readFileSync(source).equals(syntheticBytes)).toBe(true)
    expect(fs.existsSync(destination)).toBe(false)
  })

  it('retains the exclusive copy after target file fsync fails', () => {
    const receipt = token()
    vi.spyOn(fs, 'fsyncSync').mockImplementation(() => { throw injected() })

    const result = owner.copyExclusiveFlushed(receipt, destination)

    expect(result).toMatchObject({ ok: false, code: 'FLUSH_FAILED', destinationCreated: true, sourceRemoved: false, recoveryRequired: true })
    expect(fs.readFileSync(source).equals(syntheticBytes)).toBe(true)
    expect(fs.readFileSync(destination).equals(syntheticBytes)).toBe(true)
  })

  it('reports close failure and still attempts to close both copy descriptors', () => {
    const receipt = token()
    const originalOpen = fs.openSync
    const originalClose = fs.closeSync
    let inputDescriptor: number | undefined
    let outputDescriptor: number | undefined
    const closed: number[] = []
    const openSpy = vi.spyOn(fs, 'openSync').mockImplementation((filePath: string, flags: number, ...args: any[]) => {
      const descriptor = originalOpen(filePath, flags, ...args)
      if (samePath(filePath, source)) inputDescriptor = descriptor
      if (samePath(filePath, destination)) outputDescriptor = descriptor
      return descriptor
    })
    const closeSpy = vi.spyOn(fs, 'closeSync').mockImplementation((descriptor: number) => {
      closed.push(descriptor)
      originalClose(descriptor)
      if (descriptor === outputDescriptor) throw injected()
    })

    let result: any
    let closedDuringOperation: number[] = []
    try {
      result = owner.copyExclusiveFlushed(receipt, destination)
      closedDuringOperation = closed.slice()
    } finally {
      openSpy.mockRestore()
      closeSpy.mockRestore()
    }

    expect(result).toMatchObject({ ok: false, code: 'CLOSE_FAILED', destinationCreated: true, sourceRemoved: false, recoveryRequired: true })
    expect(closedDuringOperation).toEqual(expect.arrayContaining([inputDescriptor, outputDescriptor]))
    expect(fs.readFileSync(source).equals(syntheticBytes)).toBe(true)
    expect(fs.readFileSync(destination).equals(syntheticBytes)).toBe(true)
  })

  it('retains both names and reports accurate flags when source unlink fails after hard-link creation', () => {
    const receipt = token()
    useSystemPowerShell()
    vi.spyOn(fs, 'unlinkSync').mockImplementation(() => { throw injected() })

    const result = withDiagnosticCase('move-unlink-failure', () => owner.movePreservingNoReplace(receipt, destination))

    expect(result).toMatchObject({ ok: false, code: 'UNLINK_FAILED', destinationCreated: true, sourceRemoved: false, recoveryRequired: true })
    expect(fs.readFileSync(source).equals(syntheticBytes)).toBe(true)
    expect(fs.readFileSync(destination).equals(syntheticBytes)).toBe(true)
    expect(fs.lstatSync(source, { bigint: true }).nlink).toBe(2n)
  })

  it('does not fall back to rename or unlink when native hard-link creation fails', () => {
    const receipt = token()
    vi.spyOn(fs, 'linkSync').mockImplementation(() => { throw Object.assign(new Error('unsupported filesystem'), { code: 'EXDEV' }) })
    const renameSpy = vi.spyOn(fs, 'renameSync')
    const unlinkSpy = vi.spyOn(fs, 'unlinkSync')

    const result = owner.movePreservingNoReplace(receipt, destination)

    expect(result).toMatchObject({ ok: false, code: 'LINK_FAILED', destinationCreated: false, sourceRemoved: false, recoveryRequired: false })
    expect(renameSpy).not.toHaveBeenCalled()
    expect(unlinkSpy).not.toHaveBeenCalled()
    expect(fs.readFileSync(source).equals(syntheticBytes)).toBe(true)
    expect(fs.existsSync(destination)).toBe(false)
  })

  it('rejects traversal and alternate data stream paths before starting the attribute helper', () => {
    const callsBefore = attributeSpy.mock.calls.length
    const traversal = root + '\\..\\outside.db'
    const stream = source + ':payload'

    expect(owner.captureRegularFile(traversal)).toMatchObject({ ok: false, code: 'PATH_INVALID' })
    expect(owner.captureRegularFile(stream)).toMatchObject({ ok: false, code: 'PATH_INVALID' })
    expect(attributeSpy.mock.calls.length).toBe(callsBefore)
  })

  it('builds a sorted bounded directory manifest with the asynchronous read path', async () => {
    const directory = path.join(root, 'manga-root')
    const nested = path.join(directory, 'Volumes')
    fs.mkdirSync(nested, { recursive: true })
    fs.writeFileSync(path.join(directory, 'issue.cbz'), Buffer.from('123'))
    fs.writeFileSync(path.join(nested, 'one.cbz'), Buffer.from('12345'))
    const spawnCallsBefore = attributeSpy.mock.calls.length
    const queryAttributes = vi.fn(async (paths: string[]) => mockedAttributeMap(paths))

    const result = await inspectWindowsDirectoryManifest(directory, {
      platform: 'win32',
      queryAttributes,
    })

    expect(result).toMatchObject({
      ok: true,
      targetKind: 'directory',
      path: directory,
      fileCount: 2,
      sizeBytes: 8,
    })
    expect(result.parentChain.length).toBeGreaterThan(0)
    expect(result.manifest.map((entry: any) => `${entry.relativePath}:${entry.kind}`)).toEqual([
      'issue.cbz:file',
      'Volumes:directory',
      'Volumes/one.cbz:file',
    ])
    for (const [paths] of queryAttributes.mock.calls) {
      expect(paths.length).toBeLessThanOrEqual(256)
      expect(Buffer.byteLength(jsonAsAscii(paths), 'utf8')).toBeLessThanOrEqual(32 * 1024)
    }
    expect(attributeSpy.mock.calls.length).toBe(spawnCallsBefore)
  })

  it('allows real sibling changes during inspection and between preview and commit', async () => {
    const directory = path.join(root, 'owned-collection')
    const child = path.join(directory, 'issue.cbz')
    fs.mkdirSync(directory)
    fs.writeFileSync(child, syntheticBytes, { flag: 'wx' })
    const nativePromises = fs.promises
    let beforeDuringScan: any
    let afterDuringScan: any
    let changedDuringScan = false
    const fsApi = {
      lstat: nativePromises.lstat.bind(nativePromises),
      realpath: nativePromises.realpath.bind(nativePromises),
      opendir: async (filePath: string) => {
        if (!changedDuringScan && samePath(filePath, directory)) {
          changedDuringScan = true
          beforeDuringScan = fs.lstatSync(root, { bigint: true })
          await new Promise(resolve => setTimeout(resolve, 30))
          fs.writeFileSync(path.join(root, 'unrelated-during-scan.txt'), 'sibling', { flag: 'wx' })
          afterDuringScan = fs.lstatSync(root, { bigint: true })
        }
        return nativePromises.opendir(filePath)
      },
    }
    const handoff = vi.fn(async () => undefined)
    const driveLetter = path.win32.parse(directory).root.slice(0, 2).toUpperCase()
    const service = createResourceTrashService({
      platform: 'win32',
      pathApi: path.win32,
      readResource: async () => ({
        rowId: 'owned-manga',
        payload: { id: 'owned-manga', resourceType: 'manga', resourcePath: directory, storageBinding: null },
      }),
      listStorageVolumes: async () => ({ success: true, data: [{
        stableId: 'owned-volume', identitySource: 'volume-guid', identityReliable: true,
        driveLetters: [driveLetter], isReady: true, fileSystem: 'NTFS', volumeLabel: 'Owned fixture',
      }] }),
      getProtectedRoots: () => [path.join(root, 'protected-fixture')],
      inspectPath: async (filePath: string) => ({ ok: false, code: 'DIRECTORY_TARGET', path: filePath }),
      inspectDirectory: (filePath: string) => inspectWindowsDirectoryManifest(filePath, { fsApi }),
      trashItem: handoff,
      now: () => 1_000,
      createPreviewToken: () => 'owned-preview-token-0001',
    })
    const event = { sender: {}, senderFrame: { parent: null } }
    const preview = await service.preview(event, { resourceRef: { resourceType: 'manga', resourceId: 'owned-manga' } })

    expect(preview).toMatchObject({ ok: true, targetKind: 'directory', fileCount: 1, sizeBytes: syntheticBytes.length })
    expect(changedDuringScan).toBe(true)
    expect([afterDuringScan.dev, afterDuringScan.ino]).toEqual([beforeDuringScan.dev, beforeDuringScan.ino])
    expect([afterDuringScan.mtimeNs, afterDuringScan.ctimeNs]).not.toEqual([beforeDuringScan.mtimeNs, beforeDuringScan.ctimeNs])

    const beforeCommit = fs.lstatSync(root, { bigint: true })
    await new Promise(resolve => setTimeout(resolve, 30))
    fs.writeFileSync(path.join(root, 'unrelated-before-commit.txt'), 'another sibling', { flag: 'wx' })
    const afterCommit = fs.lstatSync(root, { bigint: true })
    expect([afterCommit.dev, afterCommit.ino]).toEqual([beforeCommit.dev, beforeCommit.ino])
    expect([afterCommit.mtimeNs, afterCommit.ctimeNs]).not.toEqual([beforeCommit.mtimeNs, beforeCommit.ctimeNs])

    const result = await service.commit(event, { previewToken: preview.previewToken })

    expect(result).toMatchObject({ ok: true, targetKind: 'directory', targetPath: directory, fileCount: 1 })
    expect(handoff).toHaveBeenCalledOnce()
    expect(handoff).toHaveBeenCalledWith(directory)
    expect(fs.readFileSync(child).equals(syntheticBytes)).toBe(true)
  }, 90_000)

  it('rejects a real ancestor directory swap during the final recheck', async () => {
    const ancestor = path.join(root, 'ancestor')
    const parked = path.join(root, 'parked-ancestor')
    const directory = path.join(ancestor, 'collection')
    fs.mkdirSync(directory, { recursive: true })
    fs.writeFileSync(path.join(directory, 'issue.cbz'), syntheticBytes, { flag: 'wx' })
    let ancestorQueries = 0
    let previousIno: bigint | undefined
    let replacementIno: bigint | undefined
    const queryAttributes = async (paths: string[]) => {
      if (paths.length === 1 && samePath(paths[0], ancestor) && ++ancestorQueries === 2) {
        previousIno = fs.lstatSync(ancestor, { bigint: true }).ino
        fs.renameSync(ancestor, parked)
        fs.mkdirSync(ancestor)
        fs.renameSync(path.join(parked, 'collection'), directory)
        replacementIno = fs.lstatSync(ancestor, { bigint: true }).ino
      }
      return mockedAttributeMap(paths)
    }

    const result = await inspectWindowsDirectoryManifest(directory, { platform: 'win32', queryAttributes })

    expect(ancestorQueries).toBe(2)
    expect(previousIno).toBeDefined()
    expect(replacementIno).toBeDefined()
    expect(replacementIno).not.toBe(previousIno)
    expect(result).toEqual({ ok: false, code: 'DIRECTORY_CHANGED' })
    expect(fs.readFileSync(path.join(directory, 'issue.cbz')).equals(syntheticBytes)).toBe(true)
  })

  it('rejects an ancestor newly marked as a reparse point on the final recheck', async () => {
    const ancestor = path.join(root, 'ancestor')
    const directory = path.join(ancestor, 'collection')
    fs.mkdirSync(directory, { recursive: true })
    let ancestorQueries = 0
    const queryAttributes = async (paths: string[]) => {
      if (paths.length === 1 && samePath(paths[0], ancestor) && ++ancestorQueries === 2) {
        attributeOverrides.set(pathKey(ancestor), 0x10 | reparsePoint)
      }
      return mockedAttributeMap(paths)
    }

    const result = await inspectWindowsDirectoryManifest(directory, { platform: 'win32', queryAttributes })

    expect(ancestorQueries).toBe(2)
    expect(result).toEqual({ ok: false, code: 'REPARSE_POINT' })
  })

  it('rejects a real ancestor junction swapped in during the final recheck', async () => {
    const ancestor = path.join(root, 'ancestor')
    const parked = path.join(root, 'parked-ancestor')
    const directory = path.join(ancestor, 'collection')
    fs.mkdirSync(directory, { recursive: true })
    fs.writeFileSync(path.join(directory, 'issue.cbz'), syntheticBytes, { flag: 'wx' })
    let ancestorQueries = 0
    let junctionCreated = false
    const queryAttributes = async (paths: string[]) => {
      if (paths.length === 1 && samePath(paths[0], ancestor) && ++ancestorQueries === 2) {
        fs.renameSync(ancestor, parked)
        fs.symlinkSync(parked, ancestor, 'junction')
        junctionCreated = true
      }
      // The seam deliberately omits the reparse attribute for a symlink; the
      // independent lstat/realpath check must still reject the redirect.
      return mockedAttributeMap(paths)
    }

    try {
      const result = await inspectWindowsDirectoryManifest(directory, { platform: 'win32', queryAttributes })

      expect(ancestorQueries).toBe(2)
      expect(fs.lstatSync(ancestor).isSymbolicLink()).toBe(true)
      expect(samePath(fs.realpathSync.native(ancestor), parked)).toBe(true)
      expect(result).toEqual({ ok: false, code: 'REPARSE_POINT' })
    } finally {
      if (junctionCreated) {
        if (!fs.lstatSync(ancestor).isSymbolicLink() || !samePath(fs.realpathSync.native(ancestor), parked)) {
          throw new Error('Refusing to remove an unexpected fixture path.')
        }
        fs.rmdirSync(ancestor)
      }
    }
  })

  it('rejects target directory contents changed after enumeration', async () => {
    const directory = path.join(root, 'collection')
    fs.mkdirSync(directory)
    fs.writeFileSync(path.join(directory, 'issue.cbz'), syntheticBytes, { flag: 'wx' })
    let parentQueries = 0
    let before: any
    let after: any
    const queryAttributes = async (paths: string[]) => {
      if (paths.length === 1 && samePath(paths[0], root) && ++parentQueries === 2) {
        before = fs.lstatSync(directory, { bigint: true })
        await new Promise(resolve => setTimeout(resolve, 30))
        fs.writeFileSync(path.join(directory, 'late.cbz'), 'late', { flag: 'wx' })
        after = fs.lstatSync(directory, { bigint: true })
      }
      return mockedAttributeMap(paths)
    }

    const result = await inspectWindowsDirectoryManifest(directory, { platform: 'win32', queryAttributes })

    expect(parentQueries).toBe(2)
    expect([after.dev, after.ino]).toEqual([before.dev, before.ino])
    expect([after.mtimeNs, after.ctimeNs]).not.toEqual([before.mtimeNs, before.ctimeNs])
    expect(result).toEqual({ ok: false, code: 'DIRECTORY_CHANGED' })
  })

  it('rejects a descendant file changed after enumeration', async () => {
    const directory = path.join(root, 'collection')
    const child = path.join(directory, 'issue.cbz')
    fs.mkdirSync(directory)
    fs.writeFileSync(child, syntheticBytes, { flag: 'wx' })
    let childQueries = 0
    let before: any
    let after: any
    const queryAttributes = async (paths: string[]) => {
      if (paths.length === 1 && samePath(paths[0], child) && ++childQueries === 2) {
        before = fs.lstatSync(child, { bigint: true })
        await new Promise(resolve => setTimeout(resolve, 30))
        fs.writeFileSync(child, Buffer.alloc(syntheticBytes.length, 0x61))
        after = fs.lstatSync(child, { bigint: true })
      }
      return mockedAttributeMap(paths)
    }

    const result = await inspectWindowsDirectoryManifest(directory, { platform: 'win32', queryAttributes })

    expect(childQueries).toBe(2)
    expect([after.dev, after.ino, after.size]).toEqual([before.dev, before.ino, before.size])
    expect([after.mtimeNs, after.ctimeNs]).not.toEqual([before.mtimeNs, before.ctimeNs])
    expect(result).toEqual({ ok: false, code: 'FILE_CHANGED' })
  })

  it('uses execFile asynchronously with the same fixed script and bounded options for directory queries', async () => {
    const directory = path.join(root, 'async-query-root')
    fs.mkdirSync(directory)
    fs.writeFileSync(path.join(directory, 'one.cbz'), Buffer.from('synthetic'))
    const calls: Array<{ command: string; args: string[]; options: Record<string, unknown> }> = []
    const spawnSyncCallsBefore = attributeSpy.mock.calls.length
    const execFileSpy = vi.spyOn(childProcess, 'execFile').mockImplementation((
      command: string,
      args: string[],
      options: Record<string, unknown>,
      callback: (error: Error | null, stdout: string, stderr: string) => void,
    ) => {
      calls.push({ command, args, options })
      return {
        stdin: {
          on: vi.fn(),
          end: (input: string) => queueMicrotask(() => callback(null, mockedAttributeRows(input), '')),
        },
      }
    })

    const result = await inspectWindowsDirectoryManifest(directory, { platform: 'win32' })

    expect(result).toMatchObject({ ok: true, targetKind: 'directory', fileCount: 1, sizeBytes: 9 })
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      expect(call.command).toBe(path.win32.join(
        process.env.SystemRoot as string,
        'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe',
      ))
      expect(call.args.slice(0, 4)).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-Command'])
      expect(call.args[4]).toContain('$raw = [Console]::In.ReadToEnd()')
      expect(call.args[4]).not.toContain(root)
      expect(call.options).toMatchObject({
        encoding: 'utf8',
        windowsHide: true,
        shell: false,
        timeout: 5000,
        maxBuffer: 32 * 1024,
      })
    }
    expect(execFileSpy).toHaveBeenCalled()
    expect(attributeSpy.mock.calls.length).toBe(spawnSyncCallsBefore)
  })

  it('rejects a reparse-marked child and never returns a partial directory manifest', async () => {
    const directory = path.join(root, 'reparse-root')
    const child = path.join(directory, 'link.cbz')
    fs.mkdirSync(directory)
    fs.writeFileSync(child, syntheticBytes)
    attributeOverrides.set(pathKey(child), reparsePoint)

    const result = await inspectWindowsDirectoryManifest(directory, {
      platform: 'win32',
      queryAttributes: async (paths: string[]) => mockedAttributeMap(paths),
    })

    expect(result).toEqual({ ok: false, code: 'REPARSE_POINT' })
  })

  it('rejects a hard-linked file in the recursive manifest', async () => {
    const directory = path.join(root, 'hardlink-root')
    const file = path.join(directory, 'linked.cbz')
    fs.mkdirSync(directory)
    fs.writeFileSync(file, syntheticBytes)
    const nativePromises = fs.promises
    const fsApi = {
      opendir: nativePromises.opendir.bind(nativePromises),
      realpath: nativePromises.realpath.bind(nativePromises),
      lstat: async (filePath: string, options: unknown) => {
        const stat = await nativePromises.lstat(filePath, options)
        if (!samePath(filePath, file)) return stat
        const linked = Object.create(Object.getPrototypeOf(stat))
        Object.assign(linked, stat, { nlink: 2n })
        return linked
      },
    }

    const result = await inspectWindowsDirectoryManifest(directory, {
      platform: 'win32',
      fsApi,
      queryAttributes: async (paths: string[]) => mockedAttributeMap(paths),
    })

    expect(result).toEqual({ ok: false, code: 'HARDLINK_NOT_SUPPORTED' })
  })

  it('rejects a child reported on another device', async () => {
    const directory = path.join(root, 'cross-device-root')
    const file = path.join(directory, 'foreign.cbz')
    fs.mkdirSync(directory)
    fs.writeFileSync(file, syntheticBytes)
    const nativePromises = fs.promises
    const fsApi = {
      opendir: nativePromises.opendir.bind(nativePromises),
      realpath: nativePromises.realpath.bind(nativePromises),
      lstat: async (filePath: string, options: unknown) => {
        const stat = await nativePromises.lstat(filePath, options)
        if (!samePath(filePath, file)) return stat
        const foreign = Object.create(Object.getPrototypeOf(stat))
        Object.assign(foreign, stat, { dev: 2n })
        return foreign
      },
    }

    const result = await inspectWindowsDirectoryManifest(directory, {
      platform: 'win32',
      fsApi,
      queryAttributes: async (paths: string[]) => mockedAttributeMap(paths),
    })

    expect(result).toEqual({ ok: false, code: 'CROSS_DEVICE' })
  })

  it('stops before querying or opening descendants of a rejected reparse ancestor', async () => {
    const rejectedAncestor = path.join(root, 'reparse-ancestor')
    const descendant = path.join(rejectedAncestor, 'nested')
    const directory = path.join(descendant, 'collection')
    fs.mkdirSync(directory, { recursive: true })
    attributeOverrides.set(pathKey(rejectedAncestor), reparsePoint)
    const queryAttributes = vi.fn(async (paths: string[]) => mockedAttributeMap(paths))
    const openSpy = vi.spyOn(fs.promises, 'opendir')

    const result = await inspectWindowsDirectoryManifest(directory, {
      platform: 'win32',
      queryAttributes,
    })
    const queriedPaths = queryAttributes.mock.calls.flatMap(([paths]) => paths)

    expect(result).toEqual({ ok: false, code: 'REPARSE_POINT' })
    expect(queriedPaths).toContain(rejectedAncestor)
    expect(queriedPaths).not.toContain(descendant)
    expect(queriedPaths).not.toContain(directory)
    expect(openSpy).not.toHaveBeenCalled()
  })

  it('returns no partial manifest when the file-count limit is exceeded', async () => {
    const directory = path.join(root, 'limited-root')
    fs.mkdirSync(directory)
    fs.writeFileSync(path.join(directory, 'one.cbz'), Buffer.from('1'))
    fs.writeFileSync(path.join(directory, 'two.cbz'), Buffer.from('22'))

    const result = await inspectWindowsDirectoryManifest(directory, {
      platform: 'win32',
      maxFiles: 1,
      queryAttributes: async (paths: string[]) => mockedAttributeMap(paths),
    })

    expect(result).toEqual({ ok: false, code: 'DIRECTORY_SCAN_LIMIT' })
  })

  it('returns the finite scan-limit code when a subtree exceeds the depth budget', async () => {
    const directory = path.join(root, 'depth-root')
    const childDirectory = path.join(directory, 'level-one')
    fs.mkdirSync(childDirectory, { recursive: true })

    const result = await inspectWindowsDirectoryManifest(directory, {
      platform: 'win32',
      maxDepth: 0,
      queryAttributes: async (paths: string[]) => mockedAttributeMap(paths),
    })

    expect(result).toEqual({ ok: false, code: 'DIRECTORY_SCAN_LIMIT' })
  })

  it('returns the finite scan-limit code when the wall-clock budget expires', async () => {
    const directory = path.join(root, 'time-budget-root')
    fs.mkdirSync(directory)
    let time = 0

    const result = await inspectWindowsDirectoryManifest(directory, {
      platform: 'win32',
      budgetMs: 2,
      now: () => time++,
      queryAttributes: async (paths: string[]) => mockedAttributeMap(paths),
    })

    expect(result).toEqual({ ok: false, code: 'DIRECTORY_SCAN_LIMIT' })
  })
})
