// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import type { RequestListener } from 'node:http'
import type { ServerOptions } from 'node:https'
import { createRequire } from 'node:module'
import { connect as connectTcp, isIPv4, Socket } from 'node:net'
import { networkInterfaces } from 'node:os'
import { checkServerIdentity, connect as connectTls, type TLSSocket } from 'node:tls'
import { test } from 'vitest'

const require = createRequire(import.meta.url)
const https: typeof import('node:https') = require('node:https')
const canary = ['PRIVATE', 'CANARY', '7429'].join('_')
const timeout = 3_000
const blocked = 'BLOCKED: an approved offline VirtualBox Host-Only IPv4 fixture is required'

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}

function fixture() {
  const address = process.env.MYHUB_S00_LAN_ADDRESS
  check(process.platform === 'win32' && address && isIPv4(address), blocked)
  const [first, second] = address.split('.').map(Number)
  check(first === 10 || (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168), blocked)

  // Check the selected adapter and its active routing table before every bind.
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', [
      '$ErrorActionPreference = "Stop"',
      '$entry = @(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -eq $env:MYHUB_S00_LAN_ADDRESS -and $_.AddressState -eq "Preferred" })',
      'if ($entry.Count -ne 1) { exit 1 }',
      '$adapter = Get-NetAdapter -InterfaceIndex $entry[0].InterfaceIndex',
      'if ($adapter.Status -ne "Up" -or $adapter.InterfaceDescription -notmatch "^VirtualBox Host-Only (Ethernet )?Adapter( #[0-9]+)?$") { exit 1 }',
      '$routes = @(Get-NetRoute -PolicyStore ActiveStore -InterfaceIndex $adapter.ifIndex)',
      'if (!$routes.Count -or @($routes | Where-Object { $_.DestinationPrefix -in @("0.0.0.0/0", "::/0") -or $_.NextHop -notin @("0.0.0.0", "::") }).Count) { exit 1 }',
    ].join('; ')], { stdio: 'ignore', timeout: 8_000, windowsHide: true })
  } catch {
    throw new Error(blocked)
  }

  const entries = Object.entries(networkInterfaces()).flatMap(([name, addresses]) =>
    (addresses ?? []).filter(entry => !entry.internal && entry.family === 'IPv4' && entry.address === address)
      .map(entry => ({ name, entry })),
  )
  check(entries.length === 1, blocked)
  return { address, ...entries[0] }
}

function pinnedClient(target: URL, ca: string | Buffer, pin: string) {
  return {
    ca,
    host: target.hostname,
    port: Number(target.port),
    rejectUnauthorized: true,
    checkServerIdentity: (_name: string, peer: import('node:tls').PeerCertificate) => {
      const identityError = checkServerIdentity(target.hostname, peer)
      if (identityError || !peer.raw || createHash('sha256').update(peer.raw).digest('hex') !== pin) {
        return new Error('LAN TLS identity check failed')
      }
    },
  }
}

function call(client: ReturnType<typeof pinnedClient>, path: string, token?: string, code?: string) {
  return new Promise<{ status?: number, body: { token?: string, items?: { name?: string }[] } }>((resolve, reject) => {
    const payload = code === undefined ? undefined : JSON.stringify({ code })
    const headers: Record<string, string | number> = {}
    if (payload) {
      headers['Content-Type'] = 'application/json'
      headers['Content-Length'] = Buffer.byteLength(payload)
    }
    if (token) headers.Authorization = 'Bearer ' + token
    const outgoing = https.request({
      ...client, path, headers, agent: false, method: payload ? 'POST' : 'GET',
    }, incoming => {
      let body = ''
      incoming.setEncoding('utf8')
      incoming.on('data', chunk => { body += chunk })
      incoming.once('error', () => reject(new Error('LAN response interrupted')))
      incoming.once('end', () => {
        try {
          resolve({ status: incoming.statusCode, body: JSON.parse(body) })
        } catch {
          reject(new Error('LAN response was not JSON'))
        }
      })
    })
    const timer = setTimeout(() => outgoing.destroy(), timeout)
    outgoing.once('close', () => clearTimeout(timer))
    outgoing.once('error', () => reject(new Error('LAN HTTPS request failed')))
    outgoing.end(payload)
  })
}

