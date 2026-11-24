// @vitest-environment node
import { request } from 'node:http'
import { networkInterfaces, tmpdir } from 'node:os'
import { mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { expect, test } from 'vitest'

const nodeRequire = createRequire(import.meta.url)
const Database = nodeRequire('better-sqlite3')
const { RESOURCE_TABLES } = nodeRequire('../../electron/database/resource-table-map')
const { createLanMobileHost, isLocalPeer } = nodeRequire('../../electron/lan/lan-server')
const { createLanLibraryReader } = nodeRequire('../../electron/lan/lan-library')
const { createLanCoverReader } = nodeRequire('../../electron/lan/lan-cover')
const { createLanResourceReader } = nodeRequire('../../electron/lan/lan-catalog')
const { createLanSimilarReader } = nodeRequire('../../electron/lan/lan-similar')
const { createLanDiscoveryReader } = nodeRequire('../../electron/lan/lan-discovery')
const samplePng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5h0AAAAASUVORK5CYII=',
  'base64',
)

type HttpResult = { status: number, body: any, headers: Record<string, unknown> }

function api(
  base: string,
  path: string,
  options: { code?: string, token?: string, host?: string, origin?: string, method?: string, json?: unknown } = {},
): Promise<HttpResult> {
  const json = options.json !== undefined ? JSON.stringify(options.json)
    : options.code === undefined ? undefined : JSON.stringify({ code: options.code })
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
      const chunks: Buffer[] = []
      incoming.on('data', chunk => { chunks.push(chunk) })
      incoming.on('end', () => {
        const bytes = Buffer.concat(chunks)
        resolve({
          status: incoming.statusCode ?? 0,
          body: !bytes.length ? null : incoming.headers['content-type'] === 'image/png' ? bytes : JSON.parse(bytes.toString('utf8')),
          headers: incoming.headers,
        })
      })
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
    insert('audio', '1', { name: 'One track', resourceType: 'audio', duration: { value: 72.8 } })
    insert('audio', '2', { name: 'One album', resourceType: 'audioFolder', duration: 900 })
    insert('audio', '3', { name: 'Invalid saved duration', resourceType: 'audio', duration: true })
    insert('video', '1', { name: 'Flat saved duration', resourceType: 'video', duration: 31 })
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
    expect(read({ type: 'audio', query: 'One track', page: 1 }).items)
      .toEqual([{ name: 'One track', type: 'audio', tags: [], durationSeconds: 72 }])
    expect(read({ type: 'audio', query: 'Invalid saved', page: 1 }).items)
      .toEqual([{ name: 'Invalid saved duration', type: 'audio', tags: [] }])
    expect(read({ type: 'video', query: 'Flat saved', page: 1 }).items)
      .toEqual([{ name: 'Flat saved duration', type: 'video', tags: [], durationSeconds: 31 }])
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

test('reads the saved theme pack and sanitized details for a single canonical resource', () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-detail-'))
  const databasePath = join(directory, 'library.db')
  const database = new Database(databasePath)
  try {
    for (const table of ['settings', 'website', 'audio']) {
      database.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    }
    const save = (table: string, id: string, data: object) =>
      database.prepare('INSERT OR REPLACE INTO "' + table + '" VALUES (?, ?)').run(id, JSON.stringify(data))
    const website = {
      name: 'N'.repeat(200),
      tags: ['a'.repeat(100), true, ...Array(20).fill('demo')],
      description: { value: 'D'.repeat(1100) },
      resourcePath: { value: ' HTTPS://EXAMPLE.TEST:443/library?from=phone#preview ' },
      coverPath: 'private-cover.png',
    }
    save('website', '1', website)
    save('audio', '1', { name: 'Recording', resourceType: 'audioFolder', resourcePath: 'https://example.test/' })
    save('settings', 'not-main', { appearance: { themeId: 'a' } })
    const storage = { Database, resolveDatabasePath: () => databasePath }
    const library = createLanLibraryReader({ ...storage, includeResourceReferences: true })
    const detail = createLanResourceReader(storage)
    const readList = () => library({ type: 'website', query: '', page: 1 })
    const expected = { name: 'N'.repeat(180), tags: ['a'.repeat(80), ...Array(11).fill('demo')], type: 'website' }
    expect(readList().themePack).toBe('b')
    for (const [settings, themePack] of [
      [{ appearance: { themeId: 'd' }, theme: 'a' }, 'd'],
      [{ appearance: { themeId: 'auto' } }, 'a'],
      [{ theme: 'light' }, 'a'],
      [{ theme: 'd' }, 'd'],
      [{ appearance: {}, theme: 'light' }, 'a'],
      [{ appearance: { themeId: 'custom' }, theme: 'd' }, 'b'],
    ] as const) {
      save('settings', 'main', settings)
      expect(readList().themePack).toBe(themePack)
    }
    const [{ resourceReference, ...summary }] = readList().items
    expect(summary).toEqual(expected)
    const expectedDetail = { ...expected, tags: ['a'.repeat(100), 'demo'], description: 'D'.repeat(1000) }
    expect(detail(resourceReference)).toEqual({
      ...expectedDetail,
      websiteUrl: 'https://example.test/library?from=phone#preview',
    })
    for (const resourcePath of [
      'file:///C:/private/file.html',
      'javascript:alert(1)',
      'https://user:password@example.test/',
      'https:\\\\example.test',
      'https:///example.test',
      'https://example.test/\0private',
      'not a link',
      'https://example.test/' + 'a'.repeat(2048),
    ]) {
      save('website', '1', { ...website, resourcePath })
      expect(detail(resourceReference)).toEqual(expectedDetail)
    }
    expect(detail({ ...resourceReference, type: 'audioFolder' })).toEqual({
      name: 'Recording', type: 'audioFolder', tags: [],
    })
    expect(detail({ ...resourceReference, type: 'audio' })).toBeNull()
    expect(detail({ ...resourceReference, type: 'settings' })).toBeNull()
    expect(detail({ ...resourceReference, databasePath: 'old-save.db' })).toBeNull()
    database.prepare('DELETE FROM website WHERE id = ?').run('1')
    expect(detail(resourceReference)).toBeNull()
  } finally {
    database.close()
    unlinkSync(databasePath)
    rmdirSync(directory)
  }
})

