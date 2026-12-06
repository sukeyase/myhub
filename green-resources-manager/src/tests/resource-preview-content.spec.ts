// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const { readPreviewContent, findPreviewSidecar } = require('../../electron/services/resource-preview-content') as {
  readPreviewContent(input: { filePath: string; resourceType?: string; isDirectory?: boolean; sidecarPath?: string | null }): Promise<{ imagePath: string } | { imageBytes: Buffer } | null>
  findPreviewSidecar(input: { filePath: string; resourceType?: string; isDirectory?: boolean }): Promise<string | null>
}
const AdmZip = require('adm-zip') as new () => {
  addFile(name: string, bytes: Buffer): void
  writeZip(filePath: string): void
}

let root = ''

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'myhub-preview-content-'))
})

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true })
})

function image(label: string): Buffer {
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from(label), Buffer.from([0xff, 0xd9])])
}

function writeZip(filePath: string, entries: Array<[string, Buffer]>): void {
  const archive = new AdmZip()
  for (const [name, bytes] of entries) archive.addFile(name, bytes)
  archive.writeZip(filePath)
}

function synchsafe(size: number): Buffer {
  return Buffer.from([(size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f])
}

function id3ApicFrame(bytes: Buffer, pictureType: number): Buffer {
  const body = Buffer.concat([Buffer.from([0]), Buffer.from('image/jpeg\0'), Buffer.from([pictureType, 0]), bytes])
  const header = Buffer.alloc(10)
  header.write('APIC', 0, 'ascii')
  header.writeUInt32BE(body.length, 4)
  return Buffer.concat([header, body])
}

function makeFlacPicture(bytes: Buffer): Buffer {
  const mime = Buffer.from('image/jpeg')
  const block = Buffer.concat([
    Buffer.from([0, 0, 0, 3]),
    Buffer.from([0, 0, 0, mime.length]), mime,
    Buffer.from([0, 0, 0, 0]),
    Buffer.alloc(16),
    Buffer.from([0, 0, 0, bytes.length]), bytes,
  ])
  const header = Buffer.alloc(4)
  header[0] = 0x86
  header.writeUIntBE(block.length, 1, 3)
  return Buffer.concat([Buffer.from('fLaC'), header, block])
}

function mp4Atom(type: string, body: Buffer): Buffer {
  const header = Buffer.alloc(8)
  header.writeUInt32BE(body.length + 8, 0)
  header.write(type, 4, 'ascii')
  return Buffer.concat([header, body])
}

function makeEpub(filePath: string, version: 2 | 3, cover: Buffer): void {
  const container = Buffer.from('<container><rootfiles><rootfile full-path="OPS/package.opf"/></rootfiles></container>')
  const metadata = version === 2 ? '<meta name="cover" content="cover-image"/>' : ''
  const properties = version === 3 ? ' properties="cover-image"' : ''
  const opf = Buffer.from(`<package><metadata>${metadata}</metadata><manifest><item id="cover-image" href="images/cover.jpg" media-type="image/jpeg"${properties}/></manifest></package>`)
  writeZip(filePath, [
    ['META-INF/container.xml', container],
    ['OPS/package.opf', opf],
    ['OPS/images/cover.jpg', cover],
  ])
}

describe('resource preview content extraction', () => {
  it('prefers a stem-specific folder image, then returns a local image path', async () => {
    const folder = join(root, 'Book Series')
    mkdirSync(folder)
    writeFileSync(join(folder, 'cover.png'), image('generic'))
    writeFileSync(join(folder, 'Book Series-thumb.jpg'), image('stem'))

    const result = await readPreviewContent({ filePath: folder, resourceType: 'Novel', isDirectory: true })
    expect(result).toEqual({ imagePath: join(folder, 'Book Series-thumb.jpg') })
    if (!result || !('imagePath' in result)) throw new Error('Expected an image path result')
    expect(readFileSync(result.imagePath)).toEqual(image('stem'))

    const mangaFolder = join(root, 'Manga Vol 1')
    mkdirSync(mangaFolder)
    writeFileSync(join(mangaFolder, '02.jpg'), image('later-page'))
    writeFileSync(join(mangaFolder, '01.jpg'), image('first-page'))
    expect(await readPreviewContent({ filePath: mangaFolder, resourceType: '漫画', isDirectory: true }))
      .toEqual({ imagePath: join(mangaFolder, '01.jpg') })

    const ownImage = join(root, 'poster.png')
    writeFileSync(ownImage, image('own-image'))
    writeFileSync(join(root, 'cover.png'), image('unrelated-cover'))
    expect(await readPreviewContent({ filePath: ownImage, resourceType: 'Image' })).toEqual({ imagePath: ownImage })
  })

  it('prefers a resource-specific sidecar and selects manga archive cover names deterministically', async () => {
    const bookPath = join(root, 'lecture.zip')
    writeFileSync(bookPath, 'not-an-archive')
    writeFileSync(join(root, 'lecture.png'), image('sidecar'))
    expect(await readPreviewContent({ filePath: bookPath, resourceType: 'Other' })).toEqual({ imagePath: join(root, 'lecture.png') })

    const cbzPath = join(root, 'chapter.cbz')
    const cover = image('archive-cover')
    writeZip(cbzPath, [['z/2.jpg', image('later')], ['pages/cover.png', cover], ['1.jpg', image('first-page')]])
    expect(await readPreviewContent({ filePath: cbzPath, resourceType: 'Manga' })).toEqual({ imageBytes: cover })
  })

  it('exposes the same bounded sidecar choice to callers and lets them skip a repeated scan', async () => {
    const otherFile = join(root, 'document.pdf')
    writeFileSync(otherFile, 'pdf placeholder')
    writeFileSync(join(root, 'owned-image.png'), image('unrelated'))
    expect(await findPreviewSidecar({ filePath: otherFile, resourceType: 'Other' })).toBeNull()

    const novelFile = join(root, 'book.epub')
    const embeddedCover = image('embedded')
    makeEpub(novelFile, 3, embeddedCover)
    writeFileSync(join(root, 'cover.jpg'), image('sidecar'))
    expect(await findPreviewSidecar({ filePath: novelFile, resourceType: 'Novel' })).toBe(join(root, 'cover.jpg'))
    expect(await readPreviewContent({ filePath: novelFile, resourceType: 'Novel', sidecarPath: null }))
      .toEqual({ imageBytes: embeddedCover })

    const imagePath = join(root, 'own-image.png')
    writeFileSync(imagePath, image('own-image'))
    expect(await findPreviewSidecar({ filePath: imagePath, resourceType: 'Image' })).toBeNull()
  })

  it.each([
    ['movie', 'clip.mp4', 'poster.jpg'],
    ['animation', 'episode.mp4', 'poster.jpg'],
    ['audioFolder', 'track.mp3', 'cover.jpg'],
  ])('recognizes the batch-import sidecar type alias %s', async (resourceType, filename, sidecarName) => {
    const folder = join(root, resourceType)
    mkdirSync(folder)
    const resourcePath = join(folder, filename)
    const sidecarPath = join(folder, sidecarName)
    writeFileSync(resourcePath, 'media placeholder')
    writeFileSync(sidecarPath, image('sidecar'))
    expect(await readPreviewContent({ filePath: resourcePath, resourceType })).toEqual({ imagePath: sidecarPath })
  })

  it.each([2, 3] as const)('extracts an EPUB %s cover through container and manifest metadata', async version => {
    const epubPath = join(root, `book-v${version}.epub`)
    const cover = image(`epub-${version}`)
    makeEpub(epubPath, version, cover)
    writeFileSync(join(root, 'owned-image.png'), image('unrelated-sibling'))
    expect(await readPreviewContent({ filePath: epubPath, resourceType: 'Novel' })).toEqual({ imageBytes: cover })
  })

  it('reads ID3v2 APIC without reading the trailing audio payload', async () => {
    const mp3Path = join(root, 'track.mp3')
    const cover = image('id3-front-cover')
    const frames = Buffer.concat([id3ApicFrame(image('booklet'), 4), id3ApicFrame(cover, 3)])
    const header = Buffer.concat([Buffer.from('ID3'), Buffer.from([3, 0, 0]), synchsafe(frames.length)])
    writeFileSync(mp3Path, Buffer.concat([header, frames, Buffer.alloc(8 * 1024 * 1024)]))
    writeFileSync(join(root, 'owned-image.png'), image('unrelated-sibling'))
    expect(await readPreviewContent({ filePath: mp3Path, resourceType: 'Audio' })).toEqual({ imageBytes: cover })
  })

  it('extracts FLAC picture metadata and the M4A covr atom', async () => {
    const flacPath = join(root, 'track.flac')
    const flacCover = image('flac-cover')
    writeFileSync(flacPath, makeFlacPicture(flacCover))
    writeFileSync(join(root, 'owned-image.png'), image('unrelated-sibling'))
    expect(await readPreviewContent({ filePath: flacPath, resourceType: 'audio' })).toEqual({ imageBytes: flacCover })

    const m4aPath = join(root, 'track.m4a')
    const m4aCover = image('m4a-cover')
    const data = mp4Atom('data', Buffer.concat([Buffer.from([0, 0, 0, 13, 0, 0, 0, 0]), m4aCover]))
    const cover = mp4Atom('covr', data)
    const ilst = mp4Atom('ilst', cover)
    const meta = mp4Atom('meta', Buffer.concat([Buffer.alloc(4), ilst]))
    const udta = mp4Atom('udta', meta)
    const moov = mp4Atom('moov', udta)
    const mdat = mp4Atom('mdat', Buffer.alloc(4 * 1024 * 1024))
    writeFileSync(m4aPath, Buffer.concat([mp4Atom('ftyp', Buffer.from('M4A ')), mdat, moov]))
    expect(await readPreviewContent({ filePath: m4aPath, resourceType: 'music' })).toEqual({ imageBytes: m4aCover })
  })

  it('returns null for missing, malformed, and unsupported content', async () => {
    const invalidEpub = join(root, 'invalid.epub')
    writeFileSync(invalidEpub, 'not a zip')
    const mp3 = join(root, 'empty.mp3')
    writeFileSync(mp3, Buffer.alloc(64))
    expect(await readPreviewContent({ filePath: join(root, 'missing.zip'), resourceType: 'Manga' })).toBeNull()
    expect(await readPreviewContent({ filePath: invalidEpub, resourceType: 'Novel' })).toBeNull()
    expect(await readPreviewContent({ filePath: mp3, resourceType: 'Audio' })).toBeNull()
  })
})
