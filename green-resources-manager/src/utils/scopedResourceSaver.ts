/**
 * Phase 11: Scoped resource saver — per-resource serialized save with snapshot diff.
 *
 * Guarantees:
 * - Same resourceId saves are serialized (A→B order preserved).
 * - Different resourceIds can save concurrently.
 * - Only changed resources are saved.
 * - Save failure does not update snapshot.
 * - Snapshot updated only with data actually sent to DB.
 * - Never calls sqliteSavePageResources.
 * - resolvedPath not in saved data (caller's getSaveData() responsibility).
 */

import type { ResourceFieldEditGuard, ResourceSaveGuard, ResourceSaveResult } from '../types/resourceEdit'

export interface ScopedSaverDeps {
  /** Returns serializable save data for the given resource item */
  getSaveData: (item: any) => any
  /** Persists a single resource to DB. Returns {ok} */
  saveResource: (resourceType: string, data: any, guard?: ResourceSaveGuard) => Promise<ResourceSaveResult>
  /** Deletes only the manager record through the existing authorized API. */
  deleteResource?: (resourceType: string, resourceId: string) => Promise<{ ok: boolean; message?: string }>
  /** Extract the resource ID from an item */
  extractId: (item: any) => string | null
  /** Extract resourceType from an item */
  extractResourceType: (item: any) => string
}

interface ResourceSaveQueue {
  /** Chain of pending saves for this resourceId (serialized) */
  chain: Promise<void>
}

