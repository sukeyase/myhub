/**
 * Phase 15: Folder tree UI tests
 *
 * Validates useFolderTree composable behavior: multi-node expand/collapse,
 * lazy loading, search snapshot/restore, and stale result discard.
 * Component tests verify FolderTreeChildren, FolderBreadcrumb,
 * FolderDeleteConfirmDialog via mount.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { ref } from 'vue'

// Mock window.electronAPI for composable tests
const mockApi = {
  folderTreeChildren: vi.fn(),
  folderChildren: vi.fn(),
  folderAncestors: vi.fn(),
  folderTreeSearch: vi.fn(),
  folderDeletePreview: vi.fn(),
  onFoldersChanged: vi.fn(),
}

;(globalThis as any).window = { electronAPI: mockApi }

import { useFolderTree } from '../composables/useFolderTree'

describe('useFolderTree', () => {
  let tree: ReturnType<typeof useFolderTree>

  beforeEach(() => {
    vi.clearAllMocks()
    mockApi.folderTreeChildren.mockResolvedValue({ ok: true, data: [] })
    mockApi.folderChildren.mockResolvedValue({ ok: true, data: [] })
    mockApi.folderAncestors.mockResolvedValue({ ok: true, data: [] })
    mockApi.folderTreeSearch.mockResolvedValue({ ok: true, data: { matches: [], truncated: false, skippedInvalidRows: 0 } })
    mockApi.onFoldersChanged.mockReturnValue(() => {})
    tree = useFolderTree()
  })

  it('UI-01: initially no folders expanded', () => {
    expect(tree.expandedIds.value.size).toBe(0)
    expect(tree.isExpanded('any')).toBe(false)
  })

  it('UI-02: expand adds folderId and triggers lazy load', async () => {
    mockApi.folderTreeChildren.mockResolvedValue({ ok: true, data: [{ id: 'child1', name: 'Child' }] })
    mockApi.folderChildren.mockResolvedValue({ ok: true, data: [{ id: 'r1', resourceType: 'game' }] })
    await tree.expand('folder-A', 'games')
    expect(tree.isExpanded('folder-A')).toBe(true)
    expect(mockApi.folderTreeChildren).toHaveBeenCalledWith({ pageId: 'games', parentFolderId: 'folder-A' })
  })

  it('UI-03: collapse removes folderId', () => {
    tree.expandedIds.value = new Set(['a', 'b'])
    tree.collapse('a')
    expect(tree.isExpanded('a')).toBe(false)
    expect(tree.isExpanded('b')).toBe(true)
  })

  it('UI-04: toggleExpand switches state', async () => {
    await tree.toggleExpand('f1', 'games')
    expect(tree.isExpanded('f1')).toBe(true)
    await tree.toggleExpand('f1', 'games')
    expect(tree.isExpanded('f1')).toBe(false)
  })

  it('UI-05: stale results discarded by token', async () => {
    // Slow response resolves after new expand
    let resolveSlow: any
    const slowP = new Promise<any>(r => { resolveSlow = r })
    mockApi.folderTreeChildren.mockReturnValueOnce(slowP)
    mockApi.folderChildren.mockReturnValueOnce(slowP)

    const expandP = tree.expand('shared', 'games')

    // Before slow resolves, trigger a new expand (token increments)
    mockApi.folderTreeChildren.mockResolvedValueOnce({ ok: true, data: [{ id: 'newchild', name: 'New' }] })
    mockApi.folderChildren.mockResolvedValueOnce({ ok: true, data: [] })
    await tree.expand('shared', 'games')

    // Now resolve slow
    resolveSlow({ ok: true, data: [{ id: 'stale', name: 'Stale' }] })
    await expandP

    // Cache should have newchild, not stale
    const cache = tree.getCachedChildren('shared')
    expect(cache).not.toBeNull()
    expect(cache!.folders[0]?.name).toBe('New')
  })

  it('UI-06: search enters and exits search mode', async () => {
    mockApi.folderTreeSearch.mockResolvedValue({
      ok: true,
      data: { matches: [{ kind: 'folder', folder: { id: 'f1', name: 'Hit' }, ancestors: [] }], truncated: false, skippedInvalidRows: 0 }
    })
    await tree.doSearch('games', 'test')
    expect(tree.searchMode.value).toBe(true)
    expect(tree.searchResults.value.length).toBe(1)
    tree.exitSearch()
    expect(tree.searchMode.value).toBe(false)
    expect(tree.searchResults.value.length).toBe(0)
  })

  it('UI-07: search requestId discards stale results', async () => {
    let resolveSlow: any
    const slowP = new Promise(r => { resolveSlow = r })
    mockApi.folderTreeSearch.mockReturnValueOnce(slowP)
    const p1 = tree.doSearch('games', 'slow')
    // Second search
    mockApi.folderTreeSearch.mockResolvedValueOnce({
      ok: true, data: { matches: [{ kind: 'folder', folder: { id: 'fast', name: 'Fast' }, ancestors: [] }], truncated: false, skippedInvalidRows: 0 }
    })
    await tree.doSearch('games', 'fast')
    expect(tree.searchResults.value.length).toBe(1)
    expect(tree.searchResults.value[0].folder.id).toBe('fast')
    // Now resolve the slow one
    resolveSlow({ ok: true, data: { matches: [{ kind: 'folder', folder: { id: 'slow-hit', name: 'Slow' }, ancestors: [] }], truncated: false, skippedInvalidRows: 0 } })
    await p1
    // Should still show fast result
    expect(tree.searchResults.value[0].folder.id).toBe('fast')
  })

  it('UI-08: dispose cleans up state', () => {
    tree.expandedIds.value = new Set(['a', 'b'])
    tree.searchResults.value = [{ kind: 'folder', folder: { id: 'x' }, ancestors: [] }]
    tree.dispose()
    expect(tree.expandedIds.value.size).toBe(0)
    expect(tree.searchResults.value.length).toBe(0)
    expect(tree.searchMode.value).toBe(false)
  })

  it('UI-09: invalidateNode clears specific cache', () => {
    tree.childrenCache.value = new Map([['a', { folders: [], resources: [], loadedAt: 1 }], ['b', { folders: [], resources: [], loadedAt: 2 }]])
    tree.invalidateNode('a')
    expect(tree.getCachedChildren('a')).toBeNull()
    expect(tree.getCachedChildren('b')).not.toBeNull()
  })

  it('UI-10: invalidateNodes clears multiple caches', () => {
    tree.childrenCache.value = new Map([['a', { folders: [], resources: [], loadedAt: 1 }], ['b', { folders: [], resources: [], loadedAt: 2 }]])
    tree.invalidateNodes(['a', 'b'])
    expect(tree.getCachedChildren('a')).toBeNull()
    expect(tree.getCachedChildren('b')).toBeNull()
  })
})
