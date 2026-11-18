import { describe, it, expect } from 'vitest'
import { Game } from '../configs/resources/game'
import { Novel } from '../configs/resources/novel'
import { Audio } from '../configs/resources/audio'
import { Video } from '../configs/resources/video'
import { Software } from '../configs/resources/soft'
import { Manga } from '../configs/resources/manga'
import { SingleImage } from '../configs/resources/singleImage'
import { VideoFolder } from '../configs/resources/videoFolder'
import { AudioFolder } from '../configs/resources/audioFolder'
import { Other } from '../configs/resources/other'
import { Website } from '../configs/resources/website'
import { ResourceField } from '../configs/resources/base/ResourceField'
import { BaseResources } from '../configs/resources/base/ResourcesDataBase'
import { ref } from 'vue'

/**
 * A mock storage binding object used in round-trip tests.
 */
function makeMockBinding(overrides: Record<string, unknown> = {}) {
  return {
    stableId: 'mock-stable-id-001',
    relativePath: '/mock/storage/path',
    storageId: 'storage-uuid-abc-123',
    bindingType: 'file',
    ...overrides,
  }
}

/** Helper: serialize → deserialize → fromJSON → getSaveData round-trip */
function roundTrip<T>(
  instance: { getSaveData(): Record<string, unknown> },
  fromJSON: (json: Record<string, unknown>) => T
): T {
  const json = JSON.parse(JSON.stringify(instance.getSaveData())) as Record<string, unknown>
  return fromJSON(json)
}

