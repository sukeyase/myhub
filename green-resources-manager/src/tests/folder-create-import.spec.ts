/**
 * Phase 9: Folder create + import flow tests.
 *
 * Tests the real production helper: assignImportedResourcesToFolder
 * from src/services/folderCreateImportFlow.ts.
 */
import { describe, it, expect } from 'vitest'
import { extractSuccessResourceIds, assignImportedResourcesToFolder } from '../services/folderCreateImportFlow'
import type { BatchImportSummary, BatchImportItemResult } from '../types/batch-import'

function makeItem(overrides: Partial<BatchImportItemResult> = {}): BatchImportItemResult {
  return {
    absolutePath: 'C:\\test\\item.exe',
    status: 'success',
    resourceId: 'res-1',
    ...overrides,
  }
}

function makeSummary(items: BatchImportItemResult[]): BatchImportSummary {
  return {
    total: items.length,
    succeeded: items.filter(i => i.status === 'success').length,
    duplicate: items.filter(i => i.status === 'duplicate').length,
    skipped: items.filter(i => i.status === 'skipped').length,
    failed: items.filter(i => i.status === 'failed').length,
    items,
  }
}

// ============================================================================
// extractSuccessResourceIds — real production function
// ============================================================================

describe('extractSuccessResourceIds', () => {
  it('returns only resourceIds from status=success items', () => {
    const summary = makeSummary([
      makeItem({ status: 'success', resourceId: 'r1' }),
      makeItem({ status: 'success', resourceId: 'r2' }),
      makeItem({ status: 'duplicate' }),
      makeItem({ status: 'failed' }),
      makeItem({ status: 'success', resourceId: undefined }), // no resourceId → skipped
      makeItem({ status: 'skipped' }),
    ])
    const ids = extractSuccessResourceIds(summary)
    expect(ids).toEqual(['r1', 'r2'])
  })

  it('returns empty array when no success items have resourceId', () => {
    const summary = makeSummary([
      makeItem({ status: 'duplicate' }),
      makeItem({ status: 'failed' }),
    ])
    expect(extractSuccessResourceIds(summary)).toEqual([])
  })

  it('returns empty array for empty items', () => {
    expect(extractSuccessResourceIds(makeSummary([]))).toEqual([])
  })

  it('returns empty array for null summary', () => {
    expect(extractSuccessResourceIds(null as any)).toEqual([])
  })
})

// ============================================================================
// assignImportedResourcesToFolder — real production function
// ============================================================================

describe('assignImportedResourcesToFolder', () => {
  it('calls assignMany exactly once with correct success IDs', async () => {
    let callCount = 0
    let capturedIds: string[] = []
    let capturedFolder: string = ''

    const summary = makeSummary([
      makeItem({ status: 'success', resourceId: 'r1' }),
      makeItem({ status: 'success', resourceId: 'r2' }),
      makeItem({ status: 'failed', resourceId: 'r3' }),
    ])

    const result = await assignImportedResourcesToFolder(
      summary,
      'f1',
      'op-test-1',
      async (resourceIds, folderId, _opId) => {
        callCount++
        capturedIds = resourceIds
        capturedFolder = folderId
        return { ok: true, assignedCount: resourceIds.length }
      },
    )

    expect(callCount).toBe(1)
    expect(capturedIds).toEqual(['r1', 'r2'])
    expect(capturedFolder).toBe('f1')
    expect(result.assigned).toBe(true)
    expect(result.assignedCount).toBe(2)
  })

  it('does not call assignMany when no success IDs', async () => {
    let callCount = 0
    const summary = makeSummary([
      makeItem({ status: 'failed' }),
      makeItem({ status: 'duplicate' }),
    ])

    const result = await assignImportedResourcesToFolder(
      summary,
      'f1',
      'op-ignored',
      async (_ids: any, _fid: any, _opId: any) => { callCount++; return { ok: true, assignedCount: 0 } },
    )

    expect(callCount).toBe(0)
    expect(result.assigned).toBe(false)
    expect(result.warning).toBeNull()
  })

  it('returns warning when assignMany returns ok:false', async () => {
    const summary = makeSummary([makeItem({ status: 'success', resourceId: 'r1' })])

    const result = await assignImportedResourcesToFolder(
      summary,
      'f1',
      'op-warn', async (_ids: any, _fid: any, _opId: any) => ({ ok: false, code: 'ERR', message: '归属失败' }),
    )

    expect(result.assigned).toBe(true)
    expect(result.assignedCount).toBe(0)
    expect(result.warning).toBeTruthy()
  })

  it('returns warning when assignMany throws', async () => {
    const summary = makeSummary([makeItem({ status: 'success', resourceId: 'r1' })])

    const result = await assignImportedResourcesToFolder(
      summary,
      'f1',
      'op-ignored',
      async (_ids: any, _fid: any, _opId: any) => { throw new Error('BOOM') },
    )

    expect(result.assigned).toBe(true)
    expect(result.assignedCount).toBe(0)
    expect(result.warning).toBeTruthy()
  })

  it('import summary items remain unchanged after assignMany failure', async () => {
    const summary = makeSummary([makeItem({ status: 'success', resourceId: 'r1' })])

    await assignImportedResourcesToFolder(
      summary, 'f1', 'fix-id',
      async (_ids: any, _fid: any, _opId: any) => ({ ok: false, code: 'ERR', message: 'fail' }),
    )

    // Summary items unchanged
    expect(summary.items[0].status).toBe('success')
    expect(summary.items[0].resourceId).toBe('r1')
    expect(summary.succeeded).toBe(1)
  })

  it('handles null summary gracefully', async () => {
    let callCount = 0
    const result = await assignImportedResourcesToFolder(
      null as any, 'f1',
      'op-ignored',
      async (_ids: any, _fid: any, _opId: any) => { callCount++; return { ok: true, assignedCount: 0 } },
    )
    expect(callCount).toBe(0)
    expect(result.assigned).toBe(false)
  })
})
