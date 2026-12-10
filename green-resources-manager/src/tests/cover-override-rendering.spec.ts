import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import MediaCardCover from '../components/media-card/MediaCardCover.vue'
import { emitRendererEvent } from '../services/rendererEventBus'
import type { CoverStudioOverride, CoverStudioTarget } from '../types/coverStudio'

const group: CoverStudioTarget = { targetKind: 'media_group', targetType: '', targetId: 'k3-group' }
const video: CoverStudioTarget = { targetKind: 'resource', targetType: 'video', targetId: 'k3-video' }

function fixture(target: CoverStudioTarget, version: number): CoverStudioOverride {
  return {
    ...target, coverUrl: `file:///synthetic-thumbnail/${target.targetId}.jpg?v=${version}`,
    coverFileName: null, sourceResourceId: null, sourceResourceType: null,
    focalX: 34, focalY: 76, width: 1200, height: 900, aspectRatio: 4 / 3, updatedAtMs: version,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(settle => { resolve = settle })
  return { promise, resolve }
}

const wrappers: VueWrapper[] = []
afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  localStorage.removeItem('butter-manager-settings')
  vi.unstubAllGlobals()
})

function installBridge() {
  let update: (target: CoverStudioTarget) => void = () => undefined
  const removeListener = vi.fn()
  const read = vi.fn(async (targets: CoverStudioTarget[]) => ({
    ok: true as const, entries: targets.map(target => fixture(target, 1)),
  }))
  const listen = vi.fn((callback: typeof update) => {
    update = callback
    return removeListener
  })
  vi.stubGlobal('electronAPI', { coverStudioGetOverridesBatch: read, onCoverOverrideChanged: listen })
  return { read, listen, removeListener, update: (target: CoverStudioTarget) => update(target) }
}

function mountCovers(targets: CoverStudioTarget[]) {
  const wrapper = mount(defineComponent({
    render: () => h('main', targets.map((target, index) => h(MediaCardCover, {
      key: index,
      overrideTarget: target,
      alt: target.targetId,
      source: 'about:blank',
    }, {
      default: ({ coverImageAttributes }: { coverImageAttributes: Record<string, unknown> }) => h('img', coverImageAttributes),
    }))),
  }))
  wrappers.push(wrapper)
  return wrapper
}

describe('live custom-cover readers', () => {
  it('deduplicates mounted cards and refreshes only the changed stable target', async () => {
    const bridge = installBridge()
    const wrapper = mountCovers([video, group, video])
    await flushPromises()
    expect(bridge.listen).toHaveBeenCalledTimes(1)
    expect(bridge.read).toHaveBeenCalledExactlyOnceWith([video, group])
    expect(wrapper.findAll('img').map(image => image.attributes('src'))).toEqual([
      fixture(video, 1).coverUrl, fixture(group, 1).coverUrl, fixture(video, 1).coverUrl,
    ])
    expect(wrapper.find('img').element.style.objectPosition).toBe('34% 76%')
    const update = deferred<{ ok: true; entries: CoverStudioOverride[] }>()
    bridge.read.mockReturnValueOnce(update.promise)
    bridge.update(group)
    await flushPromises()
    expect(bridge.read).toHaveBeenLastCalledWith([group])
    expect(wrapper.findAll('img')[1].attributes('src')).toBe(fixture(group, 1).coverUrl)
    update.resolve({ ok: true, entries: [fixture(group, 2)] })
    await flushPromises()
    expect(wrapper.findAll('img')[1].attributes('src')).toBe(fixture(group, 2).coverUrl)
    wrappers.pop()?.unmount()
    expect(bridge.removeListener).toHaveBeenCalledTimes(1)
  })

  it('drops late private pixels across disguise and profile invalidation', async () => {
    const bridge = installBridge()
    const old = deferred<{ ok: true; entries: CoverStudioOverride[] }>()
    bridge.read.mockReturnValueOnce(old.promise)
    const wrapper = mountCovers([video])
    await flushPromises()
    localStorage.setItem('butter-manager-settings', JSON.stringify({ disguiseMode: true }))
    emitRendererEvent('disguise-mode-changed', { enabled: true })
    old.resolve({ ok: true, entries: [fixture(video, 99)] })
    await flushPromises()
    expect(wrapper.find('img').attributes('src')).toBe('about:blank')
    bridge.update(video)
    await flushPromises()
    expect(bridge.read).toHaveBeenCalledTimes(1)
    localStorage.removeItem('butter-manager-settings')
    emitRendererEvent('disguise-mode-changed', { enabled: false })
    await flushPromises()
    expect(wrapper.find('img').attributes('src')).toBe(fixture(video, 1).coverUrl)
    bridge.read.mockResolvedValueOnce({ ok: true, entries: [] })
    emitRendererEvent('grm:user-profile-saved', undefined)
    await flushPromises()
    expect(wrapper.find('img').attributes('src')).toBe('about:blank')
  })
})
