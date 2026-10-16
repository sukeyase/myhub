import { describe, expect, it, vi } from 'vitest'
import { hydrateMediaResource, mediaResourceKey, readMediaResourceRows } from '../utils/mediaResourceHydration'
import { Novel } from '../configs/resources/novel'
import { SingleImage } from '../configs/resources/singleImage'

function row(type: 'novel' | 'singleImage', id: string, name: string) {
  const resource = type === 'novel' ? new Novel() : new SingleImage()
  resource.id.value = id
  resource.name.value = name
  return resource.getSaveData()
}
const customPage = 'custom-1000000000000-cafe1234'

describe('read-only media reference hydration', () => {
  it('deduplicates page reads and keeps same-ID resource types separate, omitting missing and ambiguous identities', async () => {
    const novel = row('novel', 'same', 'Novel')
    const image = row('singleImage', 'same', 'Image')
    const duplicate = row('singleImage', 'duplicate', 'Duplicate')
    const read = vi.fn(async (pageId: string) => ({ ok: true, data: pageId === 'novels' ? [novel] : [image, duplicate, duplicate] }))
    const refs = [
      { resourceType: 'novel', resourceId: 'same' },
      { resourceType: 'singleImage', resourceId: 'same' },
      { resourceType: 'single-image', resourceId: 'same' },
      { resourceType: 'singleImage', resourceId: 'missing' },
      { resourceType: 'singleImage', resourceId: 'duplicate' },
      { resourceType: 'unknown', resourceId: 'same' },
    ]
    const found = await readMediaResourceRows(refs, read, () => true)
    expect(read.mock.calls).toEqual([['novels'], ['single-image']])
    expect([...found.keys()]).toEqual(['novel:same', 'singleImage:same'])
    expect(hydrateMediaResource(novel, refs[0])).toBeInstanceOf(Novel)
    expect(hydrateMediaResource(image, refs[1])).toBeInstanceOf(SingleImage)
    expect(hydrateMediaResource(image, refs[0])).toBeNull()
    expect(mediaResourceKey('unknown', 'same')).toBe('')
  })

  it('finds custom-only rows using memberships for misses, preserves their verified destination and reads each page once', async () => {
    const one = row('singleImage', 'one', 'One')
    const two = row('singleImage', 'two', 'Two')
    const wrong = row('novel', 'one', 'Wrong type same ID')
    const read = vi.fn(async (pageId: string) => ({ ok: true, data: pageId === customPage ? [one, two] : [wrong] }))
    const categories = vi.fn(async () => ({ ok: true, data: { categoryIds: ['untrusted-page', customPage, customPage] } }))
    const refs = ['one', 'two'].map(resourceId => ({ resourceType: 'singleImage', resourceId }))
    const found = await readMediaResourceRows(refs, read, () => true, undefined, categories)
    expect(read.mock.calls).toEqual([['single-image'], [customPage]])
    expect(categories.mock.calls).toHaveLength(2)
    expect(found.get('singleImage:one')?.pageId).toBe(customPage)
    expect(found.get('singleImage:two')?.pageId).toBe(customPage)
  })

  it('does not perform category fallback for already verified canonical resources', async () => {
    const read = vi.fn(async () => ({ ok: true, data: [row('novel', 'same', 'Canonical')] }))
    const categories = vi.fn(async () => ({ ok: true, data: { categoryIds: [customPage] } }))
    const found = await readMediaResourceRows([{ resourceType: 'novel', resourceId: 'same' }], read, () => true, undefined, categories)
    expect(found.get('novel:same')?.pageId).toBe('novels')
    expect(categories).not.toHaveBeenCalled()
  })

  it.each(['page change', 'disposal'])('drops late reads and makes no subsequent calls after %s', async () => {
    let current = true
    let finish!: (value: unknown) => void
    const read = vi.fn(() => new Promise(resolve => { finish = resolve }))
    const categories = vi.fn()
    const pending = readMediaResourceRows([{ resourceType: 'novel', resourceId: 'one' }, { resourceType: 'singleImage', resourceId: 'two' }], read, () => current, undefined, categories)
    current = false
    finish({ ok: true, data: [row('novel', 'one', 'Late')] })
    expect((await pending).size).toBe(0)
    expect(read).toHaveBeenCalledTimes(1)
    expect(categories).not.toHaveBeenCalled()
  })

  it('retains valid rows on other pages when page or membership reads fail', async () => {
    const read = vi.fn(async (pageId: string) => {
      if (pageId === 'novels') throw new Error('unavailable')
      return { ok: true, data: [row('singleImage', 'one', 'Available')] }
    })
    const categories = vi.fn(async () => { throw new Error('unavailable') })
    const found = await readMediaResourceRows([{ resourceType: 'novel', resourceId: 'one' }, { resourceType: 'singleImage', resourceId: 'one' }], read, () => true, undefined, categories)
    expect([...found.keys()]).toEqual(['singleImage:one'])
  })
})
