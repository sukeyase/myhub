import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { disposeInterfaceCues, playInterfaceCue } from '../utils/interfaceCues'

function audioFixture(state: AudioContextState = 'running') {
  const oscillators: any[] = []
  const gains: any[] = []
  const context = {
    state, currentTime: 10, destination: {},
    resume: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    createOscillator: vi.fn(() => {
      const node = { type: '', frequency: { setValueAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: null as null | (() => void) }
      oscillators.push(node)
      return node
    }),
    createGain: vi.fn(() => {
      const node = { gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() }
      gains.push(node)
      return node
    }),
  }
  const constructor = vi.fn(function () { return context })
  vi.stubGlobal('AudioContext', constructor)
  return { context, constructor, oscillators, gains }
}
beforeEach(() => disposeInterfaceCues())
afterEach(() => { disposeInterfaceCues(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('original interface cues', () => {
  it.each([
    ['unlock', [440, 660], 0.06],
    ['screenshot', [880], 0.045],
    ['achievement', [440, 550, 660], 0.075],
  ] as const)('schedules the bounded %s score with quiet envelopes', (kind, frequencies, duration) => {
    const f = audioFixture()
    expect(f.constructor).not.toHaveBeenCalled()
    playInterfaceCue(kind)
    expect(f.constructor).toHaveBeenCalledTimes(1)
    expect(f.oscillators).toHaveLength(frequencies.length)
    frequencies.forEach((frequency, index) => {
      const start = 10 + index * (duration + 0.015)
      const oscillator = f.oscillators[index]
      const gain = f.gains[index]
      expect(oscillator.type).toBe('sine')
      expect(oscillator.frequency.setValueAtTime).toHaveBeenCalledWith(frequency, start)
      expect(oscillator.start).toHaveBeenCalledWith(start)
      expect(oscillator.stop).toHaveBeenCalledWith(start + duration)
      expect(gain.gain.setValueAtTime).toHaveBeenCalledWith(0, start)
      expect(gain.gain.linearRampToValueAtTime.mock.calls).toEqual([[0.04, start + 0.005], [0, start + duration]])
      oscillator.onended()
      expect(oscillator.disconnect).toHaveBeenCalledTimes(1)
      expect(gain.disconnect).toHaveBeenCalledTimes(1)
    })
    playInterfaceCue('screenshot')
    expect(f.constructor).toHaveBeenCalledTimes(1)
    expect(f.oscillators).toHaveLength(frequencies.length + 1)
  })
  it('drops overlaps and stops/disconnects nodes on pagehide without duplicate cleanup', () => {
    const f = audioFixture()
    playInterfaceCue('achievement')
    playInterfaceCue('unlock')
    expect(f.oscillators).toHaveLength(3)
    window.dispatchEvent(new Event('pagehide'))
    disposeInterfaceCues()
    expect(f.context.close).toHaveBeenCalledTimes(1)
    for (const oscillator of f.oscillators) {
      expect(oscillator.stop).toHaveBeenCalledTimes(2)
      expect(oscillator.disconnect).toHaveBeenCalledTimes(1)
      expect(oscillator.onended).toBeNull()
    }
  })
  it('does not replay a dropped cue when suspended resume resolves', async () => {
    const f = audioFixture('suspended')
    let resume!: () => void
    f.context.resume.mockReturnValue(new Promise<void>(resolve => { resume = resolve }))
    playInterfaceCue('achievement')
    expect(f.context.resume).toHaveBeenCalledTimes(1)
    f.context.state = 'running'
    resume()
    await Promise.resolve()
    expect(f.oscillators).toHaveLength(0)
    playInterfaceCue('screenshot')
    expect(f.oscillators).toHaveLength(1)
  })
  it('absorbs resume rejection without delayed playback or unhandled rejection', async () => {
    const f = audioFixture('suspended')
    f.context.resume.mockRejectedValue(new Error('Autoplay denied'))
    expect(() => playInterfaceCue('unlock')).not.toThrow()
    await Promise.resolve()
    expect(f.oscillators).toHaveLength(0)
  })
  it('safely ignores unavailable APIs and constructor failures', () => {
    vi.stubGlobal('AudioContext', undefined)
    expect(() => playInterfaceCue('unlock')).not.toThrow()
    vi.stubGlobal('AudioContext', vi.fn(function () { throw new Error('Unavailable') }))
    expect(() => playInterfaceCue('unlock')).not.toThrow()
  })
  it.each(['createGain', 'start'] as const)('cleans up on %s failures', stage => {
    const f = audioFixture()
    if (stage === 'createGain') f.context.createGain.mockImplementation(() => { throw new Error('gain') })
    else {
      const make = f.context.createOscillator.getMockImplementation()!
      f.context.createOscillator.mockImplementation(() => {
        const node = make()
        node.start.mockImplementation(() => { throw new Error('start') })
        return node
      })
    }
    expect(() => playInterfaceCue('unlock')).not.toThrow()
    expect(f.oscillators[0].disconnect).toHaveBeenCalledTimes(1)
    expect(f.context.close).toHaveBeenCalledTimes(1)
  })
  it('retires only the three source MP3 payloads and their packaging entries', () => {
    const root = resolve(import.meta.dirname, '../..')
    const packageText = readFileSync(resolve(root, 'package.json'), 'utf8')
    const consumers = ['src/App.vue', 'src/composables/game/useGameScreenshot.ts', 'src/pages/user/AchievementView.vue']
    for (const name of ['unlock', 'camera', 'achievement']) {
      expect(existsSync(resolve(root, 'public', name + '.mp3'))).toBe(false)
      expect(packageText).not.toContain('public/' + name + '.mp3')
      for (const consumer of consumers) expect(readFileSync(resolve(root, consumer), 'utf8')).not.toContain(name + '.mp3')
    }
    const helper = readFileSync(resolve(root, 'src/utils/interfaceCues.ts'), 'utf8')
    expect(helper).not.toMatch(/new Audio\(|fetch\(|decodeAudioData\(|data:audio/)
  })
})
