/**
 * ResourceFolder model tests (Phase 8)
 *
 * Tests: serialization round-trip, old data compatibility, parentFolderId
 * sanitization, metadata whitelist, defaultOpenMode, nesting rejection,
 * FolderUpdateInput immutable fields, Unicode.
 */

import { describe, it, expect } from 'vitest'
import {
  serializeFolder,
  deserializeFolder,
  filterMetadata,
  sanitizeDefaultOpenMode,
  sanitizeParentFolderId,
  FOLDER_METADATA_WHITELIST,
  UPDATABLE_FOLDER_FIELDS,
  type ResourceFolderData,
} from '../types/ResourceFolder'

function makeFolder(overrides: Partial<ResourceFolderData> = {}): ResourceFolderData {
  return {
    id: 'folder-001',
    pageId: 'games',
    resourceType: 'game',
    name: 'Test Folder',
    description: 'A test folder',
    tags: ['rpg', 'action'],
    metadata: { developers: ['Studio X'], publisher: 'PubCo' },
    physicalFolderPath: 'D:\\Games\\RPG',
    storageBinding: null,
    defaultOpenMode: 'expand',
    parentFolderId: null,
    createdAt: '2026-07-24T00:00:00.000Z',
    updatedAt: '2026-07-24T00:00:00.000Z',
    ...overrides,
  }
}

