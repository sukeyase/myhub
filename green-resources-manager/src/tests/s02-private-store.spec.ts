// @vitest-environment node
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const fs = require('node:fs') as typeof import('node:fs')
const { createPrivateStore } = require('../../electron/private/library-store.js')
const CANARY = 'PRIVATE_CANARY_7429'
const password = CANARY + '-password'
const newPassword = CANARY + '-replacement'
const badPassword = CANARY + '-wrong'
const consent = { adultConfirmed: true, password }

type TestDb = {
  exec: (sql: string) => void
  pragma: (sql: string) => unknown
  prepare: (sql: string) => { run: (value: string) => void, pluck: () => { get: () => string } }
}

function syntheticDevice(name: string) {
  // Tests model the device boundary. Production delegates to Electron safeStorage.
  return {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(name + ':' + value),
    decryptString: (value: Buffer) => {
      const encoded = value.toString()
      if (!encoded.startsWith(name + ':')) throw new Error(CANARY)
      return encoded.slice(name.length + 1)
    },
  }
}

describe.skipIf(process.platform !== 'win32' || process.arch !== 'x64')('S02 private store', () => {
  let parent: string
  let root: string
  let vault: string
  let databasePath: string
  let credentialsPath: string
  let clock: number
  let stores: Array<ReturnType<typeof createPrivateStore>>
  const options = () => ({ root, safeStorage: syntheticDevice('first'), now: () => clock })
  function store(overrides = {}) {
    const instance = createPrivateStore({ ...options(), ...overrides })
    stores.push(instance)
    return instance
  }

  beforeEach(() => {
    parent = fs.mkdtempSync(join(tmpdir(), 'myhub-s02-private-store-'))
    root = join(parent, 'protected')
    vault = join(root, 'vault')
    databasePath = join(vault, 'private.db')
    credentialsPath = join(vault, 'credentials.json')
    clock = 1000
    stores = []
  })

  afterEach(() => {
    vi.restoreAllMocks()
    for (const instance of stores) instance.close()
    fs.rmSync(parent, { recursive: true, force: true })
  })

  it('requires explicit consent, creates an encrypted vault, and reads it through a new owner', async () => {
    const owner = store()
    expect(owner.status()).toEqual({ configured: false, available: true, retryAfterMs: 0 })
    await expect(owner.enable({ adultConfirmed: 'true', password }))
      .rejects.toMatchObject({ code: 'PRIVATE_CONFIRMATION_REQUIRED' })
    expect(fs.existsSync(root)).toBe(false)
    const { recoveryCode } = await owner.enable(consent)
    expect(recoveryCode).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(owner.withDatabase.bind(null, () => {})).toThrow('PRIVATE_LOCKED')
    expect(owner.status()).toEqual({ configured: true, available: true, retryAfterMs: 0 })

    const { libraryId } = await owner.unlock({ password })
    owner.withDatabase((db: TestDb) => {
      db.pragma('wal_autocheckpoint = 0')
      db.exec('CREATE TABLE sample (value TEXT)')
      db.prepare('INSERT INTO sample VALUES (?)').run(CANARY)
    })
    expect(fs.statSync(databasePath + '-wal').size).toBeGreaterThan(32)
    for (const filename of fs.readdirSync(vault)) {
      const contents = fs.readFileSync(join(vault, filename))
      for (const sensitive of [CANARY, password, recoveryCode]) {
        expect(contents.includes(Buffer.from(sensitive))).toBe(false)
        expect(contents.includes(Buffer.from(sensitive, 'utf16le'))).toBe(false)
      }
    }
    expect(fs.readFileSync(databasePath).subarray(0, 16).toString())
      .not.toBe('SQLite format 3\0')

    owner.close()
    const Plain = require('better-sqlite3/win32-x64')
    const plain = new Plain(databasePath, { fileMustExist: true, readonly: true })
    try {
      expect(() => plain.prepare('SELECT value FROM sample').get()).toThrow()
    } finally {
      plain.close()
    }

    const cold = store()
    await expect(cold.unlock({ password })).resolves.toEqual({ libraryId })
    expect(cold.withDatabase((db: TestDb) => db.prepare('SELECT value FROM sample').pluck().get()))
      .toBe(CANARY)
  }, 15000)

  it('applies retry delay across password and recovery requests and redacts native errors', async () => {
    const owner = store()
    const { recoveryCode } = await owner.enable(consent)
    await expect(owner.unlock({ password: badPassword })).rejects.toMatchObject({
      code: 'PRIVATE_INVALID_CREDENTIALS', message: 'PRIVATE_INVALID_CREDENTIALS',
    })
    expect(owner.status().retryAfterMs).toBe(250)
    await expect(owner.verifyRecovery({ recoveryCode })).rejects.toMatchObject({ code: 'PRIVATE_RETRY_LATER' })
    clock += 250
    await expect(owner.verifyRecovery({ recoveryCode: badPassword }))
      .rejects.toMatchObject({ code: 'PRIVATE_INVALID_CREDENTIALS' })
    expect(owner.status().retryAfterMs).toBe(500)
    clock += 500
    await expect(owner.verifyRecovery({ recoveryCode })).resolves.toEqual({ ok: true })
    expect(owner.status().retryAfterMs).toBe(0)
    expect(owner.withDatabase.bind(null, () => {})).toThrow('PRIVATE_LOCKED')
  }, 15000)

  it('changes password and verifies recovery using a different device', async () => {
    const owner = store()
    const { recoveryCode } = await owner.enable(consent)
    const original = await owner.unlock({ password })
    await expect(owner.changePassword({ password, newPassword })).resolves.toEqual({ ok: true })
    expect(owner.withDatabase.bind(null, () => {})).toThrow('PRIVATE_LOCKED')
    await expect(owner.unlock({ password })).rejects.toMatchObject({ code: 'PRIVATE_INVALID_CREDENTIALS' })
    clock += 250
    await expect(owner.unlock({ password: newPassword })).resolves.toEqual(original)
    owner.close()

    const otherDevice = store({ safeStorage: syntheticDevice('second') })
    await expect(otherDevice.unlock({ password: newPassword })).rejects.toMatchObject({
      code: 'PRIVATE_INVALID_CREDENTIALS', message: 'PRIVATE_INVALID_CREDENTIALS',
    })
    clock += 250
    await expect(otherDevice.verifyRecovery({ recoveryCode })).resolves.toEqual({ ok: true })
    await expect(otherDevice.recover({ recoveryCode, newPassword: badPassword })).resolves.toEqual({ ok: true })
    expect(otherDevice.withDatabase.bind(null, () => {})).toThrow('PRIVATE_LOCKED')
    await expect(otherDevice.unlock({ password: badPassword })).resolves.toEqual(original)
  }, 20000)

  it('denies missing native driver, unavailable safe storage, and damaged files without replacing them', async () => {
    const missing = store({ loadDriver: () => { throw new Error(CANARY) } })
    expect(missing.status()).toEqual({ configured: false, available: false, retryAfterMs: 0 })
    await expect(missing.enable(consent)).rejects.toMatchObject({ code: 'PRIVATE_UNAVAILABLE', message: 'PRIVATE_UNAVAILABLE' })
    const unavailable = store({ safeStorage: { isEncryptionAvailable: () => false } })
    await expect(unavailable.enable(consent)).rejects.toMatchObject({ code: 'PRIVATE_UNAVAILABLE' })
    expect(fs.existsSync(root)).toBe(false)

    const owner = store()
    const { recoveryCode } = await owner.enable(consent)
    const damaged = fs.readFileSync(databasePath)
    damaged.fill(0, 0, 4096)
    fs.writeFileSync(databasePath, damaged)
    const credentials = fs.readFileSync(credentialsPath)
    await expect(owner.unlock({ password })).rejects.toMatchObject({ code: 'PRIVATE_STORE_DAMAGED' })
    await expect(owner.recover({ recoveryCode, newPassword })).rejects.toMatchObject({ code: 'PRIVATE_STORE_DAMAGED' })
    await expect(owner.enable(consent)).rejects.toMatchObject({ code: 'PRIVATE_ALREADY_CONFIGURED' })
    expect(fs.readFileSync(databasePath)).toEqual(damaged)
    expect(fs.readFileSync(credentialsPath)).toEqual(credentials)
    fs.writeFileSync(credentialsPath, '{')
    expect(owner.status()).toEqual({ configured: true, available: false, retryAfterMs: 0 })
    await expect(owner.recover({ recoveryCode, newPassword })).rejects.toMatchObject({ code: 'PRIVATE_STORE_DAMAGED' })
    expect(fs.readFileSync(credentialsPath, 'utf8')).toBe('{')
  }, 15000)

  it('preserves existing credentials when replacement rename fails', async () => {
    const owner = store()
    await owner.enable(consent)
    const before = fs.readFileSync(credentialsPath)
    const rename = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error(CANARY) })
    await expect(owner.changePassword({ password, newPassword }))
      .rejects.toMatchObject({ code: 'PRIVATE_STORAGE_ERROR', message: 'PRIVATE_STORAGE_ERROR' })
    expect(rename).toHaveBeenCalledOnce()
    rename.mockRestore()
    expect(fs.readFileSync(credentialsPath)).toEqual(before)
    expect(fs.readdirSync(vault).sort()).toEqual(['credentials.json', 'private.db'])
    await expect(owner.unlock({ password })).resolves.toHaveProperty('libraryId')
  }, 15000)

  it('rejects credential and database path replacement while deriving a key', async () => {
    const owner = store()
    await owner.enable(consent)
    const unlocking = owner.unlock({ password })
    const prior = credentialsPath + '.held'
    fs.renameSync(credentialsPath, prior)
    fs.copyFileSync(prior, credentialsPath)
    await expect(unlocking).rejects.toMatchObject({ code: 'PRIVATE_STORE_DAMAGED' })
    expect(owner.withDatabase.bind(null, () => {})).toThrow('PRIVATE_LOCKED')

    const rotating = owner.changePassword({ password, newPassword })
    const oldDatabase = databasePath + '.held'
    fs.renameSync(databasePath, oldDatabase)
    fs.copyFileSync(oldDatabase, databasePath)
    await expect(rotating).rejects.toMatchObject({ code: 'PRIVATE_STORE_DAMAGED' })
    expect(fs.readFileSync(credentialsPath)).toEqual(fs.readFileSync(prior))
  }, 15000)

  it('preserves an absent vault when the initial publication fails', async () => {
    const owner = store()
    const rename = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error(CANARY) })
    await expect(owner.enable(consent)).rejects.toMatchObject({ code: 'PRIVATE_STORAGE_ERROR' })
    expect(rename).toHaveBeenCalledOnce()
    rename.mockRestore()
    expect(fs.readdirSync(root)).toEqual([])
    expect(owner.status().configured).toBe(false)
    await expect(owner.enable(consent)).resolves.toHaveProperty('recoveryCode')
  }, 15000)

  it('rejects late enable and unlock after synchronous locking', async () => {
    const owner = store()
    const enabling = owner.enable(consent)
    owner.close()
    await expect(enabling).rejects.toMatchObject({ code: 'PRIVATE_LOCKED' })
    expect(fs.existsSync(root)).toBe(false)
    await owner.enable(consent)
    const unlocking = owner.unlock({ password })
    await expect(owner.unlock({ password })).rejects.toMatchObject({ code: 'PRIVATE_BUSY' })
    owner.close()
    await expect(unlocking).rejects.toMatchObject({ code: 'PRIVATE_LOCKED' })
    expect(owner.withDatabase.bind(null, () => {})).toThrow('PRIVATE_LOCKED')
  }, 15000)
})
