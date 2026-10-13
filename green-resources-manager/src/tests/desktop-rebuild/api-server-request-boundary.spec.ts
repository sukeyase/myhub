/** @vitest-environment node */

import { readFileSync } from 'node:fs'
import { IncomingMessage } from 'node:http'
import type { Socket } from 'node:net'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

type Headers = Record<string, string | string[] | undefined>
type Handler = (req: any, res: any, next?: () => unknown) => unknown

// Execute the actual server, registry and seven route modules with only an
// in-memory Express adapter and database stubs. No sockets or database imports.
function createHarness() {
  const middleware: Handler[] = []
  const routes: Array<{ method: string; path: string; handler: Handler }> = []
  const databaseCalls: Array<{ name: string; args: unknown[] }> = []
  let jsonCalls = 0
  let listenCalls = 0
  let closeCalls = 0
  const record = { id: 'fixture', name: 'Fixture', addedDate: 'fixture-date', resourcePath: '/fixture/private-path' }
  const sqlite = Object.fromEntries([
    'getTableResources', 'getResourceById', 'saveResourceToTable', 'addResourceToPage', 'deleteResourceFromTable',
  ].map(name => [name, async (...args: unknown[]) => {
    databaseCalls.push({ name, args })
    if (name === 'getTableResources') return [record]
    if (name === 'getResourceById') return record
    return { ok: true }
  }]))
  const application: any = {
    use: (handler: Handler) => middleware.push(handler),
    listen: (port: number, host: string) => {
      expect([port, host]).toEqual([8765, '127.0.0.1'])
      listenCalls += 1
      return { on() {}, close(callback: () => void) { closeCalls += 1; callback() } }
    },
  }
  for (const method of ['get', 'post', 'put', 'delete']) {
    application[method] = (path: string, handler: Handler) => routes.push({ method, path, handler })
  }
  const express = Object.assign(() => application, {
    json: () => (_req: any, _res: any, next: () => unknown) => { jsonCalls += 1; return next() },
  })
  function load(relative: string): any {
    const module = { exports: {} }
    runInNewContext(readFileSync(resolve(process.cwd(), 'electron', relative), 'utf8'), {
      module,
      console: { log() {}, error() {}, warn() {} },
      require: (name: string) => {
        if (relative === 'api-server.js' && name === 'express') return express
        if (relative === 'api-server.js' && name === './apis') return load('apis/index.js')
        if (relative === 'apis/index.js' && /^\.\/(games|manga|videos|audio|novel|website|software)-api$/.test(name)) {
          return load('apis/' + name.slice(2) + '.js')
        }
        if (relative !== 'apis/index.js' && relative.startsWith('apis/') && name === '../database/sqlite') return sqlite
        throw new Error('Blocked unexpected module: ' + name)
      },
    }, { filename: relative })
    return module.exports
  }
  const api = load('api-server.js')
  api.startHttpServer()
  return {
    api, routes, databaseCalls,
    counts: () => ({ jsonCalls, listenCalls, closeCalls }),
    async request(headers: Headers, method = 'get', path = '/api/websites', rawHeaders = Object.entries(headers).flatMap(
      ([name, value]) => value === undefined ? [] : (Array.isArray(value) ? value : [value]).flatMap(entry => [name, entry]),
    )) {
      let status = 200
      let body: unknown
      const responseHeaders: Record<string, unknown> = {}
      const res: any = {
        status(value: number) { status = value; return res },
        json(value: unknown) { body = value; return res },
        send(value: unknown) { body = value; return res },
        setHeader(name: string, value: unknown) { responseHeaders[name] = value },
      }
      const req = { headers, rawHeaders, method: method.toUpperCase(), query: {}, params: { id: 'fixture' }, body: { name: 'Updated fixture' } }
      const route = routes.find(candidate => candidate.method === method && candidate.path === path)
      let index = 0
      const next = (): unknown => {
        const handler = middleware[index++]
        return handler ? handler(req, res, next) : route?.handler(req, res)
      }
      await next()
      return { status, body, headers: responseHeaders }
    },
  }
}

