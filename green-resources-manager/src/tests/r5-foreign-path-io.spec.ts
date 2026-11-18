// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const fs = require('fs')
const paths = require('../../electron/utils/path-resolution')
const files = require('../../electron/utils/file-utils')
afterEach(() => { vi.restoreAllMocks(); paths.clearPathEnv() })

const ordinaryUNC = [
  String.raw`\\server\share`,
  String.raw`\\server\share\folder\file.json`,
  String.raw`\\server\share\电影 第二部.json`,
  String.raw`\\server\share\folder\..\file.json`,
  String.raw`\\server\share\%2e%2e\file.json`,
  String.raw`\\server/share/folder\file.json`,
]
describe('R5 foreign path lexical preservation and native IO boundary', () => {
  it.each(ordinaryUNC)('preserves ordinary UNC spelling without normalization: %s', (input) => {
    for (const cwd of ['/unrelated-one', '/unrelated-two']) {
      paths.setPathEnv({ cwd })
      expect(paths.resolveJsonFilePath(input)).toEqual({ path: input })
      expect(paths.resolveJsonFilePath(input, { forWrite: true })).toEqual({ path: input })
    }
  })

  it('retains existing forward-slash absolute and URL lexical behavior', () => {
    for (const input of ['//server/share/file.json', 'file:///C:/x.json', 'https://example.com/x.json', 'archive://C:/x.cbz/1.png']) {
      expect(paths.resolveJsonFilePath(input)).toEqual({ path: input })
    }
  })

  const malformed = [
    '\\server', String.raw`\\server`, '\\\\server\\',
    String.raw`\\\server\share`, String.raw`\\server\\share`,
    String.raw`\\.\pipe\x`, String.raw`\\?\C:\x`,
    String.raw`\\?\UNC\server\share\x`, String.raw`\??\C:\x`,
    String.raw`\\?/UNC/server/share/x`, String.raw`\\..\share\x`,
    String.raw`\\server\..\x`, '\\\\server\\share\\x\0.json',
  ]
  it.skipIf(process.platform === 'win32').each(malformed)('does not add foreign malformed/device support: %s', (input) => {
    const result = paths.resolveJsonFilePath(input)
    expect(result.path).toBeNull()
    expect(result.error).toBeTruthy()
  })

  it.skipIf(process.platform === 'win32').each([
    ...ordinaryUNC, ...malformed, String.raw`C:\folder\file.json`, 'D:/folder/file.json',
  ])('rejects foreign filesystem alias before any IO: %s', async (input) => {
    const spies = ['existsSync', 'statSync', 'mkdirSync', 'openSync', 'readFileSync', 'writeSync', 'writeFileSync', 'renameSync', 'unlinkSync']
      .map(name => vi.spyOn(fs, name).mockImplementation(() => { throw new Error('Unexpected filesystem access') }))
    expect(await files.readJsonFile(input)).toMatchObject({ success: false })
    expect(await files.writeJsonFile(input, { value: 1 })).toMatchObject({ success: false })
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
  })

  it.skipIf(process.platform !== 'win32').each(ordinaryUNC)('retains native Windows UNC IO resolution without performing IO: %s', (input) => {
    expect(paths.resolveJsonFilePath(input, { forIO: true })).toEqual({ path: input })
    expect(paths.resolveJsonFilePath(input, { forIO: true, forWrite: true })).toEqual({ path: input })
  })
})
