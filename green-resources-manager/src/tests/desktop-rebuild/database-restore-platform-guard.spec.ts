// @vitest-environment node
import { createRequire } from 'node:module'
import { describe, expect, it, vi } from 'vitest'
const require = createRequire(import.meta.url)
const { createDatabaseRestoreTargetInspector } = require('../../../electron/services/database-restore-target-inspection')
const { createDatabaseRestorePreparation } = require('../../../electron/services/database-restore-preparation')
const { claimDatabaseRestoreRequestFile } = require('../../../electron/services/database-restore-request-file')
const { readDatabaseRestoreJournalCheckpoint, writeDatabaseRestoreJournalCheckpoint } = require('../../../electron/services/database-restore-journal-store')

// Operational coverage stays in test:windows-native. Never spoof process.platform
// or weaken the production guard just to execute Windows filesystem logic here.
describe.runIf(process.platform !== 'win32')('restore operations reject unsupported hosts', () => {
  it('rejects target inspection before resolving or opening a database', () => {
    const Database = vi.fn()
    const resolveDatabasePath = vi.fn()
    expect(createDatabaseRestoreTargetInspector({ Database, resolveDatabasePath }).inspect())
      .toMatchObject({ ok: false, code: 'UNSUPPORTED_PLATFORM' })
    expect(Database).not.toHaveBeenCalled()
    expect(resolveDatabasePath).not.toHaveBeenCalled()
  })
  it('rejects preparation before resolving or opening a database', async () => {
    const Database = vi.fn()
    const resolveDatabasePath = vi.fn()
    await expect(createDatabaseRestorePreparation({ Database, resolveDatabasePath }).prepare(null))
      .resolves.toMatchObject({ ok: false, code: 'UNSUPPORTED_PLATFORM' })
    expect(Database).not.toHaveBeenCalled()
    expect(resolveDatabasePath).not.toHaveBeenCalled()
  })
  it.each([
    ['request claim', claimDatabaseRestoreRequestFile],
    ['journal read', readDatabaseRestoreJournalCheckpoint],
    ['journal write', writeDatabaseRestoreJournalCheckpoint],
  ])('rejects %s before inspecting input', (_name, operation) => {
    const get = vi.fn(() => { throw new Error('input must remain unread') })
    const input = new Proxy({}, { get, ownKeys: get })
    expect(operation(input)).toMatchObject({ ok: false, code: 'UNSUPPORTED_PLATFORM' })
    expect(get).not.toHaveBeenCalled()
  })
})
