// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { resolveLocalResourcePath } = require('../../electron/services/local-resource-path')

describe('unbound POSIX resource paths', () => {
  it.skipIf(process.platform === 'win32')('opens existing local files and directories without changing their paths', () => {
    const root = mkdtempSync(join(tmpdir(), 'grm-local-path-'))
    try {
      const file = join(root, '漫画 #1 100%.cbz')
      writeFileSync(file, 'fixture')
      for (const resourcePath of [root, file]) {
        expect(resolveLocalResourcePath(null, resourcePath)).toEqual({ success: true, status: 'AVAILABLE', resolvedPath: resourcePath })
      }
      expect(resolveLocalResourcePath(null, join(root, 'missing'))).toEqual({ success: true, status: 'RESOURCE_NOT_FOUND', binding: null })
    } finally { rmSync(root, { recursive: true, force: true }) }
  })
  it.each(['relative/book.cbz', 'D:\\book.cbz', '//server/share/book.cbz', 'https://example.com/book.cbz', '', null, '/tmp/a\0b'])('rejects non-local or invalid path %s', (value) => {
    expect(resolveLocalResourcePath(null, value)).toMatchObject({ success: false, error: { code: 'INVALID_ARGUMENT' } })
  })
  it('never falls back to an original path for a Windows-bound resource', () => {
    expect(resolveLocalResourcePath({ version: 1, stableId: 'windows-volume' }, '/tmp')).toMatchObject({ success: false, error: { code: 'UNSUPPORTED' } })
  })
})