test('lists and reads saved and registered local raster sources without following other cover locations', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-cover-'))
  const data = join(directory, 'SaveData')
  const game = join(data, 'Game')
  const covers = join(game, 'Covers')
  const databasePath = join(data, 'database.db')
  const savedImage = join(covers, 'preview.png')
  const originalImage = join(directory, 'single-image.png')
  mkdirSync(covers, { recursive: true })
  writeFileSync(savedImage, samplePng)
  writeFileSync(originalImage, samplePng)
  const database = new Database(databasePath)
  try {
    for (const table of RESOURCE_TABLES) {
      database.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    }
    const insert = (table: string, id: string, data: object) =>
      database.prepare('INSERT INTO "' + table + '" VALUES (?, ?)').run(id, JSON.stringify(data))
    const binding = { stableId: 'fixture', version: 1 }
    insert('games', 'game-canonical', { name: 'Cover', resourceType: 'game', coverPath: { value: 'Game/Covers/preview.png' } })
    insert('games', 'game-outside', { name: 'Outside', coverPath: originalImage, cover: 'Game/Covers/../../../single-image.png' })
    insert('website', 'site-local', { name: 'Local icon', favicon: 'data:image/png;base64,' + samplePng.toString('base64') })
    insert('website', 'site-remote', { name: 'Remote icon', favicon: 'https://assets.example.invalid/preview.png' })
    insert('singleImage', 'image-local', { name: 'Photo', resourcePath: originalImage, storageBinding: binding })
    database.prepare('INSERT INTO games VALUES (?, ?)').run('malformed', 'not-json')

    const readLibrary = createLanLibraryReader({ Database, resolveDatabasePath: () => databasePath, includeCoverReferences: true })
    const rows = readLibrary({ query: '', type: '', page: 1 }).items
    const sources = rows.filter((row: any) => row.coverReference).map((row: any) => row.name)
    expect(sources).toEqual(['Cover', 'Local icon', 'Photo'])
    const reference = (name: string) => rows.find((row: any) => row.name === name)?.coverReference
    const scaleRequests: { width?: number; height?: number }[] = []
    const decode = (bytes: Buffer, extension: string) => {
      expect(bytes).toEqual(samplePng)
      expect(extension).toBe('.png')
      return {
        ok: true,
        size: { width: 500, height: 1000 },
        image: {
          resize: (size: { width?: number; height?: number }) => {
            scaleRequests.push(size)
            return { toPNG: () => samplePng }
          },
        },
      }
    }
    const resolveSingleImage = (stored: unknown, source: string) => {
      expect(stored).toEqual(binding)
      expect(source).toBe(originalImage)
      return { success: true, status: 'AVAILABLE', resolvedPath: source }
    }
    const readCover = createLanCoverReader({ Database, resolveDatabasePath: () => databasePath, decode, resolveSingleImage })
    expect(await readCover(reference('Cover'))).toEqual(samplePng)
    expect(await readCover(reference('Local icon'))).toEqual(samplePng)
    expect(await readCover(reference('Photo'))).toEqual(samplePng)
    expect(scaleRequests).toEqual([{ height: 320 }, { height: 320 }, { height: 320 }])
    expect(await readCover({ databasePath, id: 'game-outside', type: 'games' })).toBeNull()
    expect(await readCover({ databasePath, id: 'site-remote', type: 'website' })).toBeNull()
    expect(await readCover({ id: 'game-canonical', type: 'games', databasePath: join(directory, 'stale.db') })).toBeNull()
  } finally {
    database.close()
    for (const file of [databasePath, savedImage, originalImage]) unlinkSync(file)
    for (const folder of [covers, game, data, directory]) rmdirSync(folder)
  }
})

