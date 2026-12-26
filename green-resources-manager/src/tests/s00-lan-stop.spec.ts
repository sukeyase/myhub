// @vitest-environment node
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import type { Server } from 'node:https'
import { expect, test, vi } from 'vitest'

const require = createRequire(import.meta.url)
const https: typeof import('node:https') = require('node:https')
const { createLanMobileHost } = require('../../electron/lan/lan-server')
const address = '192.168.88.1'

class ControlledServer extends EventEmitter {
  listening = false
  private finishOpening?: () => void
  private finishClosing?: () => void
  private markClosing!: () => void
  readonly closing = new Promise<void>(resolve => { this.markClosing = resolve })

  address = () => ({ port: 43120 })
  listen = vi.fn((_options: unknown, done: () => void) => {
    this.finishOpening = done
  })

  opened() {
    this.listening = true
    this.finishOpening?.()
  }

  close = vi.fn((done: () => void) => {
    this.listening = false
    this.finishClosing = done
    this.markClosing()
  })

  closed() {
    this.finishClosing?.()
  }

  // A TLS handshake pending on a raw socket is not tracked here.
  closeAllConnections = vi.fn()
}

class ControlledSocket extends EventEmitter {
  destroy = vi.fn()
}

function createHost(servers: ControlledServer[]) {
  vi.spyOn(https, 'createServer').mockImplementation(() => {
    const server = servers.shift()
    if (!server) throw new Error('No controlled LAN server')
    return server as unknown as Server
  })
  return createLanMobileHost({
    getInterfaces: () => ({ synthetic: [{ address, family: 'IPv4', netmask: '255.255.255.0', internal: false }] }),
    readLibrary: () => null,
  })
}

async function start(host: ReturnType<typeof createHost>, server: ControlledServer) {
  const starting = host.start({ address })
  server.opened()
  expect((await starting).ok).toBe(true)
}

test('LAN stop closes pending and late TCP sockets and waits for its own listener', async () => {
  const server = new ControlledServer()
  const nextServer = new ControlledServer()
  const host = createHost([server, nextServer])
  try {
    await start(host, server)
    const departed = new ControlledSocket()
    const pending = new ControlledSocket()
    server.emit('connection', departed)
    server.emit('connection', pending)
    departed.emit('close')

    const stopResolved = vi.fn()
    const stopping = host.stop().then(stopResolved)
    const repeated = host.stop()
    expect(host.status().enabled).toBe(false)
    expect(host.renewCode().error).toBe('LAN_DISABLED')
    expect((await host.start({ address })).error).toBe('LAN_BUSY')
    await server.closing
    expect(departed.destroy).not.toHaveBeenCalled()
    expect(pending.destroy).toHaveBeenCalledTimes(1)
    expect(server.close).toHaveBeenCalledTimes(1)
    expect(server.closeAllConnections).toHaveBeenCalledTimes(1)
    expect(stopResolved).not.toHaveBeenCalled()

    const late = new ControlledSocket()
    server.emit('connection', late)
    expect(late.destroy).toHaveBeenCalledTimes(1)
    server.closed()
    await stopping
    expect((await repeated).enabled).toBe(false)
    expect(stopResolved).toHaveBeenCalledTimes(1)

    await start(host, nextServer)
    const stale = new ControlledSocket()
    const active = new ControlledSocket()
    server.emit('connection', stale)
    nextServer.emit('connection', active)
    expect(stale.destroy).toHaveBeenCalledTimes(1)
    expect(active.destroy).not.toHaveBeenCalled()

    const nextStop = host.stop()
    await nextServer.closing
    expect(active.destroy).toHaveBeenCalledTimes(1)
    nextServer.closed()
    expect((await nextStop).enabled).toBe(false)
  } finally {
    vi.restoreAllMocks()
  }
})

test('LAN stop rejects incoming TCP sockets while its listener is still opening', async () => {
  const server = new ControlledServer()
  const host = createHost([server])
  try {
    const starting = host.start({ address })
    const stopping = host.stop()
    const arriving = new ControlledSocket()
    server.emit('connection', arriving)
    expect(arriving.destroy).toHaveBeenCalledTimes(1)
    expect(server.close).not.toHaveBeenCalled()

    server.opened()
    expect((await starting).error).toBe('LAN_BUSY')
    await server.closing
    expect(server.close).toHaveBeenCalledTimes(1)
    server.closed()
    expect((await stopping).enabled).toBe(false)
  } finally {
    vi.restoreAllMocks()
  }
})
