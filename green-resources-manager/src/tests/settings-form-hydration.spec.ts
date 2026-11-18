import { describe, expect, it } from 'vitest'
import { createSettingsFormDefaults } from '../models/settingsFormDefaults'
import { projectSettingsFormMedia } from '../models/settingsFormHydration'

describe('settings form media hydration projection', () => {
  it('normalizes media values with the existing falsy and undefined-only defaults', () => {
    const projection = projectSettingsFormMedia(createSettingsFormDefaults(), {
      image: {
        listPageSize: '0',
        jpegQuality: 0,
        enableThumbnails: false,
        hardwareAcceleration: false,
        detailPageSize: '0',
        extraImageOption: 'dropped with the existing image projection',
      },
      video: { listPageSize: '26' },
      audio: { listPageSize: '0' },
      game: { listPageSize: '34', localeEmulatorPath: ' C:\\Tools\\LE.exe ' },
      novel: { listPageSize: '38', defaultOpenMode: 'external', extraNovelOption: 7 },
    })

    expect(projection.image).toMatchObject({
      listPageSize: 20,
      jpegQuality: 80,
      enableThumbnails: false,
      hardwareAcceleration: false,
      detailPageSize: 50,
    })
    expect(projection.image).not.toHaveProperty('extraImageOption')
    expect(projection.video.listPageSize).toBe(26)
    expect(projection.audio.listPageSize).toBe(20)
    expect(projection.game).toMatchObject({ listPageSize: 34, localeEmulatorPath: ' C:\\Tools\\LE.exe ' })
    expect(projection.novel).toMatchObject({ listPageSize: 38, defaultOpenMode: 'external', extraNovelOption: 7 })
    expect(projection.novelDefaultOpenMode).toBe('external')
  })

  it('keeps reader appearance authority and explicit false while using falsy fallbacks for reader fields', () => {
    const projection = projectSettingsFormMedia(createSettingsFormDefaults(), {
      novelBackgroundColor: '#121212',
      novelTextColor: '#ededed',
      novel: {
        readerSettings: {
          fontSize: 0,
          lineHeight: 0,
          fontFamily: '',
          backgroundColor: undefined,
          wordsPerPage: 0,
          showProgress: false,
        },
      },
    })

    expect(projection).toMatchObject({
      novelFontSize: 16,
      novelLineHeight: 1.6,
      novelFontFamily: 'Microsoft YaHei, sans-serif',
      novelReaderColorMode: 'custom',
      novelBackgroundColor: '#ffffff',
      novelTextColor: '#ededed',
      novelWordsPerPage: 1000,
      novelShowProgress: false,
    })
    expect(projection.readerAppearance).not.toHaveProperty('persistableMode')
  })

  it('keeps legacy flat reader fields when the nested reader settings group is absent', () => {
    const projection = projectSettingsFormMedia(createSettingsFormDefaults(), {
      novelFontSize: 21,
      novelLineHeight: 1.9,
      novelFontFamily: 'Legacy Family',
      novelWordsPerPage: 620,
      novelShowProgress: false,
    })

    expect(projection).toMatchObject({
      novelFontSize: 21,
      novelLineHeight: 1.9,
      novelFontFamily: 'Legacy Family',
      novelWordsPerPage: 620,
      novelShowProgress: false,
    })
  })

  it('does not execute a stored launchTools accessor while projecting the game group', () => {
    let getterCalls = 0
    const stored = {
      game: {
        listPageSize: '31',
        get launchTools() {
          getterCalls++
          throw new Error('must not execute')
        },
      },
    }

    const projection = projectSettingsFormMedia(createSettingsFormDefaults(), stored)

    expect(projection.game.listPageSize).toBe(31)
    expect(getterCalls).toBe(0)
    expect(projection.game.launchTools).toBeUndefined()
  })
})
