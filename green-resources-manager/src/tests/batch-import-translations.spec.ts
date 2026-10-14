// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const components = join(root, 'components/batch-import')
const keys = [...new Set(readdirSync(components).filter(name => name.endsWith('.vue')).flatMap(name =>
  [...readFileSync(join(components, name), 'utf8').matchAll(/\bt\('([^']+)'/g)].map(match => match[1])
))]

describe('batch import displayed translations', () => {
  for (const locale of ['zh-CN', 'zh-TW', 'en', 'ja']) {
    it(`resolves every literal label in ${locale}`, () => {
      const common = JSON.parse(readFileSync(join(root, 'locales', locale, 'common.json'), 'utf8'))
      expect(keys.length).toBeGreaterThan(0)
      for (const key of keys) {
        const value = key.split('.').reduce<unknown>((node, part) =>
          node !== null && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined, { common })
        expect(typeof value, key).toBe('string')
        expect(value, key).not.toBe('')
        expect(value, key).not.toBe(key)
      }
    })
  }
})