const adapterHost = createLanMobileHost({ readLibrary: () => { throw new Error('not active') } })
const networkAddress = adapterHost.status().interfaces[0]?.address

test.skipIf(!networkAddress)('exposes paired home ranking, category scopes and the current desktop theme', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-home-'))
  const databasePath = join(directory, 'library.db')
  const database = new Database(databasePath)
  const storage = { Database, resolveDatabasePath: () => databasePath }
  const custom = 'custom-1720000000000-abcdef01'
  const hidden = 'custom-1720000000000-abcdef02'
  let availabilityReads = 0
  let disableDuringHomeRead = false
  const saveSettings = (enabled: boolean, themeId = 'a') =>
    database.prepare("INSERT OR REPLACE INTO settings VALUES ('main', ?)").run(
      JSON.stringify({ recommendations: { enabled }, appearance: { themeId } }),
    )
  const host = createLanMobileHost({
    readLibrary: createLanLibraryReader({ ...storage, includeCoverReferences: true, includeResourceReferences: true }),
    readResource: createLanResourceReader(storage),
    readCover: () => samplePng,
    readHome: createLanDiscoveryReader({
      ...storage,
      availabilityResolver: {
        async resolveAvailabilityBatchAsync(entries: unknown[]) {
          availabilityReads += 1
          if (disableDuringHomeRead) saveSettings(false, 'd')
          return new Map(entries.map((_entry, index) => [index, 'available']))
        },
      },
    }),
    categoryFilterEnabled: true,
  })
  try {
    for (const table of RESOURCE_TABLES) {
      database.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    }
    database.exec(`
      CREATE TABLE settings (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL);
      CREATE TABLE resource_folders (id TEXT, pageId TEXT, resourceType TEXT, jsonData TEXT);
      CREATE TABLE categories (id TEXT PRIMARY KEY, kind TEXT, displayName TEXT, sortOrder INTEGER, isHidden INTEGER);
      CREATE TABLE category_members (categoryId TEXT, resourceType TEXT, resourceId TEXT,
        PRIMARY KEY (categoryId, resourceType, resourceId));
      CREATE TABLE websites_page (id TEXT PRIMARY KEY, resourceType TEXT, resourceId TEXT);
      INSERT INTO categories VALUES ('websites', 'system', '我的站点', 1, 0);
      INSERT INTO categories VALUES ('novels', 'system', '小说', 3, 0);
      INSERT INTO websites_page VALUES ('valid-legacy', 'websites', 'one');
      INSERT INTO websites_page VALUES ('stale', 'website', 'missing');
      INSERT INTO websites_page VALUES ('wrong-kind', 'games', 'two');
    `)
    const insertCategory = database.prepare('INSERT INTO categories VALUES (?, ?, ?, ?, ?)')
    insertCategory.run(custom, 'custom', '收集箱', 2, 0)
    insertCategory.run(hidden, 'custom', '隐藏分类', 4, 1)
    const member = database.prepare('INSERT INTO category_members VALUES (?, ?, ?)')
    member.run(custom, 'website', 'two')
    member.run(custom, 'video', 'one')
    member.run(custom, 'website', 'missing')
    member.run(hidden, 'website', 'one')
    const addWebsite = database.prepare('INSERT INTO website VALUES (?, ?)')
    addWebsite.run('one', JSON.stringify({
      name: 'Favorite bookmark', resourceType: 'website', resourcePath: 'https://example.test/one',
      isFavorite: true, coverPath: 'data:image/png;base64,' + samplePng.toString('base64'),
    }))
    addWebsite.run('two', JSON.stringify({ name: 'Other bookmark', resourceType: 'website', resourcePath: 'https://example.test/two' }))
    database.prepare('INSERT INTO video VALUES (?, ?)').run('one', JSON.stringify({
      name: 'Video with shared ID', resourceType: 'movie', resourcePath: 'fixture.mp4',
    }))
    saveSettings(true)

    const start = await host.start({ address: networkAddress })
    const address = start.url as string
    expect((await api(address, '/api/home')).status).toBe(401)
    expect(availabilityReads).toBe(0)
    const token = (await api(address, '/api/pair', { code: start.code })).body.token
    const home = await api(address, '/api/home', { token })
    const categories = [
      { id: 'websites', title: '我的站点', kind: 'system', count: 1, type: 'website' },
      { id: custom, title: '收集箱', kind: 'custom', count: 2 },
      { id: 'novels', title: '小说', kind: 'system', count: 0, type: 'novel' },
    ]
    expect(home.status).toBe(200)
    expect(home.body).toMatchObject({ recommendationsStatus: 'ready', categories, themePack: 'a' })
    const favorite = home.body.recommendations[0]
    expect(favorite).toEqual({
      name: 'Favorite bookmark', type: 'website', tags: [], resourceId: expect.stringMatching(/^[a-z0-9_-]{22}$/i),
      coverId: expect.stringMatching(/^[a-z0-9_-]{22}$/i),
    })
    expect((await api(address, '/api/cover/' + favorite.coverId, { token })).body).toEqual(samplePng)
    expect((await api(address, '/api/resource/' + favorite.resourceId, { token })).status).toBe(200)
    expect(JSON.stringify(home.body)).not.toContain(databasePath)
    expect(JSON.stringify(home.body)).not.toContain(samplePng.toString('base64'))

    const websites = await api(address, '/api/library?category=websites', { token })
    expect(websites.body).toMatchObject({
      total: 1, items: [favorite], homeEnabled: true, categoryFilterEnabled: true,
    })
    const customItems = await api(address, '/api/library?category=' + custom, { token })
    expect(customItems.body).toMatchObject({
      total: 2, items: [{ name: 'Other bookmark' }, { name: 'Video with shared ID' }],
    })
    expect((await api(address, '/api/library?category=' + custom + '&type=video', { token })).body)
      .toMatchObject({ total: 1, items: [{ name: 'Video with shared ID' }] })
    expect((await api(address, '/api/library?category=novels', { token })).body).toMatchObject({ total: 0, items: [] })
    expect((await api(address, '/api/library?category=' + hidden, { token })).status).toBe(404)
    expect((await api(address, '/api/library?category=websites&category=novels', { token })).status).toBe(400)
    expect((await api(address, '/api/library?category=website_page', { token })).status).toBe(400)

    disableDuringHomeRead = true
    const expectedDisabled = { recommendationsStatus: 'disabled', recommendations: [], categories, themePack: 'd' }
    expect((await api(address, '/api/home', { token })).body).toEqual(expectedDisabled)
    expect((await api(address, '/api/home', { token })).body).toEqual(expectedDisabled)
    expect(availabilityReads).toBe(2)

    disableDuringHomeRead = false
    saveSettings(true, 'b')
    database.exec('DROP TABLE resource_folders')
    expect((await api(address, '/api/home', { token })).body)
      .toEqual({ recommendationsStatus: 'unavailable', recommendations: [], categories, themePack: 'b' })
  } finally {
    await host.stop()
    database.close()
    unlinkSync(databasePath)
    rmdirSync(directory)
  }
})

