import { describe, expect, it, vi } from 'vitest'

const { createAsyncAvailabilityResolver } = require('../../electron/services/availability-resolver')
const volume = { stableId: 'disk', driveLetters: ['D:'], isReady: true, busType: 'SATA' }
const entity = (name: string) => ({ resourcePath: `D:\\${name}`, storageBinding: { version: 1, stableId: 'disk', relativePath: name } })
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }

// No elapsed-time assertion: controlled promises prove slot refill and limits.
describe('availability worker queue', () => {
  it('refills a free slot while a slower peer remains pending, preserving ordered results and isolated failures', async () => {
    const pending = new Map<string, { resolve: () => void, reject: (error: Error) => void }>()
    const started: string[] = []
    let active = 0
    let peak = 0
    const access = vi.fn((p: string) => {
      started.push(p)
      active++
      peak = Math.max(peak, active)
      return new Promise<void>((resolve, reject) => pending.set(p, { resolve, reject })).finally(() => { active-- })
    })
    const listVolumes = vi.fn(async () => ({ success: true, data: [volume] }))
    const resolver = createAsyncAvailabilityResolver({ listVolumes, fsPromisesApi: { access }, concurrency: 2 })
    let finished = false
    const result = resolver.resolveAvailabilityBatchAsync(['slow', 'fast', 'missing', 'denied', 'last'].map(entity))
      .then((map: Map<number, string>) => { finished = true; return map })
    await flush()
    expect(started).toEqual(['D:\\slow', 'D:\\fast'])
    pending.get('D:\\fast')!.resolve()
    await flush()
    expect(started).toEqual(['D:\\slow', 'D:\\fast', 'D:\\missing'])
    expect(finished).toBe(false)
    pending.get('D:\\missing')!.reject(Object.assign(new Error('missing'), { code: 'ENOENT' }))
    await flush()
    expect(started[started.length - 1]).toBe('D:\\denied')
    pending.get('D:\\denied')!.reject(Object.assign(new Error('denied'), { code: 'EACCES' }))
    await flush()
    expect(started[started.length - 1]).toBe('D:\\last')
    pending.get('D:\\last')!.resolve()
    await flush()
    expect(finished).toBe(false)
    pending.get('D:\\slow')!.resolve()
    expect([...(await result)]).toEqual([[0, 'available'], [1, 'available'], [2, 'missing'], [3, 'unknown'], [4, 'available']])
    expect(peak).toBe(2)
    expect(active).toBe(0)
    expect(access).toHaveBeenCalledTimes(5)
    expect(listVolumes).toHaveBeenCalledTimes(1)
  })

  it('keeps classification guards and checks duplicate paths separately even with one worker', async () => {
    const access = vi.fn(async (p: string) => {
      if (p.endsWith('bad')) throw new Error('IO')
    })
    const resolver = createAsyncAvailabilityResolver({
      concurrency: 1,
      listVolumes: async () => ({ success: true, data: [volume] }),
      fsPromisesApi: { access },
    })
    const offline = entity('offline'); offline.storageBinding.stableId = 'removed'
    const invalid = entity('invalid'); invalid.storageBinding.relativePath = '..\\escape'
    const inputs = [entity('same'), { resourcePath: 'https://example.com' }, offline, invalid, entity('bad'), entity('same')]
    const before = JSON.stringify(inputs)
    expect([...(await resolver.resolveAvailabilityBatchAsync(inputs)).values()]).toEqual([
      'available', 'available', 'drive-offline', 'unknown', 'unknown', 'available',
    ])
    expect(access.mock.calls.map(([p]) => p)).toEqual(['D:\\same', 'D:\\bad', 'D:\\same'])
    expect(JSON.stringify(inputs)).toBe(before)
  })
})
