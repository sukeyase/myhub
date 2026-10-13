/**
 * Backend input extension tests (Phase 19 Round 3 v3)
 *
 * Tests the real validators (validateExcludeEntityKeys / validateTagPenalties)
 * and the registered recommend-query IPC handler (acquireDb mock verifies
 * zero DB access for invalid input).
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const handlers = require('../../../electron/ipc/recommendation-handlers')
const { validateExcludeEntityKeys, validateTagPenalties, __setDbFactory, __resetDbFactory, __unregisterForTests } = handlers
const { configureSenderValidation } = require('../../../electron/utils/validate-sender-frame')

beforeAll(() => { configureSenderValidation({ isDev: true }) })
beforeEach(() => { __unregisterForTests(); __resetDbFactory() })
afterEach(() => { __resetDbFactory(); __unregisterForTests() })

function mockIpcMain() {
  const handle = vi.fn()
  const ipcMain = { handle }
  return { ipcMain, handle }
}

import { makeTrustedSender } from '../helpers/trusted-sender'

/** Valid dev-mode top frame (parent===null + localhost:5173) */
function validSenderFrame() {
  return { sender: makeTrustedSender({ id: 1 }), senderFrame: { parent: null, url: 'http://localhost:5173/' } }
}

// ===== excludeEntityKeys =====
describe('validateExcludeEntityKeys', () => {
  it('undefined -> ok empty', () => expect(validateExcludeEntityKeys(undefined)).toEqual({ ok: true, value: [] }))
  it('empty array -> ok empty', () => expect(validateExcludeEntityKeys([])).toEqual({ ok: true, value: [] }))
  it('non-array rejected', () => {
    expect(validateExcludeEntityKeys('x').ok).toBe(false)
    expect(validateExcludeEntityKeys({}).ok).toBe(false)
    expect(validateExcludeEntityKeys(3).ok).toBe(false)
  })
  it('raw 2001 rejected (cap 2000)', () => {
    const ks = Array.from({ length: 2001 }, (_, i) => `folder::f${i}`)
    expect(validateExcludeEntityKeys(ks).ok).toBe(false)
  })
  it('dedup: 2000 same -> 1 ok; 201 distinct -> rejected', () => {
    const same = Array.from({ length: 2000 }, () => 'folder::f1')
    const r = validateExcludeEntityKeys(same)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value).toEqual(['folder::f1'])
    const ks201 = Array.from({ length: 201 }, (_, i) => `folder::f${i}`)
    expect(validateExcludeEntityKeys(ks201).ok).toBe(false)
  })
  it('empty string rejected', () => expect(validateExcludeEntityKeys(['']).ok).toBe(false))
  it('non-string member rejected', () => expect(validateExcludeEntityKeys([123 as any]).ok).toBe(false))
  it('length boundary 256 ok / 257 rejected', () => {
    // "folder::" is 8 chars; 248 x -> total 256 -> ok
    expect(validateExcludeEntityKeys([`folder::${'x'.repeat(248)}`]).ok).toBe(true)
    // 249 x -> total 257 -> rejected
    expect(validateExcludeEntityKeys([`folder::${'x'.repeat(249)}`]).ok).toBe(false)
  })
  it('valid entityKeys ok', () => {
    expect(validateExcludeEntityKeys(['resource::games::r1']).ok).toBe(true)
    expect(validateExcludeEntityKeys(['folder::f1', 'group::g1']).ok).toBe(true)
  })
  it('control char rejected', () => {
    expect(validateExcludeEntityKeys(['folder::a' + String.fromCharCode(0) + 'b']).ok).toBe(false)
  })
  it('unknown identity rejected', () => expect(validateExcludeEntityKeys(['resource::bogus::id']).ok).toBe(false))
  it('illegal prefix rejected', () => expect(validateExcludeEntityKeys(['other::x']).ok).toBe(false))
  it('resource:: id with embedded :: ok', () => expect(validateExcludeEntityKeys(['resource::games::a::b::c']).ok).toBe(true))
})

