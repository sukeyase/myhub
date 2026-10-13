// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { CdpClient } = require('../../scripts/round23-resource-accept.cjs') as {
  CdpClient: new (socket: FakeSocket) => {
    pending: Map<number, { timer: ReturnType<typeof setTimeout> }>
    send: (method: string, params?: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>
  }
}

type SocketMode = 'silent' | 'response' | 'protocol-error' | 'throw' | 'callback-error'

class FakeSocket extends EventEmitter {
  readyState = 1
  sent: Array<Record<string, unknown>> = []
  mode: SocketMode = 'silent'

  send(raw: string, callback?: (error?: Error) => void) {
    if (this.mode === 'throw') throw new Error('controlled send failure')
    const request = JSON.parse(raw) as Record<string, unknown>
    this.sent.push(request)
    if (this.mode === 'callback-error') {
      callback?.(new Error('controlled send callback failure'))
      return
    }
    if (this.mode === 'response') {
      this.emit('message', JSON.stringify({ id: request.id, result: { value: 42 } }))
    } else if (this.mode === 'protocol-error') {
      this.emit('message', JSON.stringify({ id: request.id, error: { message: 'controlled protocol failure' } }))
    }
  }

  close() {
    this.readyState = 3
    this.emit('close')
  }
}

describe('Round 23 CdpClient disconnect lifecycle', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('socket 已关闭时 send 立即拒绝，不发送、不创建 pending 或 timer', async () => {
    const socket = new FakeSocket()
    socket.readyState = 3
    const client = new CdpClient(socket)

    await expect(client.send('Runtime.evaluate')).rejects.toThrow('CDP socket is not open')
    expect(socket.sent).toHaveLength(0)
    expect(client.pending.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('请求 pending 时 close 立即拒绝原请求并释放 pending/timer', async () => {
    const socket = new FakeSocket()
    const client = new CdpClient(socket)
    const request = client.send('Runtime.evaluate', {}, 1000)

    expect(client.pending.size).toBe(1)
    const rejected = expect(request).rejects.toThrow('CDP socket closed')
    socket.close()

    await rejected
    expect(socket.sent).toHaveLength(1)
    expect(client.pending.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('请求 pending 时 transport error 保留原 Error 且不等待 timeout', async () => {
    const socket = new FakeSocket()
    const client = new CdpClient(socket)
    const request = client.send('Runtime.evaluate', {}, 1000)
    const originalError = new Error('controlled transport error')
    const rejected = expect(request).rejects.toBe(originalError)

    socket.emit('error', originalError)

    await rejected
    expect(client.pending.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    await expect(client.send('Runtime.evaluate')).rejects.toBe(originalError)
    expect(socket.sent).toHaveLength(1)
  })

  it('send 同步抛错和 send callback 报错都释放当前请求', async () => {
    const thrownSocket = new FakeSocket()
    thrownSocket.mode = 'throw'
    const thrownClient = new CdpClient(thrownSocket)
    await expect(thrownClient.send('Runtime.evaluate', {}, 1000)).rejects.toThrow('controlled send failure')
    expect(thrownClient.pending.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)

    const callbackSocket = new FakeSocket()
    callbackSocket.mode = 'callback-error'
    const callbackClient = new CdpClient(callbackSocket)
    await expect(callbackClient.send('Runtime.evaluate', {}, 1000)).rejects.toThrow('controlled send callback failure')
    expect(callbackClient.pending.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('正常响应和协议错误保持现有收发语义', async () => {
    const responseSocket = new FakeSocket()
    responseSocket.mode = 'response'
    const responseClient = new CdpClient(responseSocket)
    await expect(responseClient.send('Runtime.evaluate', {}, 1000)).resolves.toEqual({ value: 42 })
    expect(responseClient.pending.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)

    const protocolSocket = new FakeSocket()
    protocolSocket.mode = 'protocol-error'
    const protocolClient = new CdpClient(protocolSocket)
    await expect(protocolClient.send('Runtime.evaluate', {}, 1000)).rejects.toThrow('controlled protocol failure')
    expect(protocolClient.pending.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('真正无响应时仍使用原有有界 timeout，并在 timeout 后没有 pending/timer', async () => {
    const socket = new FakeSocket()
    const client = new CdpClient(socket)
    const request = client.send('Runtime.evaluate', {}, 1000)
    const rejected = expect(request).rejects.toThrow('CDP timeout Runtime.evaluate')

    await vi.advanceTimersByTimeAsync(1000)

    await rejected
    expect(client.pending.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})