export function createScopedResourceSaver(deps: ScopedSaverDeps) {
  const { getSaveData, saveResource, extractId, extractResourceType } = deps
  const snapshots = new Map<string, string>()
  const queues = new Map<string, ResourceSaveQueue>()
  const deletingOrDeleted = new Set<string>()

  function initSnapshots(items: any[]): void {
    snapshots.clear()
    for (const item of items) {
      const id = extractId(item)
      if (id) snapshots.set(id, JSON.stringify(getSaveData(item)))
    }
  }

  /**
   * Save all dirty resources. Same-resource saves are serialized via per-id chain.
   * Different resources save concurrently.
   *
   * Each dirty item's payload is captured as a deep clone at enqueue time,
   * so later in-place mutations to the item cannot affect the queued save.
   */
  async function saveDirtyResources(items: any[], expectedName?: string): Promise<void> {
    const dirty: Array<{ id: string; resourceType: string; payload: any; serialized: string }> = []

    for (const item of items) {
      const id = extractId(item)
      if (!id || deletingOrDeleted.has(id)) continue
      const data = getSaveData(item)
      const serialized = JSON.stringify(data)
      if (expectedName !== undefined || snapshots.get(id) !== serialized) {
        // Deep clone the payload so it is stable regardless of later mutations
        dirty.push({ id, resourceType: extractResourceType(item), payload: data, serialized })
      }
    }

    if (dirty.length === 0) return

    const tasks = dirty.map(d => enqueueSave(d, expectedName))
    await Promise.all(tasks)
  }

  /**
   * Enqueue a save for a single resource.  Waits for any previous save for the
   * same resourceId to settle (success or failure), then executes its own
   * saveResource call.  A predecessor failure does NOT prevent this save from
   * running, but this save's own failure still rejects.
   *
   * The payload is a deep clone of the queued candidate. Guarded writes instead
   * use the acknowledged merge as the source for the next local snapshot.
   */
  async function enqueueSave(d: { id: string; resourceType: string; payload: any; serialized: string }, guard?: ResourceSaveGuard, projectSnapshot?: (persisted: Record<string, unknown>) => unknown): Promise<Record<string, unknown> | undefined> {
    const expected = typeof guard === 'object' ? JSON.parse(JSON.stringify(guard)) : guard
    let persisted: Record<string, unknown> | undefined
    const prev = queues.get(d.id)

    const task = async () => {
      // Wait for predecessor to settle, ignoring its outcome
      if (prev) {
        await prev.chain.catch(() => {})
      }

      // Deep-clone the captured payload so in-place mutations cannot alter it
      const stablePayload = JSON.parse(d.serialized)

      const result = expected === undefined
        ? await saveResource(d.resourceType, stablePayload)
        : await saveResource(d.resourceType, stablePayload, expected)
      if (!result?.ok) {
        throw new Error(result?.message || `保存 ${d.id} 失败`)
      }
      persisted = result.persisted
      if (typeof expected === 'object' && !persisted) throw new Error('资源保存回读缺失')
      snapshots.set(d.id, persisted ? JSON.stringify(projectSnapshot?.(persisted) ?? persisted) : d.serialized)
    }

    const entry: ResourceSaveQueue = { chain: task() }
    queues.set(d.id, entry)
    try {
      await entry.chain
      return persisted
    } finally {
      if (queues.get(d.id) === entry) {
        queues.delete(d.id)
      }
    }
  }

  /**
   * Persist an already-scoped candidate through the existing per-resource queue.
   * The payload is captured as JSON here; this method never reads or mutates item.
   */
  async function saveResourceCandidate(item: any, payload: unknown, expectedName?: string): Promise<void> {
    const id = extractId(item)
    const resourceType = extractResourceType(item)
    if (!id || !resourceType) throw new Error('资源候选身份无效')
    if (deletingOrDeleted.has(id)) throw new Error('资源正在删除或已删除')
    if (!snapshots.has(id)) throw new Error('资源候选未初始化')

    let serialized: string | undefined
    try {
      serialized = JSON.stringify(payload)
    } catch {
      throw new Error('资源候选数据无法序列化')
    }
    if (typeof serialized !== 'string') throw new Error('资源候选数据无法序列化')

    let stablePayload: unknown
    try {
      stablePayload = JSON.parse(serialized)
    } catch {
      throw new Error('资源候选数据无法序列化')
    }
    if (stablePayload === null || typeof stablePayload !== 'object' || Array.isArray(stablePayload)) {
      throw new Error('资源候选数据必须是记录对象')
    }

    const record = stablePayload as Record<string, unknown>
    if (record.id !== id || record.resourceType !== resourceType) {
      throw new Error('资源候选身份与当前资源不匹配')
    }

    await enqueueSave({ id, resourceType, payload: stablePayload, serialized }, expectedName)
  }

  async function saveGuardedEdit(item: any, payload: Record<string, unknown>, guard: ResourceFieldEditGuard,
    projectSnapshot?: (persisted: Record<string, unknown>) => unknown) {
    const id = extractId(item)
    const resourceType = extractResourceType(item)
    if (!id || !resourceType || payload.id !== id || payload.resourceType !== resourceType ||
        deletingOrDeleted.has(id)) throw new Error('资源候选身份与当前资源不匹配')
    const persisted = await enqueueSave({ id, resourceType, payload, serialized: JSON.stringify(payload) }, guard, projectSnapshot)
    if (!persisted) throw new Error('资源保存回读缺失')
    return persisted
  }

  function getSnapshot(id: string): string | undefined {
    return snapshots.get(id)
  }

  async function deleteSavedResource(id: string, resourceType: string): Promise<void> {
    if (!id || !resourceType || !deps.deleteResource) throw new Error('资源记录删除不可用')
    if (deletingOrDeleted.has(id)) {
      await queues.get(id)?.chain
      return
    }
    if (!snapshots.has(id)) throw new Error('资源记录不在当前窗口中')
    const previous = queues.get(id)
    deletingOrDeleted.add(id)
    const entry: ResourceSaveQueue = { chain: (async () => {
      // Finish older writes first; no later stale write may resurrect this row.
      if (previous) await previous.chain.catch(() => {})
      const result = await deps.deleteResource!(resourceType, id)
      if (!result?.ok) throw new Error(result?.message || '删除资源记录失败')
      snapshots.delete(id)
    })() }
    queues.set(id, entry)
    try {
      await entry.chain
    } catch (error) {
      deletingOrDeleted.delete(id)
      throw error
    } finally {
      if (queues.get(id) === entry) queues.delete(id)
    }
  }

  /**
   * Phase 12: 把"已确认持久化"的字段补丁应用到快照（字段级，非整份覆盖）。
   *
   * 收藏、阅读进度及封面更新分别使用有限字段白名单。
   * 快照不存在、JSON 损坏或白名单外键出现时安全失败（不动快照）——
   * 绝不把当前 item 的未保存修改标记为已保存。
   */
  function applyPersistedPatch(
    resourceId: string,
    patch: Record<string, unknown>,
    source: 'favorite' | 'manga-reading' | 'media-cover' | 'resource-name' | 'novel-author' = 'favorite',
  ): void {
    const allowedKeys = {
      favorite: ['isFavorite'],
      'manga-reading': ['currentPage', 'visitedSessions'],
      'media-cover': ['coverPath'],
      'resource-name': ['name'],
      'novel-author': ['author'],
    }[source]
    if (!resourceId || patch === null || typeof patch !== 'object' || Array.isArray(patch)) return
    const keys = Object.keys(patch)
    if (keys.length === 0) return
    for (const k of keys) {
      if (!allowedKeys.includes(k)) return // 白名单外整体拒绝
    }
    const old = snapshots.get(resourceId)
    if (old === undefined) return // 快照不存在：安全失败，不建快照
    let obj: any
    try {
      obj = JSON.parse(old)
    } catch {
      return // 旧快照损坏：安全失败，不吞未保存修改
    }
    for (const key of keys) obj[key] = patch[key]
    // 全程不读当前 item、不调 getSaveData —— 其余快照字段原样保留
    snapshots.set(resourceId, JSON.stringify(obj))
  }

  /**
   * 仅供测试：直接注入快照原始串（构造"快照损坏"等场景）。
   * 生产代码禁止调用 —— 任意字段写入口仍只有 initSnapshots / 成功保存 / applyPersistedPatch 白名单。
   */
  function __setSnapshotForTest(resourceId: string, raw: string): void {
    snapshots.set(resourceId, raw)
  }

  return { initSnapshots, saveDirtyResources, saveResourceCandidate, saveGuardedEdit, deleteSavedResource, getSnapshot, applyPersistedPatch, __setSnapshotForTest, queues }
}
