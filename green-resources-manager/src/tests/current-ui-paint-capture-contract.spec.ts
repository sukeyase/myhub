import { describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { runInNewContext } from 'node:vm'

const TOOL_PATH = path.resolve(
  process.cwd(),
  '..',
  'deepseek-tasks',
  'tools',
  'current-ui-geometry-inspect-20261004.cjs',
)
const TOOL_SOURCE = readFileSync(TOOL_PATH, 'utf8')
const PROJECT_ROOT = path.resolve(path.dirname(TOOL_PATH), '..', '..')
const OWNED_ROOT = path.resolve(PROJECT_ROOT, '.grm-workspaces', 'current-ui-visual-20261004-r1')
const SOURCE_ROOT = path.resolve(PROJECT_ROOT, 'green-resources-manager')
const EVIDENCE_ROOT = path.join(OWNED_ROOT, 'evidence')
const LEGACY_FILE_NAME = 'compositor-cdp-first-20261004.png'
const LEGACY_OWNER = '01a104e5-4852-7851-9fbd-a16c8dc53091'
const PAINT_FILE_NAME = 'paint-witness-r3-b-wide-20261008.png'
const PAINT_OWNER = '01a11afa-c8a3-76e0-ad02-4dbe171630ca'
const LEGACY_CAPTURE_PATH = path.join(EVIDENCE_ROOT, LEGACY_FILE_NAME)
const PAINT_CAPTURE_PATH = path.join(EVIDENCE_ROOT, PAINT_FILE_NAME)
const PARENT_THREAD_ID = '01a00a7e-5686-7b00-90fc-1c801458d4b5'
const PREPARE_TASK_ID = '01a103fe-ceda-7e52-956b-85da6dbcccaa'
const DEFAULT_TARGET = {
  type: 'page',
  url: 'http://127.0.0.1:5173/',
  webSocketDebuggerUrl: 'ws://127.0.0.1:49270/devtools/page/owned',
}
const DEFAULT_TARGETS = [DEFAULT_TARGET]

type FakeStatKind = 'file' | 'directory' | 'symlink'
type ExistingMemoryFile = { path: string; bytes: Buffer }
type CliOptions = {
  targets?: unknown[]
  pngData?: string
  websocketBehavior?: 'success' | 'send-error' | 'timeout'
  ownerValid?: boolean
  httpStatus?: number
  existingFiles?: ExistingMemoryFile[]
  symlinkPaths?: string[]
  reparsePaths?: string[]
  racePath?: string
}
type TimerEntry = { callback: () => void; delay: number }
type SocketRecord = {
  address: string
  options: unknown
  commands: unknown[]
  closeCodes: number[]
  terminateCount: number
  listenersRemoved: boolean
}
type FakeResponse = EventEmitter & {
  statusCode: number
  headers: Record<string, string>
  closed: boolean
  destroyed: boolean
  destroy: () => void
}
type FakeRequest = EventEmitter & {
  closed: boolean
  destroyed: boolean
  end: () => void
  destroy: () => void
}

function normalizeWindowsPath(value: string): string {
  return path.win32.normalize(path.win32.resolve(value)).replace(/[\\/]+$/, '').toLowerCase()
}

function makeStats(kind: FakeStatKind, size = 0) {
  return {
    size,
    attributes: 0,
    isDirectory: () => kind === 'directory',
    isFile: () => kind === 'file',
    isSymbolicLink: () => kind === 'symlink',
  }
}

function makePngData(width = 1, height = 1): string {
  const png = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png)
  png.writeUInt32BE(13, 8)
  Buffer.from('IHDR', 'ascii').copy(png, 12)
  png.writeUInt32BE(width, 16)
  png.writeUInt32BE(height, 20)
  return png.toString('base64')
}

const VALID_PNG_DATA = makePngData()
const VALID_PNG_BYTES = Buffer.from(VALID_PNG_DATA, 'base64')

