// @vitest-environment node
import { createRequire } from 'node:module'
import fs, { mkdtempSync, mkdirSync, cpSync, writeFileSync, readFileSync, existsSync, linkSync, unlinkSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const { createPrivateStore } = require('../../electron/private/library-store.js')
const { createManagedMedia, BLOCK_SIZE } = require('../../electron/private/managed-media.js')
const canary = 'PRIVATE_CANARY_7429'
const password = canary + '-password'
const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (text: string) => Buffer.from(text),
  decryptString: (value: Buffer) => value.toString(),
}

describe.skipIf(process.platform !== 'win32' || process.arch !== 'x64')('S03 encrypted private attachments', () => {
  let parent: string
  let root: string
  let store: ReturnType<typeof createPrivateStore>
  let assertCurrent: () => void
  let media: ReturnType<typeof createManagedMedia>
  let attachments: ReturnType<typeof createManagedMedia> | undefined

  beforeEach(async () => {
    parent = mkdtempSync(join(tmpdir(), 'myhub-private-attachments-'))
    root = join(parent, 'owned')
    let paused = false
    assertCurrent = () => { if (paused) throw new Error('PRIVATE_LOCKED') }
    attachments = undefined
    store = createPrivateStore({ root, safeStorage, beginBackupMaintenance: async () => {
      paused = true
      media.revokeAll()
      attachments?.revokeAll()
      await Promise.all([media.drainImports(), attachments?.drainImports()])
      return () => { paused = false }
    } })
    media = createManagedMedia({ root, store })
    await store.enable({ adultConfirmed: true, password })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    store.close()
    rmSync(parent, { recursive: true, force: true })
  })

  async function fixture() {
    const { createPrivateAttachments, MAX_ATTACHMENT_SIZE } = require('../../electron/private/private-attachments.js')
    const service = createPrivateAttachments({ root, store })
    attachments = service
    const { libraryId } = await store.unlock({ password })
    const resourceId = 'fixture-resource'
    store.withDatabase((db: any) => {
      db.exec('CREATE TABLE private_resources (id TEXT PRIMARY KEY, library_id TEXT NOT NULL, object_id TEXT)')
      db.prepare('INSERT INTO private_resources (id, library_id) VALUES (?, ?)').run(resourceId, libraryId)
    })
    const sourcePath = join(parent, canary + '.srt')
    writeFileSync(sourcePath, Buffer.from(canary.repeat(Math.ceil(BLOCK_SIZE / canary.length) + 1)))
    return { service, MAX_ATTACHMENT_SIZE, input: { libraryId, resourceId, kind: 'subtitle', sourcePath, assertCurrent } }
  }

  const archive = { authorized: true, name: 'objects', scope: 'managed-media', password }
  const restore = { authorized: true, name: 'objects', password, currentPassword: password, replace: true }

  it('registers an encrypted attachment separately', async () => {
    const { service, input } = await fixture()
    const attachment = await service.ingest(input)
    await expect(media.verifyObject({ ...input, objectId: attachment.objectId })).rejects.toThrow()
    const filename = attachment.objectId + '.bin'
    const encrypted = readFileSync(join(root, 'vault', 'attachments', filename))
    expect(encrypted.includes(canary)).toBe(false)
    expect(encrypted.length).toBe(attachment.size + 32)
    expect(readFileSync(input.sourcePath).includes(canary)).toBe(true)
  })

  it('omits all payloads from the index scope and requires consent', async () => {
    const { service, input } = await fixture()
    await service.ingest(input)
    await media.ingest(input)
    await expect(store.backup.create({ ...archive, name: 'index-only', scope: 'index' }))
      .rejects.toHaveProperty('code', 'PRIVATE_CONFIRMATION_REQUIRED')
    await expect(store.backup.create({ ...archive, name: 'index-only', scope: 'index', acceptOmissions: true }))
      .resolves.toMatchObject({ omitted: { attachments: 1, media: 1 } })
    expect(existsSync(join(root, 'archives', 'index-only', 'attachments'))).toBe(false)
    const index = { ...restore, name: 'index-only' }
    await expect(store.backup.preview(index)).resolves.toMatchObject({
      included: { attachments: 0, media: 0 }, omitted: { attachments: 1, media: 1 },
    })
    await expect(store.backup.restore(index)).rejects.toHaveProperty('code', 'PRIVATE_CONFIRMATION_REQUIRED')
  })

  it('restores encrypted attachments without managed media', async () => {
    const { service, input } = await fixture()
    const attachment = await service.ingest(input)
    await media.ingest(input)
    await expect(store.backup.create({ ...archive, name: 'attachment-only', scope: 'attachments', acceptOmissions: true }))
      .resolves.toMatchObject({ omitted: { attachments: 0, media: 1 } })
    expect(existsSync(join(root, 'archives', 'attachment-only', 'media'))).toBe(false)
    const destination = join(parent, 'partial')
    mkdirSync(join(destination, 'archives'), { recursive: true })
    cpSync(join(root, 'archives', 'attachment-only'), join(destination, 'archives', 'attachment-only'), { recursive: true })
    const other = createPrivateStore({ root: destination, safeStorage })
    try {
      await expect(other.backup.restore({ authorized: true, password, name: 'attachment-only', acceptOmissions: true }))
        .resolves.toEqual({ rollbackAvailable: false })
      await other.unlock({ password })
      const { createPrivateAttachments } = require('../../electron/private/private-attachments.js')
      const restoredAttachments = createPrivateAttachments({ root: destination, store: other })
      await expect(restoredAttachments.verifyObject({ ...input, objectId: attachment.objectId })).resolves.toBeUndefined()
      expect(existsSync(join(destination, 'vault', 'media'))).toBe(false)
    } finally {
      other.close()
    }
  })

  it('restores both encrypted object categories from a full backup', async () => {
    const { service, input } = await fixture()
    const attachment = await service.ingest(input)
    const ordinaryMedia = await media.ingest(input)
    const filename = attachment.objectId + '.bin'
    const encrypted = readFileSync(join(root, 'vault', 'attachments', filename))
    await expect(store.backup.create(archive)).resolves.toMatchObject({ omitted: { attachments: 0, media: 0 } })
    const archived = readFileSync(join(root, 'archives', 'objects', 'attachments', filename))
    expect(archived.length).toBe(encrypted.length)
    expect(archived.equals(encrypted)).toBe(true)
    expect(existsSync(join(root, 'archives', 'objects', 'media', ordinaryMedia.objectId + '.bin'))).toBe(true)
    await expect(store.backup.restore(restore)).resolves.toEqual({ rollbackAvailable: true })
    await store.unlock({ password })
    await expect(service.verifyObject({ ...input, objectId: attachment.objectId })).resolves.toBeUndefined()
  })

  it('rejects unregistered names, hard links, damaged blocks and incorrect associations', async () => {
    const { service, input, MAX_ATTACHMENT_SIZE } = await fixture()
    await expect(service.ingest({ ...input, resourceId: 'missing' })).rejects.toThrow()
    await expect(service.ingest({ ...input, libraryId: 'other-library' })).rejects.toThrow()
    await expect(service.ingest({ ...input, kind: 'unknown' })).rejects.toThrow()
    const tooLarge = join(parent, 'oversized')
    writeFileSync(tooLarge, Buffer.alloc(MAX_ATTACHMENT_SIZE + 1))
    await expect(service.ingest({ ...input, sourcePath: tooLarge })).rejects.toThrow()
    const { objectId } = await service.ingest(input)
    const dir = join(root, 'vault', 'attachments')
    const file = join(dir, objectId + '.bin')
    const ciphertext = readFileSync(file)
    const alias = join(parent, 'alias')
    linkSync(file, alias)
    await expect(store.backup.create(archive)).rejects.toHaveProperty('code', 'PRIVATE_BACKUP_DAMAGED')
    unlinkSync(alias)
    const foreign = join(dir, '83c6efd4-4776-4c0f-8d66-40db8fb9084a.bin')
    writeFileSync(foreign, ciphertext)
    await expect(store.backup.create(archive)).rejects.toHaveProperty('code', 'PRIVATE_BACKUP_UNSUPPORTED')
    unlinkSync(foreign)
    const corrupt = Buffer.from(ciphertext)
    corrupt[corrupt.length - 1] ^= 1
    writeFileSync(file, corrupt)
    await expect(store.backup.create(archive)).rejects.toHaveProperty('code', 'PRIVATE_BACKUP_DAMAGED')
    writeFileSync(file, ciphertext)
    await store.unlock({ password })
    store.withDatabase((db: any) => {
      db.prepare('UPDATE private_resources SET library_id = ? WHERE id = ?').run('other-library', input.resourceId)
    })
    await expect(store.backup.create(archive)).rejects.toHaveProperty('code', 'PRIVATE_BACKUP_DAMAGED')
  })

  it('authenticates the staged attachment blocks before switching vaults', async () => {
    const { service, input } = await fixture()
    const { objectId } = await service.ingest(input)
    await store.backup.create(archive)
    const filename = objectId + '.bin'
    const live = join(root, 'vault', 'attachments', filename)
    const original = readFileSync(live)
    const read = fs.readdirSync
    let corrupted = false
    vi.spyOn(fs, 'readdirSync').mockImplementation(((directory: string, options?: any) => {
      if (!corrupted && String(directory).startsWith(join(root, '.vault-restore-'))) {
        const staged = join(directory, 'attachments', filename)
        const bytes = readFileSync(staged)
        bytes[bytes.length - 1] ^= 1
        writeFileSync(staged, bytes)
        corrupted = true
      }
      return read(directory, options)
    }) as typeof read)
    await expect(store.backup.restore(restore)).rejects.toHaveProperty('code', 'PRIVATE_BACKUP_DAMAGED')
    expect(corrupted).toBe(true)
    const unchanged = readFileSync(live)
    expect(unchanged.length).toBe(original.length)
    expect(unchanged.equals(original)).toBe(true)
    expect(existsSync(join(root, '.vault-previous'))).toBe(false)
    expect(read(root)).toEqual(['archives', 'vault'])
  })

  it('refuses to restore a different authenticated archive under the previewed name', async () => {
    await store.backup.create({ ...archive, scope: 'index' })
    const preview = await store.backup.preview(restore)
    await store.unlock({ password })
    store.withDatabase((db: any) => db.exec('CREATE TABLE newer(value TEXT)'))
    await store.backup.create({ ...archive, name: 'replacement', scope: 'index' })
    const archives = join(root, 'archives')
    renameSync(join(archives, 'objects'), join(archives, 'original'))
    renameSync(join(archives, 'replacement'), join(archives, 'objects'))
    expect(preview.archiveIdentity).toMatch(/^[0-9a-f]{64}$/)
    expect(Object.keys(preview)).not.toContain('archiveIdentity')
    await expect(store.backup.restore({ ...restore, expectedArchiveIdentity: preview.archiveIdentity }))
      .rejects.toHaveProperty('code', 'PRIVATE_BACKUP_CONFLICT')
    expect(existsSync(join(root, '.vault-previous'))).toBe(false)
    renameSync(join(archives, 'objects'), join(archives, 'replacement'))
    renameSync(join(archives, 'original'), join(archives, 'objects'))
    await expect(store.backup.restore({ ...restore, expectedArchiveIdentity: preview.archiveIdentity }))
      .resolves.toEqual({ rollbackAvailable: true })
  })
})
