import { afterEach, describe, expect, it, vi } from 'vitest'
import { createScopedResourceSaver } from '../utils/scopedResourceSaver'

interface CandidatePayload {
  id: string
  resourceType: string
  name?: string
  extra?: string
}

interface CandidateItem {
  id: string
  resourceType: string
  name: string
  extra: string
  getSaveData(): CandidatePayload
}

function makeItem(id = 'r1', resourceType = 'game', name = 'before', extra = 'base'): CandidateItem {
  return {
    id,
    resourceType,
    name,
    extra,
    getSaveData() {
      return { id: this.id, resourceType: this.resourceType, name: this.name, extra: this.extra }
    },
  }
}

function makeHarness(items: CandidateItem[] = [makeItem()]) {
  const getSaveData = vi.fn((item: CandidateItem) => item.getSaveData())
  const saveResource = vi.fn(async (_resourceType: string, _data: unknown): Promise<{ ok: boolean; message?: string }> => ({ ok: true }))
  const deleteResource = vi.fn(async (_resourceType: string, _resourceId: string): Promise<{ ok: boolean; message?: string }> => ({ ok: true }))
  const saver = createScopedResourceSaver({
    getSaveData,
    saveResource,
    deleteResource,
    extractId: (item: CandidateItem) => item.id || null,
    extractResourceType: (item: CandidateItem) => item.resourceType,
  })
  saver.initSnapshots(items)
  getSaveData.mockClear()
  return { items, getSaveData, saveResource, deleteResource, saver }
}

const fallbackReleases: Array<() => void> = []
const settledTasks: Promise<void>[] = []

function deferred() {
  let resolve!: () => void
  let released = false
  const promise = new Promise<void>(done => { resolve = done })
  const release = () => {
    if (released) return
    released = true
    resolve()
  }
  fallbackReleases.push(release)
  return { promise, release }
}

function observe<T>(promise: Promise<T>): Promise<T> {
  settledTasks.push(promise.then(() => undefined, () => undefined))
  return promise
}

afterEach(async () => {
  for (const release of fallbackReleases) release()
  await Promise.all(settledTasks)
  fallbackReleases.length = 0
  settledTasks.length = 0
  vi.restoreAllMocks()
})

