// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createArchiveEntryUrl } from '../utils/archiveUrl'

const require = createRequire(import.meta.url)
const { parseArchiveRequestUrl, readArchiveEntryBuffer } = require('../../electron/utils/archive-protocol')
const AdmZip = require('adm-zip')

describe('archive URL portability', () => {
  it.each([
    ['linux', '/tmp/漫画 #1? 100%.cbz'],
    ['win32', 'D:\\漫画 #1? 100%.cbz'],
    ['win32', '\\\\server\\share\\漫画 #1 100%.cbz'],
  ])('round-trips reserved filename characters on %s', (platform, filePath) => {
    const entryName = '第一章/封面 #1? 100%.png'
    const url = createArchiveEntryUrl(filePath, entryName)
    expect(parseArchiveRequestUrl(url, platform)).toEqual({ archivePath: filePath, entryName })
  })
  it('retains existing Windows reader URL spellings', () => {
    expect(createArchiveEntryUrl('D:\\a\\book.cbz', '1.jpg')).toBe('archive:///D:/a/book.cbz#1.jpg')
    expect(parseArchiveRequestUrl('archive:///D:/a/book.cbz#1.jpg', 'win32')).toEqual({ archivePath: 'D:\\a\\book.cbz', entryName: '1.jpg' })
  })
  it('accepts older POSIX reader URLs without losing the absolute root', () => {
    expect(parseArchiveRequestUrl('archive:////tmp/book.cbz#1.jpg', 'linux')).toEqual({ archivePath: '/tmp/book.cbz', entryName: '1.jpg' })
    expect(createArchiveEntryUrl('/tmp/book.cbz', '1.jpg')).toBe('archive:///tmp/book.cbz#1.jpg')
  })
  it('does not interpret an archive authority as a local file', () => {
    expect(parseArchiveRequestUrl('archive://example.com/tmp/book.cbz#1.jpg', 'linux')).toBeNull()
  })
  it('reads real ZIP entry bytes for Unicode, spaces, percent and hash names', () => {
    const root = mkdtempSync(join(tmpdir(), 'grm-archive-'))
    try {
      const filePath = join(root, '漫画 #1 100%.cbz')
      const entryName = 'chapter/封面 #1 100%.png'
      const bytes = Buffer.from([0, 1, 128, 255])
      const archive = new AdmZip()
      archive.addFile(entryName, bytes)
      archive.writeZip(filePath)
      expect(readArchiveEntryBuffer(createArchiveEntryUrl(filePath, entryName))).toEqual(bytes)
      expect(readArchiveEntryBuffer(createArchiveEntryUrl(filePath, 'missing.png'))).toEqual(Buffer.alloc(0))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
