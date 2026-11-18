import { afterEach, describe, expect, it, vi } from 'vitest'
import { launchDefaultHandler, playAudioHandler } from '../utils/ResourceActionHandlers'
import { dispatchAudioPlaybackConfirmed } from '../utils/audioPlaybackConfirmation'

vi.mock('../utils/NotificationService.ts', () => ({ default: { toast: vi.fn(), native: vi.fn() } }))

const sample = {
  id: { value: 'owned-resource' },
  name: { value: 'Example' },
  resourcePath: { value: 'C:\\Original\\sample.mp3' },
  visitedSessions: { value: ['2026-11-13T00:00:00.000Z'] },
}
const resolved = 'R:\\Resolved\\sample.mp3'

function setup() {
  let current = true
  const updateResource = vi.fn(async () => undefined)
  const closeDetail = vi.fn()
  return {
    context: { isCurrent: () => current, isElectronEnvironment: true, updateResource, closeDetail },
    updateResource,
    closeDetail,
    retire() { current = false },
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('resource action visit acknowledgements', () => {
  it('submits one audio visit only after the matching player confirmation', async () => {
    const { context, updateResource, closeDetail } = setup()
    const player = vi.fn()
    window.addEventListener('global-play-audio', player, { once: true })

    const pending = playAudioHandler(sample, context, resolved)
    expect(player).toHaveBeenCalledOnce()
    const event = player.mock.calls[0][0] as CustomEvent<{ activityRequestId: string }>
    expect(event.detail).toMatchObject({ filePath: resolved, resourcePath: resolved, playCount: 1 })
    expect(updateResource).not.toHaveBeenCalled()

    dispatchAudioPlaybackConfirmed('different-request')
    expect(updateResource).not.toHaveBeenCalled()
    dispatchAudioPlaybackConfirmed(event.detail.activityRequestId)
    expect(await pending).toEqual({ ok: true, action: 'play' })
    expect(updateResource).toHaveBeenCalledExactlyOnceWith('owned-resource', {
      visitedSessions: ['2026-11-13T00:00:00.000Z', expect.any(String)],
    })
    expect(closeDetail).toHaveBeenCalledOnce()
    expect(sample.resourcePath.value).toBe('C:\\Original\\sample.mp3')
    expect(sample.visitedSessions.value).toHaveLength(1)
  })

  it('leaves audio visit history unchanged when the player does not confirm', async () => {
    vi.useFakeTimers()
    const { context, updateResource, closeDetail } = setup()
    const pending = playAudioHandler(sample, context, resolved)
    await vi.advanceTimersByTimeAsync(5000)
    expect(await pending).toEqual({ ok: false, code: 'PLAY_TIMEOUT' })
    expect(updateResource).not.toHaveBeenCalled()
    expect(closeDetail).not.toHaveBeenCalled()
  })

  it('records neither a failed shell open nor a positive ACK after retirement', async () => {
    const fixture = setup()
    const openExternal = vi.fn()
    vi.stubGlobal('electronAPI', { openExternal })
    openExternal.mockResolvedValueOnce({ success: false, error: 'Owned fixture refusal' })
    expect(await launchDefaultHandler(sample, fixture.context, resolved)).toEqual({ ok: false, code: 'OPEN_FAILED' })

    let confirm!: (result: { success: true }) => void
    openExternal.mockImplementationOnce(() => new Promise(resolve => { confirm = resolve }))
    const pending = launchDefaultHandler(sample, fixture.context, resolved)
    expect(openExternal).toHaveBeenLastCalledWith(resolved)
    expect(fixture.updateResource).not.toHaveBeenCalled()
    fixture.retire()
    confirm({ success: true })
    expect(await pending).toEqual({ ok: false, code: 'RESOURCE_SCOPE_CHANGED' })
    expect(fixture.updateResource).not.toHaveBeenCalled()
    expect(fixture.closeDetail).not.toHaveBeenCalled()
  })

  it('records an acknowledged system open using the original resource identity', async () => {
    const { context, updateResource, closeDetail } = setup()
    const openExternal = vi.fn(async () => ({ success: true }))
    vi.stubGlobal('electronAPI', { openExternal })
    expect(await launchDefaultHandler(sample, context, resolved)).toEqual({ ok: true, action: 'open' })
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(resolved)
    expect(updateResource).toHaveBeenCalledExactlyOnceWith('owned-resource', {
      visitedSessions: ['2026-11-13T00:00:00.000Z', expect.any(String)],
    })
    expect(closeDetail).toHaveBeenCalledOnce()
  })
})
