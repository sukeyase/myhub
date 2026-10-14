import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { FormField_SelectEngine } from '../configs/resources/base/FormField'

const productMarks = [
  'bakin', 'flash', 'godot', 'java', 'krkr', 'pixel', 'python', 'renpy',
  'rm2k', 'rmmv', 'rmmz', 'rmva', 'rmvx', 'rmxp', 'srpg', 'tybuilder',
  'tyscript', 'unity', 'unreal', 'wolf',
].map(name => `${name}.png`).sort()

describe('generic engine default source payload retirement', () => {
  it('removes only the generic PNG and retains all twenty product marks', () => {
    expect(existsSync(resolve('public/icon/engine/default.png'))).toBe(false)
    expect(readdirSync(resolve('public/icon/engine')).sort()).toEqual(productMarks)
    for (const filename of productMarks) {
      expect(readFileSync(resolve('public/icon/engine', filename)).subarray(0, 8))
        .toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    }
  })

  it('keeps every configured nonempty product image resolvable', () => {
    const options = new FormField_SelectEngine('engine').options as { icon: string }[]
    const filenames = [...new Set(options.map(option => option.icon).filter(Boolean))].sort()
    expect(filenames).toEqual(productMarks)
    for (const filename of filenames) {
      expect(existsSync(resolve('public/icon/engine', filename))).toBe(true)
    }
  })

  it('has no explicit package reference to the deleted source payload', () => {
    const config = JSON.parse(readFileSync(resolve('package.json'), 'utf8'))
    expect(JSON.stringify(config.build)).not.toContain('icon/engine/default.png')
    // This is a configuration check, not evidence from a newly built package.
    expect(config.build.files).toContain('dist/**/*')
  })
})