test('pages dense mixed-media categories with long labels, missing covers and unknown durations', () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-visual-catalog-'))
  const databasePath = join(directory, 'library.db')
  const database = new Database(databasePath)
  const category = 'custom-1720000000000-abcdef03'
  const longName = '样例25 · 海岸慢镜－冬季潮线与山路拍摄记录 Coast Walk 2026'
  try {
    for (const table of RESOURCE_TABLES) {
      database.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    }
    database.exec(`
      CREATE TABLE categories (id TEXT PRIMARY KEY, kind TEXT, displayName TEXT, sortOrder INTEGER, isHidden INTEGER);
      CREATE TABLE category_members (categoryId TEXT, resourceType TEXT, resourceId TEXT,
        PRIMARY KEY (categoryId, resourceType, resourceId));
    `)
    database.prepare('INSERT INTO categories VALUES (?, ?, ?, ?, ?)').run(category, 'custom', '海岸纪行', 1, 0)
    const addMember = database.prepare('INSERT INTO category_members VALUES (?, ?, ?)')
    const addVideo = database.prepare('INSERT INTO video VALUES (?, ?)')
    const tags = ['海岸', '冬季', '潮线', '自然纪录', '长标题', '大字体', '无封面', '多标签']
    for (let index = 1; index <= 25; index += 1) {
      const id = String(index).padStart(2, '0')
      addVideo.run(id, JSON.stringify({
        name: index === 25 ? longName : '样例' + id,
        resourceType: 'video',
        tags: index === 25 ? tags : ['海岸'],
        duration: index === 25 ? 0 : 90,
      }))
      addMember.run(category, 'video', id)
    }
    addVideo.run('outside', JSON.stringify({ name: '样例00 · 其他分类', resourceType: 'video', tags: ['海岸'] }))
    database.prepare('INSERT INTO audio VALUES (?, ?)').run('25', JSON.stringify({
      name: '样例26 · 浪声', resourceType: 'audio', duration: { value: 36 }, tags: ['海岸'],
    }))
    addMember.run(category, 'audio', '25')
    const read = createLanLibraryReader({
      Database,
      resolveDatabasePath: () => databasePath,
      includeCoverReferences: true,
    })
    const first = read({ category, type: '', query: '', page: 1 })
    expect(first).toMatchObject({ total: 26, pageSize: 24, page: 1 })
    expect(first.items).toHaveLength(24)
    expect(first.items[0].name).toBe('样例01')
    expect(first.items.at(-1).name).toBe('样例24')
    expect(read({ category, type: '', query: '', page: 2 })).toMatchObject({
      total: 26,
      page: 2,
      items: [
        { name: longName, type: 'video', tags },
        { name: '样例26 · 浪声', type: 'audio', durationSeconds: 36 },
      ],
    })
    const filtered = read({ category, type: 'video', query: 'COAST WALK', page: 1, tag: '冬季' })
    expect(filtered.items).toEqual([{ name: longName, type: 'video', tags }])
    expect(read({ category, type: 'video', query: 'COAST WALK', page: 1, tag: '冬' }).items).toEqual([])
  } finally {
    database.close()
    unlinkSync(databasePath)
    rmdirSync(directory)
  }
})

