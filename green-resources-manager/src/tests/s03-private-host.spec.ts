import { createRequire } from 'node:module'
import { describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)

describe('private backup maintenance', () => {
  it('revokes immediately, drains managed imports, and refuses to enter after lock', async () => {
    const { createPrivateMaintenance } = require('../../electron/private/private-maintenance.js')
    let finish!: () => void
    const managed = {
      revokeAll: vi.fn(),
      drainImports: vi.fn(() => new Promise<void>(resolve => { finish = resolve }))
    }
    const maintenance = createPrivateMaintenance(managed)
    const abort = new AbortController()
    const revoke = vi.fn()
    maintenance.arm(abort.signal, revoke)
    const work = maintenance.begin()
    expect(revoke).toHaveBeenCalledOnce()
    expect(managed.revokeAll).toHaveBeenCalledOnce()
    abort.abort()
    finish()
    await expect(work).rejects.toMatchObject({ code: 'PRIVATE_LOCKED' })
  })

  it('requires an armed private operation before revoking media', async () => {
    const { createPrivateMaintenance } = require('../../electron/private/private-maintenance.js')
    const managed = { revokeAll: vi.fn(), drainImports: vi.fn() }
    const maintenance = createPrivateMaintenance(managed)
    await expect(maintenance.begin()).rejects.toMatchObject({ code: 'PRIVATE_LOCKED' })
    expect(managed.revokeAll).not.toHaveBeenCalled()
  })
})
