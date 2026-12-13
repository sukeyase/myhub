/**
 * Phase 15: Folder tree sync tests
 *
 * Calls real useFolderTree with real onFoldersChanged mock callbacks.
 * Validates seq gating, echo suppression, node/page invalidation,
 * disposer cleanup, and stale result isolation.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useFolderTree } from '../composables/useFolderTree'

// Mock electronAPI
const mockApi = {
  folderTreeChildren: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  folderChildren: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  folderAncestors: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  folderTreeSearch: vi.fn().mockResolvedValue({ ok: true, data: { matches: [], truncated: false, skippedInvalidRows: 0 } }),
  folderDeletePreview: vi.fn().mockResolvedValue({ ok: true, data: { folderId: 'x', isLeaf: true, counts: {}, previewToken: 'uuid', generatedAt: '' } }),
  onFoldersChanged: vi.fn(),
}

;(globalThis as any).window = { electronAPI: mockApi }

describe('Folder Tree Sync', () => {
  let tree: ReturnType<typeof useFolderTree>
  let broadcastCallback: ((payload: any) => void) | null = null

  beforeEach(() => {
    vi.clearAllMocks()
    broadcastCallback = null
    mockApi.onFoldersChanged.mockImplementation((cb: any) => {
      broadcastCallback = cb
      return () => { broadcastCallback = null }
    })
    tree = useFolderTree()
  })

  it('SYNC-01: seq gating ignores stale events', () => {
    tree.lastSeq.value = 5
    broadcastCallback?.({ changeType: 'create', pageId: 'games', seq: 3, sourceOpId: 'old' })
    expect(tree.lastSeq.value).toBe(5)
    broadcastCallback?.({ changeType: 'update', pageId: 'games', seq: 6, sourceOpId: 'new' })
    expect(tree.lastSeq.value).toBe(6)
  })

  it('SYNC-02: echo suppression prevents own refresh', () => {
    tree.trackPendingOp('my-op-1')
    // Seed cache
    tree.childrenCache.value = new Map([['a', { folders: [], resources: [], loadedAt: 1 }]])
    // Own broadcast should not invalidate
    broadcastCallback?.({ changeType: 'update', pageId: 'games', affectedFolderIds: ['a'], sourceOpId: 'my-op-1', seq: 1, invalidateScope: 'nodes' })
    // Cache should survive
    expect(tree.getCachedChildren('a')).toBeTruthy()
  })

  it('SYNC-03: other-window broadcast invalidates affected nodes', () => {
    tree.childrenCache.value = new Map([['b', { folders: [], resources: [], loadedAt: 1 }]])
    broadcastCallback?.({ changeType: 'update', pageId: 'games', affectedFolderIds: ['b'], sourceOpId: 'other-op', seq: 2, invalidateScope: 'nodes' })
    expect(tree.getCachedChildren('b')).toBeNull()
  })

  it('keeps a committed membership change from reviving an affected tree cache', async () => {
    let resolveOld: (result: { ok: boolean; data: object[] }) => void = () => {}
    mockApi.folderChildren.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve }))
    const stale = tree.loadChildren('source', 'games')
    expect(tree.nodeStates.source.loading).toBe(true)
    broadcastCallback?.({
      changeType: 'resources-moved', pageId: 'games', affectedFolderIds: ['source'],
      sourceOpId: 'other-op', seq: 2, invalidateScope: 'nodes',
    })
    expect(tree.nodeStates.source.loading).toBe(false)
    await tree.loadChildren('destination', 'games')
    resolveOld({ ok: true, data: [{ id: 'removed' }] })
    await stale
    expect(tree.getCachedChildren('source')).toBeNull()
    expect(tree.getCachedChildren('destination')?.resources).toEqual([])
  })

  it('SYNC-04: invalidateScope page clears all caches', () => {
    tree.childrenCache.value = new Map([['a', { folders: [], resources: [], loadedAt: 1 }], ['b', { folders: [], resources: [], loadedAt: 2 }]])
    tree.expandedIds.value = new Set(['a', 'b'])
    broadcastCallback?.({ changeType: 'delete-purge', pageId: 'games', affectedFolderIds: [], sourceOpId: 'x', seq: 3, invalidateScope: 'page' })
    expect(tree.childrenCache.value.size).toBe(0)
    expect(tree.expandedIds.value.size).toBe(0)
  })

  it('SYNC-05: pendingOp 30s timeout cleanup', async () => {
    vi.useFakeTimers()
    tree.trackPendingOp('timed-op')
    expect(tree.pendingOpIds.value.has('timed-op')).toBe(true)
    vi.advanceTimersByTime(30000)
    expect(tree.pendingOpIds.value.has('timed-op')).toBe(false)
    vi.useRealTimers()
  })

  it('SYNC-06: dispose removes listener and stops state changes', () => {
    tree.childrenCache.value = new Map([['a', { folders: [], resources: [], loadedAt: 1 }]])
    tree.dispose()
    // After dispose, broadcast should be ignored
    broadcastCallback?.({ changeType: 'update', pageId: 'games', affectedFolderIds: ['a'], sourceOpId: 'x', seq: 5, invalidateScope: 'nodes' })
    // Cache should be cleared by dispose, and broadcast should not repopulate
    expect(tree.childrenCache.value.size).toBe(0)
  })
})
