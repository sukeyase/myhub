import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref, type EffectScope } from 'vue'
import { flushPromises } from '@vue/test-utils'
import coverManager from '../utils/CoverManager'
import { useResolvedCoverSource } from '../composables/useResolvedCoverSource'

const activeScopes: EffectScope[] = []

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

afterEach(() => {
  activeScopes.splice(0).forEach((scope) => scope.stop())
  vi.restoreAllMocks()
})

describe('resolved cover source', () => {
  it.each([
    ['https://cdn.example.test/cover #1.png', 'https://cdn.example.test/cover #1.png'],
    ['C:/covers/cover #1.png', 'file:///C:/covers/cover%20%231.png'],
    ['/covers/cover #1.png', 'file:///covers/cover%20%231.png'],
  ])('normalizes an already absolute source synchronously: %s', (source, expected) => {
    const getCoverUrl = vi.spyOn(coverManager, 'getCoverUrl')
    const scope = effectScope()
    activeScopes.push(scope)
    const resolved = scope.run(() => useResolvedCoverSource(source))!

    expect(resolved.url.value).toBe(expected)
    expect(resolved.loading.value).toBe(false)
    expect(getCoverUrl).not.toHaveBeenCalled()
  })

  it('uses CoverManager and ignores a late result from an earlier resource version', async () => {
    const oldResolution = deferred<string>()
    const newResolution = deferred<string>()
    const getCoverUrl = vi.spyOn(coverManager, 'getCoverUrl')
      .mockReturnValueOnce(oldResolution.promise)
      .mockReturnValueOnce(newResolution.promise)
    const source = ref('SaveData/covers/first.png')
    const ownerKey = ref('resource-v1')
    const scope = effectScope()
    activeScopes.push(scope)
    const resolved = scope.run(() => useResolvedCoverSource(source, { ownerKey }))!

    await flushPromises()
    expect(getCoverUrl).toHaveBeenNthCalledWith(1, 'SaveData/covers/first.png')
    expect(resolved.loading.value).toBe(true)

    // A stable relative path can belong to a newly loaded record after the collection changes.
    ownerKey.value = 'resource-v2'
    await flushPromises()
    expect(getCoverUrl).toHaveBeenNthCalledWith(2, 'SaveData/covers/first.png')

    newResolution.resolve('file:///profile/SaveData/covers/first.png')
    await flushPromises()
    expect(resolved.url.value).toBe('file:///profile/SaveData/covers/first.png')
    expect(resolved.loading.value).toBe(false)

    oldResolution.resolve('file:///stale-profile/SaveData/covers/first.png')
    await flushPromises()
    expect(resolved.url.value).toBe('file:///profile/SaveData/covers/first.png')
  })

  it('clears the previous image immediately when the source is removed', async () => {
    const firstResolution = deferred<string>()
    const getCoverUrl = vi.spyOn(coverManager, 'getCoverUrl').mockReturnValue(firstResolution.promise)
    const source = ref('SaveData/covers/games/cover.png')
    const scope = effectScope()
    activeScopes.push(scope)
    const resolved = scope.run(() => useResolvedCoverSource(source))!

    await flushPromises()
    expect(getCoverUrl).toHaveBeenCalledWith('SaveData/covers/games/cover.png')
    source.value = ''
    expect(resolved.url.value).toBe('')
    expect(resolved.loading.value).toBe(false)

    firstResolution.resolve('https://cdn.example.test/old-cover.png')
    await flushPromises()
    expect(resolved.url.value).toBe('')
  })
})
