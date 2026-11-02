import { describe, expect, it } from 'vitest'
import { Website } from '../../configs/resources/website.ts'

describe('website favicon and cover persistence', () => {
  it('round trips favicon, passive coverPath, and the existing nested openWith choice', () => {
    const openWith = {
      mode: 'program',
      programId: 'owned-browser',
      retained: { profile: { label: 'owned profile' }, flags: ['one', 'two'] },
    }
    const website = Website.fromJSON({
      id: 'website-favicon-roundtrip',
      resourceType: 'website',
      name: 'Owned website fixture',
      resourcePath: 'https://user:secret@site.test:8443/private?token=secret#fragment',
      favicon: 'https://site.test:8443/favicon.ico?__grm_favicon_refresh=4',
      coverPath: 'C:\\Owned\\website-cover.png',
      openWith,
      isFavorite: true,
      visitedSessions: ['owned-visit'],
    })

    const serialized = website.getSaveData()
    expect(serialized.favicon).toBe('https://site.test:8443/favicon.ico?__grm_favicon_refresh=4')
    expect(serialized.coverPath).toBe('C:\\Owned\\website-cover.png')
    expect(serialized.openWith).toEqual(openWith)
    expect(serialized.openWith).not.toBe(openWith)
    expect(serialized.openWith.retained).not.toBe(openWith.retained)
    expect(serialized.isFavorite).toBe(true)
    expect(serialized.visitedSessions).toEqual(['owned-visit'])

    const restored = Website.fromJSON(serialized)
    expect(restored.favicon.value).toBe(serialized.favicon)
    expect(restored.coverPath.value).toBe(serialized.coverPath)
    expect(restored.openWith.value).toEqual(openWith)
    expect(restored.openWith.value).not.toBe(website.openWith.value)
  })

  it('gives legacy website rows empty favicon and cover values', () => {
    const website = Website.fromJSON({
      id: 'website-favicon-legacy',
      resourceType: 'website',
      resourcePath: 'https://legacy.test/',
    })

    expect(website.favicon.value).toBe('')
    expect(website.coverPath.value).toBe('')
    expect(website.getSaveData()).toMatchObject({ favicon: '', coverPath: '' })
  })
})