describe('StorageBinding model persistence', () => {
  it('keeps generated identity for empty IDs and unwraps Vue field references', () => {
    expect(Game.fromJSON({ id: '' }).id.value).toEqual(expect.any(String))
    expect(Game.fromJSON({ id: '' }).id.value).not.toBe('')
    expect(BaseResources.extractPrimitiveValue(ref('stored-id'))).toBe('stored-id')
  })
  // --- 1. Game.getSaveData() includes storageBinding field (null by default) ---
  it('Game.getSaveData() includes storageBinding field with null by default', () => {
    const game = new Game()
    const data = game.getSaveData()
    expect(data).toHaveProperty('storageBinding')
    expect(data.storageBinding).toBeNull()
  })

  // --- 2. Game.fromJSON() restores storageBinding from JSON ---
  it('Game.fromJSON() restores storageBinding from JSON', () => {
    const binding = makeMockBinding()
    const source = new Game()
    source.storageBinding.value = binding
    const json = source.getSaveData()
    expect(json.storageBinding).toEqual(binding)

    const restored = Game.fromJSON(json)
    expect(restored.storageBinding.value).toEqual(binding)
    expect(restored.storageBinding.value.stableId).toBe('mock-stable-id-001')
    expect(restored.storageBinding.value.bindingType).toBe('file')
  })

  // --- 3. Novel round-trip preserves binding ---
  it('Novel round-trip preserves storageBinding', () => {
    const binding = makeMockBinding({ stableId: 'novel-binding' })
    const source = new Novel()
    source.name.value = 'Test Novel'
    source.resourcePath.value = '/novels/test.epub'
    source.storageBinding.value = binding

    const restored = roundTrip(source, Novel.fromJSON.bind(Novel) as (json: Record<string, unknown>) => Novel)
    expect(restored.name.value).toBe('Test Novel')
    expect(restored.resourcePath.value).toBe('/novels/test.epub')
    expect(restored.storageBinding.value).toEqual(binding)
  })

  // --- 4. Audio round-trip preserves binding ---
  it('Audio round-trip preserves storageBinding', () => {
    const binding = makeMockBinding({ stableId: 'audio-binding' })
    const source = new Audio()
    source.name.value = 'Test Audio'
    source.resourcePath.value = '/music/test.mp3'
    source.storageBinding.value = binding

    const restored = roundTrip(source, Audio.fromJSON.bind(Audio) as (json: Record<string, unknown>) => Audio)
    expect(restored.name.value).toBe('Test Audio')
    expect(restored.storageBinding.value).toEqual(binding)
  })

  // --- 5. Video round-trip preserves binding ---
  it('Video round-trip preserves storageBinding', () => {
    const binding = makeMockBinding({ stableId: 'video-binding' })
    const source = new Video()
    source.name.value = 'Test Video'
    source.resourcePath.value = '/videos/test.mp4'
    source.storageBinding.value = binding

    const restored = roundTrip(source, Video.fromJSON.bind(Video) as (json: Record<string, unknown>) => Video)
    expect(restored.name.value).toBe('Test Video')
    expect(restored.storageBinding.value).toEqual(binding)
  })

  // --- 6. Software round-trip preserves binding ---
  it('Software round-trip preserves storageBinding', () => {
    const binding = makeMockBinding({ stableId: 'soft-binding' })
    const source = new Software()
    source.name.value = 'Test Software'
    source.resourcePath.value = '/apps/test.exe'
    source.storageBinding.value = binding

    const restored = roundTrip(source, Software.fromJSON.bind(Software) as (json: Record<string, unknown>) => Software)
    expect(restored.name.value).toBe('Test Software')
    expect(restored.storageBinding.value).toEqual(binding)
  })

  // --- 7. Manga round-trip preserves binding ---
  it('Manga round-trip preserves storageBinding', () => {
    const binding = makeMockBinding({ stableId: 'manga-binding' })
    const source = new Manga()
    source.name.value = 'Test Manga'
    source.resourcePath.value = '/manga/test.cbz'
    source.storageBinding.value = binding

    const restored = roundTrip(source, Manga.fromJSON.bind(Manga) as (json: Record<string, unknown>) => Manga)
    expect(restored.name.value).toBe('Test Manga')
    expect(restored.storageBinding.value).toEqual(binding)
  })

  // --- 8. SingleImage round-trip preserves binding ---
  it('SingleImage round-trip preserves storageBinding', () => {
    const binding = makeMockBinding({ stableId: 'image-binding' })
    const source = new SingleImage()
    source.name.value = 'Test Image'
    source.resourcePath.value = '/images/test.png'
    source.storageBinding.value = binding

    const restored = roundTrip(source, SingleImage.fromJSON.bind(SingleImage) as (json: Record<string, unknown>) => SingleImage)
    expect(restored.name.value).toBe('Test Image')
    expect(restored.storageBinding.value).toEqual(binding)
  })

  // --- 9. VideoFolder round-trip preserves binding ---
  it('VideoFolder round-trip preserves storageBinding', () => {
    const binding = makeMockBinding({ stableId: 'videofolder-binding' })
    const source = new VideoFolder()
    source.name.value = 'Test VideoFolder'
    source.resourcePath.value = '/anime/test-series'
    source.storageBinding.value = binding

    const restored = roundTrip(source, VideoFolder.fromJSON.bind(VideoFolder) as (json: Record<string, unknown>) => VideoFolder)
    expect(restored.name.value).toBe('Test VideoFolder')
    expect(restored.storageBinding.value).toEqual(binding)
  })

  // --- 10. AudioFolder round-trip preserves binding ---
  it('AudioFolder round-trip preserves storageBinding', () => {
    const binding = makeMockBinding({ stableId: 'audiofolder-binding' })
    const source = new AudioFolder()
    source.name.value = 'Test AudioFolder'
    source.resourcePath.value = '/music/test-album'
    source.storageBinding.value = binding

    const restored = roundTrip(source, AudioFolder.fromJSON.bind(AudioFolder) as (json: Record<string, unknown>) => AudioFolder)
    expect(restored.name.value).toBe('Test AudioFolder')
    expect(restored.storageBinding.value).toEqual(binding)
  })

  // --- 11. Other round-trip preserves binding ---
  it('Other round-trip preserves storageBinding', () => {
    const binding = makeMockBinding({ stableId: 'other-binding' })
    const source = new Other()
    source.name.value = 'Test Other'
    source.resourcePath.value = '/misc/test.dat'
    source.storageBinding.value = binding

    const restored = roundTrip(source, Other.fromJSON.bind(Other) as (json: Record<string, unknown>) => Other)
    expect(restored.name.value).toBe('Test Other')
    expect(restored.storageBinding.value).toEqual(binding)
  })

  // --- 12. Website round-trip preserves binding (null case) ---
  it('Website round-trip preserves storageBinding (null)', () => {
    const binding = makeMockBinding({ stableId: 'website-binding' })
    const source = new Website()
    source.name.value = 'Test Website'
    source.resourcePath.value = 'https://example.com'
    source.storageBinding.value = binding

    const restored = roundTrip(source, Website.fromJSON.bind(Website) as (json: Record<string, unknown>) => Website)
    expect(restored.name.value).toBe('Test Website')
    expect(restored.storageBinding.value).toEqual(binding)
  })

  // --- 13. Old JSON without storageBinding key → fromJSON → value is null ---
  it('fromJSON accepts old JSON without storageBinding key', () => {
    const oldJson = {
      id: 'old-game-1',
      resourceType: 'game',
      name: 'Legacy Game',
      resourcePath: '/games/legacy.exe',
      tags: [],
    }
    const game = Game.fromJSON(oldJson)
    // Field was never assigned, so constructor default (null) persists
    expect(game.storageBinding.value).toBeNull()
    expect(game.name.value).toBe('Legacy Game')
    expect(game.resourcePath.value).toBe('/games/legacy.exe')
  })

  // --- 14. Old JSON with storageBinding: null → fromJSON → value is null ---
  it('fromJSON handles explicit storageBinding: null', () => {
    const json = {
      id: 'game-null-binding',
      resourceType: 'game',
      name: 'Explicit Null',
      resourcePath: '/games/null.exe',
      tags: [],
      storageBinding: null,
    }
    const game = Game.fromJSON(json)
    expect(game.storageBinding.value).toBeNull()
    expect(game.name.value).toBe('Explicit Null')
  })

  // --- 15. Non-null storageBinding survives round-trip ---
  it('non-null storageBinding survives full round-trip', () => {
    const binding = makeMockBinding({
      stableId: 'full-trip-stable',
      relativePath: '/deep/nested/path',
      storageId: 'stg-full-trip',
      bindingType: 'folder',
      extraMeta: { pinned: true, label: 'important' },
    })
    const source = new Game()
    source.name.value = 'Full Trip Game'
    source.resourcePath.value = '/games/full-trip.exe'
    source.storageBinding.value = binding

    const restored = roundTrip(source, Game.fromJSON.bind(Game) as (json: Record<string, unknown>) => Game)
    expect(restored.storageBinding.value).toBeDefined()
    expect(restored.storageBinding.value).toEqual(binding)
    expect(restored.storageBinding.value.stableId).toBe('full-trip-stable')
    expect(restored.storageBinding.value.relativePath).toBe('/deep/nested/path')
    expect(restored.storageBinding.value.storageId).toBe('stg-full-trip')
    expect(restored.storageBinding.value.bindingType).toBe('folder')
    expect(restored.storageBinding.value.extraMeta).toEqual({ pinned: true, label: 'important' })
  })

  // --- 16. storageBinding is saveable=true ---
  it('storageBinding field is marked saveable', () => {
    const game = new Game()
    expect(game.storageBinding.saveable).toBe(true)
    // Also verify it appears in getSaveData output
    const data = game.getSaveData()
    expect('storageBinding' in data).toBe(true)
    // Verify via ResourceField definition
    const novel = new Novel()
    expect(novel.storageBinding.saveable).toBe(true)
    expect(novel.getSaveData()).toHaveProperty('storageBinding')
  })

  // --- 17. resourcePath is never overwritten by storageBinding operations ---
  it('resourcePath is unaffected by storageBinding round-trip', () => {
    const binding = makeMockBinding({
      relativePath: '/completely/different/binding/path',
    })
    const source = new Game()
    const originalPath = '/games/original-resource-path.exe'
    source.resourcePath.value = originalPath
    source.storageBinding.value = binding

    expect(source.resourcePath.value).toBe(originalPath)
    expect(source.storageBinding.value.relativePath).toBe('/completely/different/binding/path')

    const restored = roundTrip(source, Game.fromJSON.bind(Game) as (json: Record<string, unknown>) => Game)
    // resourcePath must remain unchanged
    expect(restored.resourcePath.value).toBe(originalPath)
    // storageBinding is restored independently
    expect(restored.storageBinding.value).toEqual(binding)
    // The two values are distinct and not cross-contaminated
    expect(restored.resourcePath.value).not.toBe(restored.storageBinding.value.relativePath)
  })

  // --- 18. Website getSaveData serializes storageBinding=null, not omitted ---
  it('Website getSaveData serializes storageBinding=null (key present, value null)', () => {
    const site = new Website()
    site.name.value = 'Example Site'
    const data = site.getSaveData()

    // Key must exist
    expect(data).toHaveProperty('storageBinding')
    // Value must be null, not undefined
    expect(data.storageBinding).toBeNull()
    // The key must survive JSON.stringify + JSON.parse (round-trip the data itself)
    const cloned = JSON.parse(JSON.stringify(data))
    expect(cloned).toHaveProperty('storageBinding')
    expect(cloned.storageBinding).toBeNull()
  })

  // ---- Regression: isArchive.saveable === false ----
  it('isArchive field is NOT saveable', () => {
    const game = new Game()
    expect(game.isArchive.saveable).toBe(false)
    const data = game.getSaveData()
    // isArchive must not appear in saved data
    expect(data).not.toHaveProperty('isArchive')
  })

  // ---- storageBinding.saveable === true ----
  it('storageBinding field IS saveable', () => {
    const game = new Game()
    expect(game.storageBinding.saveable).toBe(true)
  })

  // ---- storageBinding with value appears in save data ----
  it('non-null storageBinding appears in getSaveData', () => {
    const game = new Game()
    game.storageBinding.value = { stableId: 'test', relativePath: 'p' }
    const data = game.getSaveData()
    expect(data).toHaveProperty('storageBinding')
    expect(data.storageBinding).toEqual({ stableId: 'test', relativePath: 'p' })
  })

  // ---- Old data without storageBinding loads as null ----
  it('old JSON without storageBinding loads as null', () => {
    const json = { id: 'g1', resourceType: 'game', name: 'Old', resourcePath: '/p.exe', tags: [] }
    const game = Game.fromJSON(json)
    expect(game.storageBinding.value).toBeNull()
    expect(game.name.value).toBe('Old')
  })
})
