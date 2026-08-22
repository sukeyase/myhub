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

export interface ScopedSaverDeps {
  /** Returns serializable save data for the given resource item */
  getSaveData: (item: any) => any
  /** Persists a single resource to DB. Returns {ok} */
  saveResource: (resourceType: string, data: any) => Promise<{ ok: boolean; message?: string }>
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
  async function saveDirtyResources(items: any[]): Promise<void> {
    const dirty: Array<{ id: string; resourceType: string; payload: any; serialized: string }> = []

    for (const item of items) {
      const id = extractId(item)
      if (!id) continue
      const data = getSaveData(item)
      const serialized = JSON.stringify(data)
      if (snapshots.get(id) !== serialized) {
        // Deep clone the payload so it is stable regardless of later mutations
        dirty.push({ id, resourceType: extractResourceType(item), payload: data, serialized })
      }
    }

    if (dirty.length === 0) return

    const tasks = dirty.map(d => enqueueSave(d))
    await Promise.all(tasks)
  }

  /**
   * Enqueue a save for a single resource.  Waits for any previous save for the
   * same resourceId to settle (success or failure), then executes its own
   * saveResource call.  A predecessor failure does NOT prevent this save from
   * running, but this save's own failure still rejects.
   *
   * The payload sent to saveResource is a deep clone of the data captured at
   * enqueue time, so the DB and snapshot always agree on exactly what was sent.
   */
  async function enqueueSave(d: { id: string; resourceType: string; payload: any; serialized: string }): Promise<void> {
    const prev = queues.get(d.id)

    const task = async () => {
      // Wait for predecessor to settle, ignoring its outcome
      if (prev) {
        await prev.chain.catch(() => {})
      }

      // Deep-clone the captured payload so in-place mutations cannot alter it
      const stablePayload = JSON.parse(d.serialized)

      const result = await saveResource(d.resourceType, stablePayload)
      if (!result?.ok) {
        throw new Error(result?.message || `保存 ${d.id} 失败`)
      }
      // Only update snapshot with the exact data that was sent
      snapshots.set(d.id, d.serialized)
    }

    const entry: ResourceSaveQueue = { chain: task() }
    queues.set(d.id, entry)
    try {
      await entry.chain
    } finally {
      if (queues.get(d.id) === entry) {
        queues.delete(d.id)
      }
    }
  }

  function getSnapshot(id: string): string | undefined {
    return snapshots.get(id)
  }

  /**
   * Phase 12: 把"已确认持久化"的字段补丁应用到快照（字段级，非整份覆盖）。
   *
   * 仅供收藏广播使用；patch 白名单仅 isFavorite，禁止成为任意字段写入口。
   * 快照不存在、JSON 损坏或白名单外键出现时安全失败（不动快照）——
   * 绝不把当前 item 的未保存修改标记为已保存。
   */
  function applyPersistedPatch(resourceId: string, patch: Record<string, unknown>): void {
    const ALLOWED_PATCH_KEYS = new Set(['isFavorite'])
    if (!resourceId || patch === null || typeof patch !== 'object' || Array.isArray(patch)) return
    const keys = Object.keys(patch)
    if (keys.length === 0) return
    for (const k of keys) {
      if (!ALLOWED_PATCH_KEYS.has(k)) return // 白名单外整体拒绝
    }
    const old = snapshots.get(resourceId)
    if (old === undefined) return // 快照不存在：安全失败，不建快照
    let obj: any
    try {
      obj = JSON.parse(old)
    } catch {
      return // 旧快照损坏：安全失败，不吞未保存修改
    }
    obj.isFavorite = patch.isFavorite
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

  return { initSnapshots, saveDirtyResources, getSnapshot, applyPersistedPatch, __setSnapshotForTest, queues }
}
