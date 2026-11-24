/**
 * achievement-utils.spec.ts — 6 tests
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockSaveManager, mockNotify } = vi.hoisted(() => ({
  mockSaveManager: {
    loadAchievementStates: vi.fn(),
    updateAchievementState: vi.fn(),
  },
  mockNotify: {
    achievement: vi.fn(),
    toast: vi.fn(),
  },
}))

vi.mock('../utils/SaveManager', () => ({ default: mockSaveManager }))
vi.mock('../utils/NotificationService', () => ({ default: mockNotify }))

import { setAchievementDefinitionMap, unlockAchievement } from '../utils/achievementUtils'

describe('achievementUtils', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(setAchievementDefinitionMap as any)(null)
    mockSaveManager.loadAchievementStates.mockResolvedValue({
      unlockedAchievements: new Map(), lastCheckTime: '',
    })
    mockSaveManager.updateAchievementState.mockResolvedValue(true)
  })

  it('1: definitions not registered → DEFINITIONS_NOT_READY', async () => {
    ;(setAchievementDefinitionMap as any)(null)
    const r = await unlockAchievement('nocturne')
    expect(r.success).toBe(false)
    expect(r.reason).toBe('DEFINITIONS_NOT_READY')
  })

  it('2: unknown achievement → UNKNOWN_ACHIEVEMENT', async () => {
    setAchievementDefinitionMap(new Map([['known', { id: 'known', title: 'K' }]]))
    const r = await unlockAchievement('unknown')
    expect(r.success).toBe(false)
    expect(r.reason).toBe('UNKNOWN_ACHIEVEMENT')
  })

  it('3: already unlocked → success + alreadyUnlocked', async () => {
    const def = { id: 'n', title: 'Night Owl', description: 'Play', icon: '' }
    setAchievementDefinitionMap(new Map([['n', def]]))
    mockSaveManager.loadAchievementStates.mockResolvedValue({
      unlockedAchievements: new Map([['n', true]]), lastCheckTime: '',
    })
    const r = await unlockAchievement('n')
    expect(r.success).toBe(true)
    expect(r.alreadyUnlocked).toBe(true)
    expect(mockSaveManager.updateAchievementState).not.toHaveBeenCalled()
  })

  it('4: save failed → SAVE_FAILED', async () => {
    const def = { id: 'n', title: 'N', description: '', icon: '' }
    setAchievementDefinitionMap(new Map([['n', def]]))
    mockSaveManager.loadAchievementStates.mockResolvedValue({
      unlockedAchievements: new Map(), lastCheckTime: '',
    })
    mockSaveManager.updateAchievementState.mockResolvedValue(false)
    const r = await unlockAchievement('n')
    expect(r.success).toBe(false)
    expect(r.reason).toBe('SAVE_FAILED')
  })

  it('5: successful → achievement notification + success', async () => {
    const def = { id: 'n', title: 'Night Owl', description: 'Play at night', icon: 'moon' }
    setAchievementDefinitionMap(new Map([['n', def]]))
    mockSaveManager.loadAchievementStates.mockResolvedValue({
      unlockedAchievements: new Map(), lastCheckTime: '',
    })
    mockSaveManager.updateAchievementState.mockResolvedValue(true)
    const r = await unlockAchievement('n')
    expect(r.success).toBe(true)
    expect(r.alreadyUnlocked).toBe(false)
    expect(mockNotify.achievement).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Night Owl', description: 'Play at night', icon: 'moon' })
    )
  })

  it('6: load throws → UNLOCK_ERROR', async () => {
    const def = { id: 'n', title: 'N', description: '', icon: '' }
    setAchievementDefinitionMap(new Map([['n', def]]))
    mockSaveManager.loadAchievementStates.mockRejectedValue(new Error('DB'))
    const r = await unlockAchievement('n')
    expect(r.success).toBe(false)
    expect(r.reason).toBe('UNLOCK_ERROR')
  })
})
