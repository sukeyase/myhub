// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'

const require = createRequire(import.meta.url)
const { searchMatchingFiles } = require('../../electron/services/import-scanner')
const owned: string[] = []
function fixture(files: string[]) {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'myhub-match-'))
  owned.push(root)
  for (const relative of files) {
    const file = path.join(root, relative)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, 'owned synthetic file')
  }
  return root
}
afterEach(() => {
  for (const root of owned.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

describe('matching-file public compatibility search', () => {
  it('returns every root match and the first file-first depth-first match in each direct branch', async () => {
    const root = fixture(['rootA.EXE', 'rootB.exe', 'ignored.txt',
      'one/a-nested/deep.exe', 'one/z-first.exe', 'one/zz.exe',
      'two/a/runner.EXE', 'two/b/ignored.exe', 'three/note.txt'])
    expect(await searchMatchingFiles(root, ['.exe'])).toEqual({ success: true, files: [
      'rootA.EXE', 'rootB.exe', path.join('one', 'z-first.exe'), path.join('two', 'a', 'runner.EXE'),
    ] })
  })

  it('keeps suffix matching case-insensitive and returns empty results without treating a star as a glob', async () => {
    const root = fixture(['bundle.TAR.GZ', 'game.exe'])
    expect(await searchMatchingFiles(root, ['.tar.gz'])).toEqual({ success: true, files: ['bundle.TAR.GZ'] })
    expect(await searchMatchingFiles(root, [])).toEqual({ success: true, files: [] })
    expect(await searchMatchingFiles(root, ['*'])).toEqual({ success: true, files: [] })
    expect((await searchMatchingFiles(root, [null])).success).toBe(false)
    expect(await searchMatchingFiles(path.join(root, 'absent'), ['.exe']))
      .toEqual({ success: false, error: '目录不存在' })
    expect((await searchMatchingFiles(path.join(root, 'game.exe'), ['.exe'])).success).toBe(false)
  })

  it('enumerates each directory once, stats only links and cuts loops while retaining relative link results', async () => {
    const posix = path.posix
    const entry = (name: string, kind: 'file' | 'directory' | 'link') => ({
      name,
      isFile: () => kind === 'file',
      isDirectory: () => kind === 'directory',
      isSymbolicLink: () => kind === 'link',
    })
    const directories: Record<string, ReturnType<typeof entry>[]> = {
      '/owned': [entry('root.exe', 'file'), entry('branch', 'directory'), entry('alias.exe', 'link')],
      '/owned/branch': [entry('loop', 'link'), entry('next', 'directory')],
      '/owned/branch/next': [entry('linked.exe', 'link'), entry('broken.exe', 'link')],
    }
    const realpath = vi.fn(async (name: string) => name === '/owned/branch/loop' ? '/owned' : name)
    const readdir = vi.fn(async (name: string, options: unknown) => {
      expect(options).toEqual({ withFileTypes: true })
      if (!directories[name]) throw Error('unexpected enumeration ' + name)
      return directories[name]
    })
    const stat = vi.fn(async (name: string) => {
      if (name.endsWith('broken.exe')) throw Error('missing link target')
      return { isFile: () => name.endsWith('.exe'), isDirectory: () => !name.endsWith('.exe') }
    })
    const module = { exports: {} as { searchMatchingFiles: (root: string, exts: string[]) => Promise<unknown> } }
    const scannerPath = require.resolve('../../electron/services/import-scanner')
    const requireFromScanner = createRequire(scannerPath)
    runInNewContext(fs.readFileSync(scannerPath, 'utf8'), {
      module,
      require: (name: string) => {
        switch (name) {
          case 'fs': return { promises: { readdir, realpath, stat } }
          case 'path': return posix
          case './import-policy':
          case './mixed-package-scanner':
            return requireFromScanner(name)
          default: throw new Error('Unexpected scanner dependency: ' + name)
        }
      },
      process, console, Set,
    })
    expect(await module.exports.searchMatchingFiles('/owned', ['.exe'])).toEqual({ success: true, files: [
      'root.exe', 'alias.exe', 'branch/next/linked.exe',
    ] })
    expect(readdir.mock.calls.map(([name]) => name)).toEqual(['/owned', '/owned/branch', '/owned/branch/next'])
    expect(stat.mock.calls.map(([name]) => name)).toEqual([
      '/owned/alias.exe', '/owned/branch/loop', '/owned/branch/next/linked.exe', '/owned/branch/next/broken.exe',
    ])
  })
})
