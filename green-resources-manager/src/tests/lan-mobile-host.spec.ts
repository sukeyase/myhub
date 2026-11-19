// @vitest-environment node
import { request } from 'node:http'
import { networkInterfaces, tmpdir } from 'node:os'
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { expect, test } from 'vitest'

const nodeRequire = createRequire(import.meta.url)
const Database = nodeRequire('better-sqlite3')
const { RESOURCE_TABLES } = nodeRequire('../../electron/database/resource-table-map')
const { createLanMobileHost, isLocalPeer } = nodeRequire('../../electron/lan/lan-server')
const { createLanLibraryReader } = nodeRequire('../../electron/lan/lan-library')

type HttpResult = { status: number, body: any, headers: Record<string, unknown> }

function api(
  base: string,
  path: string,
  options: { code?: string, token?: string, host?: string, origin?: string, method?: string } = {},
): Promise<HttpResult> {
  const json = options.code === undefined ? undefined : JSON.stringify({ code: options.code })
  const headers: Record<string, string | number> = {}
  if (json) {
    headers['Content-Type'] = 'application/json'
    headers['Content-Length'] = Buffer.byteLength(json)
  }
  if (options.token) headers.Authorization = 'Bearer ' + options.token
  if (options.host) headers.Host = options.host
  if (options.origin) headers.Origin = options.origin
  return new Promise((resolve, reject) => {
    const outgoing = request(new URL(path, base), { method: options.method ?? (json ? 'POST' : 'GET'), headers }, incoming => {
      let content = ''
      incoming.setEncoding('utf8')
      incoming.on('data', chunk => { content += chunk })
      incoming.on('end', () => resolve({
        status: incoming.statusCode ?? 0,
        body: JSON.parse(content),
        headers: incoming.headers,
      }))
      incoming.on('error', reject)
    })
    outgoing.on('error', reject)
    outgoing.end(json)
  })
}

test('only accepts IPv4 peers belonging to the selected private subnet', () => {
  // 192.168.20.0/24
  const adapter = { mask: 0xffffff00 | 0, subnet: 0xc0a81400 | 0 }
  expect(isLocalPeer('192.168.20.105', adapter)).toBe(true)
  expect(isLocalPeer('192.168.21.105', adapter)).toBe(false)
  expect(isLocalPeer('::ffff:192.168.20.105', adapter)).toBe(false)
  expect(isLocalPeer('127.0.0.1', adapter)).toBe(false)
})

test('projects only bounded, authorized-scope resource metadata from read-only SQLite', () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-catalog-'))
  const databasePath = join(directory, 'library.db')
  const database = new Database(databasePath)
  try {
    for (const table of RESOURCE_TABLES) {
      database.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    }
    const insert = (table: string, id: string, data: object) =>
      database.prepare('INSERT INTO "' + table + '" VALUES (?, ?)').run(id, JSON.stringify(data))
    insert('games', '1', {
      name: 'Lan Catalog Game',
      resourceType: 'game',
      resourcePath: 'synthetic-no-exposure.exe',
      coverPath: 'synthetic-no-exposure.png',
      tags: ['demo', { ignore: true }, 'a'.repeat(150)],
    })
    insert('audio', '1', { name: 'One track', resourceType: 'audio' })
    insert('audio', '2', { name: 'One album', resourceType: 'audioFolder' })
    insert('website', '1', { name: 'Legacy website' })
    for (let i = 0; i < 25; i += 1) {
      insert('website', 'page' + i, { name: 'Page ' + i })
    }
    database.prepare('INSERT INTO website VALUES (?, ?)').run('bad-json', 'malformed')
    database.prepare('INSERT INTO website VALUES (?, ?)').run('unexpected-type', '{"resourceType":"game","name":"Do not include"}')
    let openedReadOnly = false
    function ReadOnlyDatabase(filename: string, options: { readonly?: boolean, fileMustExist?: boolean }) {
      openedReadOnly = options.readonly === true && options.fileMustExist === true
      return new Database(filename, options)
    }
    const read = createLanLibraryReader({ Database: ReadOnlyDatabase, resolveDatabasePath: () => databasePath })

    expect(read({ type: '', query: 'CATALOG GAME', page: 1 })).toEqual({
      items: [{ name: 'Lan Catalog Game', type: 'games', tags: ['demo', 'a'.repeat(80)] }],
      total: 1,
      page: 1,
      pageSize: 24,
    })
    expect(openedReadOnly).toBe(true)
    expect(read({ type: 'website', query: '', page: 2 })).toMatchObject({
      total: 26,
      page: 2,
      items: [{ type: 'website' }, { type: 'website' }],
    })
    expect(read({ type: 'audioFolder', query: '', page: 1 }).items)
      .toEqual([{ name: 'One album', type: 'audioFolder', tags: [] }])
    expect(() => read({ type: 'settings', query: '', page: 1 })).toThrow('INVALID_RESOURCE_TYPE')
    expect(read({ type: '', query: '%', page: 1 }).total).toBe(0)
  } finally {
    database.close()
    unlinkSync(databasePath)
    rmdirSync(directory)
  }
})

