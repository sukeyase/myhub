// @vitest-environment node
import { createRequire } from 'node:module'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join, win32 } from 'node:path'
import Database from 'better-sqlite3'
import { expect, it, vi } from 'vitest'
import { createSchemaDbFile, insertResourceRow } from './helpers/favorites-fixtures'
import { makeTrustedSender } from './helpers/trusted-sender'

const require = createRequire(import.meta.url)
const { registerIpcHandlers } = require('../../electron/ipc/storage-binding-handlers')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
const { createStorageBindingRepository } = require('../../electron/database/storage-binding-repository')
const policy = require('../../electron/database/library-policy-repository')

it.skipIf(process.platform !== 'win32')('verifies real selected files and fresh mounted volumes before committing binding', async () => {
  const fixture = createSchemaDbFile()
  const db = new Database(fixture.dbPath)
  try {
    db.pragma('user_version = 8')
    const { libraryId } = policy.getLibraryPolicy(db)
    const hiddenRoot = join(fixture.dir, 'protected')
    mkdirSync(hiddenRoot)
    const original = join(fixture.dir, 'original.mp4')
    const replacement = join(fixture.dir, 'replacement.mp4')
    const protectedPath = join(hiddenRoot, 'PRIVATE_CANARY_7429.mp4')
    for (const source of [original, replacement, protectedPath]) writeFileSync(source, 'synthetic')
    insertResourceRow(db, 'video', 'same', { id: 'same', resourceType: 'video', resourcePath: original, storageBinding: null })
    policy.setSourceRule(db, hiddenRoot, 'protected')

    const driveLetter = win32.parse(original).root.slice(0, 2)
    const volume = {
      driveLetter, driveLetters: [driveLetter], stableId: 'synthetic-mounted-volume',
      identitySource: 'volume-guid', identityReliable: true, isReady: true, volumeLabel: 'Synthetic',
    }
    let online = true
    let replaceDuringLookup = false
    const getPathInfoFresh = vi.fn(async () => {
      if (replaceDuringLookup) {
        renameSync(replacement, join(fixture.dir, 'previous.mp4'))
        writeFileSync(replacement, 'different synthetic')
      }
      return { success: true, data: { matchedVolume: volume } }
    })
    const listVolumesFresh = async () => ({ success: true, data: online ? [volume] : [] })
    const repository = createStorageBindingRepository({
      acquireDb: () => {
        const connection = new Database(fixture.dbPath)
        return { db: connection, release: () => connection.close() }
      },
    })
    const callbacks = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>()
    configureSenderValidation({ isDev: false, indexPath: 'C:\\test\\dist\\index.html' })
    registerIpcHandlers({ handle: (channel: string, callback: never) => callbacks.set(channel, callback) }, {
      repository, isWin: () => true, getPathInfo: getPathInfoFresh, getPathInfoFresh,
      listVolumes: listVolumesFresh, listVolumesFresh,
    })
    const event = { sender: makeTrustedSender({ id: 902 }), senderFrame: { parent: null, url: 'file:///C:/test/dist/index.html' } }
    const call = (channel: string, ...args: unknown[]) => callbacks.get(channel)!(event, ...args)
    const reference = { libraryId, resourceType: 'video', resourceId: 'same' }
    const read = () => {
      const row = db.prepare("SELECT jsonData FROM video WHERE id = 'same'").get() as { jsonData: string }
      return JSON.parse(row.jsonData).storageBinding
    }
    const incoming = {
      version: 1, stableId: volume.stableId, identitySource: 'volume-guid', identityReliable: true,
      relativePath: win32.relative(win32.parse(original).root, original), entryKind: 'file',
    }
    expect(await call('bind-storage-to-resource', { ...reference, libraryId: 'foreign' }, incoming))
      .toMatchObject({ success: false, error: { code: 'LIBRARY_POLICY_DENIED' } })
    expect(await call('rebind-storage', reference, protectedPath, null))
      .toMatchObject({ success: false, error: { code: 'SOURCE_PROTECTED' } })
    expect(getPathInfoFresh).not.toHaveBeenCalled()
    expect(read()).toBeNull()

    expect(await call('bind-storage-to-resource', reference, { ...incoming, relativePath: 'other.mp4' }))
      .toMatchObject({ success: false, error: { code: 'STORAGE_NOT_AVAILABLE' } })
    expect(await call('bind-storage-to-resource', reference, incoming)).toMatchObject({ success: true })
    const before = read()
    online = false
    expect(await call('rebind-storage', reference, replacement, before))
      .toMatchObject({ success: false, error: { code: 'STORAGE_NOT_AVAILABLE' } })
    expect(read()).toEqual(before)

    online = true
    replaceDuringLookup = true
    expect(await call('rebind-storage', reference, replacement, before))
      .toMatchObject({ success: false, error: { code: 'FILE_CHANGED' } })
    expect(read()).toEqual(before)

    replaceDuringLookup = false
    expect(await call('rebind-storage', reference, replacement, before)).toMatchObject({ success: true })
    expect(read().relativePath).toBe(win32.relative(win32.parse(replacement).root, replacement))
  } finally {
    db.close()
    fixture.cleanup()
  }
})