function observeConnection(socket: TLSSocket) {
  const ready = new Promise<boolean>(resolve => {
    socket.once('secureConnect', () => resolve(socket.authorized))
    socket.once('error', () => resolve(false))
    socket.once('close', () => resolve(false))
  })
  const closed = new Promise<boolean>(resolve => socket.once('close', () => resolve(true)))
  return { ready, closed }
}

async function withinDeadline(result: Promise<boolean>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([result, new Promise<boolean>(resolve => {
      timer = setTimeout(() => resolve(false), timeout)
    })])
  } finally {
    clearTimeout(timer)
  }
}

function portProbe(client: ReturnType<typeof pinnedClient>) {
  return new Promise<'REFUSED' | 'ACCEPTED' | 'TIMEOUT' | 'ERROR'>(resolve => {
    const probe = connectTcp({ host: client.host, port: client.port })
    probe.setTimeout(timeout, () => { probe.destroy(); resolve('TIMEOUT') })
    probe.once('connect', () => { probe.destroy(); resolve('ACCEPTED') })
    probe.once('error', (error: NodeJS.ErrnoException) =>
      resolve(error.code === 'ECONNREFUSED' ? 'REFUSED' : 'ERROR'))
  })
}

interface ServerPeer {
  tcpClosed: boolean
  tls: 'PENDING' | 'OPEN' | 'CLOSED'
}

interface StopStatus {
  ok: boolean
  enabled: boolean
  url?: string
  code?: string
}

function observeServerPeers(server: import('node:https').Server, peers: Map<number, ServerPeer>) {
  server.on('connection', peer => {
    if (!(peer instanceof Socket)) return
    const port = peer.remotePort
    if (port === undefined) return
    const state: ServerPeer = { tcpClosed: false, tls: 'PENDING' }
    peers.set(port, state)
    peer.once('close', () => { state.tcpClosed = true })
  })
  server.on('secureConnection', peer => {
    const state = peers.get(peer.remotePort ?? -1)
    if (!state) return
    state.tls = 'OPEN'
    peer.once('close', () => { state.tls = 'CLOSED' })
  })
}

