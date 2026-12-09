// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import Database from 'better-sqlite3'
import type {
  MediaGroupReadMembersInput,
  MediaGroupReadMembersResult,
} from '../types/MediaGroup'
import { makeTrustedSender } from './helpers/trusted-sender'

const require = createRequire(import.meta.url)
const handlers = require('../../electron/ipc/media-group-handlers') as {
  registerMediaGroupIpcHandlers(ipcMain: IpcHarness, lifecycleCallbacks: Record<string, unknown>): void
  __setDbFactory(factory: () => Database.Database): void
  __resetDbFactory(): void
  setGetAllWindows(factory: (() => unknown[]) | null): void
}
const senderValidation = require('../../electron/utils/validate-sender-frame') as {
  configureSenderValidation(options: { isDev: boolean; indexPath: string }): void
}
const trustedWebContents = require('../../electron/utils/trusted-webcontents') as {
  registerTrustedWebContents(sender: Sender, role: string, pageSpec?: { type?: string; path?: string }): boolean
  unregisterTrustedWebContents(sender: Sender): boolean
}

type Sender = { id: number; isDestroyed: () => boolean }
type TestEvent = { sender: Sender; senderFrame: { parent: unknown; url: string } }
type RegisteredHandler = (event: TestEvent, input?: unknown) => unknown
type IpcHarness = {
  handle(channel: string, handler: RegisteredHandler): void
  handlers: Record<string, RegisteredHandler>
  channels: string[]
}
type SqlEvent = { operation: string; sql?: string; inTransaction: boolean }
type ObserveOptions = {
  throwOnPrepare?: (sql: string) => boolean
  prepareError?: Error
  closeError?: Error
}
type TracedDatabase = {
  raw: Database.Database
  db: Database.Database
  events: SqlEvent[]
  closeCalls: number
}

const TEST_INDEX_PATH = 'C:\\test\\dist\\index.html'
const TEST_INDEX_URL = 'file:///C:/test/dist/index.html'
const TEST_VIDEO_PATH = 'C:\\test\\dist\\video-player.html'
const TEST_VIDEO_URL = 'file:///C:/test/dist/video-player.html'
const TEST_PET_PATH = 'C:\\test\\dist\\pet.html'
const TEST_PET_URL = 'file:///C:/test/dist/pet.html'
const FIXTURE_TIME = '2026-10-07T00:00:00.000Z'
const RESOURCE_TABLES = new Set([
  'games', 'manga', 'audio', 'novel', 'video', 'software',
  'website', 'singleImage', 'other', 'videoFolder',
])

const migrations = [
  require('../../electron/database/migrations/migrations/001-initial-baseline'),
  require('../../electron/database/migrations/migrations/002-resource-activity'),
  require('../../electron/database/migrations/migrations/003-resource-folders'),
  require('../../electron/database/migrations/migrations/004-category-registry'),
  require('../../electron/database/migrations/migrations/005-folder-parent-index'),
  require('../../electron/database/migrations/migrations/006-media-groups'),
] as Array<{ up(db: Database.Database): void }>

let factoryCalls = 0
let ownedDatabases: TracedDatabase[] = []
let registeredSenders: Sender[] = []
let broadcastCalls: Array<{ channel: string; payload: unknown }> = []
let nextExplicitSenderId = 96000

function createMemoryDatabase(): Database.Database {
  const db = new Database(':memory:')
  try {
    db.pragma('foreign_keys = ON')
    for (const migration of migrations) migration.up(db)
    return db
  } catch (error) {
    if (db.open) db.close()
    throw error
  }
}