function startCli(args: string[], options: CliOptions = {}) {
  let output = ''
  const requiredModules: string[] = []
  const timers = new Map<number, TimerEntry>()
  const memoryFiles = new Map<string, Buffer>()
  const descriptorPaths = new Map<number, string>()
  const symlinkPaths = new Set((options.symlinkPaths ?? []).map(normalizeWindowsPath))
  const reparsePaths = new Set((options.reparsePaths ?? []).map(normalizeWindowsPath))
  const racePath = options.racePath ? normalizeWindowsPath(options.racePath) : undefined
  const markerPath = path.join(OWNED_ROOT, 'ownership.json')
  const marker = {
    taskId: PREPARE_TASK_ID,
    sourceThreadId: PREPARE_TASK_ID,
    owner: options.ownerValid === false ? 'unexpected-owner' : PREPARE_TASK_ID,
    parentThreadId: PARENT_THREAD_ID,
    sourceRoot: SOURCE_ROOT,
    workspaceRoot: OWNED_ROOT,
  }
  const markerContents = JSON.stringify(marker)
  const markerSize = Buffer.byteLength(markerContents, 'utf8')
  let nextDescriptor = 10
  let nextTimerId = 1

  for (const file of options.existingFiles ?? []) {
    memoryFiles.set(normalizeWindowsPath(file.path), Buffer.from(file.bytes))
  }

  const calls = {
    filesystem: {
      lstatPaths: [] as string[],
      realpathPaths: [] as string[],
      readPaths: [] as string[],
      open: [] as Array<{ path: string; flags: string; mode: number }>,
      writes: [] as Array<{ path: string; bytes: number }>,
      closes: [] as number[],
    },
    httpOptions: [] as Array<Record<string, unknown>>,
    httpEndCount: 0,
    sockets: [] as SocketRecord[],
  }

  const outputPath = (candidate: string): string => {
    const normalized = normalizeWindowsPath(candidate)
    if (normalized === normalizeWindowsPath(LEGACY_CAPTURE_PATH)) return LEGACY_CAPTURE_PATH
    if (normalized === normalizeWindowsPath(PAINT_CAPTURE_PATH)) return PAINT_CAPTURE_PATH
    return candidate
  }

  const fsFixture = {
    lstatSync(candidate: string) {
      calls.filesystem.lstatPaths.push(candidate)
      const normalized = normalizeWindowsPath(candidate)
      if (symlinkPaths.has(normalized)) return makeStats('symlink')
      if (normalized === normalizeWindowsPath(markerPath)) return makeStats('file', markerSize)
      const existing = memoryFiles.get(normalized)
      if (existing) return makeStats('file', existing.length)
      if (
        normalized === normalizeWindowsPath(LEGACY_CAPTURE_PATH) ||
        normalized === normalizeWindowsPath(PAINT_CAPTURE_PATH)
      ) {
        const error = new Error('synthetic missing capture target') as Error & { code: string }
        error.code = 'ENOENT'
        throw error
      }
      return makeStats('directory')
    },
    realpathSync: Object.assign(() => '', {
      native(candidate: string) {
        calls.filesystem.realpathPaths.push(candidate)
        if (reparsePaths.has(normalizeWindowsPath(candidate))) {
          return path.win32.join(candidate, 'redirected')
        }
        return candidate
      },
    }),
    readFileSync(candidate: string, encoding: string) {
      calls.filesystem.readPaths.push(candidate)
      if (normalizeWindowsPath(candidate) !== normalizeWindowsPath(markerPath) || encoding !== 'utf8') {
        throw new Error('The closed filesystem fixture only exposes ownership metadata')
      }
      return markerContents
    },
    openSync(candidate: string, flags: string, mode: number) {
      calls.filesystem.open.push({ path: outputPath(candidate), flags, mode })
      const normalized = normalizeWindowsPath(candidate)
      if (flags !== 'wx') throw new Error('Evidence writes must use exclusive creation')
      if (memoryFiles.has(normalized) || normalized === racePath) {
        const error = new Error('synthetic exclusive-create collision') as Error & { code: string }
        error.code = 'EEXIST'
        throw error
      }
      const descriptor = nextDescriptor
      nextDescriptor += 1
      descriptorPaths.set(descriptor, normalized)
      return descriptor
    },
    fstatSync(descriptor: number) {
      if (!descriptorPaths.has(descriptor)) throw new Error('Unknown synthetic descriptor')
      return makeStats('file')
    },
    writeFileSync(descriptor: number, bytes: Buffer) {
      const filePath = descriptorPaths.get(descriptor)
      if (!filePath) throw new Error('Unknown synthetic descriptor')
      const copy = Buffer.from(bytes)
      memoryFiles.set(filePath, copy)
      const displayPath = filePath === normalizeWindowsPath(LEGACY_CAPTURE_PATH)
        ? LEGACY_CAPTURE_PATH
        : filePath === normalizeWindowsPath(PAINT_CAPTURE_PATH)
          ? PAINT_CAPTURE_PATH
          : filePath
      calls.filesystem.writes.push({ path: displayPath, bytes: copy.length })
    },
    closeSync(descriptor: number) {
      calls.filesystem.closes.push(descriptor)
      descriptorPaths.delete(descriptor)
    },
  }

  const targetList = options.targets ?? DEFAULT_TARGETS
  const responseBody = Buffer.from(JSON.stringify(targetList), 'utf8')
  const httpFixture = {
    request(requestOptions: Record<string, unknown>, onResponse: (response: FakeResponse) => void) {
      calls.httpOptions.push(requestOptions)
      const request = new EventEmitter() as FakeRequest
      request.closed = false
      request.destroyed = false
      request.destroy = () => {
        if (request.destroyed) return
        request.destroyed = true
        request.closed = true
        request.emit('close')
      }
      request.end = () => {
        calls.httpEndCount += 1
        const response = new EventEmitter() as FakeResponse
        response.statusCode = options.httpStatus ?? 200
        response.headers = { 'content-length': String(responseBody.length) }
        response.closed = false
        response.destroyed = false
        response.destroy = () => {
          if (response.destroyed) return
          response.destroyed = true
          response.closed = true
          response.emit('close')
        }
        onResponse(response)
        if (request.destroyed || response.destroyed) return
        response.emit('data', responseBody)
        request.closed = true
        response.closed = true
        response.emit('end')
      }
      return request
    },
  }

  class FakeWebSocket extends EventEmitter {
    static readonly OPEN = 1
    static readonly CLOSED = 3

    readyState = 0
    private readonly record: SocketRecord

    constructor(address: string, socketOptions: unknown) {
      super()
      this.record = {
        address,
        options: socketOptions,
        commands: [],
        closeCodes: [],
        terminateCount: 0,
        listenersRemoved: false,
      }
      calls.sockets.push(this.record)
      queueMicrotask(() => {
        this.readyState = FakeWebSocket.OPEN
        this.emit('open')
      })
    }

    send(message: string, callback?: (error?: Error) => void) {
      this.record.commands.push(JSON.parse(message))
      if (options.websocketBehavior === 'send-error') {
        callback?.(new Error('synthetic websocket send failure'))
        return
      }
      callback?.()
      if (options.websocketBehavior !== 'timeout') {
        const reply = JSON.stringify({ id: 1, result: { data: options.pngData ?? VALID_PNG_DATA } })
        queueMicrotask(() => this.emit('message', Buffer.from(reply, 'utf8'), false))
      }
    }

    close(code: number) {
      this.record.closeCodes.push(code)
      this.readyState = FakeWebSocket.CLOSED
    }

    terminate() {
      this.record.terminateCount += 1
      this.readyState = FakeWebSocket.CLOSED
    }

    removeAllListeners(event?: string | symbol): this {
      if (arguments.length === 0) super.removeAllListeners()
      else super.removeAllListeners(event)
      this.record.listenersRemoved = this.eventNames().length === 0
      return this
    }
  }

  const setTimer = (callback: () => void, delay = 0): number => {
    const id = nextTimerId
    nextTimerId += 1
    timers.set(id, { callback, delay })
    return id
  }
  const clearTimer = (id: number): void => {
    timers.delete(id)
  }
  const processFixture = {
    argv: ['node', TOOL_PATH, ...args],
    platform: 'win32',
    stdout: { write: (chunk: unknown) => { output += String(chunk) } },
    exitCode: undefined as number | undefined,
  }
  const webSocketSpecifier = path.join(PROJECT_ROOT, 'green-resources-manager', 'node_modules', 'ws')
  const requireFixture = (specifier: string): unknown => {
    requiredModules.push(specifier)
    if (specifier === 'node:fs') return fsFixture
    if (specifier === 'node:path') return path
    if (specifier === 'node:http') return httpFixture
    if (specifier === webSocketSpecifier) return FakeWebSocket
    throw new Error('Unexpected module load in the closed capture fixture: ' + specifier)
  }

  runInNewContext(TOOL_SOURCE, {
    __dirname: path.dirname(TOOL_PATH),
    process: processFixture,
    require: requireFixture,
    Buffer,
    URL,
    setTimeout: setTimer,
    clearTimeout: clearTimer,
  })

  return {
    get output() { return output },
    processFixture,
    requiredModules,
    calls,
    async flush() {
      for (let index = 0; index < 12; index += 1) await Promise.resolve()
    },
    fireTimers(delay: number) {
      const due = Array.from(timers.entries()).filter(([, timer]) => timer.delay === delay)
      for (const [id, timer] of due) {
        timers.delete(id)
        timer.callback()
      }
    },
    liveTimerDelays() {
      return Array.from(timers.values(), (timer) => timer.delay).sort((left, right) => left - right)
    },
    readMemoryFile(candidate: string) {
      const bytes = memoryFiles.get(normalizeWindowsPath(candidate))
      return bytes ? Buffer.from(bytes) : undefined
    },
  }
}

