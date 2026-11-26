import { afterEach, describe, expect, it, vi } from 'vitest'
import { emitRendererEvent, onRendererEvent } from '../services/rendererEventBus'

describe('rendererEventBus', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('publishes typed route events once and keeps the explicit legacy observer boundary', () => {
    const typedListener = vi.fn()
    const legacyObserver = vi.fn()
    const unsubscribe = onRendererEvent('route-changed', typedListener)
    window.addEventListener('route-changed', legacyObserver)

    emitRendererEvent('route-changed', { routeName: 'resource-library' })

    expect(typedListener).toHaveBeenCalledTimes(1)
    expect(typedListener).toHaveBeenCalledWith({ routeName: 'resource-library' })
    expect(legacyObserver).toHaveBeenCalledTimes(1)
    expect((legacyObserver.mock.calls[0][0] as CustomEvent).detail).toEqual({ routeName: 'resource-library' })

    unsubscribe()
    unsubscribe()
    emitRendererEvent('route-changed', { routeName: 'home' })
    expect(typedListener).toHaveBeenCalledTimes(1)
    expect(legacyObserver).toHaveBeenCalledTimes(2)
    window.removeEventListener('route-changed', legacyObserver)
  })

  it('bridges legacy batch-import input only while a typed listener owns the channel', () => {
    const typedListener = vi.fn()
    const addListenerSpy = vi.spyOn(window, 'addEventListener')
    const removeListenerSpy = vi.spyOn(window, 'removeEventListener')
    const unsubscribe = onRendererEvent('home-open-batch-import', typedListener)
    const addedBridge = addListenerSpy.mock.calls.find(([type]) => type === 'home-open-batch-import')?.[1]

    expect(addedBridge).toBeTypeOf('function')
    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    expect(typedListener).toHaveBeenCalledTimes(1)

    unsubscribe()
    const removedBridge = removeListenerSpy.mock.calls.find(([type]) => type === 'home-open-batch-import')?.[1]
    expect(removedBridge).toBe(addedBridge)

    emitRendererEvent('home-open-batch-import', undefined)
    expect(typedListener).toHaveBeenCalledTimes(1)
  })

  it('keeps a replacement listener and legacy input bridge after stale duplicate cleanup', () => {
    const shared = vi.fn()
    const replacement = vi.fn()
    const addListenerSpy = vi.spyOn(window, 'addEventListener')
    const removeListenerSpy = vi.spyOn(window, 'removeEventListener')
    const ownerA = onRendererEvent('home-open-batch-import', shared)
    const ownerB = onRendererEvent('home-open-batch-import', shared)
    const bridge = addListenerSpy.mock.calls.find(([type]) => type === 'home-open-batch-import')?.[1]
    const ownerReplacement = onRendererEvent('home-open-batch-import', replacement)

    try {
      emitRendererEvent('home-open-batch-import', undefined)
      expect(shared).toHaveBeenCalledTimes(1)
      expect(replacement).toHaveBeenCalledTimes(1)
      ownerA()
      emitRendererEvent('home-open-batch-import', undefined)
      expect(shared).toHaveBeenCalledTimes(2)
      expect(replacement).toHaveBeenCalledTimes(2)
      expect(removeListenerSpy.mock.calls.filter(([type]) => type === 'home-open-batch-import')).toHaveLength(0)

      emitRendererEvent('home-open-batch-import', undefined)
      expect(replacement).toHaveBeenCalledTimes(3)
      ownerB()

      emitRendererEvent('home-open-batch-import', undefined)
      expect(replacement).toHaveBeenCalledTimes(4)
      window.dispatchEvent(new CustomEvent('home-open-batch-import'))
      expect(replacement).toHaveBeenCalledTimes(5)
      expect(removeListenerSpy.mock.calls.filter(([type]) => type === 'home-open-batch-import')).toHaveLength(0)
    } finally {
      ownerA()
      ownerB()
      ownerReplacement()
    }

    const removedBridge = removeListenerSpy.mock.calls.find(([type]) => type === 'home-open-batch-import')?.[1]
    expect(removedBridge).toBe(bridge)
    emitRendererEvent('home-open-batch-import', undefined)
    window.dispatchEvent(new CustomEvent('home-open-batch-import'))
    expect(replacement).toHaveBeenCalledTimes(5)
  })

  it('skips a listener removed earlier in the same synchronous dispatch', () => {
    const removedListener = vi.fn()
    let unsubscribeRemoved = () => {}
    const firstListener = vi.fn(() => unsubscribeRemoved())
    const unsubscribeFirst = onRendererEvent('home-open-batch-import', firstListener)
    unsubscribeRemoved = onRendererEvent('home-open-batch-import', removedListener)

    emitRendererEvent('home-open-batch-import', undefined)

    expect(firstListener).toHaveBeenCalledTimes(1)
    expect(removedListener).not.toHaveBeenCalled()
    unsubscribeFirst()
  })

  it('keeps private playlist requests inside the typed renderer boundary', () => {
    const listener = vi.fn()
    const domObserver = vi.fn()
    const unsubscribe = onRendererEvent('global-add-to-playlist', listener)
    window.addEventListener('global-add-to-playlist', domObserver)

    emitRendererEvent('global-add-to-playlist', {
      id: 'audio-1',
      name: 'Track',
      filePath: 'C:/music/track.mp3',
      resourcePath: 'C:/music/track.mp3',
      storageBinding: null,
      artist: 'Artist',
      duration: 90,
      coverPath: '',
    })

    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener.mock.calls[0][0]).toMatchObject({ id: 'audio-1', filePath: 'C:/music/track.mp3' })
    expect(domObserver).not.toHaveBeenCalled()

    unsubscribe()
    window.removeEventListener('global-add-to-playlist', domObserver)
  })

  it('keeps internal appearance, recommendation, and audio-layout signals off window', () => {
    const privateObserver = vi.fn()
    window.addEventListener('appearance-changed', privateObserver)
    window.addEventListener('recommendations-toggled', privateObserver)
    window.addEventListener('audio-player-layout-changed', privateObserver)

    emitRendererEvent('appearance-changed', { appearance: null, themeId: 'dark', resolvedTheme: 'dark' })
    emitRendererEvent('recommendations-toggled', { enabled: false })
    emitRendererEvent('audio-player-layout-changed', 'bottom')

    expect(privateObserver).not.toHaveBeenCalled()
    window.removeEventListener('appearance-changed', privateObserver)
    window.removeEventListener('recommendations-toggled', privateObserver)
    window.removeEventListener('audio-player-layout-changed', privateObserver)
  })
})
