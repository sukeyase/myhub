// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const identity = require('../../electron/database/resource-identity.js') as {
  canonicalResourceIdentity: (value: unknown) => unknown
  identityToTableName: (value: unknown) => unknown
}
const tableMap = require('../../electron/database/resource-table-map.js') as {
  normalizeResourceTableName: (value: unknown) => unknown
  resolveTableName: (value: unknown) => unknown
}

describe('资源身份映射只接受自有合法键', () => {
  it('拒绝继承属性而不污染 Object.prototype', () => {
    const original = Object.prototype.toString
    expect(identity.canonicalResourceIdentity('toString')).toBeNull()
    expect(identity.identityToTableName('toString')).toBeNull()
    expect(tableMap.normalizeResourceTableName('toString')).toBeNull()
    expect(tableMap.resolveTableName('toString')).toBeNull()
    expect(Object.prototype.toString).toBe(original)
  })

  it('拒绝非字符串与空字符串输入', () => {
    for (const value of [undefined, null, 0, false, {}, [], '']) {
      expect(identity.canonicalResourceIdentity(value)).toBeNull()
      expect(identity.identityToTableName(value)).toBeNull()
      expect(tableMap.normalizeResourceTableName(value)).toBeNull()
      expect(tableMap.resolveTableName(value)).toBeNull()
    }
  })

  it('保持全部合法别名、audio/audioFolder 共表关系', () => {
    const aliases: Record<string, string> = {
      game: 'games', games: 'games', software: 'software', soft: 'software',
      manga: 'manga', image: 'manga', images: 'manga',
      'single-image': 'singleImage', singleImage: 'singleImage',
      movie: 'video', video: 'video', videos: 'video',
      animation: 'videoFolder', videoFolder: 'videoFolder',
      novel: 'novel', novels: 'novel', website: 'website', websites: 'website',
      audio: 'audio', audioFolder: 'audioFolder', other: 'other',
    }
    for (const [alias, canonical] of Object.entries(aliases)) {
      expect(identity.canonicalResourceIdentity(alias)).toBe(canonical)
      expect(tableMap.resolveTableName(alias)).toBe(canonical === 'audioFolder' ? 'audio' : canonical)
    }
    expect(identity.identityToTableName('audioFolder')).toBe('audio')
    expect(tableMap.normalizeResourceTableName('audioFolder')).toBe('audio')
  })
})
