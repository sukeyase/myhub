import { describe, expect, it } from 'vitest'
import { createSettingsFormDefaults } from '../models/settingsFormDefaults'

describe('settings form defaults', () => {
  it('returns reset-equivalent defaults with independent nested values and explicit undefined fields', () => {
    const initialDefaults = createSettingsFormDefaults()
    const resetDefaults = createSettingsFormDefaults()

    expect(resetDefaults).toEqual(initialDefaults)
    expect(initialDefaults.autoDownloadUpdates).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(initialDefaults.game, 'launchTools')).toBe(true)
    expect(initialDefaults.game.launchTools).toBeUndefined()

    expect(resetDefaults).not.toBe(initialDefaults)
    expect(resetDefaults.image).not.toBe(initialDefaults.image)
    expect(resetDefaults.game).not.toBe(initialDefaults.game)
    resetDefaults.image.listPageSize = 99
    expect(initialDefaults.image.listPageSize).toBe(20)
  })
})
