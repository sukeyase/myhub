import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { useMediaGroupCardBadges } from '../composables/useMediaGroupCardBadges'

describe('media group card badge gallery projection', () => {
  const originalApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')

  afterEach(() => {
    if (originalApi) Object.defineProperty(window, 'electronAPI', originalApi)
    else delete (window as Window & { electronAPI?: unknown }).electronAPI
  })

  it('pages the bounded catalog, refreshes on demand, and skips unsupported pages', async () => {
    const groups = Array.from({ length: 201 }, (_, index) => ({
      id: `group-${index}`,
      displayName: `Group ${index}`,
      memberRefs: [{ resourceType: 'video', resourceId: `video-${index}`, pageId: 'videos' }],
    }))
    const list = vi.fn(async ({ limit, offset }: { limit: number; offset: number }) => ({
      ok: true,
      data: { total: groups.length, groups: groups.slice(offset, offset + limit) },
    }))
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: { mediaGroupListGallery: list },
    })

    const pageId = ref('videos')
    const resourceType = ref('video')
    const scope = effectScope()
    const projection = scope.run(() => useMediaGroupCardBadges({ pageId, resourceType }))
    if (!projection) throw new Error('Badge projection did not initialize in its effect scope')
    await flushPromises()

    expect(list.mock.calls.map(([input]) => input.offset)).toEqual([0, 200])
    expect(list.mock.calls.every(([input]) => input.limit === 200)).toBe(true)
    expect(projection.find('video', 'video-200')).toEqual({
      id: 'group-200', displayName: 'Group 200', resourceType: 'video', resourceId: 'video-200',
    })
    await projection.refresh()
    expect(list).toHaveBeenCalledTimes(4)

    pageId.value = 'novels'
    resourceType.value = 'novel'
    await flushPromises()
    expect(list).toHaveBeenCalledTimes(4)
    scope.stop()
  })
})
