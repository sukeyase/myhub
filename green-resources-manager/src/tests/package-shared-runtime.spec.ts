// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const root = fileURLToPath(new URL('../../', import.meta.url))
const config = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))

describe('shared packaged runtime files', () => {
  it('includes the shared runtime directory for both desktop targets', () => {
    expect(config.build.files).toContain('shared/**/*')
    expect(config.build.win).toBeDefined()
    expect(config.build.linux.target).toEqual(expect.arrayContaining(['AppImage', 'tar.gz']))
    // electron-builder 24's empty/default AppImage arguments disable the sandbox.
    expect(config.build.appImage.executableArgs).toEqual(['--class=green-resources-manager'])
  })
  it('ships the pet layout that the main process requires before opening a window', () => {
    const source = readFileSync(resolve(root, 'electron/window/pet-window.js'), 'utf8')
    expect(source).toContain("require('../../shared/pet-layout.json')")
    const layoutPath = resolve(root, 'shared/pet-layout.json')
    expect(existsSync(layoutPath)).toBe(true)
    expect(() => JSON.parse(readFileSync(layoutPath, 'utf8'))).not.toThrow()
  })
})