describe('scopedResourceSaver.saveResourceCandidate', () => {
  it('saves the stable candidate snapshot without reading or mutating the item', async () => {
    const item = makeItem()
    const { saver, getSaveData, saveResource } = makeHarness([item])
    const payload: CandidatePayload = { id: 'r1', resourceType: 'game', name: 'candidate', extra: 'base' }

    await observe(saver.saveResourceCandidate(item, payload))

    expect(saveResource).toHaveBeenCalledExactlyOnceWith('game', payload)
    expect(saver.getSnapshot('r1')).toBe('{"id":"r1","resourceType":"game","name":"candidate","extra":"base"}')
    expect(getSaveData).not.toHaveBeenCalled()
    expect({ id: item.id, resourceType: item.resourceType, name: item.name, extra: item.extra }).toEqual({
      id: 'r1', resourceType: 'game', name: 'before', extra: 'base',
    })
  })

  it('rejects a candidate when the item has no initialized snapshot', async () => {
    const item = makeItem('unknown')
    const { saver, saveResource } = makeHarness([])

    await expect(observe(saver.saveResourceCandidate(item, { id: 'unknown', resourceType: 'game' }))).rejects.toThrow()

    expect(saveResource).not.toHaveBeenCalled()
    expect(saver.getSnapshot('unknown')).toBeUndefined()
    expect(saver.queues.size).toBe(0)
  })

  it('rejects a serialized id that does not match the item', async () => {
    const item = makeItem()
    const { saver, saveResource } = makeHarness([item])
    const originalSnapshot = saver.getSnapshot('r1')

    await expect(observe(saver.saveResourceCandidate(item, { id: 'other', resourceType: 'game' }))).rejects.toThrow()

    expect(saveResource).not.toHaveBeenCalled()
    expect(saver.getSnapshot('r1')).toBe(originalSnapshot)
    expect(saver.queues.size).toBe(0)
  })

  it('rejects a serialized resourceType that does not match the item', async () => {
    const item = makeItem()
    const { saver, saveResource } = makeHarness([item])
    const originalSnapshot = saver.getSnapshot('r1')

    await expect(observe(saver.saveResourceCandidate(item, { id: 'r1', resourceType: 'website' }))).rejects.toThrow()

    expect(saveResource).not.toHaveBeenCalled()
    expect(saver.getSnapshot('r1')).toBe(originalSnapshot)
    expect(saver.queues.size).toBe(0)
  })

  it('rejects non-record payloads without saving', async () => {
    const item = makeItem()
    const { saver, saveResource } = makeHarness([item])
    const originalSnapshot = saver.getSnapshot('r1')

    await expect(observe(saver.saveResourceCandidate(item, null))).rejects.toThrow()
    await expect(observe(saver.saveResourceCandidate(item, undefined))).rejects.toThrow()
    await expect(observe(saver.saveResourceCandidate(item, 'not a record'))).rejects.toThrow()
    await expect(observe(saver.saveResourceCandidate(item, [{ id: 'r1', resourceType: 'game' }]))).rejects.toThrow()

    expect(saveResource).not.toHaveBeenCalled()
    expect(saver.getSnapshot('r1')).toBe(originalSnapshot)
    expect(saver.queues.size).toBe(0)
  })

  it('rejects a non-serializable payload without saving', async () => {
    const item = makeItem()
    const { saver, saveResource } = makeHarness([item])
    const originalSnapshot = saver.getSnapshot('r1')
    const cyclic: Record<string, unknown> = { id: 'r1', resourceType: 'game' }
    cyclic.self = cyclic

    await expect(observe(saver.saveResourceCandidate(item, cyclic))).rejects.toThrow()

    expect(saveResource).not.toHaveBeenCalled()
    expect(saver.getSnapshot('r1')).toBe(originalSnapshot)
    expect(saver.queues.size).toBe(0)
  })

  it('rejects empty item identity fields without saving', async () => {
    const emptyId = makeItem('', 'game')
    const first = makeHarness([emptyId])
    await expect(observe(first.saver.saveResourceCandidate(emptyId, { id: '', resourceType: 'game' }))).rejects.toThrow()
    expect(first.saveResource).not.toHaveBeenCalled()

    const emptyType = makeItem('r1', '')
    const second = makeHarness([emptyType])
    await expect(observe(second.saver.saveResourceCandidate(emptyType, { id: 'r1', resourceType: '' }))).rejects.toThrow()
    expect(second.saveResource).not.toHaveBeenCalled()
    expect(second.saver.queues.size).toBe(0)
  })

  it.each(['false', 'reject'] as const)('keeps same-resource order and enqueue-time candidate capture after an ordinary save %s', async failure => {
    const item = makeItem()
    const { saver, saveResource } = makeHarness([item])
    const releaseFirst = deferred()
    const sentNames: string[] = []

    saveResource.mockImplementation(async (_resourceType, data) => {
      const record = data as CandidatePayload
      sentNames.push(record.name ?? '')
      if (record.name === 'A') {
        await releaseFirst.promise
        if (failure === 'reject') throw new Error('ordinary save rejected')
        return { ok: false, message: 'ordinary save failed' }
      }
      return { ok: true }
    })

    item.name = 'A'
    const ordinarySave = observe(saver.saveDirtyResources([item]))
    expect(sentNames).toEqual(['A'])
    const payload: CandidatePayload = { id: 'r1', resourceType: 'game', name: 'B', extra: 'queued' }
    const candidateSave = observe(saver.saveResourceCandidate(item, payload))

    expect(sentNames).toEqual(['A'])
    payload.name = 'mutated payload'
    item.id = 'changed-id'
    item.resourceType = 'website'
    item.name = 'mutated item'
    item.extra = 'mutated extra'
    releaseFirst.release()

    await expect(ordinarySave).rejects.toThrow()
    await candidateSave

    expect(sentNames).toEqual(['A', 'B'])
    expect(saveResource.mock.calls[1]?.[0]).toBe('game')
    expect(saveResource.mock.calls[1]?.[1]).toEqual({ id: 'r1', resourceType: 'game', name: 'B', extra: 'queued' })
    expect(saver.getSnapshot('r1')).toBe('{"id":"r1","resourceType":"game","name":"B","extra":"queued"}')
    expect(saver.queues.size).toBe(0)
  })

  it.each(['false', 'reject'] as const)('preserves the previous snapshot and permits retry after candidate %s failure', async failure => {
    const item = makeItem()
    const { saver, saveResource } = makeHarness([item])
    const originalSnapshot = saver.getSnapshot('r1')
    const payload: CandidatePayload = { id: 'r1', resourceType: 'game', name: 'candidate' }
    if (failure === 'false') saveResource.mockResolvedValueOnce({ ok: false, message: 'candidate save failed' })
    else saveResource.mockRejectedValueOnce(new Error('candidate save rejected'))

    await expect(observe(saver.saveResourceCandidate(item, payload))).rejects.toThrow()

    expect(saver.getSnapshot('r1')).toBe(originalSnapshot)
    expect(saver.queues.size).toBe(0)
    await observe(saver.saveResourceCandidate(item, payload))
    expect(saveResource).toHaveBeenCalledTimes(2)
    expect(saver.getSnapshot('r1')).toBe('{"id":"r1","resourceType":"game","name":"candidate"}')
    expect(saver.queues.size).toBe(0)
  })

  it('allows candidates for different resources to save concurrently', async () => {
    const items = [makeItem('r1'), makeItem('r2')]
    const { saver, saveResource } = makeHarness(items)
    const firstGate = deferred()
    const secondGate = deferred()
    saveResource.mockImplementation(async (_resourceType, data) => {
      const record = data as CandidatePayload
      await (record.id === 'r1' ? firstGate.promise : secondGate.promise)
      return { ok: true }
    })

    const first = observe(saver.saveResourceCandidate(items[0], { id: 'r1', resourceType: 'game', name: 'one' }))
    const second = observe(saver.saveResourceCandidate(items[1], { id: 'r2', resourceType: 'game', name: 'two' }))

    expect(saveResource).toHaveBeenCalledTimes(2)
    secondGate.release()
    firstGate.release()
    await Promise.all([first, second])
    expect(saver.queues.size).toBe(0)
  })

  it('finishes an enqueued candidate before delete and does not resurrect its snapshot', async () => {
    const item = makeItem()
    const { saver, saveResource, deleteResource } = makeHarness([item])
    const saveGate = deferred()
    const events: string[] = []
    saveResource.mockImplementation(async () => {
      events.push('save-start')
      await saveGate.promise
      events.push('save-finish')
      return { ok: true }
    })
    deleteResource.mockImplementation(async () => {
      events.push('delete')
      return { ok: true }
    })

    const candidate = observe(saver.saveResourceCandidate(item, { id: 'r1', resourceType: 'game', name: 'queued' }))
    const deletion = observe(saver.deleteSavedResource('r1', 'game'))

    expect(events).toEqual(['save-start'])
    expect(deleteResource).not.toHaveBeenCalled()
    saveGate.release()
    await Promise.all([candidate, deletion])

    expect(events).toEqual(['save-start', 'save-finish', 'delete'])
    expect(saveResource).toHaveBeenCalledTimes(1)
    expect(saver.getSnapshot('r1')).toBeUndefined()
    expect(saver.queues.size).toBe(0)
  })

  it('rejects candidates while deletion is pending and after the record is deleted', async () => {
    const item = makeItem()
    const { saver, saveResource, deleteResource } = makeHarness([item])
    const deleteGate = deferred()
    deleteResource.mockImplementation(async () => {
      await deleteGate.promise
      return { ok: true }
    })

    const deletion = observe(saver.deleteSavedResource('r1', 'game'))
    const duringDelete = observe(saver.saveResourceCandidate(item, { id: 'r1', resourceType: 'game' }))
    expect(saver.getSnapshot('r1')).toBeDefined()
    deleteGate.release()
    await deletion
    await expect(duringDelete).rejects.toThrow()
    await expect(observe(saver.saveResourceCandidate(item, { id: 'r1', resourceType: 'game' }))).rejects.toThrow()

    expect(saveResource).not.toHaveBeenCalled()
    expect(saver.getSnapshot('r1')).toBeUndefined()
    expect(saver.queues.size).toBe(0)
  })

  it('allows a candidate retry after a failed delete releases the tombstone', async () => {
    const item = makeItem()
    const { saver, saveResource, deleteResource } = makeHarness([item])
    deleteResource
      .mockResolvedValueOnce({ ok: false, message: 'delete failed' })
      .mockResolvedValueOnce({ ok: true })

    await expect(observe(saver.deleteSavedResource('r1', 'game'))).rejects.toThrow()
    expect(saver.getSnapshot('r1')).toBeDefined()
    expect(saver.queues.size).toBe(0)
    await observe(saver.saveResourceCandidate(item, { id: 'r1', resourceType: 'game', name: 'retry' }))
    expect(saveResource).toHaveBeenCalledExactlyOnceWith('game', { id: 'r1', resourceType: 'game', name: 'retry' })

    await observe(saver.deleteSavedResource('r1', 'game'))
    expect(deleteResource).toHaveBeenCalledTimes(2)
    expect(saver.getSnapshot('r1')).toBeUndefined()
    expect(saver.queues.size).toBe(0)
  })

  it('lets saveDirtyResources detect fields changed after a candidate was saved', async () => {
    const item = makeItem()
    const { saver, saveResource } = makeHarness([item])

    await observe(saver.saveResourceCandidate(item, { id: 'r1', resourceType: 'game', name: 'candidate', extra: 'base' }))
    item.extra = 'later unsaved value'
    await observe(saver.saveDirtyResources([item]))

    expect(saveResource).toHaveBeenCalledTimes(2)
    expect(saveResource.mock.calls[1]?.[1]).toEqual({
      id: 'r1', resourceType: 'game', name: 'before', extra: 'later unsaved value',
    })
    expect(saver.getSnapshot('r1')).toBe('{"id":"r1","resourceType":"game","name":"before","extra":"later unsaved value"}')
  })
})