test('filters tags exactly with legacy fallback and uses the indexed identities once migrated', () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-tag-'))
  const databasePath = join(directory, 'library.db')
  const database = new Database(databasePath)
  try {
    for (const table of RESOURCE_TABLES) {
      database.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    }
    const insert = (id: string, name: string, tags: unknown) =>
      database.prepare('INSERT INTO website VALUES (?, ?)').run(id, JSON.stringify({ name, tags }))
    const longTag = '标'.repeat(94)
    insert('one', 'Alpha', ['ＳＣＩ  ＦＩ', 'Sci Fi', longTag])
    insert('two', 'Beta', ['Sci Fi bonus'])
    insert('three', 'Gamma', '["Sci Fi"]')
    const storage = { Database, resolveDatabasePath: () => databasePath }
    const read = createLanLibraryReader(storage)
    const detail = createLanResourceReader(storage)
    const list = (tag: string) => read({ type: 'website', query: '', page: 1, tag })
    const detailFor = (id: string) => detail({ id, type: 'website', databasePath })
    expect(list('sci fi')).toMatchObject({ total: 1, items: [{ name: 'Alpha' }] })
    expect(list('sci').total).toBe(0)
    expect(list(longTag)).toMatchObject({ total: 1, items: [{ name: 'Alpha' }] })
    expect(detailFor('one').tags).toEqual(['ＳＣＩ  ＦＩ', longTag])
    expect(detailFor('three').tags).toEqual([])

    database.exec(`
      CREATE TABLE resource_tags (
        entityKind TEXT, resourceType TEXT, resourceId TEXT, tagDisplay TEXT, tagCanonical TEXT,
        PRIMARY KEY (entityKind, resourceType, resourceId, tagCanonical)
      );
      INSERT INTO resource_tags VALUES ('folder', 'website', 'one', 'Sci Fi', 'sci fi');
      INSERT INTO resource_tags VALUES ('resource', 'other', 'one', 'Sci Fi', 'sci fi');
      INSERT INTO resource_tags VALUES ('resource', 'website', 'two', 'Sci Fi', 'sci fi');
    `)
    expect(list('ＳＣＩ  ＦＩ')).toMatchObject({ total: 1, items: [{ name: 'Beta' }] })
    expect(detailFor('one').tags).toEqual([])
    expect(detailFor('two').tags).toEqual(['Sci Fi'])
    expect(read({ type: 'website', query: 'Alpha', page: 1, tag: 'sci fi' }).total).toBe(0)
    expect(() => list(' ')).toThrow('INVALID_TAG')
  } finally {
    database.close()
    unlinkSync(databasePath)
    rmdirSync(directory)
  }
})

