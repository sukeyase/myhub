/**
 * Phase 9: Folder cover data model tests.
 *
 * Tests: serializeFolder/deserializeFolder cover field round-trip,
 * sanitizeCoverMode, sanitizeCoverResourceId, sanitizeCachedCoverPath,
 * UPDATABLE_FOLDER_FIELDS immutability, FolderUpdateInput shape.
 */

import { describe, it, expect } from 'vitest'
import {
  serializeFolder,
  deserializeFolder,
  sanitizeCoverMode,
  sanitizeCoverResourceId,
  sanitizeCachedCoverPath,
  UPDATABLE_FOLDER_FIELDS,
  type ResourceFolderData,
} from '../types/ResourceFolder'

function makeFolder(overrides: Partial<ResourceFolderData> = {}): ResourceFolderData {
  return {
    id: 'folder-cover-001',
    pageId: 'games',
    resourceType: 'game',
    name: 'Cover Test Folder',
    description: '',
    tags: [],
    metadata: {},
    defaultOpenMode: 'expand',
    parentFolderId: null,
    createdAt: '2026-07-24T00:00:00.000Z',
    updatedAt: '2026-07-24T00:00:00.000Z',
    ...overrides,
  }
}

// ============================================================================
// DM-01 ~ DM-05: coverMode
// ============================================================================

describe('DM-01: Old data compatibility (no cover fields)', () => {
  it('deserializeFolder returns undefined for all 3 cover fields when absent', () => {
    const raw = { id: 'old-folder', pageId: 'games', resourceType: 'game', name: 'Old' }
    const folder = deserializeFolder(raw)
    expect(folder.coverMode).toBeUndefined()
    expect(folder.coverResourceId).toBeUndefined()
    expect(folder.cachedCoverPath).toBeUndefined()
  })
})

describe('DM-02: coverMode legal values serialize/deserialize round-trip', () => {
  it('child-resource round-trip', () => {
    const f = makeFolder({ coverMode: 'child-resource' })
    const s = serializeFolder(f)
    const r = deserializeFolder({ id: f.id, pageId: f.pageId, resourceType: f.resourceType, ...s })
    expect(r.coverMode).toBe('child-resource')
  })

  it('custom round-trip', () => {
    const f = makeFolder({ coverMode: 'custom' })
    const s = serializeFolder(f)
    const r = deserializeFolder({ id: f.id, pageId: f.pageId, resourceType: f.resourceType, ...s })
    expect(r.coverMode).toBe('custom')
  })
})

describe('DM-03: coverMode illegal value sanitized to undefined', () => {
  it('sanitizeCoverMode returns undefined for non-whitelist value', () => {
    expect(sanitizeCoverMode('invalid-mode')).toBeUndefined()
    expect(sanitizeCoverMode('')).toBeUndefined()
    expect(sanitizeCoverMode(null)).toBeUndefined()
    expect(sanitizeCoverMode(undefined)).toBeUndefined()
    expect(sanitizeCoverMode(123)).toBeUndefined()
    expect(sanitizeCoverMode({})).toBeUndefined()
  })
})

// ============================================================================
// DM-04 ~ DM-05: coverResourceId
// ============================================================================

describe('DM-04: coverResourceId legal value round-trip', () => {
  it('valid coverResourceId survives serialize/deserialize', () => {
    const f = makeFolder({ coverMode: 'child-resource', coverResourceId: 'res-abc123' })
    const s = serializeFolder(f)
    const r = deserializeFolder({ id: f.id, pageId: f.pageId, resourceType: f.resourceType, ...s })
    expect(r.coverResourceId).toBe('res-abc123')
  })
})

describe('DM-05: coverResourceId illegal values sanitized to undefined', () => {
  it('null → undefined', () => {
    expect(sanitizeCoverResourceId(null)).toBeUndefined()
  })

  it('empty string → undefined', () => {
    expect(sanitizeCoverResourceId('')).toBeUndefined()
    expect(sanitizeCoverResourceId('   ')).toBeUndefined()
  })

  it('> 128 chars → undefined', () => {
    const long = 'a'.repeat(129)
    expect(sanitizeCoverResourceId(long)).toBeUndefined()
  })

  it('128 chars → valid', () => {
    const ok = 'a'.repeat(128)
    expect(sanitizeCoverResourceId(ok)).toBe(ok)
  })

  it('contains < → undefined', () => {
    expect(sanitizeCoverResourceId('id<evil')).toBeUndefined()
  })

  it('contains > → undefined', () => {
    expect(sanitizeCoverResourceId('evil>')).toBeUndefined()
  })

  it('contains " → undefined', () => {
    expect(sanitizeCoverResourceId('id"evil')).toBeUndefined()
  })

  it("contains ' → undefined", () => {
    expect(sanitizeCoverResourceId("id'evil")).toBeUndefined()
  })

  it('contains ; → undefined', () => {
    expect(sanitizeCoverResourceId('id;drop')).toBeUndefined()
  })

  it('contains \\ → undefined', () => {
    expect(sanitizeCoverResourceId('path\\here')).toBeUndefined()
  })

  it('non-string → undefined', () => {
    expect(sanitizeCoverResourceId(42)).toBeUndefined()
  })
})

// ============================================================================
// DM-06 ~ DM-10: cachedCoverPath
// ============================================================================

