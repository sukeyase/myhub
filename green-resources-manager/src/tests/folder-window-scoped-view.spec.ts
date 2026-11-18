/**
 * Phase 11: Real scopedResourceSaver integration tests.
 * Tests the production helper with A→B serialization, failure isolation,
 * and stable payload capture.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createScopedResourceSaver } from '../utils/scopedResourceSaver'

function makeItem(id: string, name: string, resourceType = 'game') {
  const obj: any = {
    id: { value: id },
    name: { value: name },
    resourceType: { value: resourceType },
    tags: { value: ['t1', 't2'] },
    getSaveData() {
      return {
        id, name: this.name.value, resourceType: this.resourceType.value,
        parentFolderId: 'folder-1', tags: [...this.tags.value],
      }
    },
  }
  return obj
}

describe('scopedResourceSaver', () => {
  let saveFn: any
  let saver: ReturnType<typeof createScopedResourceSaver>

  beforeEach(() => {
    saveFn = vi.fn().mockResolvedValue({ ok: true })
    saver = createScopedResourceSaver({
      getSaveData: (item: any) => item.getSaveData(),
      saveResource: saveFn,
      extractId: (item: any) => item.id?.value ?? null,
      extractResourceType: (item: any) => item.resourceType?.value ?? 'game',
    })
  })

  it('initSnapshots does not call saveResource', () => {
    saver.initSnapshots([makeItem('r1', 'A')])
    expect(saveFn).not.toHaveBeenCalled()
  })

  it('unchanged → 0 saves', async () => {
    const items = [makeItem('r1', 'Same')]
    saver.initSnapshots(items)
    await saver.saveDirtyResources(items)
    expect(saveFn).not.toHaveBeenCalled()
  })

  it('one changed → 1 save with correct data', async () => {
    const items = [makeItem('r1', 'Old')]
    saver.initSnapshots(items)
    items[0].name.value = 'New'
    await saver.saveDirtyResources(items)
    expect(saveFn).toHaveBeenCalledTimes(1)
    const call = saveFn.mock.calls[0]
    expect(call[1].name).toBe('New')
    expect(call[1].parentFolderId).toBe('folder-1')
  })

  it('save failure → snapshot not updated', async () => {
    saveFn.mockResolvedValue({ ok: false, message: 'DB error' })
    const items = [makeItem('r1', 'Old')]
    saver.initSnapshots(items)
    items[0].name.value = 'New'
    await expect(saver.saveDirtyResources(items)).rejects.toThrow()
    expect(saver.getSnapshot('r1')).toBe(JSON.stringify(makeItem('r1', 'Old').getSaveData()))
  })

  // ── A→B with A failing ──
  it('A fails → B still runs, B succeeds → snapshot is B', async () => {
    let resolveA: any, resolveB: any
    const calls: any[] = []
    let aFailed = false

    saveFn.mockImplementation(async (_rt: string, data: any) => {
      calls.push(data.name)
      if (data.name === 'A' && !aFailed) {
        aFailed = true
        return new Promise<{ ok: boolean }>(resolve => { resolveA = resolve })
      }
      if (data.name === 'B') {
        return new Promise<{ ok: boolean }>(resolve => { resolveB = resolve })
      }
      return { ok: true }
    })

    const items = [makeItem('r1', 'Initial')]
    saver.initSnapshots(items)

    // Change to A, start saveA
    items[0].name.value = 'A'
    const saveA = saver.saveDirtyResources(items)

    // Change to B before A completes, start saveB
    items[0].name.value = 'B'
    const saveB = saver.saveDirtyResources(items)

    // Let A fail
    resolveA!({ ok: false, message: 'A failed' })

    // saveA must reject
    await expect(saveA).rejects.toThrow('A failed')

    // B was queued behind A; after A fails, B proceeds.
    // Let B succeed.
    resolveB!({ ok: true })

    await saveB  // must not throw

    // Final call order: A, B
    expect(calls).toEqual(['A', 'B'])
    // Snapshot must be B
    expect(saver.getSnapshot('r1')).toBe(
      JSON.stringify({ id: 'r1', name: 'B', resourceType: 'game', parentFolderId: 'folder-1', tags: ['t1', 't2'] })
    )
  })

  // ── B succeeds, A succeeds → snapshot is B ──
  it('A→B serialized: B finishes last, DB order A→B, snapshot is B', async () => {
    let resolveA: any, resolveB: any
    const calls: string[] = []

    saveFn.mockImplementation(async (_rt: string, data: any) => {
      calls.push(data.name)
      if (data.name === 'A') await new Promise<void>(r => { resolveA = r })
      else await new Promise<void>(r => { resolveB = r })
      return { ok: true }
    })

    const items = [makeItem('r1', 'Initial')]
    saver.initSnapshots(items)

    items[0].name.value = 'A'
    const saveA = saver.saveDirtyResources(items)

    items[0].name.value = 'B'
    const saveB = saver.saveDirtyResources(items)

    // B is queued behind A
    resolveA!(); await saveA
    resolveB!(); await saveB

    expect(calls).toEqual(['A', 'B'])
    expect(saver.getSnapshot('r1')).toBe(
      JSON.stringify({ id: 'r1', name: 'B', resourceType: 'game', parentFolderId: 'folder-1', tags: ['t1', 't2'] })
    )
  })

  // ── Stable payload: mutation after enqueue does not affect saved data ──
  it('payload captured at enqueue time, immune to later mutation', async () => {
    let resolveA: any, resolveB: any
    let savedPayloadB: any = null

    saveFn.mockImplementation(async (_rt: string, data: any) => {
      if (data.name === 'A') await new Promise<void>(r => { resolveA = r })
      else {
        savedPayloadB = data
        await new Promise<void>(r => { resolveB = r })
      }
      return { ok: true }
    })

    const items = [makeItem('r1', 'Initial')]
    saver.initSnapshots(items)

    // Change to A, start saveA
    items[0].name.value = 'A'
    const saveA = saver.saveDirtyResources(items)

    // Change to B, start saveB (queued behind A)
    items[0].name.value = 'B'
    items[0].tags.value = ['stable1', 'stable2']
    const saveB = saver.saveDirtyResources(items)

    // Mutate B's data in-place while B is still queued
    items[0].name.value = 'MUTATED_AFTER_ENQUEUE'
    items[0].tags.value.push('MUTATED_TAG')

    // Let A finish
    resolveA!(); await saveA
    // Let B finish
    resolveB!(); await saveB

    // B's sent payload must be the value captured at enqueue time, not the mutation
    expect(savedPayloadB.name).toBe('B')
    expect(savedPayloadB.tags).toEqual(['stable1', 'stable2'])
    // Snapshot must match the sent payload
    expect(saver.getSnapshot('r1')).toBe(JSON.stringify(savedPayloadB))
  })

  // ── Different resources remain concurrent ──
  it('different resources save concurrently', async () => {
    let resolveR1: any, resolveR2: any
    const order: string[] = []
    saveFn.mockImplementation(async (_rt: string, data: any) => {
      order.push(data.id)
      if (data.id === 'r1') await new Promise<void>(r => { resolveR1 = r })
      else await new Promise<void>(r => { resolveR2 = r })
      return { ok: true }
    })

    const items = [makeItem('r1', 'Old1'), makeItem('r2', 'Old2')]
    saver.initSnapshots(items)
    items[0].name.value = 'New1'; items[1].name.value = 'New2'

    const p = saver.saveDirtyResources(items)
    resolveR2!(); resolveR1!()
    await p

    expect(saveFn).toHaveBeenCalledTimes(2)
  })
})