test.skipIf(!networkAddress)('publishes shared-tag recommendations with live opaque handles and respects the desktop setting', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'myhub-lan-similar-'))
  const databasePath = join(directory, 'library.db')
  const database = new Database(databasePath)
  let currentPath = databasePath
  let availabilityReads = 0
  let disableDuringRead = false
  const storage = { Database, resolveDatabasePath: () => currentPath }
  const saveSettings = (enabled: boolean) => database.prepare("INSERT OR REPLACE INTO settings VALUES ('main', ?)").run(
    JSON.stringify({ recommendations: { enabled } }),
  )
  const readSimilar = createLanSimilarReader({
    ...storage,
    availabilityResolver: {
      async resolveAvailabilityBatchAsync(entries: Array<{ resourcePath: string }>) {
        availabilityReads += 1
        expect(entries.map(entry => entry.resourcePath).sort()).toEqual(['https://example.test/matching-a', 'https://example.test/matching-b'])
        if (disableDuringRead) saveSettings(false)
        return new Map(entries.map((_entry, index) => [index, 'available']))
      },
    },
  })
  let rejectSimilar = false
  const host = createLanMobileHost({
    readLibrary: createLanLibraryReader({ ...storage, includeCoverReferences: true, includeResourceReferences: true }),
    readResource: createLanResourceReader(storage),
    readSimilar: (reference: unknown) => {
      if (rejectSimilar) throw new Error('Fake unavailable recommendation engine')
      return readSimilar(reference)
    },
    readCover: () => samplePng,
    tagFilterEnabled: true,
  })
  try {
    for (const table of RESOURCE_TABLES) {
      database.exec('CREATE TABLE "' + table + '" (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL)')
    }
    database.exec(`
      CREATE TABLE settings (id TEXT PRIMARY KEY, jsonData TEXT NOT NULL);
      CREATE TABLE resource_folders (id TEXT, pageId TEXT, resourceType TEXT, jsonData TEXT);
    `)
    const insert = (id: string, name: string, tags: string[], other = {}) =>
      database.prepare('INSERT INTO website VALUES (?, ?)').run(id, JSON.stringify({
        name, tags, resourceType: 'website', resourcePath: 'https://example.test/' + id, ...other,
      }))
    insert('source', 'Current bookmark', ['Sci Fi', 'RPG'])
    insert('matching-a', 'One shared tag', ['Sci Fi'])
    insert('matching-b', 'Two shared tags', ['ＳＣＩ ＦＩ', 'RPG'], { coverPath: 'SavedCover.png' })
    insert('unrelated', 'Unrelated favorite', ['Sci Fi bonus'], { isFavorite: true })
    saveSettings(true)

    const start = await host.start({ address: networkAddress })
    const address = start.url as string
    const token = (await api(address, '/api/pair', { code: start.code })).body.token
    const list = await api(address, '/api/library?tag=' + encodeURIComponent('ＳＣＩ  ＦＩ'), { token })
    expect(list.body).toMatchObject({ total: 3, tagFilterEnabled: true, similarEnabled: true })
    const source = list.body.items.find((item: { name: string }) => item.name === 'Current bookmark')
    const bestMatch = list.body.items.find((item: { name: string }) => item.name === 'Two shared tags')
    const endpoint = '/api/resource/' + source.resourceId
    expect((await api(address, endpoint, { token })).body).toMatchObject({ tagFilterEnabled: true, similarEnabled: true })
    expect(availabilityReads).toBe(0)
    expect((await api(address, '/api/library?tag=one&tag=two', { token })).status).toBe(400)
    expect((await api(address, endpoint + '/similar')).status).toBe(401)
    expect((await api(address, '/api/resource/AAAAAAAAAAAAAAAAAAAAAA/similar', { token })).status).toBe(404)
    const response = await api(address, endpoint + '/similar', { token })
    expect(response.status).toBe(200)
    expect(response.body.items[0]).toEqual(bestMatch)
    expect(response.body.items.map((item: { name: string }) => item.name)).toEqual(['Two shared tags', 'One shared tag'])
    expect(response.body.items[0].resourceId).toMatch(/^[a-z0-9_-]{22}$/i)
    expect(JSON.stringify(response.body)).not.toContain(databasePath)
    expect(JSON.stringify(response.body)).not.toContain('matching-b')
    expect((await api(address, '/api/resource/' + response.body.items[0].resourceId, { token })).status).toBe(200)

    disableDuringRead = true
    expect((await api(address, endpoint + '/similar', { token })).body).toEqual({ items: [] })
    expect((await api(address, endpoint + '/similar', { token })).body).toEqual({ items: [] })
    expect(availabilityReads).toBe(2)
    saveSettings(true)
    rejectSimilar = true
    expect((await api(address, endpoint + '/similar', { token })).status).toBe(503)
    expect((await api(address, endpoint, { token })).status).toBe(200)
    rejectSimilar = false
    currentPath = join(directory, 'other.db')
    expect((await api(address, endpoint + '/similar', { token })).status).toBe(404)
  } finally {
    await host.stop()
    database.close()
    unlinkSync(databasePath)
    rmdirSync(directory)
  }
})

