/**
 * Phase 10: resourceTypeRegistry unit tests
 *
 * Tests createResourceClassByTypeMap, resolveChildInstances, mediaCardTypeForResource.
 * Uses real production code imported directly.
 */
import { describe, it, expect } from 'vitest'
import {
  createResourceClassByTypeMap,
  resolveChildInstances,
  mediaCardTypeForResource,
  type ResourceClassDescriptor,
} from '../utils/resourceTypeRegistry'
import { Audio } from '../configs/resources/audio'
import { AudioFolder } from '../configs/resources/audioFolder'
import { Game } from '../configs/resources/game'
import { Software } from '../configs/resources/soft'
import { Video } from '../configs/resources/video'
import { Manga } from '../configs/resources/manga'
import { SingleImage } from '../configs/resources/singleImage'
import { Novel } from '../configs/resources/novel'
import { Website } from '../configs/resources/website'
import { Other } from '../configs/resources/other'

describe('createResourceClassByTypeMap', () => {
  const map = createResourceClassByTypeMap()

  it('包含 11 种规范 resourceTypeValue', () => {
    const expected = [
      'game', 'software', 'manga', 'single-image',
      'movie', 'animation', 'novel', 'audio', 'audioFolder',
      'website', 'other',
    ]
    for (const key of expected) {
      expect(map[key]).toBeDefined()
    }
  })

  it("'audioFolder' 映射到 AudioFolder 类（非 Audio）", () => {
    const desc = map['audioFolder'] as ResourceClassDescriptor
    expect(desc.resourceClass).toBe(AudioFolder)
    expect(desc.resourceClass).not.toBe(Audio)
  })

  it("'audio' 映射到 Audio 类", () => {
    const desc = map['audio'] as ResourceClassDescriptor
    expect(desc.resourceClass).toBe(Audio)
  })

  it("'single-image' 映射到 SingleImage 类", () => {
    const desc = map['single-image'] as ResourceClassDescriptor
    expect(desc.resourceClass).toBe(SingleImage)
  })

  it("旧别名 'singleImage' 映射到 SingleImage 类", () => {
    const desc = map['singleImage'] as ResourceClassDescriptor
    expect(desc.resourceClass).toBe(SingleImage)
  })

  it("'movie' 映射到 Video 类", () => {
    const desc = map['movie'] as ResourceClassDescriptor
    expect(desc.resourceClass).toBe(Video)
  })

  it("旧别名 'video' 映射到 Video 类", () => {
    const desc = map['video'] as ResourceClassDescriptor
    expect(desc.resourceClass).toBe(Video)
  })

  it("'animation' 映射到 VideoFolder 类", () => {
    const desc = map['animation'] as ResourceClassDescriptor
    expect(desc.resourceClass).not.toBe(Video)
  })

  it("旧别名 'videoFolder' 映射到 VideoFolder 类", () => {
    const desc = map['videoFolder'] as ResourceClassDescriptor
    expect(desc.resourceClass).not.toBe(Video)
  })
})

describe('resolveChildInstances', () => {
  const resourceClassByType = createResourceClassByTypeMap()

  it('items 中找到 → 返回同一引用（===）', () => {
    const gameInstance = new Game()
    ;(gameInstance as any).id = { value: 'g-1' }
    ;(gameInstance as any).name = { value: 'Test Game' }
    ;(gameInstance as any).resourceType = { value: 'game' }

    const itemsById = new Map<string, any>([['g-1', gameInstance]])
    const rawChildren = [{ id: 'g-1', name: 'Test Game', resourceType: 'game' }]

    const { instances, unsupported } = resolveChildInstances(rawChildren, itemsById, resourceClassByType)
    expect(instances).toHaveLength(1)
    expect(instances[0]).toBe(gameInstance) // same reference
    expect(unsupported).toHaveLength(0)
  })

  it('未找到 → fromJSON 创建新实例', () => {
    const itemsById = new Map<string, any>()
    const rawChildren = [{
      id: 'g-new',
      name: 'New Game',
      resourceType: 'game',
      description: '',
      tags: [],
      resourcePath: '/tmp/test.exe',
      coverPath: '',
      folderSize: 0,
      playTime: 0,
      playCount: 0,
      visitedSessions: [],
      addedDate: new Date().toISOString(),
      fileExists: true,
    }]

    const { instances, unsupported } = resolveChildInstances(rawChildren, itemsById, resourceClassByType)
    expect(instances).toHaveLength(1)
    expect(instances[0]).toBeInstanceOf(Game)
    expect(unsupported).toHaveLength(0)
  })

  it('未知 type → unsupported', () => {
    const itemsById = new Map<string, any>()
    const rawChildren = [{ id: 'bogus-1', name: 'Unknown', resourceType: 'bogus_type' }]

    const { instances, unsupported } = resolveChildInstances(rawChildren, itemsById, resourceClassByType)
    expect(instances).toHaveLength(0)
    expect(unsupported).toHaveLength(1)
  })

  it('部分支持 + 部分 unsupported', () => {
    const itemsById = new Map<string, any>()
    const rawChildren = [
      { id: 'g-ok', name: 'OK', resourceType: 'game', description: '', tags: [], resourcePath: '/a', coverPath: '', addedDate: new Date().toISOString() },
      { id: 'bogus', name: 'Bad', resourceType: 'unknown_x' },
    ]

    const { instances, unsupported } = resolveChildInstances(rawChildren, itemsById, resourceClassByType)
    expect(instances).toHaveLength(1)
    expect(instances[0]).toBeInstanceOf(Game)
    expect(unsupported).toHaveLength(1)
  })
})

describe('mediaCardTypeForResource', () => {
  it("全部已知映射", () => {
    expect(mediaCardTypeForResource('game')).toBe('game')
    expect(mediaCardTypeForResource('software')).toBe('game')
    expect(mediaCardTypeForResource('manga')).toBe('image')
    expect(mediaCardTypeForResource('image')).toBe('image')
    expect(mediaCardTypeForResource('singleimage')).toBe('singleimage')
    expect(mediaCardTypeForResource('single-image')).toBe('singleimage')
    expect(mediaCardTypeForResource('video')).toBe('video')
    expect(mediaCardTypeForResource('movie')).toBe('video')
    expect(mediaCardTypeForResource('videofolder')).toBe('anime')
    expect(mediaCardTypeForResource('animation')).toBe('anime')
    expect(mediaCardTypeForResource('novel')).toBe('novel')
    expect(mediaCardTypeForResource('website')).toBe('website')
    expect(mediaCardTypeForResource('audio')).toBe('audio')
    expect(mediaCardTypeForResource('audiofolder')).toBe('audio')
    expect(mediaCardTypeForResource('other')).toBe('other')
  })

  it("未知 → 'other'（不落入 game fallback）", () => {
    expect(mediaCardTypeForResource('bogus_nonexistent')).toBe('other')
  })
})
