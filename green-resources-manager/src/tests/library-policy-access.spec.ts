// @vitest-environment node
import { createRequire } from 'node:module'
import { describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const { createLibraryAccessAuthority } = require('../../electron/services/library-access-context')

describe('main-process library access authority', () => {
  it('binds the same resource ID to separate libraries, identities, and authorized subjects', () => {
    const auth = createLibraryAccessAuthority({ now: () => 1 })
    const contextFor = (libraryId: string) => auth.createContext({
      libraryId, capabilities: ['read'], expiresAt: 30, subject: libraryId,
    })
    const [a, b, c] = ['A', 'B', 'C'].map(contextFor)
    const descriptor = { resourceType: 'movie', resourceId: 'PRIVATE_CANARY_7429' }
    const [aRef, bRef, cRef] = [a, b, c].map(ctx => auth.createResourceRef(ctx, descriptor))
    expect([aRef.libraryId, bRef.libraryId, cRef.libraryId]).toEqual(['A', 'B', 'C'])
    expect(aRef.resourceType).toBe('video')
    expect(auth.createResourceRef(a, { ...descriptor, resourceType: 'audio' })).not.toEqual(aRef)
    expect(auth.assertAccess(a, aRef, 'read', 'A')).toBe(aRef)
    expect(() => auth.createResourceRef(a, { ...descriptor, libraryId: 'B' })).toThrow('LIBRARY_ACCESS_DENIED')
    expect(() => auth.assertAccess(a, bRef, 'read', 'A')).toThrow('LIBRARY_ACCESS_DENIED')
    expect(() => auth.assertAccess(a, { ...aRef }, 'read', 'A')).toThrow('LIBRARY_ACCESS_DENIED')
    expect(() => auth.assertAccess({ ...a }, aRef, 'read', 'A')).toThrow('LIBRARY_ACCESS_DENIED')
    expect(() => auth.assertAccess(a, aRef, 'write', 'A')).toThrow('LIBRARY_ACCESS_DENIED')
    expect(() => auth.assertContext(a, 'read', 'B')).toThrow('LIBRARY_ACCESS_DENIED')
    expect(() => auth.assertContext(a, 'read')).toThrow('LIBRARY_ACCESS_DENIED')
  })

  it('blocks revoked and expired asynchronous results and stale references from a prior generation', async () => {
    let now = 1
    const auth = createLibraryAccessAuthority({ now: () => now })
    const contextFor = () => auth.createContext({ libraryId: 'A', capabilities: ['read', 'write'], expiresAt: 30 })
    const context = contextFor()
    const descriptor = { resourceType: 'video', resourceId: 'PRIVATE_CANARY_7429' }
    const ref = auth.createResourceRef(context, descriptor)
    expect(auth.assertAccess(context, ref, 'write')).toBe(ref)
    await expect(auth.deliver(context, ref, 'read', async () => {
      auth.invalidateLibrary('A')
      return descriptor.resourceId
    })).rejects.toThrow('LIBRARY_ACCESS_DENIED')

    const successor = contextFor()
    expect(() => auth.assertAccess(successor, ref, 'read')).toThrow('LIBRARY_ACCESS_DENIED')
    const nextRef = auth.createResourceRef(successor, descriptor)
    await expect(auth.deliver(successor, nextRef, 'read', async () => {
      now = 30
      return descriptor.resourceId
    })).rejects.toThrow('LIBRARY_ACCESS_DENIED')

    now = 2
    const revoked = contextFor()
    auth.revokeContext(revoked)
    const produce = vi.fn()
    await expect(auth.deliver(revoked, nextRef, 'read', produce)).rejects.toThrow('LIBRARY_ACCESS_DENIED')
    expect(produce).not.toHaveBeenCalled()

    const failed = contextFor()
    await expect(auth.deliver(failed, nextRef, 'read', async () => {
      auth.revokeContext(failed)
      throw new Error(descriptor.resourceId)
    })).rejects.toThrow('LIBRARY_ACCESS_DENIED')
  })
})
