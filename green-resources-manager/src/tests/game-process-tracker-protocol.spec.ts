import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'

const {
  encodeFrame,
  FrameDecoder,
  GameProcessTracker
} = require('../../electron/services/game-process-tracker') as {
  encodeFrame: (value: unknown) => Buffer
  FrameDecoder: new (onFrame: (value: unknown) => void, onError: (error: Error) => void) => {
    push(chunk: Buffer): void
  }
  GameProcessTracker: new (child: MockChild) => GameProcessTrackerLike
}

const CAPABILITIES = ['job-start', 'candidate-snapshot', 'monotonic-sample', 'cancel-discovery']

interface GameProcessTrackerLike {
  token: string | null
  closed: boolean
  handshake(): Promise<void>
  init(payload: Record<string, unknown>): Promise<unknown>
  commitBind(bindNonce: string): Promise<unknown>
  on(event: string, listener: (...args: unknown[]) => void): this
}

class MockStdin {
  readonly writes: Buffer[] = []
  destroyed = false
  ended = false
  returnFalse = true
  nextWriteError: Error | null = null

  write(chunk: Buffer, callback?: (error?: Error | null) => void): boolean {
    this.writes.push(Buffer.from(chunk))
    const error = this.nextWriteError
    this.nextWriteError = null
    if (callback) queueMicrotask(() => callback(error))
    return !this.returnFalse
  }

  end(): void {
    this.ended = true
  }

  destroy(): void {
    this.destroyed = true
  }
}

class MockChild extends EventEmitter {
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly stdin = new MockStdin()
  exitCode: number | null = null
  signalCode: string | null = null
  killed = false

  kill(): boolean {
    this.killed = true
    if (this.exitCode === null && this.signalCode === null) {
      this.exitCode = 0
      queueMicrotask(() => this.emit('close', 0, null))
    }
    return true
  }
}

function decodeFrames(chunks: Buffer[]): Record<string, unknown>[] {
  const bytes = Buffer.concat(chunks)
  const frames: Record<string, unknown>[] = []
  let offset = 0
  while (bytes.length - offset >= 4) {
    const length = bytes.readUInt32LE(offset)
    if (bytes.length - offset < length + 4) break
    frames.push(JSON.parse(bytes.subarray(offset + 4, offset + 4 + length).toString('utf8')))
    offset += length + 4
  }
  return frames
}

async function waitForOutboundFrame(child: MockChild, index: number): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const frames = decodeFrames(child.stdin.writes)
    if (frames[index]) return frames[index]
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  throw new Error(`Mock helper did not receive outbound frame ${index}`)
}

async function connectMockChild(): Promise<{ child: MockChild; tracker: GameProcessTrackerLike }> {
  const child = new MockChild()
  const tracker = new GameProcessTracker(child)
  const handshake = tracker.handshake()
  child.stdout.write(encodeFrame({ v: 1, op: 'hello', capabilities: CAPABILITIES }))

  const hello = await waitForOutboundFrame(child, 0)
  child.stdout.write(encodeFrame({
    v: 1,
    op: 'hello',
    token: hello.token,
    ok: true,
    capabilities: CAPABILITIES
  }))
  await handshake
  return { child, tracker }
}

function successReply(tracker: GameProcessTrackerLike, requestId: string, value: unknown): Buffer {
  return encodeFrame({ v: 1, token: tracker.token, requestId, ok: true, value })
}

describe('game process tracker protocol', () => {
  it('accepts a null expected image and carries it unchanged to the helper', async () => {
    const { child, tracker } = await connectMockChild()
    const result = tracker.init({
      mode: 'launch-child',
      command: 'C:\\owned\\launcher.exe',
      args: [],
      cwd: 'C:\\owned',
      expectedImage: null
    })
    const request = await waitForOutboundFrame(child, 1)
    expect((request.payload as Record<string, unknown>).expectedImage).toBeNull()
    child.stdout.write(successReply(tracker, request.requestId as string, {
      mode: 'job', rootPid: 42, rootCreationTime: '133742'
    }))
    await expect(result).resolves.toEqual({ mode: 'job', rootPid: 42, rootCreationTime: '133742' })
  })

  it('does not mistake a backpressured hello write for a disconnected helper', async () => {
    const { child, tracker } = await connectMockChild()
    expect(child.stdin.returnFalse).toBe(true)
    expect(tracker.closed).toBe(false)
  })

  it('fails the handshake when the hello write callback reports a pipe error', async () => {
    const child = new MockChild()
    child.stdin.nextWriteError = new Error('mock pipe closed')
    const tracker = new GameProcessTracker(child)
    const handshake = tracker.handshake()
    child.stdout.write(encodeFrame({ v: 1, op: 'hello', capabilities: CAPABILITIES }))
    await expect(handshake).rejects.toMatchObject({ code: 'HELPER_DISCONNECTED' })
  })

  it('rejects the pending promise when a reply value fails its operation schema', async () => {
    const { child, tracker } = await connectMockChild()
    const result = tracker.init({
      mode: 'launch-child',
      command: 'C:\\owned\\launcher.exe',
      args: [],
      cwd: 'C:\\owned',
      expectedImage: null
    })
    const request = await waitForOutboundFrame(child, 1)
    child.stdout.write(successReply(tracker, request.requestId as string, { mode: 'unknown' }))
    await expect(result).rejects.toMatchObject({ code: 'PROTOCOL_BAD_RESPONSE_VALUE' })
  })

  it('stops decoding later frames from the same chunk after the tracker closes', async () => {
    const { child, tracker } = await connectMockChild()
    const delivered = vi.fn()
    tracker.on('autoDiscoveryComplete', delivered)
    const invalid = encodeFrame({ v: 1, token: tracker.token, event: 'unknown', seq: 1, payload: {} })
    const laterValid = encodeFrame({
      v: 1,
      token: tracker.token,
      event: 'autoDiscoveryComplete',
      seq: 2,
      payload: { autoCandidateKey: 'a'.repeat(32) }
    })
    child.stdout.write(Buffer.concat([invalid, laterValid]))
    expect(tracker.closed).toBe(true)
    expect(delivered).not.toHaveBeenCalled()
  })

  it('reassembles split frames and emits each frame from a merged chunk once', () => {
    const received: unknown[] = []
    const errors: Error[] = []
    const decoder = new FrameDecoder(value => received.push(value), error => errors.push(error))
    const first = encodeFrame({ kind: 'first' })
    const second = encodeFrame({ kind: 'second' })
    decoder.push(first.subarray(0, 3))
    decoder.push(Buffer.concat([first.subarray(3), second]))
    expect(received).toEqual([{ kind: 'first' }, { kind: 'second' }])
    expect(errors).toEqual([])
  })

  it('accepts repeated commit acknowledgements with the original zero-time fact', async () => {
    const { child, tracker } = await connectMockChild()
    const bindNonce = 'b'.repeat(32)
    const commitFact = { pid: 42, confirmedAt: '133742', elapsedSeconds: 0, canTerminate: false }

    const first = tracker.commitBind(bindNonce)
    const firstRequest = await waitForOutboundFrame(child, 1)
    child.stdout.write(successReply(tracker, firstRequest.requestId as string, commitFact))
    await expect(first).resolves.toEqual(commitFact)

    const retry = tracker.commitBind(bindNonce)
    const retryRequest = await waitForOutboundFrame(child, 2)
    child.stdout.write(successReply(tracker, retryRequest.requestId as string, commitFact))
    await expect(retry).resolves.toEqual(commitFact)
  })
})
