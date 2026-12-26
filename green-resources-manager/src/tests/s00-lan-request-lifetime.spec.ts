// @vitest-environment node
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { afterEach, expect, test, vi } from 'vitest'

const require = createRequire(import.meta.url)
const https: typeof import('node:https') = require('node:https')
const { createLanMobileHost } = require('../../electron/lan/lan-server')
const address = '192.168.88.1'
const hostHeader = address + ':43120'
const summary = { name: 'Synthetic item', type: 'audio', tags: [] }
const reference = { type: 'audio', id: 'synthetic-id', databasePath: 'synthetic.db' }
const playbackCapability = 'playback-sync-v1'

class Response extends EventEmitter {
  status?: number
  body: { token?: string; items?: Array<{ resourceId: string }> } = {}
  headersSent = false
  destroyed = false
  writableFinished = false

  writeHead(status: number) {
    this.status = status
    this.headersSent = true
  }

  end(body: string) {
    this.body = JSON.parse(body)
    this.writableFinished = true
    this.emit('finish')
  }

  destroy() {
    this.destroyed = true
    this.emit('close')
  }
}

type RequestHandler = (request: unknown, response: Response) => void

class Listener extends EventEmitter {
  listening = false

  constructor(private readonly handle: RequestHandler) {
    super()
  }

  address = () => ({ port: 43120 })
  listen(_options: unknown, done: () => void) {
    this.listening = true
    done()
  }

  close(done: () => void) {
    this.listening = false
    done()
  }

  closeAllConnections() {}

  dispatch(url: string, token?: string, body?: object, method = body ? 'POST' : 'GET') {
    const request = Object.assign(new EventEmitter(), {
      method, url, socket: { remoteAddress: '192.168.88.2' },
      headers: {
        host: hostHeader,
        ...(token && { authorization: 'Bearer ' + token }),
        ...(body && { 'content-type': 'application/json' }),
      },
    })
    const response = new Response()
    this.handle(request, response)
    if (body) {
      request.emit('data', Buffer.from(JSON.stringify(body)))
      request.emit('end')
    }
    return response
  }
}

function pause<T>() {
  let markEntered!: () => void
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const entered = new Promise<void>(done => { markEntered = done })
  const result = new Promise<T>((done, failed) => {
    resolve = done
    reject = failed
  })
  return {
    entered, resolve, reject,
    read: vi.fn(() => {
      markEntered()
      return result
    }),
  }
}

const flush = () => new Promise<void>(resolve => setImmediate(resolve))

function fixture(options = {}) {
  let listener: Listener
  const transport = https as unknown as { createServer(options: unknown, callback: RequestHandler): Listener }
  vi.spyOn(transport, 'createServer').mockImplementation((_options, callback) => {
    listener = new Listener(callback)
    return listener
  })
  const host = createLanMobileHost({
    getInterfaces: () => ({ synthetic: [{ address, netmask: '255.255.255.0', internal: false }] }),
    readLibrary: () => ({ items: [{ ...summary, resourceReference: reference }] }),
    readResource: () => summary,
    readLanReader: () => ({ json: { text: 'synthetic' } }),
    ...options,
  })

  async function start(renew = false) {
    const startup = renew ? host.renewCode() : await host.start({ address })
    expect(startup.enabled).toBe(true)
    const active = listener
    const pairing = active.dispatch('/api/pair', undefined, { code: startup.code, clientCapabilities: [playbackCapability] })
    await flush()
    expect(pairing.status).toBe(200)
    const token: string = pairing.body.token
    const list = active.dispatch('/api/library', token)
    await flush()
    expect(list.status).toBe(200)
    const id: string = list.body.items[0].resourceId
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/)
    return {
      token,
      request: (path: string, body?: object) => active.dispatch(path.replace(':id', id), token, body),
      unpair: () => active.dispatch('/api/unpair', token, undefined, 'POST'),
      listener: active,
    }
  }

  return { ...host, start }
}

afterEach(() => vi.restoreAllMocks())

test.each(['stop', 'unpair', 'disconnect'])('reader admission stops after resource wait on %s', async action => {
  const resource = pause<typeof summary>()
  const readLanReader = vi.fn(() => ({ json: {} }))
  const host = fixture({ readResource: resource.read, readLanReader })
  const client = await host.start()
  const response = client.request('/api/text/:id')
  await resource.entered
  if (action === 'stop') await host.stop()
  if (action === 'unpair') expect(client.unpair().status).toBe(200)
  if (action === 'disconnect') response.destroy()
  resource.resolve(summary)
  await flush()
  expect(readLanReader).not.toHaveBeenCalled()
  expect(response.status).toBe(action === 'unpair' ? 401 : undefined)
  expect(response.listenerCount('close')).toBe(0)
  expect(response.listenerCount('finish')).toBe(0)
  await host.stop()
})