type TerminalObservation<T> =
  | { state: 'fulfilled'; value: T }
  | { state: 'rejected'; reason: unknown }
  | { state: 'timeout' }

function observeTerminal<T>(promise: Promise<T>): Promise<TerminalObservation<T>> {
  return new Promise(resolve => {
    let terminal = false
    const timeout = setTimeout(() => {
      terminal = true
      resolve({ state: 'timeout' })
    }, 1000)

    promise.then(
      value => {
        if (terminal) return
        terminal = true
        clearTimeout(timeout)
        resolve({ state: 'fulfilled', value })
      },
      reason => {
        if (terminal) return
        terminal = true
        clearTimeout(timeout)
        resolve({ state: 'rejected', reason })
      },
    )
  })
}

describe('scopedResourceSaver.saveDirtyResources aggregate characterization', () => {
  it('keeps another resource write pending after r1 returns false', async () => {
    const r1 = makeItem('r1', 'game', 'r1-before', 'r1-base')
    const r2 = makeItem('r2', 'game', 'r2-before', 'r2-base')
    const { saver, saveResource } = makeHarness([r1, r2])
    const r1Snapshot = saver.getSnapshot('r1')
    const r2Snapshot = saver.getSnapshot('r2')
    const releaseR1 = deferred()
    const releaseR2 = deferred()
    const r1Started = deferred()
    const r2Started = deferred()
    const r2Finished = deferred()
    let externalCall = 0

    saveResource.mockImplementation(async (_resourceType, _data) => {
      externalCall += 1
      if (externalCall === 1) {
        r1Started.release()
        await releaseR1.promise
        return { ok: false, message: 'r1 save returned false' }
      }
      if (externalCall === 2) {
        r2Started.release()
        await releaseR2.promise
        r2Finished.release()
        return { ok: true }
      }
      return { ok: true }
    })

    r1.name = 'r1-dirty'
    r2.name = 'r2-enqueued'
    const aggregate = observe(saver.saveDirtyResources([r1, r2]))
    r2.name = 'r2-mutated-after-dirty-enqueue'
    const r2Completion = observe(r2Finished.promise)

    try {
      expect((await observeTerminal(observe(r1Started.promise))).state).toBe('fulfilled')
      expect((await observeTerminal(observe(r2Started.promise))).state).toBe('fulfilled')
      expect(saveResource).toHaveBeenCalledTimes(2)
      expect(saveResource).toHaveBeenNthCalledWith(1, 'game', {
        id: 'r1', resourceType: 'game', name: 'r1-dirty', extra: 'r1-base',
      })
      expect(saveResource).toHaveBeenNthCalledWith(2, 'game', {
        id: 'r2', resourceType: 'game', name: 'r2-enqueued', extra: 'r2-base',
      })

      releaseR1.release()
      const aggregateOutcome = await observeTerminal(aggregate)
      expect(aggregateOutcome.state).toBe('rejected')
      if (aggregateOutcome.state !== 'rejected') throw new Error('Expected the dirty-resource aggregate to reject')
      if (!(aggregateOutcome.reason instanceof Error)) throw new Error('Expected an Error for the false save result')
      expect(aggregateOutcome.reason.message).toBe('r1 save returned false')
      expect(saver.getSnapshot('r1')).toBe(r1Snapshot)
      expect(saver.getSnapshot('r2')).toBe(r2Snapshot)

      const candidatePayload: CandidatePayload = {
        id: 'r2', resourceType: 'game', name: 'r2-candidate', extra: 'r2-queued',
      }
      const candidate = observe(saver.saveResourceCandidate(r2, candidatePayload))
      candidatePayload.name = 'mutated candidate name'
      candidatePayload.extra = 'mutated candidate extra'

      const [nativeWhileHeld, candidateWhileHeld] = await Promise.all([
        observeTerminal(r2Completion),
        observeTerminal(candidate),
      ])
      expect(nativeWhileHeld.state).toBe('timeout')
      expect(candidateWhileHeld.state).toBe('timeout')
      expect(saveResource).toHaveBeenCalledTimes(2)
      expect(saver.getSnapshot('r1')).toBe(r1Snapshot)
      expect(saver.getSnapshot('r2')).toBe(r2Snapshot)

      releaseR2.release()
      const [nativeFinished, candidateFinished] = await Promise.all([
        observeTerminal(r2Completion),
        observeTerminal(candidate),
      ])
      expect(nativeFinished.state).toBe('fulfilled')
      expect(candidateFinished.state).toBe('fulfilled')
      expect(saveResource.mock.calls).toEqual([
        ['game', { id: 'r1', resourceType: 'game', name: 'r1-dirty', extra: 'r1-base' }],
        ['game', { id: 'r2', resourceType: 'game', name: 'r2-enqueued', extra: 'r2-base' }],
        ['game', { id: 'r2', resourceType: 'game', name: 'r2-candidate', extra: 'r2-queued' }],
      ])
      expect(saver.getSnapshot('r1')).toBe(r1Snapshot)
      expect(saver.getSnapshot('r2')).toBe('{"id":"r2","resourceType":"game","name":"r2-candidate","extra":"r2-queued"}')
    } finally {
      releaseR1.release()
      releaseR2.release()
    }
  })

  it('keeps another resource write pending after r1 rejects', async () => {
    const r1 = makeItem('r1', 'game', 'r1-before', 'r1-base')
    const r2 = makeItem('r2', 'game', 'r2-before', 'r2-base')
    const { saver, saveResource } = makeHarness([r1, r2])
    const r1Snapshot = saver.getSnapshot('r1')
    const r2Snapshot = saver.getSnapshot('r2')
    const releaseR1 = deferred()
    const releaseR2 = deferred()
    const r1Started = deferred()
    const r2Started = deferred()
    const r2Finished = deferred()
    const r1Rejection = new Error('r1 external save rejected')
    let externalCall = 0

    saveResource.mockImplementation(async (_resourceType, _data) => {
      externalCall += 1
      if (externalCall === 1) {
        r1Started.release()
        await releaseR1.promise
        throw r1Rejection
      }
      if (externalCall === 2) {
        r2Started.release()
        await releaseR2.promise
        r2Finished.release()
        return { ok: true }
      }
      return { ok: true }
    })

    r1.name = 'r1-dirty'
    r2.name = 'r2-enqueued'
    const aggregate = observe(saver.saveDirtyResources([r1, r2]))
    r2.name = 'r2-mutated-after-dirty-enqueue'
    const r2Completion = observe(r2Finished.promise)

    try {
      expect((await observeTerminal(observe(r1Started.promise))).state).toBe('fulfilled')
      expect((await observeTerminal(observe(r2Started.promise))).state).toBe('fulfilled')
      expect(saveResource).toHaveBeenCalledTimes(2)
      expect(saveResource).toHaveBeenNthCalledWith(1, 'game', {
        id: 'r1', resourceType: 'game', name: 'r1-dirty', extra: 'r1-base',
      })
      expect(saveResource).toHaveBeenNthCalledWith(2, 'game', {
        id: 'r2', resourceType: 'game', name: 'r2-enqueued', extra: 'r2-base',
      })

      releaseR1.release()
      const aggregateOutcome = await observeTerminal(aggregate)
      expect(aggregateOutcome.state).toBe('rejected')
      if (aggregateOutcome.state !== 'rejected') throw new Error('Expected the dirty-resource aggregate to reject')
      expect(aggregateOutcome.reason).toBe(r1Rejection)
      expect(saver.getSnapshot('r1')).toBe(r1Snapshot)
      expect(saver.getSnapshot('r2')).toBe(r2Snapshot)

      const candidatePayload: CandidatePayload = {
        id: 'r2', resourceType: 'game', name: 'r2-candidate', extra: 'r2-queued',
      }
      const candidate = observe(saver.saveResourceCandidate(r2, candidatePayload))
      candidatePayload.name = 'mutated candidate name'
      candidatePayload.extra = 'mutated candidate extra'

      const [nativeWhileHeld, candidateWhileHeld] = await Promise.all([
        observeTerminal(r2Completion),
        observeTerminal(candidate),
      ])
      expect(nativeWhileHeld.state).toBe('timeout')
      expect(candidateWhileHeld.state).toBe('timeout')
      expect(saveResource).toHaveBeenCalledTimes(2)
      expect(saver.getSnapshot('r1')).toBe(r1Snapshot)
      expect(saver.getSnapshot('r2')).toBe(r2Snapshot)

      releaseR2.release()
      const [nativeFinished, candidateFinished] = await Promise.all([
        observeTerminal(r2Completion),
        observeTerminal(candidate),
      ])
      expect(nativeFinished.state).toBe('fulfilled')
      expect(candidateFinished.state).toBe('fulfilled')
      expect(saveResource.mock.calls).toEqual([
        ['game', { id: 'r1', resourceType: 'game', name: 'r1-dirty', extra: 'r1-base' }],
        ['game', { id: 'r2', resourceType: 'game', name: 'r2-enqueued', extra: 'r2-base' }],
        ['game', { id: 'r2', resourceType: 'game', name: 'r2-candidate', extra: 'r2-queued' }],
      ])
      expect(saver.getSnapshot('r1')).toBe(r1Snapshot)
      expect(saver.getSnapshot('r2')).toBe('{"id":"r2","resourceType":"game","name":"r2-candidate","extra":"r2-queued"}')
    } finally {
      releaseR1.release()
      releaseR2.release()
    }
  })
})

