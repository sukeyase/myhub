import { describe, expect, it } from 'vitest'
import { isReactive, reactive } from 'vue'
import { Game } from '../../configs/resources/game'
import { Audio } from '../../configs/resources/audio'
import { AudioFolder } from '../../configs/resources/audioFolder'
import { Other } from '../../configs/resources/other'
import { Software } from '../../configs/resources/soft'
import { BaseResources } from '../../configs/resources/base/ResourcesDataBase'
import { Manga } from '../../configs/resources/manga'
import { Novel } from '../../configs/resources/novel'
import { SingleImage } from '../../configs/resources/singleImage'
import { Video } from '../../configs/resources/video'
import { VideoFolder } from '../../configs/resources/videoFolder'
import { Website } from '../../configs/resources/website'
import { ResourceField } from '../../configs/resources/base/ResourceField'
import { normalizeMediaResourceIdentity } from '../../utils/mediaResourceIdentity'

type OpenWithModel = {
  openWith: { value: unknown; defaultValue?: unknown; saveable: boolean }
  storageBinding: { value: unknown; saveable: boolean }
  getSaveData(): Record<string, any>
}

type ModelCase = {
  name: string
  rawType: string
  canonicalType: string
  create(data: Record<string, any>): OpenWithModel
}

const modelCases: ModelCase[] = [
  { name: 'Website', rawType: 'website', canonicalType: 'website', create: data => Website.fromJSON(data) },
  { name: 'SingleImage', rawType: 'single-image', canonicalType: 'singleImage', create: data => SingleImage.fromJSON(data) },
  { name: 'Manga', rawType: 'manga', canonicalType: 'manga', create: data => Manga.fromJSON(data) },
  { name: 'Video', rawType: 'movie', canonicalType: 'video', create: data => Video.fromJSON(data) },
  { name: 'VideoFolder', rawType: 'animation', canonicalType: 'videoFolder', create: data => VideoFolder.fromJSON(data) },
]

describe('resource open-with model persistence', () => {
  it.each(modelCases)('$name serializes a detached JSON choice and restores it through the model constructor', ({ name, rawType, canonicalType, create }) => {
    const reactiveChoice = reactive({
      mode: 'program',
      programId: `${canonicalType}-program`,
      metadata: { retained: 'owned-value' },
    })
    const source = create({
      id: `open-with-${name}`,
      resourceType: rawType,
      name,
      resourcePath: 'C:\\QA\\资源 sample',
      openWith: reactiveChoice,
    })

    const payload = source.getSaveData()
    expect(source.openWith.saveable).toBe(true)
    expect(source.openWith.defaultValue).toBeNull()
    expect(normalizeMediaResourceIdentity(payload.resourceType)).toBe(canonicalType)
    expect(payload.openWith).toEqual({
      mode: 'program',
      programId: `${canonicalType}-program`,
      metadata: { retained: 'owned-value' },
    })
    expect(isReactive(payload.openWith)).toBe(false)
    expect(payload.openWith).not.toBe(reactiveChoice)

    payload.openWith.metadata.retained = 'mutated-output'
    expect(reactiveChoice.metadata.retained).toBe('owned-value')

    const restored = create(JSON.parse(JSON.stringify(source.getSaveData())))
    expect(restored.openWith.value).toEqual(reactiveChoice)
    expect(restored.getSaveData().openWith).toEqual(reactiveChoice)
  })

  it.each(modelCases)('$name treats a missing or explicit null openWith field as inheritance', ({ name, rawType, create }) => {
    const resource = create({ id: 'legacy-open-with', resourceType: rawType, name: 'Legacy', resourcePath: 'C:\\QA\\legacy' })
    const explicitNull = create({ id: `null-open-with-${name}`, resourceType: rawType, openWith: null })

    expect(resource.openWith.value).toBeNull()
    expect(resource.getSaveData()).toHaveProperty('openWith', null)
    expect(explicitNull.openWith.value).toBeNull()
    expect(explicitNull.getSaveData()).toHaveProperty('openWith', null)
  })

  it.each(modelCases)('$name preserves and deeply detaches an invalid nested value envelope through hydrate and save', ({ name, rawType, create }) => {
    const malformed = {
      version: 2,
      value: {
        mode: 'system',
        nested: { value: { retained: name } },
      },
    }
    const resource = create({ id: `malformed-${name}`, resourceType: rawType, openWith: malformed })
    const hydrated = resource.openWith.value as typeof malformed

    expect(hydrated).toEqual(malformed)
    expect(hydrated).not.toBe(malformed)
    expect(hydrated.value).not.toBe(malformed.value)
    expect(hydrated.value.nested).not.toBe(malformed.value.nested)
    expect(hydrated.value.nested.value).not.toBe(malformed.value.nested.value)

    malformed.value.nested.value.retained = 'source-mutated'
    expect(hydrated.value.nested.value.retained).toBe(name)

    const serialized = resource.getSaveData().openWith as typeof malformed
    expect(serialized).toEqual({
      version: 2,
      value: {
        mode: 'system',
        nested: { value: { retained: name } },
      },
    })
    expect(serialized).not.toBe(hydrated)
    expect(serialized.value).not.toBe(hydrated.value)
    expect(serialized.value.nested).not.toBe(hydrated.value.nested)
    expect(serialized.value.nested.value).not.toBe(hydrated.value.nested.value)

    serialized.value.nested.value.retained = 'payload-mutated'
    expect(hydrated.value.nested.value.retained).toBe(name)
    expect(JSON.parse(JSON.stringify(hydrated))).toEqual({
      version: 2,
      value: {
        mode: 'system',
        nested: { value: { retained: name } },
      },
    })
  })

  it.each(modelCases)('$name keeps generic ResourceField extraction for other compound fields', ({ rawType, create }) => {
    const storageBinding = {
      provider: 'qa-volume',
      metadata: { value: { label: 'compound-control' } },
    }
    const resource = create({
      id: `compound-control-${rawType}`,
      resourceType: rawType,
      openWith: { version: 2, value: { mode: 'system' } },
      storageBinding: new ResourceField({ saveable: true, defaultValue: storageBinding }),
    })

    expect(resource.storageBinding.value).toEqual(storageBinding)
    expect(resource.getSaveData().storageBinding).toEqual(storageBinding)
  })

  it('rejects cyclic and non-JSON openWith values through the dedicated clone', () => {
    const cyclic: Record<string, unknown> = { mode: 'damaged' }
    cyclic.self = cyclic

    expect(() => Website.fromJSON({ id: 'cycle', resourceType: 'website', openWith: cyclic }))
      .toThrow('openWith must not contain cycles')
    expect(() => Video.fromJSON({ id: 'non-finite', resourceType: 'movie', openWith: Number.NaN }))
      .toThrow('openWith must be JSON-compatible')
  })

  it('does not add the field to Game or Novel and keeps VideoFolder main action as open-folder', () => {
    const game = new Game()
    const novel = new Novel()
    const videoFolder = new VideoFolder()

    expect('openWith' in game).toBe(false)
    expect('openWith' in novel).toBe(false)
    expect(game.getSaveData()).not.toHaveProperty('openWith')
    expect(novel.getSaveData()).not.toHaveProperty('openWith')
    expect(videoFolder.resourceType.value).toBe('animation')
    expect(videoFolder.getSaveData().resourceType).toBe('animation')
    expect(VideoFolder.actionConfig.key).toBe('open')
  })
})

