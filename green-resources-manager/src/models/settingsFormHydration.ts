import { resolveTextReaderAppearance, type TextReaderAppearance } from '../utils/textReaderAppearance'

type DataRecord = Record<string, unknown>

export interface SettingsFormMediaDefaults {
  image: DataRecord
  video: DataRecord
  audio: DataRecord
  game: DataRecord
  novel: DataRecord
  novelDefaultOpenMode: unknown
  novelFontSize: unknown
  novelLineHeight: unknown
  novelFontFamily: unknown
  novelReaderColorMode: unknown
  novelBackgroundColor: unknown
  novelTextColor: unknown
  novelWordsPerPage: unknown
  novelShowProgress: unknown
}

export interface SettingsFormMediaProjection {
  image: DataRecord
  video: DataRecord
  audio: DataRecord
  game: DataRecord
  novel: DataRecord
  novelDefaultOpenMode: unknown
  novelFontSize: unknown
  novelLineHeight: unknown
  novelFontFamily: unknown
  novelReaderColorMode: TextReaderAppearance['mode']
  novelBackgroundColor: string
  novelTextColor: string
  novelWordsPerPage: unknown
  novelShowProgress: unknown
  readerAppearance: TextReaderAppearance
}

function asRecord(value: unknown): DataRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as DataRecord
    : null
}

function copyGroup(defaults: DataRecord, source: DataRecord | null): DataRecord {
  const group = { ...defaults }
  if (!source) return group

  for (const key of Object.keys(source)) {
    group[key] = source[key]
  }
  return group
}

function pageSize(value: unknown, fallback: number): number {
  return parseInt(value as string, 10) || fallback
}

function valueOr(value: unknown, fallback: unknown): unknown {
  return value || fallback
}

/**
 * Project saved media settings into the Settings form without doing storage,
 * native I/O, or theme work. The caller supplies its fresh default factory
 * result so this projection cannot drift from reset defaults.
 */
export function projectSettingsFormMedia(
  defaults: SettingsFormMediaDefaults,
  storedValue: unknown,
): SettingsFormMediaProjection {
  const stored = asRecord(storedValue) || {}
  const imageStored = asRecord(stored.image)
  const videoStored = asRecord(stored.video)
  const audioStored = asRecord(stored.audio)
  const gameStored = asRecord(stored.game)
  const novelStored = asRecord(stored.novel)
  const nestedReaderSettings = asRecord(novelStored?.readerSettings)
  const hasNestedReaderSettings = nestedReaderSettings !== null
  const readerSettings = nestedReaderSettings || {}
  const showProgress = hasNestedReaderSettings ? readerSettings.showProgress : stored.novelShowProgress
  const readerAppearance = resolveTextReaderAppearance(storedValue)

  const image = { ...defaults.image }
  image.listPageSize = pageSize(imageStored?.listPageSize, 20)
  image.jpegQuality = valueOr(imageStored?.jpegQuality, defaults.image.jpegQuality)
  image.thumbnailSize = valueOr(imageStored?.thumbnailSize, defaults.image.thumbnailSize)
  image.cacheSize = valueOr(imageStored?.cacheSize, defaults.image.cacheSize)
  image.enableThumbnails = imageStored?.enableThumbnails === undefined
    ? defaults.image.enableThumbnails
    : imageStored.enableThumbnails
  image.preloadCount = valueOr(imageStored?.preloadCount, defaults.image.preloadCount)
  image.hardwareAcceleration = imageStored?.hardwareAcceleration === undefined
    ? defaults.image.hardwareAcceleration
    : imageStored.hardwareAcceleration
  image.renderQuality = valueOr(imageStored?.renderQuality, defaults.image.renderQuality)
  image.detailPageSize = pageSize(imageStored?.detailPageSize, 50)

  const video = { ...defaults.video }
  video.listPageSize = pageSize(videoStored?.listPageSize, 20)

  const audio = { ...defaults.audio }
  audio.listPageSize = pageSize(audioStored?.listPageSize, 20)

  // The mounted owner reads launchTools by descriptor and assigns its marker later.
  const game = { ...defaults.game }
  game.listPageSize = pageSize(gameStored?.listPageSize, 20)
  game.localeEmulatorPath = valueOr(gameStored?.localeEmulatorPath, '')

  const novel = copyGroup(defaults.novel, novelStored)
  novel.listPageSize = pageSize(novelStored?.listPageSize, 20)

  return {
    image,
    video,
    audio,
    game,
    novel,
    novelDefaultOpenMode: valueOr(novelStored?.defaultOpenMode, defaults.novelDefaultOpenMode || 'internal'),
    novelFontSize: valueOr(
      hasNestedReaderSettings ? readerSettings.fontSize : stored.novelFontSize,
      defaults.novelFontSize,
    ),
    novelLineHeight: valueOr(
      hasNestedReaderSettings ? readerSettings.lineHeight : stored.novelLineHeight,
      defaults.novelLineHeight,
    ),
    novelFontFamily: valueOr(
      hasNestedReaderSettings ? readerSettings.fontFamily : stored.novelFontFamily,
      defaults.novelFontFamily,
    ),
    novelReaderColorMode: readerAppearance.mode,
    novelBackgroundColor: readerAppearance.backgroundColor,
    novelTextColor: readerAppearance.textColor,
    novelWordsPerPage: valueOr(
      hasNestedReaderSettings ? readerSettings.wordsPerPage : stored.novelWordsPerPage,
      defaults.novelWordsPerPage,
    ),
    novelShowProgress: showProgress === undefined ? defaults.novelShowProgress : showProgress,
    readerAppearance,
  }
}