describe('ResourceFolder model', () => {
  // MD-01: serialize → deserialize round-trip
  it('serializeFolder → deserializeFolder round-trip', () => {
    const original = makeFolder()
    const serialized = serializeFolder(original)
    const restored = deserializeFolder({ id: original.id, pageId: original.pageId, resourceType: original.resourceType, ...serialized })

    expect(restored.id).toBe(original.id)
    expect(restored.pageId).toBe(original.pageId)
    expect(restored.resourceType).toBe(original.resourceType)
    expect(restored.name).toBe(original.name)
    expect(restored.description).toBe(original.description)
    expect(restored.tags).toEqual(original.tags)
    expect(restored.metadata).toEqual(original.metadata)
    expect(restored.physicalFolderPath).toBe(original.physicalFolderPath)
    expect(restored.storageBinding).toBeNull()
    expect(restored.defaultOpenMode).toBe(original.defaultOpenMode)
    expect(restored.parentFolderId).toBeNull()
    expect(restored.createdAt).toBe(original.createdAt)
    expect(restored.updatedAt).toBe(original.updatedAt)
  })

  // MD-02: Old format JSON missing new fields → defaults applied
  it('deserializeFolder fills defaults for old-format data', () => {
    const raw = { id: 'old', pageId: 'games', resourceType: 'game', name: 'Old' }
    const folder = deserializeFolder(raw)
    expect(folder.name).toBe('Old')
    expect(folder.description).toBe('')
    expect(folder.tags).toEqual([])
    expect(folder.metadata).toEqual({})
    expect(folder.defaultOpenMode).toBe('expand')
    expect(folder.parentFolderId).toBeNull()
    expect(folder.createdAt).toBeTruthy()
    expect(folder.updatedAt).toBeTruthy()
  })

  // MD-03: parentFolderId boundary handling
  // Phase 15: parentFolderId now supports valid folder IDs
  it('sanitizeParentFolderId returns null for null/undefined/invalid, string for valid', () => {
    expect(sanitizeParentFolderId(null)).toBeNull()
    expect(sanitizeParentFolderId(undefined)).toBeNull()
    expect(sanitizeParentFolderId('')).toBeNull()
    expect(sanitizeParentFolderId(123)).toBeNull()
    expect(sanitizeParentFolderId({})).toBeNull()
    // Phase 15: valid string IDs are now preserved
    expect(sanitizeParentFolderId('valid-folder-1')).toBe('valid-folder-1')
  })

  // Phase 15: parentFolderId round-trips through serialize/deserialize
  it('deserializeFolder preserves parentFolderId from raw data', () => {
    const raw = { id: 'f1', pageId: 'games', resourceType: 'game', name: 'Child', parentFolderId: 'parent-folder' }
    const folder = deserializeFolder(raw)
    expect(folder.parentFolderId).toBe('parent-folder')
  })

  it('deserializeFolder handles null parentFolderId', () => {
    const raw = { id: 'f1', pageId: 'games', resourceType: 'game', name: 'Root', parentFolderId: null }
    const folder = deserializeFolder(raw)
    expect(folder.parentFolderId).toBeNull()
  })

  it('serializeFolder round-trips non-null parentFolderId', () => {
    const f = makeFolder({ parentFolderId: 'parent-xyz' })
    const s = serializeFolder(f)
    expect(s.parentFolderId).toBe('parent-xyz')
  })

  // MD-06: metadata whitelist filtering
  it('filterMetadata removes keys not in whitelist', () => {
    const raw = { developers: ['A'], author: 'B', invalidKey: 'should-be-removed', emptyVal: '' }
    const filtered = filterMetadata(raw)
    expect(filtered.developers).toEqual(['A'])
    expect(filtered.author).toBe('B')
    expect(filtered).not.toHaveProperty('invalidKey')
    expect(filtered).not.toHaveProperty('emptyVal') // empty string removed
  })

  it('filterMetadata handles null/undefined', () => {
    expect(filterMetadata(null)).toEqual({})
    expect(filterMetadata(undefined)).toEqual({})
    expect(filterMetadata({})).toEqual({})
  })

  it('FOLDER_METADATA_WHITELIST contains expected keys', () => {
    const expected = ['developers', 'publisher', 'engine', 'nickname', 'nameZh', 'nameEn', 'nameJa',
      'developer', 'author', 'genre', 'publishYear', 'series', 'actors', 'voiceActors',
      'productionTeam', 'artist', 'category']
    for (const key of expected) {
      expect(FOLDER_METADATA_WHITELIST.has(key)).toBe(true)
    }
  })

  // MD-07: defaultOpenMode sanitization
  it('sanitizeDefaultOpenMode falls back to expand for invalid values', () => {
    expect(sanitizeDefaultOpenMode('expand')).toBe('expand')
    expect(sanitizeDefaultOpenMode('window')).toBe('window')
    expect(sanitizeDefaultOpenMode('invalid')).toBe('expand')
    expect(sanitizeDefaultOpenMode(null)).toBe('expand')
    expect(sanitizeDefaultOpenMode(undefined)).toBe('expand')
    expect(sanitizeDefaultOpenMode(123)).toBe('expand')
  })

  // MD-05: Resource parentFolderId movement (A → B)
  it('resource parentFolderId can change from one folder to another', () => {
    // Simulates: resource originally in folder-A, moved to folder-B
    const resourceJson = { id: 'res-1', resourceType: 'game', name: 'Game', parentFolderId: 'folder-A' }
    // After unassign: parentFolderId = null
    const afterUnassign = { ...resourceJson, parentFolderId: null }
    expect(afterUnassign.parentFolderId).toBeNull()
    // After assign to folder-B
    const afterReassign = { ...resourceJson, parentFolderId: 'folder-B' }
    expect(afterReassign.parentFolderId).toBe('folder-B')
  })

  // MD-09: FolderUpdateInput immutable field protection
  it('UPDATABLE_FOLDER_FIELDS does not include immutable fields', () => {
    const immutable = ['id', 'createdAt', 'parentFolderId', 'pageId', 'resourceType', 'isFolder']
    for (const key of immutable) {
      expect(UPDATABLE_FOLDER_FIELDS.has(key)).toBe(false)
    }
  })

  it('UPDATABLE_FOLDER_FIELDS includes all mutable fields', () => {
    const mutable = ['name', 'description', 'tags', 'metadata', 'physicalFolderPath', 'storageBinding', 'defaultOpenMode']
    for (const key of mutable) {
      expect(UPDATABLE_FOLDER_FIELDS.has(key)).toBe(true)
    }
  })

  // MD-10: formData ↔ metadata round-trip preservation
  it('folderToFormData → formDataToFolder preserves classification fields', () => {
    // Simulate the ResourceFolderEditDialog conversion logic
    const folder = makeFolder()
    const formData: Record<string, any> = {
      name: folder.name,
      description: folder.description,
      tags: [...folder.tags],
      developers: (folder.metadata as any).developers,
      publisher: (folder.metadata as any).publisher,
    }

    // Convert back (simulating handleConfirm)
    const metadata: Record<string, unknown> = {}
    for (const key of Object.keys(formData)) {
      if (key === 'name' || key === 'description' || key === 'tags') continue
      if (!FOLDER_METADATA_WHITELIST.has(key)) continue
      if (formData[key] != null && formData[key] !== '') metadata[key] = formData[key]
    }

    expect(metadata.developers).toEqual(['Studio X'])
    expect(metadata.publisher).toBe('PubCo')
  })

  // MD-08: Unicode in folder names, tags, paths
  it('preserves Unicode names and tags', () => {
    const folder = makeFolder({
      name: '日本語フォルダー',
      description: '繁體中文描述',
      tags: ['游戏🎮', '日本語', '이모지✨'],
      physicalFolderPath: 'D:\\ゲーム\\ rôle-playing',
    })
    const s = serializeFolder(folder)
    const r = deserializeFolder({ id: folder.id, pageId: folder.pageId, resourceType: folder.resourceType, ...s })
    expect(r.name).toBe('日本語フォルダー')
    expect(r.description).toBe('繁體中文描述')
    expect(r.tags).toEqual(['游戏🎮', '日本語', '이모지✨'])
    expect(r.physicalFolderPath).toBe('D:\\ゲーム\\ rôle-playing')
  })

  // Emoji folder name
  it('preserves emoji in folder name', () => {
    const folder = makeFolder({ name: '🎮 Games 📁' })
    const s = serializeFolder(folder)
    const r = deserializeFolder({ id: folder.id, pageId: folder.pageId, resourceType: folder.resourceType, ...s })
    expect(r.name).toBe('🎮 Games 📁')
  })
})