const adapterHost = createLanMobileHost({ readLibrary: () => { throw new Error('not active') } })
const networkAddress = adapterHost.status().interfaces[0]?.address

test('private IPv4 admission rejects loopback and unconfigured addresses', async () => {
  const host = createLanMobileHost({
    getInterfaces: () => ({}),
    readLibrary: () => { throw new Error('not active') },
  })
  expect(host.status()).toEqual({ ok: true, enabled: false, interfaces: [] })
  expect(await host.start({ address: '127.0.0.1' })).toEqual({ ok: false, error: 'INTERFACE_UNAVAILABLE' })
  expect(await host.start({ address: '192.168.0.9' })).toEqual({ ok: false, error: 'INTERFACE_UNAVAILABLE' })
  expect(host.renewCode()).toEqual({ ok: false, error: 'LAN_DISABLED' })
})

test.skipIf(!networkAddress)('native HTTP pairing, filters, origin gates, session expiry and revocation on the selected IPv4 listener', async () => {
  let now = 1
  const observed: unknown[] = []
  const host = createLanMobileHost({
    getInterfaces: networkInterfaces,
    now: () => now,
    readLibrary: (filter: { page: number }) => {
      observed.push(filter)
      return { items: [{ name: 'Synthetic', type: 'games', tags: [] }], total: 25, page: filter.page, pageSize: 24 }
    },
  })
  try {
    expect(host.status().enabled).toBe(false)
    const initial = await host.start({ address: networkAddress })
    expect(initial).toMatchObject({ ok: true, enabled: true, connectedDevices: 0 })
    expect(initial.code).toMatch(/^\d{6}$/)
    expect(new URL(initial.url).hostname).toBe(networkAddress)
    const address = initial.url as string
    expect((await api(address, '/')).status).toBe(404)
    expect((await api(address, '/api/library')).status).toBe(401)
    expect((await api(address, '/api/pair', { code: initial.code, origin: address })).status).toBe(403)
    expect((await api(address, '/api/pair', { code: initial.code, host: 'example.invalid' })).status).toBe(403)

    const renewed = host.renewCode()
    expect(renewed.code).not.toBe(initial.code)
    for (let count = 0; count < 8; count += 1) {
      expect((await api(address, '/api/pair', { code: initial.code })).body.error).toBe('INVALID_CODE')
    }
    expect((await api(address, '/api/pair', { code: renewed.code })).body.error).toBe('RATE_LIMITED')
    expect(host.status().code).toBeUndefined()
    const replaced = host.renewCode()
    now = replaced.codeExpiresAt
    expect(host.status().code).toBeUndefined()
    expect((await api(address, '/api/pair', { code: replaced.code })).body.error).toBe('CODE_UNAVAILABLE')
    const fresh = host.renewCode()
    const paired = await api(address, '/api/pair', { code: fresh.code })
    expect(paired).toMatchObject({ status: 200, body: { ok: true } })
    const token = paired.body.token
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(paired.headers['set-cookie']).toBeUndefined()
    expect(paired.headers['access-control-allow-origin']).toBeUndefined()
    expect(host.status().code).toBeUndefined()
    expect(host.status().connectedDevices).toBe(1)
    expect((await api(address, '/api/pair', { code: fresh.code })).body.error).toBe('CODE_UNAVAILABLE')

    expect((await api(address, '/api/library?type=games&q=hello&page=2', { token })).body).toEqual({
      items: [{ name: 'Synthetic', type: 'games', tags: [] }], total: 25, page: 2, pageSize: 24,
    })
    expect(observed).toEqual([{ type: 'games', query: 'hello', page: 2, pageSize: 24 }])
    expect((await api(address, '/api/library?page=0', { token })).status).toBe(400)
    expect((await api(address, '/api/library?type=settings', { token })).status).toBe(400)
    expect((await api(address, '/api/unpair', { method: 'POST', token })).body).toEqual({ ok: true })
    expect((await api(address, '/api/library', { token })).status).toBe(401)
    expect(host.status().connectedDevices).toBe(0)

    const final = host.renewCode()
    const replacementToken = (await api(address, '/api/pair', { code: final.code })).body.token
    now += 12 * 60 * 60 * 1000
    expect((await api(address, '/api/library', { token: replacementToken })).status).toBe(401)
    expect(host.status().connectedDevices).toBe(0)
    await host.stop()
    expect(host.status().enabled).toBe(false)
    await expect(api(address, '/api/library', { token })).rejects.toThrow()
  } finally {
    await host.stop()
  }
})

test.skipIf(!networkAddress)('a stop issued while the interface is binding cancels start', async () => {
  const host = createLanMobileHost({ readLibrary: () => { throw new Error('not active') } })
  try {
    const starting = host.start({ address: networkAddress })
    const stopping = host.stop()
    expect(await starting).toEqual({ ok: false, error: 'LAN_BUSY' })
    expect(await stopping).toMatchObject({ ok: true, enabled: false })
    expect(host.status().url).toBeUndefined()
  } finally {
    await host.stop()
  }
})