function parseResult(output: string): Record<string, unknown> {
  return JSON.parse(output.trim()) as Record<string, unknown>
}

function paintArgs(root = OWNED_ROOT): string[] {
  return ['--capture-paint-witness', '--owned-root', root]
}

describe('actual current UI paint-witness capture CLI contract', () => {
  it('keeps default and describe read-free and rejects caller-selected modes or destinations', async () => {
    const defaultRun = startCli([])
    await defaultRun.flush()
    const describeRun = startCli(['--describe'])
    await describeRun.flush()

    expect(defaultRun.output).toContain('Default-off, one-shot read-only DOM geometry inspection.')
    expect(defaultRun.output).toContain('--capture-surface --owned-root')
    expect(defaultRun.output).toContain('--capture-paint-witness --owned-root')
    expect(defaultRun.output).toContain(PAINT_FILE_NAME)
    expect(describeRun.output).toBe(defaultRun.output)
    expect(defaultRun.processFixture.exitCode).toBeUndefined()
    expect(describeRun.processFixture.exitCode).toBeUndefined()
    expect(defaultRun.requiredModules).toEqual([])
    expect(describeRun.requiredModules).toEqual([])

    const invalidArguments = [
      [...paintArgs(), '--file-name', 'other.png'],
      [...paintArgs(), '--port', '49271'],
      [...paintArgs(), '--url', 'http://127.0.0.1:5173/'],
      ['--capture-paint-witness', '--owned-root', OWNED_ROOT, '--extra'],
      ['--capture-surface', '--owned-root', OWNED_ROOT, '--file-name', PAINT_FILE_NAME],
      ['--capture-unknown', '--owned-root', OWNED_ROOT],
    ]
    for (const args of invalidArguments) {
      const rejectedRun = startCli(args)
      await rejectedRun.flush()
      expect(parseResult(rejectedRun.output)).toEqual({ ok: false, error: 'invalid-arguments' })
      expect(rejectedRun.processFixture.exitCode).toBe(1)
      expect(rejectedRun.requiredModules).toEqual([])
      expect(rejectedRun.calls.filesystem.lstatPaths).toEqual([])
      expect(rejectedRun.calls.httpOptions).toEqual([])
      expect(rejectedRun.calls.sockets).toEqual([])
    }
  })

  it('captures once to the fixed new target and returns only bounded metadata', async () => {
    const oldBytes = Buffer.from('existing legacy capture remains untouched')
    const run = startCli(paintArgs(), {
      existingFiles: [{ path: LEGACY_CAPTURE_PATH, bytes: oldBytes }],
    })
    await run.flush()

    expect(parseResult(run.output)).toEqual({
      ok: true,
      mode: 'capture-paint-witness',
      captureOwner: PAINT_OWNER,
      fileName: PAINT_FILE_NAME,
      width: 1,
      height: 1,
      bytes: VALID_PNG_BYTES.length,
    })
    expect(run.processFixture.exitCode).toBeUndefined()
    expect(run.calls.httpOptions).toEqual([{
      hostname: '127.0.0.1',
      port: 49270,
      method: 'GET',
      path: '/json/list',
      agent: false,
      headers: { accept: 'application/json' },
    }])
    expect(run.calls.httpEndCount).toBe(1)
    expect(run.calls.sockets).toHaveLength(1)
    expect(run.calls.sockets[0]?.address).toBe('ws://127.0.0.1:49270/devtools/page/owned')
    expect(run.calls.sockets[0]?.options).toEqual({
      handshakeTimeout: 5000,
      maxPayload: 4 * 1024 * 1024,
      perMessageDeflate: false,
    })
    expect(run.calls.sockets[0]?.commands).toEqual([{
      id: 1,
      method: 'Page.captureScreenshot',
      params: { format: 'png', fromSurface: true, captureBeyondViewport: false },
    }])
    expect(run.calls.sockets[0]?.closeCodes).toEqual([1000])
    expect(run.calls.sockets[0]?.listenersRemoved).toBe(true)
    expect(run.calls.filesystem.open).toEqual([{
      path: PAINT_CAPTURE_PATH,
      flags: 'wx',
      mode: 0o600,
    }])
    expect(run.calls.filesystem.writes).toEqual([{ path: PAINT_CAPTURE_PATH, bytes: 33 }])
    expect(run.readMemoryFile(PAINT_CAPTURE_PATH)).toEqual(VALID_PNG_BYTES)
    expect(run.readMemoryFile(LEGACY_CAPTURE_PATH)).toEqual(oldBytes)
    expect(run.output).not.toContain(OWNED_ROOT)
    expect(run.output).not.toContain(VALID_PNG_DATA)
    expect(run.liveTimerDelays()).toEqual([])
  })

  it('keeps the legacy capture owner and filename on the original capture mode', async () => {
    const run = startCli(['--capture-surface', '--owned-root', OWNED_ROOT])
    await run.flush()

    expect(parseResult(run.output)).toEqual({
      ok: true,
      mode: 'capture-surface',
      captureOwner: LEGACY_OWNER,
      fileName: LEGACY_FILE_NAME,
      width: 1,
      height: 1,
      bytes: VALID_PNG_BYTES.length,
    })
    expect(run.calls.filesystem.open).toEqual([{
      path: LEGACY_CAPTURE_PATH,
      flags: 'wx',
      mode: 0o600,
    }])
    expect(run.readMemoryFile(PAINT_CAPTURE_PATH)).toBeUndefined()
  })

  it('rejects a different root or owner before HTTP, socket, or evidence writes', async () => {
    const wrongRoot = path.resolve(PROJECT_ROOT, '.grm-workspaces', 'unowned-test-root')
    const rootRun = startCli(paintArgs(wrongRoot))
    await rootRun.flush()
    expect(parseResult(rootRun.output)).toEqual({ ok: false, error: 'owned-root-mismatch' })
    expect(rootRun.calls.filesystem.lstatPaths).toEqual([])
    expect(rootRun.calls.httpOptions).toEqual([])
    expect(rootRun.calls.sockets).toEqual([])
    expect(rootRun.calls.filesystem.open).toEqual([])

    const ownerRun = startCli(paintArgs(), { ownerValid: false })
    await ownerRun.flush()
    expect(parseResult(ownerRun.output)).toEqual({ ok: false, error: 'ownership-mismatch' })
    expect(ownerRun.calls.filesystem.readPaths).toEqual([path.join(OWNED_ROOT, 'ownership.json')])
    expect(ownerRun.calls.httpOptions).toEqual([])
    expect(ownerRun.calls.sockets).toEqual([])
    expect(ownerRun.calls.filesystem.open).toEqual([])
  })

  it('refuses existing capture files and non-plain evidence directories without overwriting', async () => {
    const sentinel = Buffer.from('do not truncate')
    const existingRun = startCli(paintArgs(), {
      existingFiles: [{ path: PAINT_CAPTURE_PATH, bytes: sentinel }],
    })
    await existingRun.flush()
    expect(parseResult(existingRun.output)).toEqual({ ok: false, error: 'capture-target-exists' })
    expect(existingRun.calls.httpOptions).toEqual([])
    expect(existingRun.calls.filesystem.open).toEqual([])
    expect(existingRun.readMemoryFile(PAINT_CAPTURE_PATH)).toEqual(sentinel)

    const symlinkRun = startCli(paintArgs(), { symlinkPaths: [EVIDENCE_ROOT] })
    await symlinkRun.flush()
    expect(parseResult(symlinkRun.output)).toEqual({ ok: false, error: 'owned-root-mismatch' })
    expect(symlinkRun.calls.httpOptions).toEqual([])
    expect(symlinkRun.calls.sockets).toEqual([])
    expect(symlinkRun.calls.filesystem.open).toEqual([])

    const redirectedRun = startCli(paintArgs(), { reparsePaths: [EVIDENCE_ROOT] })
    await redirectedRun.flush()
    expect(parseResult(redirectedRun.output)).toEqual({ ok: false, error: 'owned-root-mismatch' })
    expect(redirectedRun.calls.httpOptions).toEqual([])
    expect(redirectedRun.calls.sockets).toEqual([])
    expect(redirectedRun.calls.filesystem.open).toEqual([])
  })

  it('rejects ambiguous, remote, or non-localhost targets before opening a WebSocket', async () => {
    const secondPage = {
      type: 'page',
      url: 'http://localhost:5173/second',
      webSocketDebuggerUrl: 'ws://127.0.0.1:49270/devtools/page/second',
    }
    const ambiguousRun = startCli(paintArgs(), { targets: [...DEFAULT_TARGETS, secondPage] })
    await ambiguousRun.flush()
    expect(parseResult(ambiguousRun.output)).toEqual({ ok: false, error: 'target-count' })
    expect(ambiguousRun.calls.httpEndCount).toBe(1)
    expect(ambiguousRun.calls.sockets).toEqual([])
    expect(ambiguousRun.calls.filesystem.open).toEqual([])

    const remoteRun = startCli(paintArgs(), {
      targets: [{ ...DEFAULT_TARGET, url: 'http://example.com:5173/' }],
    })
    await remoteRun.flush()
    expect(parseResult(remoteRun.output)).toEqual({ ok: false, error: 'target-url-rejected' })
    expect(remoteRun.calls.sockets).toEqual([])
    expect(remoteRun.calls.filesystem.open).toEqual([])

    const remoteSocketRun = startCli(paintArgs(), {
      targets: [{
        ...DEFAULT_TARGET,
        webSocketDebuggerUrl: 'ws://example.com:49270/devtools/page/owned',
      }],
    })
    await remoteSocketRun.flush()
    expect(parseResult(remoteSocketRun.output)).toEqual({ ok: false, error: 'websocket-address-rejected' })
    expect(remoteSocketRun.calls.sockets).toEqual([])
    expect(remoteSocketRun.requiredModules).not.toContain(
      path.join(PROJECT_ROOT, 'green-resources-manager', 'node_modules', 'ws'),
    )
  })

  const invalidPngCases = [
    { name: 'malformed base64', data: 'not base64!', error: 'capture-data-invalid' },
    { name: 'invalid PNG signature', data: Buffer.alloc(33).toString('base64'), error: 'capture-png-invalid' },
    { name: 'oversized dimension', data: makePngData(16385, 1), error: 'capture-dimensions-rejected' },
    { name: 'oversized pixel area', data: makePngData(16384, 4097), error: 'capture-dimensions-rejected' },
  ]
  for (const testCase of invalidPngCases) {
    it(`fails closed for ${testCase.name}`, async () => {
      const run = startCli(paintArgs(), { pngData: testCase.data })
      await run.flush()
      expect(parseResult(run.output)).toEqual({ ok: false, error: testCase.error })
      expect(run.calls.filesystem.open).toEqual([])
      expect(run.calls.filesystem.writes).toEqual([])
    })
  }

  it('rejects oversized CDP payloads before creating an evidence file', async () => {
    const run = startCli(paintArgs(), { pngData: 'A'.repeat(4 * 1024 * 1024) })
    await run.flush()
    expect(parseResult(run.output)).toEqual({ ok: false, error: 'websocket-response-too-large' })
    expect(run.calls.filesystem.open).toEqual([])
    expect(run.calls.filesystem.writes).toEqual([])
    expect(run.calls.sockets[0]?.closeCodes).toEqual([1000])
    expect(run.calls.sockets[0]?.listenersRemoved).toBe(true)
  })

  it('uses exclusive creation and preserves a target created between preflight and write', async () => {
    const run = startCli(paintArgs(), { racePath: PAINT_CAPTURE_PATH })
    await run.flush()
    expect(parseResult(run.output)).toEqual({ ok: false, error: 'capture-target-exists' })
    expect(run.calls.filesystem.open).toEqual([{
      path: PAINT_CAPTURE_PATH,
      flags: 'wx',
      mode: 0o600,
    }])
    expect(run.calls.filesystem.writes).toEqual([])
    expect(run.readMemoryFile(PAINT_CAPTURE_PATH)).toBeUndefined()
  })

  it('closes the socket and clears its timer after a send error', async () => {
    const run = startCli(paintArgs(), { websocketBehavior: 'send-error' })
    await run.flush()
    expect(parseResult(run.output)).toEqual({ ok: false, error: 'websocket-connect-failed' })
    expect(run.calls.sockets[0]?.closeCodes).toEqual([1000])
    expect(run.calls.sockets[0]?.listenersRemoved).toBe(true)
    expect(run.liveTimerDelays()).toEqual([])
    expect(run.calls.filesystem.writes).toEqual([])
  })

  it('closes the socket and clears its timer after a capture timeout', async () => {
    const run = startCli(paintArgs(), { websocketBehavior: 'timeout' })
    await run.flush()
    expect(run.liveTimerDelays()).toContain(5000)
    run.fireTimers(5000)
    await run.flush()
    expect(parseResult(run.output)).toEqual({ ok: false, error: 'websocket-response-timeout' })
    expect(run.calls.sockets[0]?.closeCodes).toEqual([1000])
    expect(run.calls.sockets[0]?.listenersRemoved).toBe(true)
    expect(run.liveTimerDelays()).toEqual([])
    expect(run.calls.filesystem.writes).toEqual([])
  })
})