const rejectedHeaders: Headers[] = [
  {}, { host: '' }, { host: ['127.0.0.1:8765'] },
  { host: 'attacker.example:8765' }, { host: '127.0.0.1.attacker.example:8765' },
  { host: '127.0.0.1:80' }, { host: '127.0.0.1' }, { host: 'localhost' },
  { host: '[::1]:8765' }, { host: '0.0.0.0:8765' },
  { host: '127.0.0.1:8765', origin: 'https://attacker.example' },
  { host: '127.0.0.1:8765', origin: 'http://localhost:8765' },
  { host: 'localhost:8765', origin: 'http://127.0.0.1:8765' },
  { host: 'localhost:8765', origin: 'http://localhost:5173' },
  { host: 'localhost:8765', origin: 'https://localhost:8765' },
  { host: 'localhost:8765', origin: 'http://localhost:8765/evil' },
  { host: 'localhost:8765', origin: 'http://localhost:8765.attacker.example' },
  { host: 'localhost:8765', origin: 'null' }, { host: 'localhost:8765', origin: '' },
  { host: 'localhost:8765', origin: ['http://localhost:8765'] },
]

describe('Explicit local HTTP API request boundary', () => {
  it.each([
    ['Host', 'localhost:8765', 'hOsT', 'attacker.example:8765'],
    ['Host', 'localhost:8765', 'Host', 'localhost:8765'],
    ['Host', 'localhost:8765', 'Origin', 'http://localhost:8765', 'oRiGiN', 'http://localhost:8765'],
    ['Host', 'localhost:8765', 'Origin', 'http://localhost:8765', 'Origin', 'http://attacker.example'],
  ])('rejects duplicate raw headers after real Node normalization: %j', async (...rawHeaders) => {
    // Construct only a request object, without any socket, server or client.
    // This exercises Node's actual first-Host / joined-Origin normalization.
    const incoming = new IncomingMessage(null as unknown as Socket)
    const normalize = incoming as unknown as { _addHeaderLines(headers: string[], count: number): void }
    normalize._addHeaderLines(rawHeaders, rawHeaders.length)
    expect(incoming.headers.host).toBe('localhost:8765')
    if (rawHeaders.some(name => name.toLowerCase() === 'origin')) {
      expect(incoming.headers.origin).toContain(', ')
    }
    const harness = createHarness()
    const result = await harness.request(incoming.headers, 'delete', '/api/websites/:id', incoming.rawHeaders)
    expect(result.status).toBe(403)
    expect(result.headers).toEqual({})
    expect(harness.databaseCalls).toEqual([])
    expect(harness.counts().jsonCalls).toBe(0)
    await harness.api.stopHttpServer()
  })

  it.each(rejectedHeaders)('rejects untrusted headers %j before JSON and every route', async headers => {
    const harness = createHarness()
    // Every real resource route, the root and OPTIONS must hit the same guard.
    for (const route of [...harness.routes, { method: 'options', path: '/api/websites' }]) {
      const result = await harness.request(headers, route.method, route.path)
      expect(result).toEqual({ status: 403, body: { error: 'HTTP API request origin is not allowed' }, headers: {} })
    }
    expect(harness.databaseCalls).toEqual([])
    expect(harness.counts()).toEqual({ jsonCalls: 0, listenCalls: 1, closeCalls: 0 })
    await expect(harness.api.stopHttpServer()).resolves.toEqual({ ok: true, status: 'stopped' })
  })

  it.each([
    { host: '127.0.0.1:8765' },
    { host: 'localhost:8765' },
    { host: '127.0.0.1:8765', origin: 'http://127.0.0.1:8765' },
    { host: 'localhost:8765', origin: 'http://localhost:8765' },
    { host: 'LOCALHOST:8765', origin: 'http://localhost:8765' },
  ])('preserves explicit native and same-origin access %j without CORS grants', async headers => {
    const harness = createHarness()
    expect(harness.routes).toHaveLength(36)
    for (const route of harness.routes) {
      const result = await harness.request(headers, route.method, route.path)
      expect(result.status).toBeLessThan(400)
      expect(result.headers).toEqual({})
    }
    expect(harness.counts().jsonCalls).toBe(36)
    for (const name of ['getTableResources', 'getResourceById', 'saveResourceToTable', 'deleteResourceFromTable']) {
      expect(harness.databaseCalls.some(call => call.name === name)).toBe(true)
    }
    await expect(harness.api.stopHttpServer()).resolves.toEqual({ ok: true, status: 'stopped' })
    await expect(harness.api.stopHttpServer()).resolves.toEqual({ ok: true, status: 'idle' })
    expect(harness.counts().closeCalls).toBe(1)
  })
})
