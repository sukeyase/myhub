import { describe, expect, it, vi } from 'vitest'
import { applyImportedCategoryMemberships } from '../services/category-import-link'

describe('imported custom-category link helper', () => {
  it('groups categories by frozen type policy and sends only compatible saved resources', async () => {
    const api = vi.fn().mockResolvedValue({ ok: true, data: { addedCount: 1 } })
    const result = await applyImportedCategoryMemberships({
      api,
      categoryIds: ['custom-1710000000000-1111aaaa', 'custom-1710000000001-2222bbbb'],
      members: [
        { resourceType: 'games', resourceId: 'g1' },
        { resourceType: 'video', resourceId: 'v1' },
      ],
      allowedResourceTypesByCategory: new Map([
        ['custom-1710000000000-1111aaaa', []],
        ['custom-1710000000001-2222bbbb', ['games']],
      ]),
    })

    expect(result).toEqual({ ok: true, addedCount: 2 })
    expect(api).toHaveBeenCalledTimes(2)
    expect(api.mock.calls[0][0].members).toHaveLength(2)
    expect(api.mock.calls[1][0].members).toEqual([{ resourceType: 'games', resourceId: 'g1' }])
  })

  it('chunks member writes at the 500-item IPC cap', async () => {
    const api = vi.fn().mockResolvedValue({ ok: true, data: { addedCount: 500 } })
    const members = Array.from({ length: 501 }, (_, index) => ({ resourceType: 'games', resourceId: `g-${index}` }))
    const result = await applyImportedCategoryMemberships({
      api,
      categoryIds: ['custom-1710000000000-1111aaaa'],
      members,
      allowedResourceTypesByCategory: new Map([['custom-1710000000000-1111aaaa', []]]),
    })

    expect(result.ok).toBe(true)
    expect(api).toHaveBeenCalledTimes(2)
    expect(api.mock.calls.map(call => call[0].members.length)).toEqual([500, 1])
  })

  it('returns category-link failure without converting a committed resource into an import failure', async () => {
    const api = vi.fn().mockResolvedValue({ ok: false, code: 'RESOURCE_TYPE_NOT_ALLOWED', message: '资源类型不允许' })
    const result = await applyImportedCategoryMemberships({
      api,
      categoryIds: ['custom-1710000000000-1111aaaa'],
      members: [{ resourceType: 'video', resourceId: 'v1' }],
      allowedResourceTypesByCategory: new Map([['custom-1710000000000-1111aaaa', []]]),
    })

    expect(result).toEqual({ ok: false, addedCount: 0, message: '资源类型不允许' })
    expect(api).toHaveBeenCalledOnce()
  })
})