const allResourceModels: ReadonlyArray<readonly [string, string, { fromJSON(data: unknown): BaseResources }]> = [
  ['Game', 'game', Game],
  ['Software', 'software', Software],
  ['Manga', 'manga', Manga],
  ['SingleImage', 'single-image', SingleImage],
  ['Video', 'movie', Video],
  ['VideoFolder', 'animation', VideoFolder],
  ['Novel', 'novel', Novel],
  ['Audio', 'audio', Audio],
  ['AudioFolder', 'audioFolder', AudioFolder],
  ['Website', 'website', Website],
  ['Other', 'other', Other],
] as const

describe('shared resource field hydration', () => {
  it.each(allResourceModels)('%s keeps existing identity, unwraps legacy fields and detaches payloads', (_name, rawType, Model) => {
    const source = reactive({
      id: { value: 'legacy-id' },
      resourceType: rawType,
      resourcePath: { value: 'C:\\QA\\旧资源 #.asset' },
      tags: { value: ['original'] },
      rating: 0,
      isFavorite: false,
      parentFolderId: { value: 'folder-1' },
      storageBinding: { stableId: 'qa-volume', metadata: { value: 'literal nested key' } },
      unregistered: 'ignored',
      fileExists: false,
    })
    const resource = Model.fromJSON(source)
    expect(resource).toBeInstanceOf(BaseResources)
    expect(resource.id.value).toBe('legacy-id')
    expect(resource.resourceType.value).toBe(rawType)
    expect(resource.resourcePath.value).toBe(source.resourcePath.value)
    expect(resource.rating.value).toBe(0)
    expect(resource.isFavorite.value).toBe(false)
    expect(resource.parentFolderId.value).toBe('folder-1')
    expect(resource.fileExists.value).toBe(false)
    expect(resource).not.toHaveProperty('unregistered')

    source.tags.value.push('input-only')
    source.storageBinding.metadata.value = 'input-only'
    const snapshot = BaseResources.getSaveableData(resource)
    expect(snapshot.tags).toEqual(['original'])
    expect(snapshot.storageBinding).toEqual({ stableId: 'qa-volume', metadata: { value: 'literal nested key' } })
    expect(snapshot).not.toHaveProperty('fileExists')
    expect(isReactive(snapshot.tags)).toBe(false)
    if (!Array.isArray(snapshot.tags)) throw new Error('Generic snapshot omitted tags')
    snapshot.tags.push('snapshot-only')
    expect(resource.getSaveData().tags).toEqual(['original'])
    expect(resource.getSaveData().id).toBe('legacy-id')
  })

  it('loads only own fields and generates fresh IDs for records without an identity', () => {
    const input = Object.assign(Object.create({ id: 'prototype-id', resourcePath: 'prototype-path', rating: 10 }), {
      name: 'Owned row name',
      parentFolderId: { value: ' ' },
      fileExists: false,
    })
    const first = Website.fromJSON(input)
    const second = Website.fromJSON(null)
    expect(first.id.value).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(second.id.value).not.toBe(first.id.value)
    expect(first.resourcePath.value).not.toBe('prototype-path')
    expect(first.rating.value).not.toBe(10)
    expect(first.parentFolderId.value).toBeNull()
    expect(first.name.value).toBe('Owned row name')
    expect(first.fileExists.value).toBe(false)
  })
})
