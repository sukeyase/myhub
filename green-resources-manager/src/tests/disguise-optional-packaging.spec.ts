// @vitest-environment node
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { FileMatcher, copyFiles } = require('app-builder-lib/out/fileMatcher')
const configuration = require('../../package.json')

describe('optional disguise extraFiles', () => {
  it('uses the installed builder to skip absent customization and copy present files', async () => {
    const entry = configuration.build.extraFiles.find((item: any) => item.from === 'disguise')
    expect(entry).toEqual({ from: 'disguise', to: 'disguise' })
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'optional-disguise-package-'))
    try {
      const source = path.join(root, entry.from)
      const target = path.join(root, 'package', entry.to)
      await copyFiles([new FileMatcher(source, target, (value: string) => value)])
      expect(fs.existsSync(target)).toBe(false)
      fs.mkdirSync(source)
      fs.writeFileSync(path.join(source, 'custom image.png'), 'synthetic packaging fixture')
      await copyFiles([new FileMatcher(source, target, (value: string) => value)])
      expect(fs.readFileSync(path.join(target, 'custom image.png'), 'utf8')).toBe('synthetic packaging fixture')
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})
