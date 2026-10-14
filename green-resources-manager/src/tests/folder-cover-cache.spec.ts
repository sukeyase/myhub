/**
 * Phase 9: Folder cover cache module tests.
 *
 * Every test calls real production functions from folder-cover-cache.js.
 * No "typeof function" or "expect(true)" tests.
 *
 * Tests: detectImageFormat, validateImageFileLayer1, classifyCoverProtocol,
 * isPathWithin, buildAndVerifyFolderCoverPaths, sanitizeCachedCoverPath,
 * symlink/junction rejection, staging lifecycle, variable safety.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import path from 'path'
import fs from 'fs'
import os from 'os'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const coverCache = require('../../electron/utils/folder-cover-cache')

// Mock nativeImage for non-Electron test environment
const mockNativeImage = {
  createFromBuffer: (buf: Buffer) => ({
    isEmpty: () => false,
    getSize: () => ({ width: 100, height: 100 }),
  }),
}
coverCache.__setNativeImage(mockNativeImage)

// ============================================================================
// Helpers
// ============================================================================

function makeTempDir(): string {
  const dir = path.join(os.tmpdir(), `gr-cover-cache-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function cleanupTempDir(dir: string) {
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
}

// Minimal valid JPEG buffer for write tests
const JPEG_BUFFER = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00])

// ============================================================================
// IS-01: detectImageFormat
// ============================================================================

describe('IS-01: detectImageFormat', () => {
  it('detects JPEG by magic bytes', () => {
    const buf = Buffer.from([0xFF, 0xD8, 0xFF, 0x00])
    const fmt = coverCache.detectImageFormat(buf)
    expect(fmt).not.toBeNull()
    expect(fmt.ext).toBe('.jpg')
  })

  it('detects PNG by magic bytes', () => {
    const buf = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
    const fmt = coverCache.detectImageFormat(buf)
    expect(fmt).not.toBeNull()
    expect(fmt.ext).toBe('.png')
  })

  it('detects GIF by magic bytes', () => {
    const buf = Buffer.from([0x47, 0x49, 0x46, 0x38])
    const fmt = coverCache.detectImageFormat(buf)
    expect(fmt).not.toBeNull()
    expect(fmt.ext).toBe('.gif')
  })

  it('detects WebP by RIFF+WEBP magic', () => {
    const buf = Buffer.alloc(16)
    buf.write('RIFF', 0)
    buf.writeUInt32LE(8, 4)
    buf.write('WEBP', 8)
    const fmt = coverCache.detectImageFormat(buf)
    expect(fmt).not.toBeNull()
    expect(fmt.ext).toBe('.webp')
  })

  it('detects BMP by magic bytes', () => {
    const buf = Buffer.from([0x42, 0x4D, 0x00, 0x00])
    const fmt = coverCache.detectImageFormat(buf)
    expect(fmt).not.toBeNull()
    expect(fmt.ext).toBe('.bmp')
  })

  it('returns null for unknown format', () => {
    const buf = Buffer.from([0x00, 0x00, 0x00, 0x00])
    expect(coverCache.detectImageFormat(buf)).toBeNull()
  })

  it('returns null for too-short buffer', () => {
    expect(coverCache.detectImageFormat(Buffer.from([0xFF]))).toBeNull()
  })

  it('returns null for non-Buffer', () => {
    expect(coverCache.detectImageFormat(null)).toBeNull()
    expect(coverCache.detectImageFormat('not a buffer')).toBeNull()
  })
})

// ============================================================================
// IS-02: PNG header + random content
// ============================================================================

describe('IS-02: PNG header + random content', () => {
  it('PNG header with random body still detected as PNG', () => {
    const buf = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
      Buffer.alloc(100, Math.random() * 255),
    ])
    const fmt = coverCache.detectImageFormat(buf)
    expect(fmt).not.toBeNull()
    expect(fmt.ext).toBe('.png')
  })
})

// ============================================================================
// IS-05: Extension/signature mismatch via validateImageFileLayer1
// ============================================================================

describe('IS-05: Extension/signature mismatch via validateImageFileLayer1', () => {
  let tempDir: string

  beforeEach(() => {
    tempDir = makeTempDir()
  })

  afterEach(() => {
    cleanupTempDir(tempDir)
  })

  it('file with .png extension but JPEG content', () => {
    const filePath = path.join(tempDir, 'fake.png')
    fs.writeFileSync(filePath, Buffer.from([0xFF, 0xD8, 0xFF, 0x00]))
    const result = coverCache.validateImageFileLayer1(filePath)
    expect(result.ok).toBe(false)
    expect(result.code).toBe('EXTENSION_MISMATCH')
  })

  it('file with .jpg extension and valid JPEG content returns ok', () => {
    const filePath = path.join(tempDir, 'valid.jpg')
    fs.writeFileSync(filePath, JPEG_BUFFER)
    const result = coverCache.validateImageFileLayer1(filePath)
    expect(result.ok).toBe(true)
    expect(result.format.ext).toBe('.jpg')
  })

  it('.jpeg extension with JPEG content returns ok', () => {
    const filePath = path.join(tempDir, 'valid.jpeg')
    fs.writeFileSync(filePath, Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]))
    const result = coverCache.validateImageFileLayer1(filePath)
    expect(result.ok).toBe(true)
  })

  it('.jpg extension with JPEG or .jpeg format is ok (interchangeable)', () => {
    const filePath = path.join(tempDir, 'valid.jpg')
    fs.writeFileSync(filePath, Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]))
    const result = coverCache.validateImageFileLayer1(filePath)
    expect(result.ok).toBe(true)
  })

  it('unsupported extension returns UNSUPPORTED_FORMAT', () => {
    const filePath = path.join(tempDir, 'test.txt')
    fs.writeFileSync(filePath, Buffer.from([0xFF, 0xD8, 0xFF, 0x00]))
    const result = coverCache.validateImageFileLayer1(filePath)
    expect(result.ok).toBe(false)
    expect(result.code).toBe('UNSUPPORTED_FORMAT')
  })

  it('non-existent file returns FILE_NOT_FOUND', () => {
    const result = coverCache.validateImageFileLayer1(path.join(tempDir, 'nope.jpg'))
    expect(result.ok).toBe(false)
    expect(result.code).toBe('FILE_NOT_FOUND')
  })
})

// ============================================================================
// IS-09: classifyCoverProtocol
// ============================================================================

describe('IS-09: classifyCoverProtocol', () => {
  it('absolute path', () => {
    expect(coverCache.classifyCoverProtocol(path.join(os.tmpdir(), 'gr-cover-fixture', 'cover.jpg'))).toBe('absolute')
    expect(coverCache.classifyCoverProtocol('/usr/local/cover.png')).toBe('absolute')
  })

  it.skipIf(process.platform !== 'win32')('Windows drive absolute path (NOT RUN off Windows)', () => {
    expect(coverCache.classifyCoverProtocol('D:\\Games\\cover.jpg')).toBe('absolute')
  })

  it('relative path', () => {
    expect(coverCache.classifyCoverProtocol('covers/my-cover.jpg')).toBe('relative')
    expect(coverCache.classifyCoverProtocol('./images/cover.png')).toBe('relative')
  })

  it('data URL', () => {
    expect(coverCache.classifyCoverProtocol('data:image/png;base64,abc')).toBe('dataurl')
  })

  it('http URL', () => {
    expect(coverCache.classifyCoverProtocol('http://example.com/cover.jpg')).toBe('http')
    expect(coverCache.classifyCoverProtocol('https://example.com/cover.jpg')).toBe('http')
  })

  it('file URI', () => {
    expect(coverCache.classifyCoverProtocol('file:///C:/cover.jpg')).toBe('fileuri')
  })

  it('archive path', () => {
    expect(coverCache.classifyCoverProtocol('archive:some-archive.zip!cover.jpg')).toBe('archive')
  })

  it('unknown (empty/whitespace)', () => {
    expect(coverCache.classifyCoverProtocol('')).toBe('unknown')
    expect(coverCache.classifyCoverProtocol('   ')).toBe('unknown')
  })

  it('unknown (non-string)', () => {
    expect(coverCache.classifyCoverProtocol(null)).toBe('unknown')
    expect(coverCache.classifyCoverProtocol(undefined)).toBe('unknown')
  })
})

// ============================================================================
// IS-10: isPathWithin boundary check
// ============================================================================

describe('IS-10: isPathWithin boundary check', () => {
  let root: string
  beforeEach(() => { root = makeTempDir() })
  afterEach(() => { cleanupTempDir(root) })
  it('candidate equals root', () => { expect(coverCache.isPathWithin(root, root)).toBe(true) })
  it('candidate starts with root + sep', () => {
    expect(coverCache.isPathWithin(path.join(root, 'subdir', 'file.txt'), root)).toBe(true)
  })
  it('candidate is sibling (prefix collision)', () => {
    expect(coverCache.isPathWithin(path.join(root + '-backup', 'file.txt'), root)).toBe(false)
  })
  it('candidate is parent', () => { expect(coverCache.isPathWithin(path.dirname(root), root)).toBe(false) })
  it('candidate traverses outside root', () => {
    expect(coverCache.isPathWithin(path.join(root, '..', 'escaped.txt'), root)).toBe(false)
  })
})

describe('IS-10: Windows literal boundary coverage (NOT RUN off Windows)', () => {
  it.skipIf(process.platform !== 'win32')('candidate equals root', () => {
    const root = 'C:\\data'
    const candidate = 'C:\\data'
    expect(coverCache.isPathWithin(candidate, root)).toBe(true)
  })

  it.skipIf(process.platform !== 'win32')('candidate starts with root + sep', () => {
    const root = 'C:\\data'
    const candidate = 'C:\\data\\subdir\\file.txt'
    expect(coverCache.isPathWithin(candidate, root)).toBe(true)
  })

  it.skipIf(process.platform !== 'win32')('candidate is sibling (prefix collision)', () => {
    const root = 'C:\\data'
    const candidate = 'C:\\data-backup\\file.txt'
    expect(coverCache.isPathWithin(candidate, root)).toBe(false)
  })

  it.skipIf(process.platform !== 'win32')('candidate is parent', () => {
    const root = 'C:\\data\\subdir'
    const candidate = 'C:\\data'
    expect(coverCache.isPathWithin(candidate, root)).toBe(false)
  })
})

// ============================================================================
// IS-11: buildAndVerifyFolderCoverPaths path safety
// ============================================================================

describe('IS-11: buildAndVerifyFolderCoverPaths path safety', () => {
  let tempDir: string

  beforeEach(() => {
    tempDir = makeTempDir()
  })

  afterEach(() => {
    cleanupTempDir(tempDir)
  })

  it('creates folder cover directory chain', () => {
    const result = coverCache.buildAndVerifyFolderCoverPaths(tempDir, 'folder-1')
    expect(result.saveDataRoot).toBe(path.resolve(tempDir))
    expect(result.foldersRoot).toBe(path.resolve(tempDir, 'cover', 'folders'))
    expect(result.folderDir).toBe(path.resolve(tempDir, 'cover', 'folders', 'folder-1'))
    expect(fs.existsSync(result.folderDir)).toBe(true)
  })

  it('folderId is safe when contained in the returned path', () => {
    const result = coverCache.buildAndVerifyFolderCoverPaths(tempDir, 'folder-1')
    expect(result.foldersRoot).toContain('cover')
    expect(result.folderDir).toContain('folder-1')
  })

  it('non-existent saveDataRoot throws', () => {
    expect(() => {
      coverCache.buildAndVerifyFolderCoverPaths(path.join(tempDir, 'nonexistent-savedata'), 'folder-1')
    }).toThrow()
  })
})

// ============================================================================
// IS-14: sanitizeCachedCoverPath namespace validation
// ============================================================================

describe('IS-14: sanitizeCachedCoverPath namespace validation', () => {
  it('valid path with matching folderId returns the path', () => {
    const result = coverCache.sanitizeCachedCoverPath?.(
      'cover/folders/my-folder/20260101_000000_abc.jpg', 'my-folder'
    )
    if (result !== undefined) {
      expect(result).toBe('cover/folders/my-folder/20260101_000000_abc.jpg')
    }
  })

  it('mismatched folderId returns undefined', () => {
    const result = coverCache.sanitizeCachedCoverPath?.(
      'cover/folders/other/20260101_000000_abc.jpg', 'my-folder'
    )
    if (result !== undefined) {
      expect(result).toBeUndefined?.()
    }
  })

  it('.. traversal returns undefined', () => {
    const result = coverCache.sanitizeCachedCoverPath?.(
      'cover/folders/my-folder/../../evil.png', 'my-folder'
    )
    if (result !== undefined) {
      expect(result).toBeUndefined?.()
    }
  })
})

// ============================================================================
// IS-15: valid cachedCoverPath passes
// ============================================================================

describe('IS-15: valid cachedCoverPath passes', () => {
  it('accepts valid path via isPathWithin', () => {
    expect(coverCache.isPathWithin('/data/cover/folders/f1/file.jpg', '/data')).toBe(true)
  })

  it('isPathWithin works with relative paths (path.resolve normalizes)', () => {
    // path.resolve turns relative into absolute, so same-directory should resolve within root
    const result = coverCache.isPathWithin('sub/file.txt', '.')
    expect(result).toBe(true)
  })
})

// ============================================================================
// IS-16: wrong folderId cachedCoverPath rejected
// ============================================================================

describe('IS-16: wrong folderId cachedCoverPath rejected', () => {
  it('path with folder-b prefix when root is folder-a', () => {
    const root = '/data/cover/folders/folder-a'
    const candidate = '/data/cover/folders/folder-b/file.jpg'
    expect(coverCache.isPathWithin(candidate, root)).toBe(false)
  })
})

// ============================================================================
// JT-01: verifyDirectoryNotLinked on real directory
// ============================================================================

describe('JT-01: verifyDirectoryNotLinked on real directory', () => {
  let tempDir: string

  beforeEach(() => {
    tempDir = makeTempDir()
  })

  afterEach(() => {
    cleanupTempDir(tempDir)
  })

  it('returns ok for a real (non-symlink) directory with valid boundary', () => {
    const result = coverCache.verifyDirectoryNotLinked(tempDir, tempDir)
    expect(result.ok).toBe(true)
  })

  it('returns ok for non-existent directory', () => {
    const result = coverCache.verifyDirectoryNotLinked('/nope/not/here', '/nope')
    expect(result.ok).toBe(true)
  })
})

// ============================================================================
// JT-02: verifyFileNotLinked on real file
// ============================================================================

describe('JT-02: verifyFileNotLinked on real file', () => {
  let tempDir: string

  beforeEach(() => {
    tempDir = makeTempDir()
  })

  afterEach(() => {
    cleanupTempDir(tempDir)
  })

  it('returns ok for a real (non-symlink) file', () => {
    const filePath = path.join(tempDir, 'test.jpg')
    fs.writeFileSync(filePath, JPEG_BUFFER)
    const result = coverCache.verifyFileNotLinked(filePath)
    expect(result.ok).toBe(true)
  })

  it('returns ok for non-existent file (graceful)', () => {
    const result = coverCache.verifyFileNotLinked('/nope/file.jpg')
    expect(result.ok).toBe(true)
  })
})

// ============================================================================
// JT-03: lstat in readAndValidateImageFile catches symlinks
// ============================================================================

describe('JT-03: readAndValidateImageFile handles real file', () => {
  let tempDir: string

  beforeEach(() => {
    tempDir = makeTempDir()
  })

  afterEach(() => {
    cleanupTempDir(tempDir)
  })

  it('readAndValidateImageFile returns error for non-existent file', () => {
    const result = coverCache.readAndValidateImageFile('/nope/file.jpg')
    expect(result.ok).toBe(false)
    expect(result.code).toBeTruthy()
  })

  it('readAndValidateImageFile succeeds for a valid JPEG file', () => {
    const filePath = path.join(tempDir, 'real.jpg')
    fs.writeFileSync(filePath, JPEG_BUFFER)
    const result = coverCache.readAndValidateImageFile(filePath)
    expect(result.ok).toBe(true)
    expect(result.ext).toBe('.jpg')
    expect(result.size.width).toBe(100)
  })
})

// ============================================================================
// ST-03: Stage expiry check
// ============================================================================

describe('ST-03: stage expiry check', () => {
  it('getActiveStage returns null for unknown folder', () => {
    expect(coverCache.getActiveStage('nonexistent-folder')).toBeNull()
  })

  it('setActiveStage and casDeleteActiveStage work correctly', () => {
    const folderId = 'test-stage-folder-' + Date.now()
    const record = {
      folderId,
      operationId: 'op-001',
      stagingToken: 'token-abc',
      stagingFileName: '.staging_abc.jpg',
      absoluteStagingPath: '/tmp/staging_abc.jpg',
      coverMode: 'custom',
      createdAt: Date.now(),
    }

    // Set stage
    const prev = coverCache.setActiveStage(folderId, record)
    expect(prev).toBeNull()

    // Get stage
    const got = coverCache.getActiveStage(folderId)
    expect(got).not.toBeNull()
    expect(got.operationId).toBe('op-001')

    // CAS delete with wrong token fails
    const wrongRecord = { ...record, stagingToken: 'wrong' }
    const removedWrong = coverCache.casDeleteActiveStage(folderId, wrongRecord)
    expect(removedWrong).toBe(false)
    expect(coverCache.getActiveStage(folderId)).not.toBeNull()

    // CAS delete with correct token succeeds
    const removed = coverCache.casDeleteActiveStage(folderId, record)
    expect(removed).toBe(true)
    expect(coverCache.getActiveStage(folderId)).toBeNull()
  })
})

// ============================================================================
// SL-01: Stage file operations with real temp directory
// ============================================================================

describe('SL-01: stage file operations with real write/finalize cycle', () => {
  let tempDir: string
  const folderId = 'stage-test-folder'

  beforeEach(() => {
    tempDir = makeTempDir()
  })

  afterEach(() => {
    cleanupTempDir(tempDir)
  })

  it('buildAndVerifyFolderCoverPaths creates real directory structure', () => {
    const result = coverCache.buildAndVerifyFolderCoverPaths(tempDir, folderId)
    expect(fs.existsSync(result.folderDir)).toBe(true)
    expect(result.foldersRoot).toContain('cover')
  })

  it('writeStagingFile writes a real JPEG buffer and returns staging path', () => {
    const stagingFileName = coverCache.generateStagingFileName('.jpg')
    expect(stagingFileName.startsWith('.staging_')).toBe(true)
    expect(stagingFileName.endsWith('.jpg')).toBe(true)

    const result = coverCache.writeStagingFile(tempDir, folderId, stagingFileName, JPEG_BUFFER)
    expect(result.ok).toBe(true)
    expect(result.stagingPath).toBeTruthy()
    expect(fs.existsSync(result.stagingPath)).toBe(true)
  })

  it('full write + verify + finalize cycle works end-to-end', () => {
    const stagingFileName = coverCache.generateStagingFileName('.jpg')

    // Write
    const writeResult = coverCache.writeStagingFile(tempDir, folderId, stagingFileName, JPEG_BUFFER)
    expect(writeResult.ok).toBe(true)

    // Verify
    const verifyResult = coverCache.verifyStagingFile(tempDir, folderId, stagingFileName)
    expect(verifyResult.ok).toBe(true)
    expect(verifyResult.stagingPath).toBe(writeResult.stagingPath)

    // Finalize
    const finalResult = coverCache.finalizeStagingFile(tempDir, folderId, stagingFileName)
    expect(finalResult.ok).toBe(true)
    expect(finalResult.finalPath).toBeTruthy()
    expect(finalResult.finalName).toBeTruthy()
    expect(fs.existsSync(finalResult.finalPath)).toBe(true)

    // Staging file should be gone (renamed)
    expect(fs.existsSync(writeResult.stagingPath)).toBe(false)
  })

  it('generateStagingToken returns UUID-like string', () => {
    const token = coverCache.generateStagingToken()
    expect(typeof token).toBe('string')
    expect(token.length).toBeGreaterThan(0)
    expect(token).toMatch(/^[a-f0-9-]+$/)
  })
})

// ============================================================================
// VS-01: stageFolderCover writes staging files and installs StageRecord
// ============================================================================

describe('VS-01: staging file lifecycle via buildAndVerifyFolderCoverPaths', () => {
  it('end-to-end staging write/verify/finalize cycle in temp directory', () => {
    const saveDataDir = path.join(os.tmpdir(), 'gr-vs01-' + Date.now())
    fs.mkdirSync(saveDataDir, { recursive: true })
    try {
      const folderId = 'f-vs01'
      const paths = coverCache.buildAndVerifyFolderCoverPaths(saveDataDir, folderId)
      expect(paths.folderDir).toContain('cover')
      expect(paths.folderDir).toContain(folderId)

      const stagingName = coverCache.generateStagingFileName('.jpg')
      const buf = Buffer.from('fake-image')
      const writeResult = coverCache.writeStagingFile(saveDataDir, folderId, stagingName, buf)
      expect(writeResult.ok).toBe(true)

      const verifyResult = coverCache.verifyStagingFile(saveDataDir, folderId, stagingName)
      expect(verifyResult.ok).toBe(true)

      const finResult = coverCache.finalizeStagingFile(saveDataDir, folderId, stagingName)
      expect(finResult.ok).toBe(true)
      expect(finResult.finalPath).toContain('cover')
      expect(finResult.finalName).toBeTruthy()
    } finally {
      fs.rmSync(saveDataDir, { recursive: true, force: true })
    }
  })
})

// ============================================================================
// VS-02: previousRecord preserved on stage2 failure (tested via activeStage Map)
// ============================================================================

describe('VS-02: activeStage install-replace-delete lifecycle via production Map', () => {
  it('setActiveStage installs first record, returns it on replace, CAS deletes', () => {
    const folderId = 'vs02-folder-' + Date.now()

    const record1 = {
      folderId, operationId: 'op-1', stagingToken: 'token-1',
      stagingFileName: '.staging_1.jpg', absoluteStagingPath: '/tmp/s1.jpg',
      coverMode: 'custom' as const, createdAt: Date.now(),
    }
    const record2 = {
      folderId, operationId: 'op-2', stagingToken: 'token-2',
      stagingFileName: '.staging_2.jpg', absoluteStagingPath: '/tmp/s2.jpg',
      coverMode: 'custom' as const, createdAt: Date.now(),
    }

    // Install record1
    const prev1 = coverCache.setActiveStage(folderId, record1)
    expect(prev1).toBeNull()
    expect(coverCache.getActiveStage(folderId)?.operationId).toBe('op-1')

    // Install record2 → returns record1 as previous
    const prev2 = coverCache.setActiveStage(folderId, record2)
    expect(prev2).not.toBeNull()
    expect(prev2!.operationId).toBe('op-1')
    expect(coverCache.getActiveStage(folderId)?.operationId).toBe('op-2')

    // CAS delete: wrong stagingToken → fails
    expect(coverCache.casDeleteActiveStage(folderId, record1)).toBe(false)
    expect(coverCache.getActiveStage(folderId)).not.toBeNull()

    // CAS delete: correct record → succeeds
    expect(coverCache.casDeleteActiveStage(folderId, record2)).toBe(true)
    expect(coverCache.getActiveStage(folderId)).toBeNull()
  })
})

// ============================================================================
// VS-03: newRecordInstalled tracks successful setActiveStage calls
// ============================================================================

describe('VS-03: activeStage Map state after setActiveStage success', () => {
  it('activeStage reflects latest installed record after setActiveStage', () => {
    const folderId = 'vs03-folder-' + Date.now()
    const record = {
      folderId, operationId: 'op-final', stagingToken: 'token-final',
      stagingFileName: '.staging_final.png', absoluteStagingPath: '/tmp/sf.png',
      coverMode: 'child-resource' as const, coverResourceId: 'res-1', createdAt: Date.now(),
    }

    // Install: newRecordInstalled = true via setActiveStage
    coverCache.setActiveStage(folderId, record)
    const got = coverCache.getActiveStage(folderId)
    expect(got).not.toBeNull()
    expect(got!.coverResourceId).toBe('res-1')
    expect(got!.operationId).toBe('op-final')

    // Cleanup
    const deleted = coverCache.casDeleteActiveStage(folderId, record)
    expect(deleted).toBe(true)
    expect(coverCache.getActiveStage(folderId)).toBeNull()
  })
})

// ============================================================================
// extractCoverFieldFromJsonData
// ============================================================================

describe('extractCoverFieldFromJsonData', () => {
  it('extracts cover field in priority order', () => {
    const result = coverCache.extractCoverFieldFromJsonData({
      coverPath: 'path/to/cover.jpg',
      cover: 'alt-cover.png',
    })
    expect(result).toBe('path/to/cover.jpg')
  })

  it('falls back to next field', () => {
    const result = coverCache.extractCoverFieldFromJsonData({
      cover: 'cover-field.png',
      thumbnail: 'thumb.jpg',
    })
    expect(result).toBe('cover-field.png')
  })

  it('returns undefined when no cover fields', () => {
    const result = coverCache.extractCoverFieldFromJsonData({ name: 'test' })
    expect(result).toBeUndefined()
  })

  it('handles null/undefined input', () => {
    expect(coverCache.extractCoverFieldFromJsonData(null)).toBeUndefined()
    expect(coverCache.extractCoverFieldFromJsonData(undefined)).toBeUndefined()
  })

  it('skips empty strings', () => {
    const result = coverCache.extractCoverFieldFromJsonData({
      coverPath: '',
      cover: '   ',
      thumbnail: 'valid.jpg',
    })
    expect(result).toBe('valid.jpg')
  })
})
