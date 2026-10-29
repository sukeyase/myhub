import { afterEach, describe, expect, it, vi } from 'vitest'
import App from '../App.vue'
import { disposeInterfaceCues } from '../utils/interfaceCues'
import { unlockAchievement } from '../utils/achievementUtils'

// Logo methods do not need disk-backed navigation configuration.
vi.mock('../configs/pages/PageConfigLoader', () => ({
  PageConfigLoader: class {},
  pageConfigLoader: {},
  getPageConfigById: vi.fn(),
  getVisiblePageConfigs: vi.fn(() => []),
  getAllPageConfigs: vi.fn(() => []),
}))
vi.mock('../utils/achievementUtils', () => ({
  unlockAchievement: vi.fn().mockResolvedValue({ success: true }),
  setAchievementDefinitionMap: vi.fn(),
}))
afterEach(() => { disposeInterfaceCues(); vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('logo click preserves the themed brand when original cue audio is unavailable', () => {
  it.each(['absent', 'throwing'] as const)('%s AudioContext never blocks the themed mark or achievement', mode => {
    vi.stubGlobal('AudioContext', mode === 'absent' ? undefined : vi.fn(function () { throw new Error('Unavailable') }))
    const computed = App.computed as unknown as {
      themeAppMarkUrl: (this: { theme: string; themeAppMarkFailed: boolean }) => string
      logoIcon: (this: { themeAppMarkUrl: string }) => string
    }
    const methods = App.methods!
    const owner = {
      theme: 'a',
      themeAppMarkFailed: false,
      playUnlockSound: methods.playUnlockSound,
      get themeAppMarkUrl() {
        return computed.themeAppMarkUrl.call(this)
      },
    }
    const originalMark = computed.logoIcon.call(owner)
    expect(originalMark).toContain('/themes/a/brand/app-mark.svg')

    expect(() => methods.onLogoClick.call(owner)).not.toThrow()
    expect(computed.logoIcon.call(owner)).toBe(originalMark)

    owner.theme = 'b'
    expect(computed.logoIcon.call(owner)).toContain('/themes/b/app-mark.svg')
    expect(unlockAchievement).toHaveBeenCalledExactlyOnceWith('serect_click')
  })
})