describe('DM-06: cachedCoverPath with valid folderId namespace passes', () => {
  it('valid path with matching folderId', () => {
    const result = sanitizeCachedCoverPath(
      'cover/folders/folder-x/20260101_000000_a1b2c3d4.jpg',
      'folder-x'
    )
    expect(result).toBe('cover/folders/folder-x/20260101_000000_a1b2c3d4.jpg')
  })
})

describe('DM-07: cachedCoverPath with missing/empty folderId → undefined', () => {
  it('undefined folderId', () => {
    expect(sanitizeCachedCoverPath('cover/folders/x/file.png', undefined)).toBeUndefined()
  })

  it('empty folderId', () => {
    expect(sanitizeCachedCoverPath('cover/folders/x/file.png', '')).toBeUndefined()
  })

  it('whitespace folderId', () => {
    expect(sanitizeCachedCoverPath('cover/folders/x/file.png', '   ')).toBeUndefined()
  })
})

describe('DM-08: cachedCoverPath with .. → undefined', () => {
  it('path traversal via .. rejected', () => {
    expect(sanitizeCachedCoverPath('cover/folders/x/../../evil.png', 'x')).toBeUndefined()
    expect(sanitizeCachedCoverPath('../cover/folders/x/file.png', 'x')).toBeUndefined()
  })
})

describe('DM-09: cachedCoverPath with backslash → undefined', () => {
  it('backslash rejected', () => {
    expect(sanitizeCachedCoverPath('cover\\folders\\x\\file.png', 'x')).toBeUndefined()
  })
})

describe('DM-10: cachedCoverPath with wrong folderId prefix → undefined', () => {
  it('different folderId', () => {
    expect(sanitizeCachedCoverPath('cover/folders/folder-a/file.png', 'folder-b')).toBeUndefined()
  })

  it('missing folders segment', () => {
    expect(sanitizeCachedCoverPath('cover/x/file.png', 'x')).toBeUndefined()
  })

  it('non-string value → undefined', () => {
    expect(sanitizeCachedCoverPath(42, 'x')).toBeUndefined()
    expect(sanitizeCachedCoverPath(null, 'x')).toBeUndefined()
  })

  it('length > 512 → undefined', () => {
    const long = 'cover/folders/x/' + 'a'.repeat(500)
    expect(long.length).toBeGreaterThan(512)
    expect(sanitizeCachedCoverPath(long, 'x')).toBeUndefined()
  })

  it('remainder > 255 chars → undefined', () => {
    const long = 'cover/folders/x/' + 'a'.repeat(256)
    expect(sanitizeCachedCoverPath(long, 'x')).toBeUndefined()
  })

  it('remainder with invalid chars → undefined', () => {
    expect(sanitizeCachedCoverPath('cover/folders/x/evil<script>.png', 'x')).toBeUndefined()
  })
})

// ============================================================================
// FP-01 ~ FP-04: Field protection
// ============================================================================

describe('FP-01: coverMode NOT in UPDATABLE_FOLDER_FIELDS', () => {
  it('UPDATABLE_FOLDER_FIELDS does not contain coverMode', () => {
    expect(UPDATABLE_FOLDER_FIELDS.has('coverMode')).toBe(false)
  })
})

describe('FP-02: cachedCoverPath NOT in UPDATABLE_FOLDER_FIELDS', () => {
  it('UPDATABLE_FOLDER_FIELDS does not contain cachedCoverPath', () => {
    expect(UPDATABLE_FOLDER_FIELDS.has('cachedCoverPath')).toBe(false)
  })
})

describe('FP-03: FolderUpdateInput does not have coverMode or coverResourceId', () => {
  it('UPDATABLE_FOLDER_FIELDS does not contain coverResourceId', () => {
    expect(UPDATABLE_FOLDER_FIELDS.has('coverResourceId')).toBe(false)
  })

  it('UPDATABLE_FOLDER_FIELDS only contains standard updatable fields', () => {
    const updatable = ['name', 'description', 'tags', 'metadata',
      'physicalFolderPath', 'storageBinding', 'defaultOpenMode']
    for (const key of updatable) {
      expect(UPDATABLE_FOLDER_FIELDS.has(key)).toBe(true)
    }
    // Phase 9 cover fields are NOT updatable
    expect(UPDATABLE_FOLDER_FIELDS.has('coverMode')).toBe(false)
    expect(UPDATABLE_FOLDER_FIELDS.has('coverResourceId')).toBe(false)
    expect(UPDATABLE_FOLDER_FIELDS.has('cachedCoverPath')).toBe(false)
  })
})

describe('FP-04: serializeFolder outputs cover fields when present', () => {
  it('all three cover fields appear in serialized output', () => {
    const f = makeFolder({
      coverMode: 'custom',
      coverResourceId: undefined,
      cachedCoverPath: 'cover/folders/folder-cover-001/20260101_000000_aabbccdd.png',
    })
    const s = serializeFolder(f)
    expect(s.coverMode).toBe('custom')
    expect(s.coverResourceId).toBeUndefined()
    expect(s.cachedCoverPath).toBe('cover/folders/folder-cover-001/20260101_000000_aabbccdd.png')
  })
})

describe('FP-05: serializeFolder outputs undefined for cover fields when absent', () => {
  it('cover fields are undefined when not set on folder', () => {
    const f = makeFolder()
    const s = serializeFolder(f)
    expect(s.coverMode).toBeUndefined()
    expect(s.coverResourceId).toBeUndefined()
    expect(s.cachedCoverPath).toBeUndefined()
  })
})
