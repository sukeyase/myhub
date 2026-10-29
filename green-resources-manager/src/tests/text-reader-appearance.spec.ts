import { describe, expect, it } from 'vitest'
import { resolveTextReaderAppearance } from '../utils/textReaderAppearance'

describe('resolveTextReaderAppearance', () => {
  it('uses the live theme for a new record with no saved colors', () => {
    expect(resolveTextReaderAppearance({ novel: { listPageSize: 20 } })).toEqual({
      mode: 'theme',
      source: 'new-default-theme',
      persistableMode: 'theme',
      backgroundColor: '#ffffff',
      textColor: '#333333',
      hasAnyColor: false,
    })
  })

  it('keeps an explicit theme choice while retaining its custom color backup', () => {
    const appearance = resolveTextReaderAppearance({ novel: { readerSettings: {
      colorMode: 'theme', backgroundColor: '#fefefe', textColor: '#172839',
    } } })

    expect(appearance).toMatchObject({
      mode: 'theme',
      source: 'explicit-theme',
      persistableMode: 'theme',
      backgroundColor: '#fefefe',
      textColor: '#172839',
    })
  })

  it('keeps an explicitly custom white and black pair custom', () => {
    expect(resolveTextReaderAppearance({ novel: { readerSettings: {
      colorMode: 'custom', backgroundColor: '#fff', textColor: '#333333',
    } } })).toMatchObject({
      mode: 'custom',
      source: 'explicit-custom',
      persistableMode: 'custom',
      backgroundColor: '#fff',
      textColor: '#333333',
    })
  })

  it('treats a legacy white and black pair as ambiguous custom without inventing a saved choice', () => {
    const appearance = resolveTextReaderAppearance({ novel: { readerSettings: {
      backgroundColor: ' #FFF ', textColor: '#333',
    } } })
    expect(appearance).toMatchObject({
      mode: 'custom',
      source: 'legacy-default-pair',
      backgroundColor: '#FFF',
      textColor: '#333',
    })
    expect(appearance).not.toHaveProperty('persistableMode')
  })

  it('keeps non-default and one-channel legacy colors with safe fallback for the other channel', () => {
    const nonDefault = resolveTextReaderAppearance({
      novelBackgroundColor: '#efe2ce',
    })
    const oneChannel = resolveTextReaderAppearance({ novel: { readerSettings: {
      textColor: '#24506a',
    } } })

    expect(nonDefault).toMatchObject({
      mode: 'custom', source: 'legacy-custom',
      backgroundColor: '#efe2ce', textColor: '#333333',
    })
    expect(nonDefault).not.toHaveProperty('persistableMode')
    expect(oneChannel).toMatchObject({
      mode: 'custom', source: 'legacy-custom',
      backgroundColor: '#ffffff', textColor: '#24506a',
    })
    expect(oneChannel).not.toHaveProperty('persistableMode')
  })

  it('treats an existing unavailable color field as legacy and falls back only for display', () => {
    const appearance = resolveTextReaderAppearance({ novel: { readerSettings: {
      backgroundColor: null,
      textColor: '#333333',
    } } })
    expect(appearance).toMatchObject({
      mode: 'custom',
      source: 'legacy-custom',
      backgroundColor: '#ffffff',
      textColor: '#333333',
    })
    expect(appearance).not.toHaveProperty('persistableMode')
  })

  it('prefers nested reader colors and falls back to legacy flat fields when a channel is absent', () => {
    expect(resolveTextReaderAppearance({
      novelBackgroundColor: '#121212',
      novelTextColor: '#ededed',
      novel: { readerSettings: { backgroundColor: '#eee2cf' } },
    })).toMatchObject({
      mode: 'custom',
      backgroundColor: '#eee2cf',
      textColor: '#ededed',
    })
  })

  it('does not treat an unknown mode with legacy colors as a confirmed setting', () => {
    const appearance = resolveTextReaderAppearance({ novel: { readerSettings: {
      colorMode: 'future-mode', backgroundColor: '#ffffff', textColor: '#333333',
    } } })
    expect(appearance).toMatchObject({
      mode: 'custom',
      source: 'unknown-mode-with-colors',
    })
    expect(appearance).not.toHaveProperty('persistableMode')
  })

  it('uses theme tokens as the safe display mode for an unknown mode with no colors', () => {
    const appearance = resolveTextReaderAppearance({ novel: { readerSettings: { colorMode: 'future-mode' } } })
    expect(appearance).toMatchObject({ mode: 'theme', source: 'unknown-mode-without-colors' })
    expect(appearance).not.toHaveProperty('persistableMode')
  })

  it('uses safe display colors for invalid custom values without mutating their source', () => {
    const source = { novel: { readerSettings: {
      colorMode: 'custom', backgroundColor: 'url(javascript:alert(1))', textColor: 'not-a-color',
    } } }
    const before = JSON.parse(JSON.stringify(source))

    expect(resolveTextReaderAppearance(source)).toMatchObject({
      mode: 'custom', backgroundColor: '#ffffff', textColor: '#333333',
    })
    expect(source).toEqual(before)
  })
})