function observeDatabase(raw: Database.Database, options: ObserveOptions = {}): TracedDatabase {
  const events: SqlEvent[] = []
  const state = { closeCalls: 0 }
  const db = new Proxy(raw, {
    get(target, property) {
      if (property === 'prepare') {
        return (sql: string) => {
          const statementSql = String(sql)
          events.push({ operation: 'prepare', sql: statementSql, inTransaction: target.inTransaction })
          if (options.throwOnPrepare?.(statementSql)) throw options.prepareError ?? new Error('private query failure')
          const statement = target.prepare(statementSql)
          return new Proxy(statement, {
            get(statementTarget, method) {
              const value = Reflect.get(statementTarget, method, statementTarget)
              if (method === 'get' || method === 'all' || method === 'run') {
                return (...args: unknown[]) => {
                  events.push({ operation: String(method), sql: statementSql, inTransaction: target.inTransaction })
                  return (value as (...values: unknown[]) => unknown).apply(statementTarget, args)
                }
              }
              return typeof value === 'function' ? value.bind(statementTarget) : value
            },
          })
        }
      }
      if (property === 'transaction') {
        return (...args: unknown[]) => {
          events.push({ operation: 'transaction-create', inTransaction: target.inTransaction })
          const transaction = (target.transaction as unknown as (...values: unknown[]) => (...values: unknown[]) => unknown)
            .apply(target, args)
          return (...values: unknown[]) => {
            events.push({ operation: 'transaction-run', inTransaction: target.inTransaction })
            return transaction(...values)
          }
        }
      }
      if (property === 'close') {
        return () => {
          state.closeCalls += 1
          const result = target.close()
          if (options.closeError) throw options.closeError
          return result
        }
      }
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  return {
    raw,
    db: db as Database.Database,
    events,
    get closeCalls() { return state.closeCalls },
  }
}

function insertGroup(db: Database.Database, groupId: string, pageId = 'games', version = 0): void {
  db.prepare(
    'INSERT INTO media_groups (id, pageId, canonicalGroupKey, displayName, version, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(groupId, pageId, pageId + '::' + groupId, 'Fixture ' + groupId, version, FIXTURE_TIME, FIXTURE_TIME)
}

function insertMember(
  db: Database.Database,
  input: {
    memberId: string
    groupId: string
    resourceType: string
    resourceId: string
    role?: string
    sortOrder?: number
  },
): void {
  db.prepare(
    'INSERT INTO media_group_members (id, groupId, resourceType, resourceId, role, sortOrder, addedAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    input.memberId,
    input.groupId,
    input.resourceType,
    input.resourceId,
    input.role ?? 'gallery',
    input.sortOrder ?? 0,
    FIXTURE_TIME,
    FIXTURE_TIME,
  )
}

function insertResource(db: Database.Database, tableName: string, id: string, payload: unknown): void {
  if (!RESOURCE_TABLES.has(tableName)) throw new Error('Invalid fixture resource table')
  const jsonData = typeof payload === 'string' ? payload : JSON.stringify(payload)
  db.prepare('INSERT INTO "' + tableName + '" (id, jsonData, timestamp) VALUES (?, ?, ?)')
    .run(id, jsonData, FIXTURE_TIME)
}

function installDbFactory(
  seed: (db: Database.Database) => void = () => undefined,
  options: ObserveOptions = {},
): void {
  handlers.__setDbFactory(() => {
    factoryCalls += 1
    const raw = createMemoryDatabase()
    try {
      seed(raw)
    } catch (error) {
      if (raw.open) raw.close()
      throw error
    }
    const traced = observeDatabase(raw, options)
    ownedDatabases.push(traced)
    return traced.db
  })
}

function mockIpcMain(): IpcHarness {
  const handlersByChannel: Record<string, RegisteredHandler> = {}
  const channels: string[] = []
  return {
    handle(channel, handler) {
      if (Object.prototype.hasOwnProperty.call(handlersByChannel, channel)) {
        throw new Error('Duplicate IPC handler registration')
      }
      handlersByChannel[channel] = handler
      channels.push(channel)
    },
    handlers: handlersByChannel,
    channels,
  }
}

function registerHandlers(): IpcHarness {
  const ipc = mockIpcMain()
  handlers.registerMediaGroupIpcHandlers(ipc, {})
  return ipc
}

function appEvent(
  role: 'main' | 'folder' = 'main',
  url = role === 'folder' ? TEST_INDEX_URL + '#/folder/fixture' : TEST_INDEX_URL,
  parent: unknown = null,
): TestEvent {
  const sender = makeTrustedSender({ role })
  registeredSenders.push(sender)
  return { sender, senderFrame: { parent, url } }
}

function boundAuxiliaryEvent(
  role: 'video' | 'pet',
  id: number,
  path: string,
  url: string,
): TestEvent {
  const sender: Sender = { id, isDestroyed: () => false }
  if (!trustedWebContents.registerTrustedWebContents(sender, role, { type: role, path })) {
    throw new Error('Fixture trusted sender registration failed')
  }
  registeredSenders.push(sender)
  return { sender, senderFrame: { parent: null, url } }
}

async function callRead(
  ipc: IpcHarness,
  event: TestEvent,
  input: unknown,
): Promise<MediaGroupReadMembersResult> {
  const handler = ipc.handlers['media-group-read-members']
  if (!handler) throw new Error('Expected registered media-group-read-members handler')
  return await handler(event, input) as MediaGroupReadMembersResult
}

function queryEvents(database: TracedDatabase): SqlEvent[] {
  return database.events.filter(event => event.operation === 'get' || event.operation === 'all')
}

function resourceReadEvents(database: TracedDatabase): SqlEvent[] {
  return queryEvents(database).filter(event =>
    /FROM\s+\"(?:games|manga|audio|novel|video|software|website|singleImage|other|videoFolder)\"/i.test(event.sql ?? ''),
  )
}

function expectNoWrites(): void {
  for (const database of ownedDatabases) {
    expect(database.events.some(event =>
      event.operation === 'run' || /\b(?:INSERT|UPDATE|DELETE|REPLACE)\b/i.test(event.sql ?? ''),
    )).toBe(false)
  }
}

function expectClosedOnce(database: TracedDatabase): void {
  expect(database.closeCalls).toBe(1)
  expect(database.raw.open).toBe(false)
}

function expectNoPrivateErrorText(result: unknown): void {
  const serialized = JSON.stringify(result)
  expect(serialized).not.toContain('PRIVATE_SQL_SENTINEL')
  expect(serialized).not.toContain('C:\\\\private\\\\SaveData')
  expect(serialized).not.toContain('SELECT secret')
}

beforeEach(() => {
  factoryCalls = 0
  ownedDatabases = []
  registeredSenders = []
  broadcastCalls = []
  senderValidation.configureSenderValidation({ isDev: false, indexPath: TEST_INDEX_PATH })
  handlers.__resetDbFactory()
  handlers.setGetAllWindows(() => [{
    isDestroyed: () => false,
    webContents: {
      send: (channel: string, payload: unknown) => broadcastCalls.push({ channel, payload }),
    },
  }])
})

afterEach(() => {
  handlers.__resetDbFactory()
  handlers.setGetAllWindows(null)
  for (const sender of registeredSenders) trustedWebContents.unregisterTrustedWebContents(sender)
  for (const database of ownedDatabases) {
    if (database.raw.open) database.raw.close()
  }
})

describe('media-group-read-members public IPC', () => {
  it('returns the real cross-page version-zero snapshot through the registered handler and core', async () => {
    const ipc = registerHandlers()
    const event = appEvent()
    const sharedId = 'shared-resource-id'
    installDbFactory(db => {
      insertGroup(db, 'group-public-cross-page', 'games', 0)
      insertResource(db, 'games', sharedId, {
        id: sharedId, resourceType: 'games', name: 'Fixture game',
        resourcePath: 'C:\\library\\game.final.ExE',
      })
      insertResource(db, 'novel', sharedId, {
        id: sharedId, resourceType: 'novel', name: { value: 'Fixture novel' },
        resourcePath: { value: 'C:\\library\\novel.part.Epub' },
      })
      insertResource(db, 'video', 'video-unique', {
        id: 'video-unique', resourceType: 'video', name: 'Fixture video',
        resourcePath: '/media/video.final.WebM',
      })
      insertResource(db, 'singleImage', 'image-unique', {
        id: 'image-unique', resourceType: 'singleImage', name: 'Fixture image',
        resourcePath: '/media/cover.JPG',
      })
      insertMember(db, {
        memberId: 'member-game', groupId: 'group-public-cross-page',
        resourceType: 'games', resourceId: sharedId, role: 'main', sortOrder: 2,
      })
      insertMember(db, {
        memberId: 'member-novel', groupId: 'group-public-cross-page',
        resourceType: 'novel', resourceId: sharedId, role: 'attachment', sortOrder: 1,
      })
      insertMember(db, {
        memberId: 'member-video', groupId: 'group-public-cross-page',
        resourceType: 'video', resourceId: 'video-unique', role: 'gallery', sortOrder: 3,
      })
      insertMember(db, {
        memberId: 'member-image', groupId: 'group-public-cross-page',
        resourceType: 'singleImage', resourceId: 'image-unique', role: 'cover', sortOrder: 0,
      })
      db.pragma('query_only = ON')
    })

    const input: MediaGroupReadMembersInput = { groupId: 'group-public-cross-page', expectedVersion: 0 }
    const result = await callRead(ipc, event, input)

    expect(result).toEqual({
      ok: true,
      data: {
        groupId: 'group-public-cross-page',
        version: 0,
        members: [
          {
            memberId: 'member-image', resourceType: 'singleImage', resourceId: 'image-unique',
            role: 'cover', sortOrder: 0, status: 'ready', name: 'Fixture image', format: 'JPG',
          },
          {
            memberId: 'member-novel', resourceType: 'novel', resourceId: sharedId,
            role: 'attachment', sortOrder: 1, status: 'ready', name: 'Fixture novel', format: 'EPUB',
          },
          {
            memberId: 'member-game', resourceType: 'games', resourceId: sharedId,
            role: 'main', sortOrder: 2, status: 'ready', name: 'Fixture game', format: 'EXE',
          },
          {
            memberId: 'member-video', resourceType: 'video', resourceId: 'video-unique',
            role: 'gallery', sortOrder: 3, status: 'ready', name: 'Fixture video', format: 'WEBM',
          },
        ],
      },
    })
    expect(factoryCalls).toBe(1)
    expectClosedOnce(ownedDatabases[0])
    expect(queryEvents(ownedDatabases[0]).length).toBeGreaterThan(0)
    expect(queryEvents(ownedDatabases[0]).every(event => event.inTransaction)).toBe(true)
    expectNoWrites()
    expect(broadcastCalls).toEqual([])
  })

  it('uses real sender identity, top-frame, entry, and role policy before opening the database', async () => {
    const ipc = registerHandlers()
    installDbFactory()
    const unregistered: TestEvent = {
      sender: { id: 94001, isDestroyed: () => false },
      senderFrame: { parent: null, url: TEST_INDEX_URL },
    }
    const registered = appEvent()
    const sameIdDifferentObject: TestEvent = {
      sender: { id: registered.sender.id, isDestroyed: () => false },
      senderFrame: registered.senderFrame,
    }
    const childFrame = appEvent('main', TEST_INDEX_URL, { url: 'file:///C:/child.html' })
    const wrongEntry = appEvent('main', 'file:///C:/test/dist/other.html')
    const videoRole = boundAuxiliaryEvent('video', nextExplicitSenderId++, TEST_VIDEO_PATH, TEST_VIDEO_URL)
    const petRole = boundAuxiliaryEvent('pet', nextExplicitSenderId++, TEST_PET_PATH, TEST_PET_URL)

    for (const event of [unregistered, sameIdDifferentObject, childFrame, wrongEntry, videoRole, petRole]) {
      expect(await callRead(ipc, event, { groupId: 'group-none', expectedVersion: 0 }))
        .toMatchObject({ ok: false, code: 'UNAUTHORIZED' })
      expect(factoryCalls).toBe(0)
    }

    const mainAllowed = await callRead(ipc, appEvent('main'), { groupId: 'group-none', expectedVersion: 0 })
    const folderAllowed = await callRead(ipc, appEvent('folder'), { groupId: 'group-none', expectedVersion: 0 })
    expect(mainAllowed).toMatchObject({ ok: false, code: 'GROUP_NOT_FOUND' })
    expect(folderAllowed).toMatchObject({ ok: false, code: 'GROUP_NOT_FOUND' })
    expect(factoryCalls).toBe(2)
    for (const database of ownedDatabases) expectClosedOnce(database)
    expectNoWrites()
    expect(broadcastCalls).toEqual([])
  })

  it('rejects hostile input shapes before the factory and accepts exact null-prototype version zero input', async () => {
    const ipc = registerHandlers()
    const event = appEvent()
    installDbFactory(db => insertGroup(db, 'group-valid-shape'))
    let getterCalls = 0

    const customPrototype = Object.create({ inherited: true }) as Record<string, unknown>
    customPrototype.groupId = 'group-valid-shape'
    customPrototype.expectedVersion = 0
    const symbolInput = { groupId: 'group-valid-shape', expectedVersion: 0 } as Record<PropertyKey, unknown>
    symbolInput[Symbol('extra')] = 'reject'
    const getterInput = { expectedVersion: 0 }
    Object.defineProperty(getterInput, 'groupId', {
      enumerable: true,
      configurable: true,
      get() { getterCalls += 1; return 'group-valid-shape' },
    })
    const nonEnumerableInput = { expectedVersion: 0 }
    Object.defineProperty(nonEnumerableInput, 'groupId', {
      value: 'group-valid-shape', enumerable: false, configurable: true, writable: true,
    })
    const fixedDescriptorInput = { expectedVersion: 0 }
    Object.defineProperty(fixedDescriptorInput, 'groupId', {
      value: 'group-valid-shape', enumerable: true, configurable: false, writable: false,
    })
    const hostileInputs: unknown[] = [
      null,
      [],
      new Date(),
      customPrototype,
      { groupId: 'group-valid-shape', expectedVersion: 0, tableName: 'video' },
      { groupId: 'group-valid-shape', expectedVersion: 0, path: 'C:\\private\\cover.mp4' },
      symbolInput,
      getterInput,
      nonEnumerableInput,
      fixedDescriptorInput,
      { groupId: '', expectedVersion: 0 },
      { groupId: 'x'.repeat(257), expectedVersion: 0 },
      { groupId: 'group-valid-shape', expectedVersion: -1 },
      { groupId: 'group-valid-shape', expectedVersion: 1.5 },
      { groupId: 'group-valid-shape', expectedVersion: Number.NaN },
      { groupId: 'group-valid-shape', expectedVersion: Number.POSITIVE_INFINITY },
      { groupId: 'group-valid-shape', expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
      { groupId: 'group-valid-shape', expectedVersion: '0' },
    ]

    for (const input of hostileInputs) {
      expect(await callRead(ipc, event, input)).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
      expect(factoryCalls).toBe(0)
    }
    expect(getterCalls).toBe(0)

    const nullPrototypeInput = Object.create(null) as MediaGroupReadMembersInput
    nullPrototypeInput.groupId = 'group-valid-shape'
    nullPrototypeInput.expectedVersion = 0
    expect(await callRead(ipc, event, nullPrototypeInput)).toMatchObject({
      ok: true, data: { groupId: 'group-valid-shape', version: 0, members: [] },
    })
    expect(factoryCalls).toBe(1)
    expectClosedOnce(ownedDatabases[0])
    expectNoWrites()
    expect(broadcastCalls).toEqual([])
  })

  it('keeps missing, stale, and over-limit failures stable and reads no resource rows', async () => {
    const ipc = registerHandlers()
    const event = appEvent()

    installDbFactory()
    const missing = await callRead(ipc, event, { groupId: 'group-missing', expectedVersion: 0 })
    expect(missing).toMatchObject({ ok: false, code: 'GROUP_NOT_FOUND' })
    expect(queryEvents(ownedDatabases[0])).toHaveLength(1)
    expect(queryEvents(ownedDatabases[0]).some(event => /media_group_members/i.test(event.sql ?? ''))).toBe(false)
    expect(resourceReadEvents(ownedDatabases[0])).toHaveLength(0)
    expectClosedOnce(ownedDatabases[0])

    installDbFactory(db => insertGroup(db, 'group-stale', 'games', 1))
    const stale = await callRead(ipc, event, { groupId: 'group-stale', expectedVersion: 0 })
    expect(stale).toMatchObject({ ok: false, code: 'VERSION_CONFLICT' })
    expect(queryEvents(ownedDatabases[1])).toHaveLength(1)
    expect(queryEvents(ownedDatabases[1]).some(event => /media_group_members/i.test(event.sql ?? ''))).toBe(false)
    expect(resourceReadEvents(ownedDatabases[1])).toHaveLength(0)
    expectClosedOnce(ownedDatabases[1])

    installDbFactory(db => {
      insertGroup(db, 'group-over-limit')
      for (let index = 0; index < 201; index += 1) {
        insertMember(db, {
          memberId: 'member-' + String(index).padStart(3, '0'),
          groupId: 'group-over-limit',
          resourceType: 'singleImage',
          resourceId: 'resource-' + String(index).padStart(3, '0'),
          sortOrder: index,
        })
      }
    })
    const overLimit = await callRead(ipc, event, { groupId: 'group-over-limit', expectedVersion: 0 })
    expect(overLimit).toMatchObject({ ok: false, code: 'GROUP_MEMBER_LIMIT_EXCEEDED' })
    expect('data' in overLimit).toBe(false)
    expect(resourceReadEvents(ownedDatabases[2])).toHaveLength(0)
    expectClosedOnce(ownedDatabases[2])

    expect(factoryCalls).toBe(3)
    expectNoWrites()
    expect(broadcastCalls).toEqual([])
  })

  it('projects only stable member fields and never serializes private resource payload data', async () => {
    const ipc = registerHandlers()
    const event = appEvent()
    installDbFactory(db => {
      insertGroup(db, 'group-public-projection')
      const rows: Array<{
        id: string
        resourceType: string
        resourceId: string
        sortOrder: number
        table?: string
        payload?: unknown
      }> = [
        { id: 'missing', resourceType: 'video', resourceId: 'missing-resource', sortOrder: 0 },
        { id: 'bad-json', resourceType: 'video', resourceId: 'bad-json-resource', sortOrder: 1, table: 'video', payload: '{' },
        { id: 'null-json', resourceType: 'video', resourceId: 'null-json-resource', sortOrder: 2, table: 'video', payload: 'null' },
        { id: 'array-json', resourceType: 'video', resourceId: 'array-json-resource', sortOrder: 3, table: 'video', payload: '[]' },
        {
          id: 'wrong-type', resourceType: 'video', resourceId: 'wrong-type-resource', sortOrder: 4, table: 'video',
          payload: { id: 'wrong-type-resource', resourceType: 'novel', name: 'Wrong type' },
        },
        {
          id: 'wrong-id', resourceType: 'video', resourceId: 'wrong-id-resource', sortOrder: 5, table: 'video',
          payload: { id: 'another-resource-id', resourceType: 'video', name: 'Wrong id' },
        },
        { id: 'unknown-type', resourceType: 'unsupported-resource-type', resourceId: 'unknown-resource', sortOrder: 6 },
        { id: 'container-type', resourceType: 'videoFolder', resourceId: 'container-resource', sortOrder: 7 },
        {
          id: 'healthy', resourceType: 'video', resourceId: 'healthy-resource', sortOrder: 8, table: 'video',
          payload: {
            id: 'healthy-resource',
            resourceType: 'video',
            name: { value: 'Fixture healthy name' },
            resourcePath: { value: 'C:\\private\\SaveData\\cover.final.WebM' },
            path: 'PRIVATE_PATH_SENTINEL',
            absolutePath: 'PRIVATE_ABSOLUTE_PATH_SENTINEL',
            rootRealPath: 'PRIVATE_ROOT_PATH_SENTINEL',
            executablePath: 'PRIVATE_EXECUTABLE_PATH_SENTINEL',
            resolvedPath: 'PRIVATE_RESOLVED_PATH_SENTINEL',
            coverOriginalPath: 'PRIVATE_COVER_ORIGINAL_PATH_SENTINEL',
            coverPath: 'PRIVATE_COVER_PATH_SENTINEL',
            pageId: 'PRIVATE_PAGE_ID_SENTINEL',
            selected: true,
            clickable: true,
            available: true,
            fingerprint: { secret: 'PRIVATE_FINGERPRINT_SENTINEL' },
            storageBinding: { stableId: 'PRIVATE_STORAGE_BINDING_SENTINEL' },
            StorageBinding: { secret: 'PRIVATE_UPPER_STORAGE_BINDING_SENTINEL' },
            tableName: 'PRIVATE_TABLE_NAME_SENTINEL',
            sqlTableName: 'PRIVATE_SQL_TABLE_NAME_SENTINEL',
            resourcePayload: { rawJSON: 'PRIVATE_RAW_JSON_SENTINEL' },
            nested: { private: 'PRIVATE_RESOURCE_PAYLOAD_SENTINEL' },
          },
        },
        {
          id: 'non-string-fields', resourceType: 'video', resourceId: 'non-string-resource',
          sortOrder: 9, table: 'video',
          payload: {
            id: 'non-string-resource',
            resourceType: 'video',
            name: 42,
            resourcePath: 'C:\\private\\no-extension.',
          },
        },
      ]
      for (const row of rows) {
        insertMember(db, {
          memberId: 'member-' + row.id,
          groupId: 'group-public-projection',
          resourceType: row.resourceType,
          resourceId: row.resourceId,
          sortOrder: row.sortOrder,
        })
        if (row.table && row.payload !== undefined) insertResource(db, row.table, row.resourceId, row.payload)
      }
    })

    const result = await callRead(ipc, event, { groupId: 'group-public-projection', expectedVersion: 0 })
    if (result.ok === false) throw new Error('Unexpected projection fixture failure: ' + result.code)
    expect(result.data.groupId).toBe('group-public-projection')
    expect(result.data.version).toBe(0)
    const byId = new Map(result.data.members.map(member => [member.memberId, member]))

    expect(byId.get('member-missing')).toEqual({
      memberId: 'member-missing', resourceType: 'video', resourceId: 'missing-resource',
      role: 'gallery', sortOrder: 0, status: 'missing', code: 'RESOURCE_NOT_FOUND',
    })
    expect(byId.get('member-bad-json')).toEqual({
      memberId: 'member-bad-json', resourceType: 'video', resourceId: 'bad-json-resource',
      role: 'gallery', sortOrder: 1, status: 'invalid', code: 'INVALID_RESOURCE_PAYLOAD',
    })
    expect(byId.get('member-null-json')).toMatchObject({ status: 'invalid', code: 'INVALID_RESOURCE_PAYLOAD' })
    expect(byId.get('member-array-json')).toMatchObject({ status: 'invalid', code: 'INVALID_RESOURCE_PAYLOAD' })
    expect(byId.get('member-wrong-type')).toMatchObject({ status: 'invalid', code: 'RESOURCE_TYPE_MISMATCH' })
    expect(byId.get('member-wrong-id')).toMatchObject({ status: 'invalid', code: 'RESOURCE_ID_MISMATCH' })
    expect(byId.get('member-unknown-type')).toEqual({
      memberId: 'member-unknown-type', resourceType: 'unsupported-resource-type', resourceId: 'unknown-resource',
      role: 'gallery', sortOrder: 6, status: 'invalid', code: 'INVALID_RESOURCE_TYPE',
    })
    expect(byId.get('member-container-type')).toMatchObject({ status: 'invalid', code: 'INVALID_RESOURCE_TYPE' })
    expect(byId.get('member-healthy')).toEqual({
      memberId: 'member-healthy', resourceType: 'video', resourceId: 'healthy-resource',
      role: 'gallery', sortOrder: 8, status: 'ready', name: 'Fixture healthy name', format: 'WEBM',
    })
    expect(byId.get('member-non-string-fields')).toEqual({
      memberId: 'member-non-string-fields', resourceType: 'video', resourceId: 'non-string-resource',
      role: 'gallery', sortOrder: 9, status: 'ready', name: '', format: '',
    })
    for (const memberId of [
      'member-missing', 'member-bad-json', 'member-null-json', 'member-array-json',
      'member-wrong-type', 'member-wrong-id', 'member-unknown-type', 'member-container-type',
    ]) {
      const member = byId.get(memberId)
      expect(member).not.toHaveProperty('name')
      expect(member).not.toHaveProperty('format')
      expect(member).not.toHaveProperty('resource')
    }

    const serialized = JSON.stringify(result)
    for (const privateValue of [
      'PRIVATE_PATH_SENTINEL',
      'PRIVATE_ABSOLUTE_PATH_SENTINEL',
      'PRIVATE_ROOT_PATH_SENTINEL',
      'PRIVATE_EXECUTABLE_PATH_SENTINEL',
      'PRIVATE_RESOLVED_PATH_SENTINEL',
      'PRIVATE_COVER_ORIGINAL_PATH_SENTINEL',
      'PRIVATE_COVER_PATH_SENTINEL',
      'PRIVATE_PAGE_ID_SENTINEL',
      'PRIVATE_FINGERPRINT_SENTINEL',
      'PRIVATE_STORAGE_BINDING_SENTINEL',
      'PRIVATE_UPPER_STORAGE_BINDING_SENTINEL',
      'PRIVATE_TABLE_NAME_SENTINEL',
      'PRIVATE_SQL_TABLE_NAME_SENTINEL',
      'PRIVATE_RAW_JSON_SENTINEL',
      'PRIVATE_RESOURCE_PAYLOAD_SENTINEL',
      'C:\\\\private\\\\SaveData',
      '\"resource\":',
      '\"resourcePayload\":',
      '\"rawJSON\":',
      '\"resourcePath\":',
      '\"path\":',
      '\"absolutePath\":',
      '\"rootRealPath\":',
      '\"executablePath\":',
      '\"resolvedPath\":',
      '\"coverOriginalPath\":',
      '\"coverPath\":',
      '\"pageId\":',
      '\"selected\":',
      '\"clickable\":',
      '\"available\":',
      '\"StorageBinding\":',
      '\"storageBinding\":',
      '\"fingerprint\":',
      '\"tableName\":',
    ]) expect(serialized).not.toContain(privateValue)

    expect(resourceReadEvents(ownedDatabases[0]).some(event => /FROM\s+\"videoFolder\"/i.test(event.sql ?? ''))).toBe(false)
    expectClosedOnce(ownedDatabases[0])
    expectNoWrites()
    expect(broadcastCalls).toEqual([])
  })

  it('sanitizes factory, query, and close failures and preserves fail-closed test configuration', async () => {
    const ipc = registerHandlers()
    const event = appEvent()
    const input = { groupId: 'group-failure-boundary', expectedVersion: 0 }
    handlers.__setDbFactory(() => {
      factoryCalls += 1
      throw new Error('PRIVATE_SQL_SENTINEL C:\\private\\SaveData\\secret.db SELECT secret')
    })
    const factoryFailure = await callRead(ipc, event, input)
    expect(factoryFailure).toEqual({
      ok: false, code: 'DATABASE_ERROR', message: '操作失败，请稍后重试',
    })
    expectNoPrivateErrorText(factoryFailure)

    handlers.__setDbFactory(() => {
      factoryCalls += 1
      const error = new Error('PRIVATE_SQL_SENTINEL C:\\private\\SaveData\\busy.db SELECT secret') as Error & { code: string }
      error.code = 'SQLITE_BUSY'
      throw error
    })
    const busyFactoryFailure = await callRead(ipc, event, input)
    expect(busyFactoryFailure).toMatchObject({ ok: false, code: 'DATABASE_BUSY' })
    expectNoPrivateErrorText(busyFactoryFailure)

    installDbFactory(
      db => insertGroup(db, 'group-failure-boundary'),
      {
        throwOnPrepare: sql => /FROM media_groups/i.test(sql),
        prepareError: new Error('PRIVATE_SQL_SENTINEL C:\\private\\SaveData\\query.db SELECT secret'),
      },
    )
    const queryFailure = await callRead(ipc, event, input)
    expect(queryFailure).toMatchObject({ ok: false, code: 'DATABASE_ERROR' })
    expectNoPrivateErrorText(queryFailure)
    expectClosedOnce(ownedDatabases[0])

    const busyError = new Error('PRIVATE_SQL_SENTINEL C:\\private\\SaveData\\busy-query.db SELECT secret') as Error & { code: string }
    busyError.code = 'SQLITE_BUSY'
    installDbFactory(
      db => insertGroup(db, 'group-failure-boundary'),
      { throwOnPrepare: sql => /FROM media_groups/i.test(sql), prepareError: busyError },
    )
    const busyQueryFailure = await callRead(ipc, event, input)
    expect(busyQueryFailure).toMatchObject({ ok: false, code: 'DATABASE_BUSY' })
    expectNoPrivateErrorText(busyQueryFailure)
    expectClosedOnce(ownedDatabases[1])

    installDbFactory(
      db => insertGroup(db, 'group-failure-boundary'),
      { closeError: new Error('PRIVATE_SQL_SENTINEL C:\\private\\SaveData\\close.db SELECT secret') },
    )
    const closeFailure = await callRead(ipc, event, input)
    expect(closeFailure).toMatchObject({ ok: false, code: 'DATABASE_ERROR' })
    expectNoPrivateErrorText(closeFailure)
    expectClosedOnce(ownedDatabases[2])

    handlers.__resetDbFactory()
    await expect(callRead(ipc, event, input)).rejects.toMatchObject({ message: 'TEST_DB_NOT_CONFIGURED' })
    expect(factoryCalls).toBe(5)
    expectNoWrites()
    expect(broadcastCalls).toEqual([])
  })

  it('forwards the exact preload input once and registers all twenty-two media-group channels', async () => {
    const expectedChannels = [
      'media-group-create',
      'media-group-get',
      'media-group-list',
      'media-group-list-ungrouped',
      'media-group-add-member',
      'media-group-remove-member',
      'media-group-change-role',
      'media-group-change-main',
      'media-group-merge',
      'media-group-split',
      'media-group-dissolve',
      'media-group-select-scan-root',
      'media-group-start-scan',
      'media-group-confirm-candidates',
      'media-group-get-by-resource',
      'media-group-start-draft-scan-from-import-source',
      'media-group-commit-draft',
      'media-group-revoke-draft',
      'media-group-read-members',
      'media-group-commit-smart-packages',
      'media-group-list-gallery',
      'media-group-read-gallery',
    ]
    const ipc = registerHandlers()
    expect(ipc.channels).toHaveLength(22)
    expect(new Set(ipc.channels).size).toBe(22)
    expect([...ipc.channels].sort()).toEqual([...expectedChannels].sort())

    const preloadSource = readFileSync(new URL('../../electron/preload.js', import.meta.url), 'utf8')
    const invokeCalls: Array<{ channel: string; args: unknown[] }> = []
    let exposedName = ''
    let exposedApi: unknown
    const ipcRenderer = {
      invoke: (channel: string, ...args: unknown[]) => {
        invokeCalls.push({ channel, args })
        return Promise.resolve({ ok: true })
      },
      on: () => undefined,
      removeListener: () => undefined,
    }
    const contextBridge = {
      exposeInMainWorld: (name: string, api: unknown) => {
        exposedName = name
        exposedApi = api
      },
    }
    runInNewContext(preloadSource, {
      require: (name: string) => {
        if (name !== 'electron') throw new Error('Unexpected preload module request')
        return { contextBridge, ipcRenderer }
      },
      process: { env: {} },
      window: { addEventListener: () => undefined },
      console: { log: () => undefined },
    })

    expect(exposedName).toBe('electronAPI')
    const api = exposedApi as {
      mediaGroupReadMembers(input: MediaGroupReadMembersInput): Promise<unknown>
      mediaGroupGet(input: { groupId: string }): Promise<unknown>
      launchGame(executablePath: string, gameName: string): Promise<unknown>
    }
    const input: MediaGroupReadMembersInput = { groupId: 'bridge-group', expectedVersion: 0 }
    await api.mediaGroupReadMembers(input)
    await api.mediaGroupGet({ groupId: 'existing-group' })
    await api.launchGame('C:\\games\\existing.exe', 'Existing game')

    expect(invokeCalls).toHaveLength(3)
    expect(invokeCalls[0].channel).toBe('media-group-read-members')
    expect(invokeCalls[0].args).toHaveLength(1)
    expect(invokeCalls[0].args[0]).toBe(input)
    expect(invokeCalls[1]).toEqual({ channel: 'media-group-get', args: [{ groupId: 'existing-group' }] })
    expect(invokeCalls[2]).toEqual({
      channel: 'launch-game',
      args: ['C:\\games\\existing.exe', 'Existing game'],
    })
  })
})

// Explicit Windows runtime for these existing drive-letter IPC page fixtures.
// Native Linux allow/deny behavior is covered in linux-local-pages.spec.ts.
const pagePlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!
beforeEach(() => Object.defineProperty(process, 'platform', { ...pagePlatformDescriptor, value: 'win32' }))
afterEach(() => Object.defineProperty(process, 'platform', pagePlatformDescriptor))
