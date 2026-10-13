import { describe, it, expect } from 'vitest'

const {
  RESOURCE_TABLES,
  RESOURCE_TYPE_TO_TABLE,
  normalizeResourceTableName,
  isAllowedTableName,
  resolveTableName,
} = require('../../electron/database/resource-table-map.js')

describe('resource-table-map', () => {
  describe('RESOURCE_TABLES', () => {
    it('should contain exactly the expected whitelist of table names', () => {
      const expected = new Set([
        'games', 'manga', 'audio', 'novel', 'video',
        'software', 'website', 'singleImage', 'other', 'videoFolder',
      ])
      expect(RESOURCE_TABLES).toEqual(expected)
    })
  })

  describe('resolveTableName', () => {
    it("should map 'games' to 'games'", () => {
      expect(resolveTableName('games')).toBe('games')
    })

    it("should map alias 'game' to 'games'", () => {
      expect(resolveTableName('game')).toBe('games')
    })

    it("should map alias 'images' to 'manga'", () => {
      expect(resolveTableName('images')).toBe('manga')
    })

    it("should map alias 'videos' to 'video'", () => {
      expect(resolveTableName('videos')).toBe('video')
    })

    it("should map alias 'novels' to 'novel'", () => {
      expect(resolveTableName('novels')).toBe('novel')
    })

    it("should map alias 'websites' to 'website'", () => {
      expect(resolveTableName('websites')).toBe('website')
    })

    it("should map 'audioFolder' to 'audio' (audioFolder shares audio table)", () => {
      expect(resolveTableName('audioFolder')).toBe('audio')
    })

    it("should map 'videoFolder' to 'videoFolder'", () => {
      expect(resolveTableName('videoFolder')).toBe('videoFolder')
    })

    it("should return null for unknown type 'nonexistent'", () => {
      expect(resolveTableName('nonexistent')).toBeNull()
    })

    it("should return null for empty string ''", () => {
      expect(resolveTableName('')).toBeNull()
    })

    it("should return null for SQL injection attempt 'games; DROP TABLE'", () => {
      expect(resolveTableName('games; DROP TABLE')).toBeNull()
    })

    it('should return null for number 123 (type check)', () => {
      expect(resolveTableName(123)).toBeNull()
    })

    it("should return null for 'anime-series' (page ID, not a resource type)", () => {
      expect(resolveTableName('anime-series')).toBeNull()
    })

    it("should map alias 'single-image' to 'singleImage'", () => {
      expect(resolveTableName('single-image')).toBe('singleImage')
    })
  })

  describe('isAllowedTableName', () => {
    it("should return true for 'settings' (non-resource special table)", () => {
      expect(isAllowedTableName('settings')).toBe(true)
    })

    it("should return false for 'hacked' (not in whitelist)", () => {
      expect(isAllowedTableName('hacked')).toBe(false)
    })
  })
})