test.skipIf(process.env.MYHUB_S00_LAN !== '1')(
  'starts, pairs and stops one LAN host ten times in the same process',
  async () => {
    const selected = fixture()
    const { createLanMobileHost } = require('../../electron/lan/lan-server')
    const host = createLanMobileHost({
      getInterfaces: () => ({
        [selected.name]: (networkInterfaces()[selected.name] ?? []).filter(entry =>
          !entry.internal && entry.family === 'IPv4' && entry.address === selected.address &&
          entry.netmask === selected.entry.netmask,
        ),
      }),
      readLibrary: () => ({ items: [{ name: canary, type: 'audio' }], total: 1, page: 1, pageSize: 24 }),
    })
    const previousTokens: string[] = []
    const previousPins = new Set<string>()
    check(host.status().ok && !host.status().enabled, 'LAN host was not initially disabled')

    for (let iteration = 1; iteration <= 10; iteration += 1) {
      let socket: TLSSocket | undefined
      let phase = 'FIXTURE'
      let failed = false
      const serverPeers = new Map<number, ServerPeer>()
      try {
        const current = iteration === 1 ? selected : fixture()
        check(current.name === selected.name && current.entry.netmask === selected.entry.netmask, blocked)

        phase = 'STARTUP'
        // Read only the public certificate from the real server options so TLS
        // can validate the certificate chain from the very first connection.
        const createServer = https.createServer
        let certificate: string | Buffer | undefined
        https.createServer = ((options: ServerOptions, listener: RequestListener) => {
          const supplied = options.cert
          if (typeof supplied === 'string' || Buffer.isBuffer(supplied)) certificate = supplied
          const server = createServer(options, listener)
          observeServerPeers(server, serverPeers)
          return server
        }) as typeof https.createServer
        const starting = (() => {
          try {
            return host.start({ address: selected.address })
          } finally {
            https.createServer = createServer
          }
        })()
        const started = await starting
        check(started.ok && started.enabled && started.connectedDevices === 0 &&
          typeof started.code === 'string' && typeof started.url === 'string' && certificate,
        'LAN host startup status was invalid')
        const target = new URL(started.url)
        const pin = /^#sha256=([0-9a-f]{64})$/.exec(target.hash)?.[1]
        const active = host.status()
        check(target.protocol === 'https:' && target.hostname === selected.address && target.port &&
          !target.username && !target.password && pin && pin === started.fingerprint && !previousPins.has(pin) &&
          active.ok && active.enabled && active.url === started.url && active.connectedDevices === 0 &&
          active.code === started.code, 'LAN host listener status was invalid')
        previousPins.add(pin)
        const client = pinnedClient(target, certificate, pin)

        phase = 'OLD_CREDENTIALS'
        for (const previousToken of previousTokens) {
          check((await call(client, '/api/library', previousToken)).status === 401, 'Old LAN token remained valid')
        }
        phase = 'PAIRING'
        const paired = await call(client, '/api/pair', undefined, started.code)
        const token = paired.body.token
        const pairedStatus = host.status()
        check(paired.status === 200 && typeof token === 'string' && token.length > 0 &&
          !previousTokens.includes(token) && pairedStatus.ok && pairedStatus.enabled &&
          pairedStatus.connectedDevices === 1 && pairedStatus.code === undefined, 'LAN pairing failed')
        previousTokens.push(token)
        check((await call(client, '/api/pair', undefined, started.code)).status === 409, 'LAN code was reusable')
        const library = await call(client, '/api/library', token)
        check(library.status === 200 && library.body.items?.[0]?.name === canary, 'Synthetic LAN listing failed')

        phase = 'TLS_OPEN'
        socket = connectTls(client)
        const observed = observeConnection(socket)
        check(await withinDeadline(observed.ready), 'Authenticated TLS connection did not open')
        check(!socket.destroyed, 'TLS connection closed before stop')

        const localPort = socket.localPort ?? -1
        const tlsAtStop = serverPeers.get(localPort)?.tls ?? 'UNSEEN'
        phase = 'SHUTDOWN_BEGIN_EXCEPTION'
        const stopping = Promise.resolve<StopStatus>(host.stop()).then(
          value => ({ resolved: true as const, value }),
          () => ({ resolved: false as const }),
        )
        phase = 'SHUTDOWN_STATUS_DURING'
        check(!host.status().enabled, 'LAN remained enabled during shutdown')
        phase = 'SHUTDOWN_TLS_CLOSE_EXCEPTION'
        if (!await withinDeadline(observed.closed)) {
          const peer = serverPeers.get(localPort)
          phase = 'SHUTDOWN_TLS_CLOSE_TIMEOUT_' + tlsAtStop + '_TO_' + (peer?.tls ?? 'UNSEEN') +
            (peer?.tcpClosed ? '_TCP_CLOSED' : '_TCP_CLOSE_UNOBSERVED') +
            (socket.readableEnded ? '_CLIENT_END' : '_CLIENT_END_UNOBSERVED')
          throw new Error('LAN TLS close timeout')
        }
        phase = 'SHUTDOWN_STOP_REJECTED'
        const outcome = await stopping
        check(outcome.resolved, 'LAN stop failed')
        const stopped = outcome.value
        phase = 'SHUTDOWN_STOP_RESULT'
        check(stopped.ok && !stopped.enabled && stopped.url === undefined && stopped.code === undefined,
          'LAN shutdown result was invalid')
        phase = 'SHUTDOWN_FINAL_STATUS'
        check(!host.status().enabled, 'LAN status remained enabled after stop')
        phase = 'SHUTDOWN_RENEW_CODE'
        check(host.renewCode().error === 'LAN_DISABLED', 'LAN pairing code was available after stop')
        phase = 'SHUTDOWN_PORT_EXCEPTION'
        const port = await portProbe(client)
        phase = 'SHUTDOWN_PORT_' + port
        check(port === 'REFUSED', 'LAN listener port was not released')
      } catch (error) {
        failed = true
        if (error instanceof Error && error.message === blocked) throw error
        throw new Error('LAN lifecycle failed in cycle ' + iteration + ' during ' + phase)
      } finally {
        try {
          socket?.destroy()
          await host.stop()
        } catch {
          if (!failed) throw new Error('LAN lifecycle failed in cycle ' + iteration + ' during SHUTDOWN_CLEANUP')
        }
      }
    }
  },
  120_000,
)