test.skipIf(!networkAddress)('details require an explicit request and a live pairing while covers remain compatible', async () => {
  const reference = { id: 'raw-row-id', type: 'website', databasePath: 'synthetic-library.db' }
  const summary = { name: 'Web bookmark', type: 'website', tags: ['demo'] }
  const details = { ...summary, description: 'Fixture description', websiteUrl: 'https://example.test/' }
  let detailReads = 0
  const host = createLanMobileHost({
    readLibrary: () => ({
      items: [{ ...summary, resourceReference: reference, coverReference: reference }],
      total: 1,
      page: 1,
      pageSize: 24,
      themePack: 'd',
    }),
    readResource: (source: typeof reference) => {
      expect(source).toEqual(reference)
      detailReads += 1
      return { ...details, raw: reference }
    },
    readCover: () => samplePng,
  })
  try {
    const start = await host.start({ address: networkAddress })
    const address = start.url as string
    const token = (await api(address, '/api/pair', { code: start.code })).body.token
    const listing = await api(address, '/api/library', { token })
    const [{ resourceId, coverId }] = listing.body.items
    expect(resourceId).toMatch(/^[a-z0-9_-]{22}$/i)
    expect(listing.body).toEqual({
      items: [{ ...summary, resourceId, coverId }],
      total: 1,
      page: 1,
      pageSize: 24,
      themePack: 'd',
    })
    expect(detailReads).toBe(0)
    const endpoint = '/api/resource/' + resourceId
    expect((await api(address, endpoint)).status).toBe(401)
    expect((await api(address, endpoint, { token, origin: address })).status).toBe(403)
    expect((await api(address, endpoint, { token, host: 'different-host.test' })).status).toBe(403)
    expect((await api(address, endpoint, { token, method: 'POST' })).status).toBe(405)
    expect((await api(address, endpoint + '?path=raw-row-id', { token })).status).toBe(404)
    expect((await api(address, '/api/resource/raw-row-id', { token })).status).toBe(404)
    expect(detailReads).toBe(0)
    const result = await api(address, endpoint, { token })
    expect(result.status).toBe(200)
    expect(result.body).toEqual(details)
    expect(detailReads).toBe(1)
    expect((await api(address, '/api/cover/' + coverId, { token })).body).toEqual(samplePng)
    expect((await api(address, '/api/library', { token })).body).toEqual(listing.body)
    expect((await api(address, '/api/unpair', { token, method: 'POST' })).status).toBe(200)
    expect((await api(address, endpoint, { token })).status).toBe(401)
    const newToken = (await api(address, '/api/pair', { code: host.renewCode().code })).body.token
    expect((await api(address, endpoint, { token: newToken })).status).toBe(404)
  } finally {
    await host.stop()
  }
})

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

test.skipIf(!networkAddress)('serves opaque PNG covers only to the session that received the resource', async () => {
  const reference = { id: 'opaque-resource-id', type: 'games', databasePath: 'owned-synthetic-library' }
  const host = createLanMobileHost({
    readLibrary: () => ({
      items: [
        { name: 'Cover', type: 'games', tags: ['demo'], coverReference: reference },
        { name: 'No cover', type: 'games', tags: [] },
        { name: 'Missing', type: 'games', tags: [], coverReference: { ...reference, id: 'missing' } },
      ],
      total: 3,
      page: 1,
      pageSize: 24,
    }),
    readCover: (source: typeof reference) => source.id === reference.id ? samplePng : null,
  })
  try {
    const start = await host.start({ address: networkAddress })
    const address = start.url as string
    const token = (await api(address, '/api/pair', { code: start.code })).body.token
    const listing = (await api(address, '/api/library', { token })).body
    const [cover, none, missing] = listing.items
    expect(cover.coverId).toMatch(/^[a-z0-9_-]{22}$/i)
    expect(cover).toEqual({ name: 'Cover', type: 'games', tags: ['demo'], coverId: cover.coverId })
    expect(none).toEqual({ name: 'No cover', type: 'games', tags: [] })
    expect(JSON.stringify(listing)).not.toContain(reference.databasePath)
    const file = '/api/cover/' + cover.coverId
    expect((await api(address, file)).status).toBe(401)
    expect((await api(address, file, { token, origin: address })).status).toBe(403)
    expect((await api(address, file + '?path=anything', { token })).status).toBe(404)
    const preview = await api(address, file, { token })
    expect(preview.status).toBe(200)
    expect(preview.headers['content-type']).toBe('image/png')
    expect(preview.body).toEqual(samplePng)
    expect((await api(address, '/api/cover/' + missing.coverId, { token })).status).toBe(404)
    expect((await api(address, '/api/library', { token })).body.items[0].coverId).toBe(cover.coverId)
    expect((await api(address, '/api/unpair', { token, method: 'POST' })).status).toBe(200)
    expect((await api(address, file, { token })).status).toBe(401)
    const newToken = (await api(address, '/api/pair', { code: host.renewCode().code })).body.token
    expect((await api(address, file, { token: newToken })).status).toBe(404)
  } finally {
    await host.stop()
  }
})

