import { describe, expect, it, vi } from 'vitest'
import { createAchievementCatalogue } from '../config/achievementCatalogue'
import { planAchievementPersistence, projectAchievementProgress, readAchievementSnapshot } from '../utils/achievementSnapshot'

describe('achievement resource snapshot', () => {
  it('counts only successful array replies, joins video categories and sums finite positive play seconds', async () => {
    const saved = new Map([['first_login', true]])
    const read = vi.fn(async (page: string) => ({ ok: true, data: {
      images: [{}, {}],
      games: [{ playTime: 1800 }, { playTime: 1801 }, { playTime: -5 }, { playTime: Infinity }, { playTime: '900' }, null],
      videos: [{}],
      'anime-series': [{}, {}],
    }[page] }))
    const snapshot = await readAchievementSnapshot(read, async () => ({ unlockedAchievements: saved }))
    expect(read.mock.calls.map(([page]) => page)).toEqual(['images', 'games', 'videos', 'anime-series'])
    expect(snapshot).toEqual({ imageCount: 2, gameCount: 6, videoCount: 3, totalGameTime: 3601, saved })
    snapshot.saved.set('first_login', false)
    expect(saved.get('first_login')).toBe(true)
  })

  it('does not turn malformed or failed page data into resource counts', async () => {
    const snapshot = await readAchievementSnapshot(async page => page === 'images'
      ? { ok: false, data: [{}] } : { ok: true, data: { length: 100 } }, async () => ({}))
    expect(snapshot).toEqual({ imageCount: 0, gameCount: 0, videoCount: 0, totalGameTime: 0, saved: new Map() })
  })

  it('projects independent catalogue records and plans only newly earned effects', () => {
    const catalogue = createAchievementCatalogue()
    const saved = new Map([['first_login', true], ['game_collector_50', true], ['foreign', true]])
    const projected = projectAchievementProgress(catalogue,
      { imageCount: 50, gameCount: 0, videoCount: 49, totalGameTime: 3599 }, saved)
    expect(projected.find(entry => entry.id === 'game_collector_50')).toMatchObject({ unlocked: true, current: 0 })
    expect(projected.find(entry => entry.id === 'first_login')).toMatchObject({ unlocked: true, current: null })
    expect(projected.find(entry => entry.id === 'game_time_1')).toMatchObject({ unlocked: false, current: 0 })
    expect(catalogue.every(entry => entry.unlocked === false)).toBe(true)
    const plan = planAchievementPersistence(projected, saved)
    expect(plan.newlyUnlocked.map(entry => entry.id)).toEqual(['image_collector_50'])
    expect(plan.changes.size).toBe(catalogue.length)
    expect(plan.changes.get('game_collector_50')).toBe(true)
    expect(saved.has('image_collector_50')).toBe(false)
  })
})
