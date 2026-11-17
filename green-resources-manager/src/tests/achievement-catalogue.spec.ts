import { describe, expect, it } from 'vitest'
import { createAchievementCatalogue } from '../config/achievementCatalogue'

describe('myhub achievement catalogue', () => {
  it('keeps the 23 persisted identities and their existing progress rules', () => {
    const catalogue = createAchievementCatalogue()
    expect(catalogue.map(entry => [entry.id, entry.group, entry.kind, entry.target])).toEqual([
      ['image_collector_50', 'imageCollector', 'progress', 50],
      ['image_collector_100', 'imageCollector', 'progress', 100],
      ['image_collector_500', 'imageCollector', 'progress', 500],
      ['image_collector_1000', 'imageCollector', 'progress', 1000],
      ['game_collector_50', 'gameCollector', 'progress', 50],
      ['game_collector_100', 'gameCollector', 'progress', 100],
      ['game_collector_500', 'gameCollector', 'progress', 500],
      ['game_collector_1000', 'gameCollector', 'progress', 1000],
      ['video_collector_50', 'videoCollector', 'progress', 50],
      ['video_collector_100', 'videoCollector', 'progress', 100],
      ['video_collector_500', 'videoCollector', 'progress', 500],
      ['video_collector_1000', 'videoCollector', 'progress', 1000],
      ['game_time_1', 'gameTime', 'progress', 1],
      ['game_time_10', 'gameTime', 'progress', 10],
      ['game_time_20', 'gameTime', 'progress', 20],
      ['game_time_50', 'gameTime', 'progress', 50],
      ['game_time_100', 'gameTime', 'progress', 100],
      ['game_time_500', 'gameTime', 'progress', 500],
      ['game_time_1000', 'gameTime', 'progress', 1000],
      ['first_login', 'firstLogin', 'trigger', null],
      ['serect_click', 'serectClick', 'trigger', null],
      ['nocturne', 'nocturne', 'trigger', null],
      ['flash_game_collector', 'flashGameCollector', 'trigger', null],
    ])
  })

  it('keeps event clues separate from progress without promising a hidden logo', () => {
    const catalogue = createAchievementCatalogue()
    expect(catalogue.filter(entry => entry.isHidden).map(entry => entry.id)).toEqual([
      'serect_click', 'nocturne', 'flash_game_collector',
    ])
    expect(catalogue.filter(entry => entry.kind === 'trigger').every(entry => entry.current === null)).toBe(true)
    expect(catalogue.filter(entry => entry.kind === 'progress').every(entry => !entry.isHidden && entry.current === 0)).toBe(true)
    const logo = catalogue.find(entry => entry.id === 'serect_click')!
    expect(logo.description).toContain('点击一次侧栏标志')
    expect(logo.description).not.toContain('隐藏logo')
    expect(catalogue.every(entry => entry.title.trim() && entry.description.trim() && !entry.unlocked)).toBe(true)
  })

  it('does not share mutable progress or unlock state between factory calls', () => {
    const first = createAchievementCatalogue()
    first[0].current = 50
    first[0].unlocked = true
    first.find(entry => entry.id === 'first_login')!.unlocked = true

    const next = createAchievementCatalogue()
    expect(next[0]).toMatchObject({ current: 0, unlocked: false })
    expect(next.find(entry => entry.id === 'first_login')).toMatchObject({ current: null, unlocked: false })
    expect(next.every((entry, index) => entry !== first[index])).toBe(true)
  })
})
