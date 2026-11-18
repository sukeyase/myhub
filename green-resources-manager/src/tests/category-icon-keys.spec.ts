import { describe, expect, it } from 'vitest'
import categoryIconKeys from '../../shared/category-icon-keys.json'
import { ICON_KEYS } from '../utils/iconRegistry'
import packageJson from '../../package.json'

describe('packaged category icon validation allowlist', () => {
  it('contains exactly the trusted registry keys, without aliases or prototype properties', () => {
    expect([...categoryIconKeys].sort()).toEqual([...ICON_KEYS].sort())
    expect(new Set(categoryIconKeys).size).toBe(categoryIconKeys.length)
    expect(categoryIconKeys).not.toContain('hasOwnProperty')
    expect(categoryIconKeys).not.toContain('__proto__')
  })

  it('is available to persistence in packaged apps without the renderer source tree', () => {
    expect(packageJson.build.files).toContain('shared/**/*')
  })
})
