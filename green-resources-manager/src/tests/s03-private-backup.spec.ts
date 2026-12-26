// @vitest-environment node
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const fs = require('node:fs') as typeof import('node:fs')
const { createPrivateStore } = require('../../electron/private/library-store.js')
const { createManagedMedia } = require('../../electron/private/managed-media.js')
const { readIdleMinutes, saveIdleMinutes } = require('../../electron/private/idle-preferences.js')
const canary = 'PRIVATE_CANARY_7429'
const password = canary + '-password'
const consent = { authorized: true }

function expectNoIdleMetadata(value: unknown) {
  expect(JSON.stringify(value)).not.toMatch(/"[^"]*(?:idle|minutes)[^"]*"\s*:/i)
}

function expectLegacyIdle(store: ReturnType<typeof createPrivateStore>) {
  expect(readIdleMinutes(store)).toBe(5)
  expect(store.withDatabase((db: any) =>
    db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'private_idle'").get())).toBeUndefined()
}

function syntheticDevice(name: string) {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(name + ':' + value),
    decryptString: (value: Buffer) => {
      const encoded = value.toString()
      if (!encoded.startsWith(name + ':')) throw new Error(canary)
      return encoded.slice(name.length + 1)
    },
  }
}

describe.skipIf(process.platform !== 'win32' || process.arch !== 'x64')('S03 independent private backup', () => {
  let parent: string
  let root: string
  let clock: number
  let stores: Array<ReturnType<typeof createPrivateStore>>

  function owner(target = root, device = 'first', beginBackupMaintenance?: () => Promise<() => void>) {
    const store = createPrivateStore({ root: target, safeStorage: syntheticDevice(device), now: () => clock,
      beginBackupMaintenance })
    stores.push(store)
    return store
  }

  beforeEach(() => {
    parent = fs.mkdtempSync(join(tmpdir(), 'myhub-s03-backup-'))
    root = join(parent, 'private-root')
    stores = []
    clock = 0
  })

  afterEach(() => {
    vi.restoreAllMocks()
    for (const store of stores) store.close()
    fs.rmSync(parent, { recursive: true, force: true })
  })

  it('authorizes a fresh unlock, closes WAL and restores on a different device', async () => {
    const store = owner()
    const { recoveryCode } = await store.enable({ adultConfirmed: true, password })
    await store.unlock({ password })
    store.withDatabase((db: any) => {
      db.exec('CREATE TABLE probe(value TEXT)')
      db.prepare('INSERT INTO probe VALUES (?)').run(canary)
    })
    saveIdleMinutes(store, 15)
    expect(readIdleMinutes(store)).toBe(15)
    const creation = { name: 'archive', scope: 'index', password }
    await expect(store.backup.create(creation)).rejects.toHaveProperty('code', 'PRIVATE_CONFIRMATION_REQUIRED')
    await expect(store.backup.create({ ...creation, ...consent, password: password + 'wrong' }))
      .rejects.toHaveProperty('code', 'PRIVATE_INVALID_CREDENTIALS')
    clock += 250
    const created = store.backup.create({ ...creation, ...consent })
    await expect(created).resolves.toMatchObject({ scope: 'index' })
    expectNoIdleMetadata(await created)
    expect(() => store.withDatabase(() => {})).toThrow('PRIVATE_LOCKED')
    const archive = join(root, 'archives', 'archive')
    expect(fs.readdirSync(archive).sort()).toEqual(['credentials.json', 'manifest.json', 'private.db'])
    for (const name of fs.readdirSync(archive)) {
      expect(fs.readFileSync(join(archive, name)).includes(canary)).toBe(false)
    }

    expect(fs.readFileSync(join(archive, 'private.db')).includes('private_idle')).toBe(false)
    for (const name of ['manifest.json', 'credentials.json']) {
      expectNoIdleMetadata(JSON.parse(fs.readFileSync(join(archive, name), 'utf8')))
    }
    const destination = join(parent, 'move-destination')
    fs.mkdirSync(join(destination, 'archives'), { recursive: true })
    fs.cpSync(archive, join(destination, 'archives', 'archive'), { recursive: true })
    const otherDevice = owner(destination, 'second')
    const request = { ...consent, name: 'archive', recoveryCode, newPassword: password + '-new' }
    const preview = otherDevice.backup.preview(request)
    await expect(preview).resolves.toMatchObject({ scope: 'index', conflict: false })
    expectNoIdleMetadata(await preview)
    const restored = otherDevice.backup.restore(request)
    await expect(restored).resolves.toMatchObject({ rollbackAvailable: false })
    expectNoIdleMetadata(await restored)
    await otherDevice.unlock({ password: request.newPassword })
    expect(readIdleMinutes(otherDevice)).toBe(15)
    expect(otherDevice.withDatabase((db: any) => db.prepare('SELECT value FROM probe').pluck().get())).toBe(canary)
  }, 20000)

  it('rejects corruption, cancellation, low space, and implicit replacement without changing the live vault', async () => {
    const store = owner()
    await store.enable({ adultConfirmed: true, password })
    const request = { ...consent, name: 'archive', scope: 'index', password }
    await store.backup.create(request)
    const vault = join(root, 'vault', 'private.db')
    const source = join(root, 'archives', 'archive', 'private.db')
    const original = fs.readFileSync(vault)
    await expect(store.backup.restore(request)).rejects.toHaveProperty('code', 'PRIVATE_RESTORE_CONFLICT')
    const signal = AbortSignal.abort(canary)
    await expect(store.backup.restore({ ...request, replace: true, currentPassword: password, signal }))
      .rejects.toHaveProperty('code', 'PRIVATE_BACKUP_CANCELLED')
    const insufficient = vi.spyOn(fs, 'statfsSync').mockReturnValue({ bsize: 4096n, bavail: 0n } as never)
    await expect(store.backup.restore({ ...request, replace: true, currentPassword: password }))
      .rejects.toHaveProperty('code', 'PRIVATE_BACKUP_LOW_SPACE')
    insufficient.mockRestore()
    const corrupt = fs.readFileSync(source)
    corrupt[0] ^= 1
    fs.writeFileSync(source, corrupt)
    await expect(store.backup.restore({ ...request, replace: true, currentPassword: password }))
      .rejects.toHaveProperty('code', 'PRIVATE_BACKUP_DAMAGED')
    expect(fs.readFileSync(vault)).toEqual(original)
    expect(fs.readdirSync(root).sort()).toEqual(['archives', 'vault'])
  }, 20000)

  it('rolls back a failed switch and recovers the original after an interrupted switch', async () => {
    const store = owner()
    await store.enable({ adultConfirmed: true, password })
    const restore = { ...consent, name: 'archive', password, replace: true, currentPassword: password }
    await store.backup.create({ ...restore, scope: 'index' })
    await store.unlock({ password })
    expectLegacyIdle(store)
    saveIdleMinutes(store, 3)
    expect(readIdleMinutes(store)).toBe(3)
    store.withDatabase((db: any) => db.exec('CREATE TABLE newer(value TEXT)'))
    const rename = fs.renameSync
    let interrupt = false
    const mock = vi.spyOn(fs, 'renameSync').mockImplementation((source, destination) => {
      const name = basename(String(source))
      if (destination === join(root, 'vault') &&
          (name.startsWith('.vault-restore-') || (interrupt && name === '.vault-previous'))) throw new Error(canary)
      return rename(source, destination)
    })
    await expect(store.backup.restore(restore)).rejects.toHaveProperty('code', 'PRIVATE_STORAGE_ERROR')
    await store.unlock({ password })
    expect(store.withDatabase((db: any) => db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'newer'").pluck().get())).toBe(1)
    expect(readIdleMinutes(store)).toBe(3)
    interrupt = true
    await expect(store.backup.restore(restore)).rejects.toHaveProperty('code', 'PRIVATE_RESTORE_INTERRUPTED')
    mock.mockRestore()
    expect(fs.existsSync(join(root, 'vault'))).toBe(false)
    expect(store.status()).toMatchObject({ available: false, configured: true })
    expect(store.backup.status()).toEqual({
      available: true, conflict: false, interrupted: true, rollbackAvailable: true,
    })
    await expect(store.enable({ adultConfirmed: true, password })).rejects.toHaveProperty('code', 'PRIVATE_RESTORE_INTERRUPTED')
    await expect(store.backup.rollback({ ...consent, password })).resolves.toEqual({ rollbackAvailable: false })
    await store.unlock({ password })
    expect(store.withDatabase((db: any) => db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'newer'").pluck().get())).toBe(1)
    expect(readIdleMinutes(store)).toBe(3)

    await expect(store.backup.restore(restore)).resolves.toEqual({ rollbackAvailable: true })
    await store.unlock({ password })
    expect(store.withDatabase((db: any) => db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'newer'").pluck().get())).toBeUndefined()
    expectLegacyIdle(store)
    await store.backup.rollback(restore)
    await store.unlock({ password })
    expect(store.withDatabase((db: any) => db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'newer'").pluck().get())).toBe(1)
    expect(readIdleMinutes(store)).toBe(3)
    expect(fs.readdirSync(root).filter((name) => name.startsWith('.vault-displaced-'))).toHaveLength(1)
  }, 20000)

  it('validates native managed ciphertext, confirms omissions and rejects unknown attachments or links', async () => {
    let blocked = false
    let media: ReturnType<typeof createManagedMedia>
    const store = owner(root, 'first', async () => {
      blocked = true
      media.revokeAll()
      await media.drainImports()
      return () => { blocked = false }
    })
    media = createManagedMedia({ root, store })
    const { recoveryCode } = await store.enable({ adultConfirmed: true, password })
    const { libraryId } = await store.unlock({ password })
    const sourcePath = join(parent, canary + '.txt')
    fs.writeFileSync(sourcePath, canary.repeat(90000))
    const { objectId } = await media.ingest({
      libraryId, sourcePath, assertCurrent: () => { if (blocked) throw new Error(canary) }
    })
    const archive = { ...consent, name: 'media', password, scope: 'managed-media' }
    const index = { ...archive, name: 'index', scope: 'index' }
    await expect(store.backup.create(index)).rejects.toHaveProperty('code', 'PRIVATE_CONFIRMATION_REQUIRED')
    expect(blocked).toBe(false)
    const file = join(root, 'vault', 'media', objectId + '.bin')
    const alias = join(parent, 'alias')
    fs.linkSync(file, alias)
    await expect(store.backup.create(archive)).rejects.toHaveProperty('code', 'PRIVATE_BACKUP_DAMAGED')
    fs.unlinkSync(alias)
    await expect(store.backup.create({ ...index, acceptOmissions: true }))
      .resolves.toMatchObject({ omitted: { attachments: 0, media: 1 } })
    const attachment = join(root, 'vault', 'attachments', objectId + '.bin')
    fs.mkdirSync(join(root, 'vault', 'attachments'))
    fs.writeFileSync(attachment, canary)
    await expect(store.backup.create(archive)).rejects.toHaveProperty('code', 'PRIVATE_BACKUP_UNSUPPORTED')
    fs.unlinkSync(attachment)
    const original = fs.readFileSync(file)
    const corrupt = Buffer.from(original)
    corrupt[corrupt.length - 1] ^= 1
    fs.writeFileSync(file, corrupt)
    await expect(store.backup.create(archive)).rejects.toHaveProperty('code', 'PRIVATE_BACKUP_DAMAGED')
    fs.writeFileSync(file, original)
    await expect(store.backup.create(archive)).resolves.toMatchObject({ omitted: { attachments: 0, media: 0 } })
    expect(blocked).toBe(false)
    const packageRoot = join(root, 'archives', 'media')
    const archived = fs.readFileSync(join(packageRoot, 'media', objectId + '.bin'))
    expect(archived.equals(original)).toBe(true)
    expect(archived.includes(canary)).toBe(false)
    expect(fs.readFileSync(join(packageRoot, 'manifest.json'), 'utf8')).not.toContain(canary)

    const otherRoot = join(parent, 'other-root')
    fs.cpSync(join(root, 'archives'), join(otherRoot, 'archives'), { recursive: true })
    const other = owner(otherRoot, 'second')
    const restore = { ...consent, name: 'index', recoveryCode, newPassword: password }
    await expect(other.backup.restore(restore)).rejects.toHaveProperty('code', 'PRIVATE_CONFIRMATION_REQUIRED')
    await expect(other.backup.restore({ ...restore, name: 'media' })).resolves.toEqual({ rollbackAvailable: false })
    await other.unlock({ password })
    const restored = createManagedMedia({ root: otherRoot, store: other })
    await expect(restored.verifyObject({ libraryId, objectId, assertCurrent: () => {} })).resolves.toBeUndefined()

    const partialRoot = join(parent, 'partial-root')
    fs.cpSync(join(root, 'archives', 'index'), join(partialRoot, 'archives', 'index'), { recursive: true })
    const partial = owner(partialRoot, 'second')
    await expect(partial.backup.preview(restore)).resolves.toMatchObject({
      included: { attachments: 0, media: 0 }, omitted: { attachments: 0, media: 1 }, space: { sufficient: true },
    })
    await expect(partial.backup.restore({ ...restore, acceptOmissions: true }))
      .resolves.toEqual({ rollbackAvailable: false })
    await partial.unlock({ password })
    expect(fs.existsSync(join(partialRoot, 'vault', 'media'))).toBe(false)
    expect(fs.readFileSync(file)).toEqual(original)
  }, 25000)
})