test.each(['stop', 'unpair'])('reader detail avoids reading identity after %s', async action => {
  const kind = pause<string>()
  const readReadingId = vi.fn()
  const host = fixture({ readReaderKind: kind.read, readReadingId })
  const client = await host.start()
  const response = client.request('/api/resource/:id')
  await kind.entered
  if (action === 'stop') await host.stop()
  else expect(client.unpair().status).toBe(200)
  kind.resolve('text')
  await flush()
  expect(readReadingId).not.toHaveBeenCalled()
  expect(response.status).toBe(action === 'unpair' ? 401 : undefined)
  await host.stop()
})

test.each(['stop', 'unpair', 'active'])('late reader rejection respects %s', async action => {
  const read = pause<never>()
  const host = fixture({ readLanReader: read.read })
  const client = await host.start()
  const response = client.request('/api/text/:id')
  await read.entered
  if (action === 'stop') await host.stop()
  if (action === 'unpair') expect(client.unpair().status).toBe(200)
  read.reject(new Error('Synthetic read failure'))
  await flush()
  expect(response.status).toBe(action === 'active' ? 503 : action === 'unpair' ? 401 : undefined)
  expect(response.listenerCount('close')).toBe(0)
  expect(response.listenerCount('finish')).toBe(0)
  await host.stop()
})

test('stopped reader slots and settlements are isolated from the next listener', async () => {
  const read = pause<{ json: object }>()
  const nextRead = pause<{ json: object }>()
  const readLanReader = vi.fn(read.read)
  const host = fixture({ readLanReader })
  const previous = await host.start()
  const unfinished = Array.from({ length: 4 }, () => previous.request('/api/text/:id'))
  await flush()
  expect(readLanReader).toHaveBeenCalledTimes(4)
  expect(previous.request('/api/text/:id').status).toBe(429)
  await host.stop()
  const next = await host.start()
  readLanReader.mockImplementation(nextRead.read)
  const current = Array.from({ length: 4 }, () => next.request('/api/text/:id'))
  await flush()
  expect(readLanReader).toHaveBeenCalledTimes(8)
  expect(next.listener.dispatch('/api/library', previous.token).status).toBe(401)
  read.resolve({ json: { text: 'stopped listener' } })
  await flush()
  for (const response of unfinished) {
    expect(response.status).toBeUndefined()
    expect(response.listenerCount('close')).toBe(0)
  }
  expect(host.status().connectedDevices).toBe(1)
  expect(next.request('/api/text/:id').status).toBe(429)
  nextRead.resolve({ json: { text: 'next listener' } })
  await flush()
  for (const response of current) expect(response.status).toBe(200)
  await host.stop()
})

test.each(['read', 'begin'])('playback %s checks authorization before interpreting a late media miss', async action => {
  const kind = pause<null>()
  const playbackService = {
    getLibraryId: () => ({ ok: true, libraryId: 'synthetic-library' }),
    ensureIdentity: vi.fn(), resolvePlaybackId: vi.fn(), listRecent: vi.fn(),
    readProgress: vi.fn(), begin: vi.fn(), update: vi.fn(), close: vi.fn(), closeOwner: vi.fn(),
  }
  const host = fixture({ readMediaKind: kind.read, serveMedia: vi.fn(), playbackService })
  const client = await host.start()
  const response = client.request('/api/resources/:id/playback', { action })
  await kind.entered
  expect(client.unpair().status).toBe(200)
  kind.resolve(null)
  await flush()
  expect(response.status).toBe(401)
  expect(playbackService.readProgress).not.toHaveBeenCalled()
  expect(playbackService.begin).not.toHaveBeenCalled()
  await host.stop()
})

test('a media fallback does not send a reply after stop', async () => {
  const media = pause<boolean>()
  const host = fixture({ serveMedia: media.read })
  const client = await host.start()
  const response = client.request('/api/resource/:id/media')
  await media.entered
  await host.stop()
  media.resolve(false)
  await flush()
  expect(response.status).toBeUndefined()
  expect(response.listenerCount('close')).toBe(0)
})

test('revocation clears request expiry timers even while operations are pending', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const read = pause<null>()
    const media = pause<boolean>()
    const host = fixture({ readLanReader: read.read, serveMedia: media.read })
    const client = await host.start()
    const baselineTimers = vi.getTimerCount()
    const readerResponse = client.request('/api/text/:id')
    const mediaResponse = client.request('/api/resource/:id/media')
    await Promise.all([read.entered, media.entered])
    expect(vi.getTimerCount() - baselineTimers).toBe(2)
    expect(client.unpair().status).toBe(200)
    const timersAfterRevocation = vi.getTimerCount()
    read.resolve(null)
    media.resolve(false)
    await flush()
    expect(readerResponse.status).toBe(401)
    expect(mediaResponse.status).toBe(401)
    expect(vi.getTimerCount()).toBe(baselineTimers)
    await host.stop()
    expect(timersAfterRevocation).toBe(baselineTimers)
  } finally {
    vi.useRealTimers()
  }
})

