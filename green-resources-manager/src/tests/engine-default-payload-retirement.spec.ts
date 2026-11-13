import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { FormField_SelectEngine } from '../configs/resources/base/FormField'

const productMarks = [
  'bakin', 'flash', 'godot', 'java', 'krkr', 'pixel', 'python', 'renpy',
  'rm2k', 'rmmv', 'rmmz', 'rmva', 'rmvx', 'rmxp', 'srpg', 'tybuilder',
  'tyscript', 'unity', 'unreal', 'wolf',
].map(name => `${name}.png`).sort()

describe('legacy engine icon retirement', () => {
  it('keeps the generic fallback absent from source assets', () => {
    expect(existsSync(resolve('public/icon/engine/default.png'))).toBe(false)
  })

  it('preserves legacy option metadata without loading the former image paths', () => {
    const options = new FormField_SelectEngine('engine').options as { icon: string }[]
    const filenames = [...new Set(options.map(option => option.icon).filter(Boolean))].sort()
    expect(filenames).toEqual(productMarks)
    const component = readFileSync(resolve('src/components/common/EngineOptionIcon.vue'), 'utf8')
    expect(component).not.toContain('icon/engine/')
  })

  it('explicitly excludes legacy engine icons from desktop packaging', () => {
    const config = JSON.parse(readFileSync(resolve('package.json'), 'utf8'))
    expect(config.build.files).toContain('dist/**/*')
    expect(config.build.files).toContain('!dist/icon/engine/**/*')
  })
})