test.skipIf(!networkAddress)('restricts phone actions to granted resource handles and aborts playback on unpair', async () => {
  const resource = { name: 'Synthetic track', type: 'audio', tags: [] }
  const reference = { id: 'test-track', type: 'audio', databasePath: 'isolated-test' }
  let favorite = false
  let mutations = 0
  let mediaStarted: () => void
  let mediaAborted: () => void
  const started = new Promise<void>(resolve => { mediaStarted = resolve })
  let mediaFinished: (wasAborted: boolean) => void
  const finished = new Promise<boolean>(resolve => { mediaFinished = resolve })
  const aborted = new Promise<void>(resolve => { mediaAborted = resolve })
  const host = createLanMobileHost({
    readLibrary: ({ favoriteOnly }: { favoriteOnly?: boolean }) => {
      const items = !favoriteOnly || favorite ? [{ ...resource, durationSeconds: 72, resourceReference: reference }] : []
      return { items, total: items.length, page: 1, pageSize: 24 }
    },
    readResource: () => resource,
    readFavorite: () => favorite,
    setFavorite: (target: typeof reference, value: boolean) => {
      expect(target).toEqual(reference)
      favorite = value
      mutations += 1
      return { favorite }
    },
    readMediaKind: () => 'audio',
    serveMedia: ({ reference: target, signal, request: incoming, response }: {
      reference: typeof reference,
      signal: AbortSignal,
      request: import('node:http').IncomingMessage,
      response: import('node:http').ServerResponse,
    }) => new Promise<boolean>(resolve => {
      expect(target).toEqual(reference)
      if (incoming.method === 'HEAD') {
        response.once('close', () => {
          mediaFinished(signal.aborted)
          resolve(true)
        })
        response.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': 64 })
        response.end()
        return
      }
      signal.addEventListener('abort', () => {
        mediaAborted()
        response.destroy()
        resolve(true)
      }, { once: true })
      mediaStarted()
    }),
  })
  try {
    const initial = await host.start({ address: networkAddress })
    const address = initial.url as string
    const token = (await api(address, '/api/pair', { code: initial.code })).body.token
    const list = await api(address, '/api/library', { token })
    expect(list.body.favoritesEnabled).toBe(true)
    expect(list.body.items[0].durationSeconds).toBe(72)
    const endpoint = '/api/resource/' + list.body.items[0].resourceId
    expect((await api(address, endpoint, { token })).body).toEqual({
      ...resource, favorite: false, mediaKind: 'audio',
    })
    const favorites = () => api(address, '/api/library?favorite=1', { token })
    expect((await favorites()).body.total).toBe(0)
    const put = { method: 'PUT', json: { favorite: true } }
    expect((await api(address, endpoint + '/favorite', put)).status).toBe(401)
    expect((await api(address, endpoint + '/favorite', { ...put, token, origin: address })).status).toBe(403)
    expect((await api(address, endpoint + '/favorite', { ...put, token, json: { favorite: 'true' } })).status).toBe(400)
    expect((await api(address, '/api/resource/AAAAAAAAAAAAAAAAAAAAAA/favorite', { ...put, token })).status).toBe(404)
    expect(mutations).toBe(0)
    expect((await api(address, endpoint + '/favorite', { ...put, token })).body).toEqual({ favorite: true })
    expect((await favorites()).body.total).toBe(1)
    expect((await api(address, endpoint + '/favorite', { ...put, token, json: { favorite: false } })).body)
      .toEqual({ favorite: false })
    expect((await favorites()).body.total).toBe(0)
    expect((await api(address, endpoint + '/media')).status).toBe(401)
    expect((await api(address, endpoint + '/media?path=private', { token })).status).toBe(404)

    expect((await api(address, endpoint + '/media', { token, method: 'HEAD' })).status).toBe(200)
    expect(await finished).toBe(false)
    const interrupted = api(address, endpoint + '/media', { token }).catch(error => error)
    await started
    expect((await api(address, '/api/unpair', { method: 'POST', token })).status).toBe(200)
    await aborted
    expect(await interrupted).toBeInstanceOf(Error)
    expect((await api(address, endpoint + '/media', { token })).status).toBe(401)
  } finally {
    await host.stop()
  }
})