test.each(['unpair', 'expiry', 'disconnect', 'reject', 'streaming'])('media cancellation completes once on %s', async action => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    const media = pause<boolean>()
    const host = fixture({ serveMedia: media.read })
    const client = await host.start()
    const response = client.request('/api/resource/:id/media')
    const write = vi.spyOn(response, 'writeHead')
    await media.entered
    if (action === 'streaming') response.writeHead(206)
    if (action === 'expiry') vi.advanceTimersByTime(12 * 60 * 60 * 1000)
    else if (action === 'disconnect') response.destroy()
    else expect(client.unpair().status).toBe(200)
    expect(response.listenerCount('close')).toBe(0)
    await Promise.resolve()
    const immediate = [response.status, response.destroyed, response.listenerCount('close')]
    if (action === 'reject') media.reject(new Error('late media rejection'))
    else media.resolve(true)
    await flush()
    const status = action === 'disconnect' ? undefined : action === 'streaming' ? 206 : 401
    expect(response.status).toBe(status)
    expect(immediate).toEqual([status, action === 'disconnect' || action === 'streaming', 0])
    expect(write).toHaveBeenCalledTimes(action === 'disconnect' ? 0 : 1)
    await host.stop()
  } finally {
    vi.useRealTimers()
  }
})

test.each(['resource', 'reader'])('re-pairing releases four pending %s slots on the same listener', async stage => {
  const previous = pause<typeof summary>()
  const current = pause<typeof summary>()
  const readResource = vi.fn(async () => stage === 'resource' ? previous.read() : summary)
  const readLanReader = vi.fn(async () => ({ json: stage === 'reader' ? await previous.read() : summary }))
  const host = fixture({ readResource, readLanReader })
  const client = await host.start()
  const old = Array.from({ length: 4 }, () => client.request('/api/text/:id'))
  const writes = old.map(response => vi.spyOn(response, 'writeHead'))
  await flush()
  expect(previous.read).toHaveBeenCalledTimes(4)
  expect(client.unpair().status).toBe(200)
  const next = await host.start(true)
  expect(next.listener).toBe(client.listener)
  readResource.mockImplementation(current.read)
  const active = Array.from({ length: 4 }, () => next.request('/api/text/:id'))
  expect(current.read).toHaveBeenCalledTimes(4)
  for (const response of old) {
    expect(response.status).toBe(401)
    expect(response.listenerCount('close') + response.listenerCount('finish')).toBe(0)
  }
  if (stage === 'reader') previous.reject(new Error('late reader rejection'))
  else previous.resolve(summary)
  await flush()
  for (const write of writes) expect(write).toHaveBeenCalledTimes(1)
  expect(next.request('/api/text/:id').status).toBe(429)
  if (stage === 'resource') expect(readLanReader).not.toHaveBeenCalled()
  readLanReader.mockImplementation(async () => ({ json: summary }))
  current.resolve(summary)
  await flush()
  for (const response of active) expect(response.status).toBe(200)
  await host.stop()
})

test('repeated cancellations bound pending lookups and admit new work when they settle', async () => {
  const pending = pause<typeof summary>()
  const host = fixture({ readResource: pending.read })
  const client = await host.start()
  for (let i = 0; i < 8; i++) {
    const response = client.request('/api/text/:id')
    response.destroy()
    expect(response.listenerCount('finish') + response.listenerCount('close')).toBe(0)
  }
  expect(client.request('/api/text/:id').status).toBe(429)
  expect(pending.read).toHaveBeenCalledTimes(8)
  pending.resolve(summary)
  await flush()
  const fresh = client.request('/api/text/:id')
  await flush()
  expect(fresh.status).toBe(200)
  await host.stop()
})

test('expiry finishes pending reader before a late rejection', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  try {
    const resource = pause<never>()
    const host = fixture({ readResource: resource.read })
    const client = await host.start()
    const response = client.request('/api/text/:id')
    const write = vi.spyOn(response, 'writeHead')
    vi.advanceTimersByTime(12 * 60 * 60 * 1000)
    expect(response.status).toBe(401)
    expect(response.listenerCount('close') + response.listenerCount('finish')).toBe(0)
    resource.reject(new Error('late lookup rejection'))
    await flush()
    expect(write).toHaveBeenCalledTimes(1)
    await host.stop()
  } finally {
    vi.useRealTimers()
  }
})

test('media transport can interrupt a pending GET on abort without receiving a JSON reply', async () => {
  const media = pause<boolean>()
  const host = fixture({
    serveMedia({ signal, response }: { signal: AbortSignal; response: Response }) {
      signal.addEventListener('abort', () => {
        response.destroy()
        media.resolve(true)
      }, { once: true })
      return media.read()
    },
  })
  const client = await host.start()
  const response = client.request('/api/resource/:id/media')
  const write = vi.spyOn(response, 'writeHead')
  await media.entered
  expect(client.unpair().status).toBe(200)
  expect(response.destroyed).toBe(true)
  await flush()
  expect(write).not.toHaveBeenCalled()
  await host.stop()
})

test('stopping before the media fallback microtask suppresses its reply', async () => {
  const media = pause<boolean>()
  const host = fixture({ serveMedia: media.read })
  const client = await host.start()
  const response = client.request('/api/resource/:id/media')
  await media.entered
  expect(client.unpair().status).toBe(200)
  await host.stop()
  media.resolve(true)
  await flush()
  expect(response.status).toBeUndefined()
})
