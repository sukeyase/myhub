// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { createI18n } from 'vue-i18n'

const root = fileURLToPath(new URL('../', import.meta.url))
const components = join(root, 'components/batch-import')
const keys = [...new Set(readdirSync(components).filter(name => name.endsWith('.vue')).flatMap(name =>
  [...readFileSync(join(components, name), 'utf8').matchAll(/\bt\('([^']+)'/g)].map(match => match[1])
))]

describe('batch import displayed translations', () => {
  for (const locale of ['zh-CN', 'zh-TW', 'en', 'ja']) {
    it(`resolves every literal label in ${locale}`, () => {
      const common = JSON.parse(readFileSync(join(root, 'locales', locale, 'common.json'), 'utf8'))
      const i18n = createI18n({ legacy: false, locale, fallbackLocale: false, messages: { [locale]: { common } }, missingWarn: false, fallbackWarn: false })
      expect(keys.length).toBeGreaterThan(0)
      for (const key of keys) {
        expect(i18n.global.te(key), key).toBe(true)
        expect(i18n.global.t(key), key).not.toBe(key)
      }
    })
  }
})
