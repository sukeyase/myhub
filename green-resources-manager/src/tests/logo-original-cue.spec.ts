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

describe('logo click retains its action when original cue audio is unavailable', () => {
  it.each(['absent', 'throwing'] as const)('%s AudioContext never blocks logo state or achievement', mode => {
    vi.stubGlobal('AudioContext', mode === 'absent' ? undefined : vi.fn(function () { throw new Error('Unavailable') }))
    const methods = App.methods!
    const owner = { isLogoClicked: false, playUnlockSound: methods.playUnlockSound }
    expect(() => methods.onLogoClick.call(owner)).not.toThrow()
    expect(owner.isLogoClicked).toBe(true)
    expect(unlockAchievement).toHaveBeenCalledExactlyOnceWith('serect_click')
  })
})