// ===== tagPenalties =====
describe('validateTagPenalties', () => {
  it('undefined -> ok {}', () => expect(validateTagPenalties(undefined)).toEqual({ ok: true, value: {} }))
  it('Object.create(null) ok', () => {
    const r = validateTagPenalties(Object.assign(Object.create(null), { rpg: 0.5 }))
    expect(r.ok).toBe(true)
  })
  it('normal object ok', () => {
    const r = validateTagPenalties({ rpg: 0.5, action: 0.2 })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.rpg).toBe(0.5)
  })
  it('non-object / array rejected; null rejected (contract)', () => {
    expect(validateTagPenalties('x').ok).toBe(false)
    expect(validateTagPenalties(['a']).ok).toBe(false)
    expect(validateTagPenalties(null).ok).toBe(false)
  })
  it('excludeEntityKeys null rejected (contract)', () => {
    expect(validateExcludeEntityKeys(null).ok).toBe(false)
  })
  it('50 keys ok / 51 rejected', () => {
    const o: Record<string, number> = {}
    for (let i = 0; i < 50; i++) o[`t${i}`] = 0.5
    expect(validateTagPenalties(o).ok).toBe(true)
    const o2: Record<string, number> = {}
    for (let i = 0; i < 51; i++) o2[`t${i}`] = 0.5
    expect(validateTagPenalties(o2).ok).toBe(false)
  })
  it('empty key / overlong key rejected', () => {
    expect(validateTagPenalties({ '': 0.5 }).ok).toBe(false)
    expect(validateTagPenalties({ [('x'.repeat(101))]: 0.5 }).ok).toBe(false)
  })
  it('value non-number / NaN / Infinity rejected', () => {
    expect(validateTagPenalties({ t: 'a' as any }).ok).toBe(false)
    expect(validateTagPenalties({ t: NaN }).ok).toBe(false)
    expect(validateTagPenalties({ t: Infinity }).ok).toBe(false)
  })
  it('0 / fraction / 0.99 ok', () => {
    expect(validateTagPenalties({ t: 0 }).ok).toBe(true)
    expect(validateTagPenalties({ t: 0.5 }).ok).toBe(true)
    expect(validateTagPenalties({ t: 0.99 }).ok).toBe(true)
  })
  it('negative / over max rejected', () => {
    expect(validateTagPenalties({ t: -0.1 }).ok).toBe(false)
    expect(validateTagPenalties({ t: 1 }).ok).toBe(false)
  })
  it('__proto__ / prototype / constructor rejected', () => {
    const protoOwn: Record<string, number> = {}
    Object.defineProperty(protoOwn, '__proto__', { value: 0.5, enumerable: true, writable: true })
    expect(validateTagPenalties(protoOwn).ok).toBe(false)
    expect(validateTagPenalties({ prototype: 0.5 }).ok).toBe(false)
    expect(validateTagPenalties({ constructor: 0.5 }).ok).toBe(false)
  })
  it('getter/accessor rejected', () => {
    const o: Record<string, number> = {}
    Object.defineProperty(o, 't', { get: () => 0.5, enumerable: true })
    expect(validateTagPenalties(o).ok).toBe(false)
  })
  it('Symbol key rejected', () => {
    const o: any = {}
    o[Symbol('s')] = 0.5
    expect(validateTagPenalties(o).ok).toBe(false)
  })
  it('non-enumerable property rejected', () => {
    const o: Record<string, number> = { t: 0.5 }
    Object.defineProperty(o, 'hidden', { value: 0.3, enumerable: false })
    expect(validateTagPenalties(o).ok).toBe(false)
  })
  it('result null-prototype, no pollution', () => {
    const r = validateTagPenalties({ rpg: 0.5 })
    expect(r.ok).toBe(true)
    if (r.ok) expect(Object.getPrototypeOf(r.value)).toBe(null)
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'rpg')).toBe(false)
  })
  it('non-canonical key rejected', () => { expect(validateTagPenalties({ RPG: 0.5 }).ok).toBe(false) })
})

// ===== IPC handler =====
describe('recommend-query IPC handler input safety', () => {
  it('invalid input rejected before acquireDb (zero calls)', async () => {
    const { ipcMain } = mockIpcMain()
    handlers.registerRecommendationIpcHandlers(ipcMain)
    const acquireDb = vi.fn()
    __setDbFactory(acquireDb)
    const handler = ipcMain.handle.mock.calls.find((c: any[]) => c[0] === 'recommend-query')![1]

    const protoOwn: Record<string, number> = {}
    Object.defineProperty(protoOwn, '__proto__', { value: 0.5, enumerable: true, writable: true })
    const res = await handler(validSenderFrame(), { context: { kind: 'home' }, tagPenalties: protoOwn })
    expect(res.ok).toBe(false)
    expect(res.code).toBe('INVALID_INPUT')
    expect(acquireDb).not.toHaveBeenCalled()

    const res2 = await handler(validSenderFrame(), { context: { kind: 'home' }, excludeEntityKeys: 'not-array' })
    expect(res2.ok).toBe(false)
    expect(res2.code).toBe('INVALID_INPUT')
    expect(acquireDb).not.toHaveBeenCalled()
  })

  it('null tagPenalties / null excludeEntityKeys rejected before acquireDb', async () => {
    const { ipcMain } = mockIpcMain()
    handlers.registerRecommendationIpcHandlers(ipcMain)
    const acquireDb = vi.fn()
    __setDbFactory(acquireDb)
    const handler = ipcMain.handle.mock.calls.find((c: any[]) => c[0] === 'recommend-query')![1]

    const r1 = await handler(validSenderFrame(), { context: { kind: 'home' }, tagPenalties: null })
    expect(r1.ok).toBe(false)
    expect(r1.code).toBe('INVALID_INPUT')
    const r2 = await handler(validSenderFrame(), { context: { kind: 'home' }, excludeEntityKeys: null })
    expect(r2.ok).toBe(false)
    expect(r2.code).toBe('INVALID_INPUT')
    expect(acquireDb).not.toHaveBeenCalled()
  })

  it('public error code + sanitized message', async () => {
    const { ipcMain } = mockIpcMain()
    handlers.registerRecommendationIpcHandlers(ipcMain)
    const handler = ipcMain.handle.mock.calls.find((c: any[]) => c[0] === 'recommend-query')![1]
    const res = await handler(validSenderFrame(), { context: { kind: 'home' }, tagPenalties: { bad: 5 } })
    expect(res.code).toBe('INVALID_INPUT')
    expect(res.message).toBeTypeOf('string')
    expect(JSON.stringify(res)).not.toContain('bad')
  })

  it('valid input reaches service (acquireDb called)', async () => {
    const { ipcMain } = mockIpcMain()
    handlers.registerRecommendationIpcHandlers(ipcMain)
    const acquireDb = vi.fn().mockImplementation(() => { throw new Error('TEST_DB_NOT_CONFIGURED') })
    __setDbFactory(acquireDb)
    const handler = ipcMain.handle.mock.calls.find((c: any[]) => c[0] === 'recommend-query')![1]
    // TEST_DB_NOT_CONFIGURED 是 fail-closed 穿透（reject）；合法输入必然触达 acquireDb
    try {
      await handler(validSenderFrame(), { context: { kind: 'home' } })
    } catch (err: any) {
      expect(String(err.message)).toContain('TEST_DB_NOT_CONFIGURED')
    }
    expect(acquireDb).toHaveBeenCalled()
  })

  it('Object.prototype not modified', async () => {
    const before = Object.keys(Object.prototype).length
    const protoOwn: Record<string, number> = {}
    Object.defineProperty(protoOwn, '__proto__', { value: 0.5, enumerable: true, writable: true })
    validateTagPenalties(protoOwn)
    validateTagPenalties(Object.assign(Object.create(null), { x: 0.5 }))
    validateExcludeEntityKeys(['resource::games::r1'])
    expect(Object.keys(Object.prototype).length).toBe(before)
  })
})
