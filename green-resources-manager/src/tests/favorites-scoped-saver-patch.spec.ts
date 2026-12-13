/**
 * T8: scopedResourceSaver.applyPersistedPatch 字段级快照补丁测试（Phase 12）
 */
import { describe, it, expect, vi } from 'vitest'
import { createScopedResourceSaver } from '../utils/scopedResourceSaver'

function makeSaver(saveResource = vi.fn().mockResolvedValue({ ok: true })) {
  const saver = createScopedResourceSaver({
    getSaveData: (item: any) => ({ ...item.data }),
    saveResource,
    extractId: (item: any) => item.id,
    extractResourceType: (item: any) => item.type,
  })
  return { saver, saveResource }
}

describe('T8: applyPersistedPatch', () => {
  it('核心场景：本地未保存 rating=5，收藏补丁后快照 = 旧 rating + 新 favorite；saveDirtyResources 仍保存 rating=5', async () => {
    const { saver, saveResource } = makeSaver()
    const item = { id: 'r1', type: 'game', data: { id: 'r1', rating: 1, isFavorite: false } }
    saver.initSnapshots([item])
    // 用户本地修改 rating（未保存）
    item.data.rating = 5
    // 收到 favorite=true 广播 → 字段级补丁
    saver.applyPersistedPatch('r1', { isFavorite: true })
    const snap = JSON.parse(saver.getSnapshot('r1')!)
    expect(snap).toEqual({ id: 'r1', rating: 1, isFavorite: true }) // rating 快照仍为 1
    // 随后 saveDirtyResources 必须检出 rating=5 的脏修改并保存
    item.data.isFavorite = true // 广播同时更新了内存实例
    await saver.saveDirtyResources([item])
    expect(saveResource).toHaveBeenCalledTimes(1)
    expect(saveResource.mock.calls[0][1]).toMatchObject({ rating: 5, isFavorite: true })
  })

  it('收藏变化本身不触发冗余完整保存（补丁与实例更新 diff 抵消）', async () => {
    const { saver, saveResource } = makeSaver()
    const item = { id: 'r1', type: 'game', data: { id: 'r1', rating: 1, isFavorite: false } }
    saver.initSnapshots([item])
    saver.applyPersistedPatch('r1', { isFavorite: true })
    item.data.isFavorite = true // 广播回调更新实例
    await saver.saveDirtyResources([item])
    expect(saveResource).not.toHaveBeenCalled() // 无脏项
  })

  it('快照真实损坏：补丁安全失败不伪装已保存；随后判脏并完整保存（未保存 rating 不被吞）', async () => {
    const { saver, saveResource } = makeSaver()
    const item = { id: 'r1', type: 'game', data: { id: 'r1', rating: 1, isFavorite: false } }
    saver.initSnapshots([item])
    // 用户本地修改 rating（未保存的脏修改）
    item.data.rating = 5
    // 真实注入不可 JSON.parse 的旧快照（测试专用 seam）
    saver.__setSnapshotForTest('r1', '{corrupted-snapshot')
    // 收到 favorite=true 广播 → 字段级补丁必须安全失败，不得把损坏快照伪装成已保存状态
    saver.applyPersistedPatch('r1', { isFavorite: true })
    expect(saver.getSnapshot('r1')).toBe('{corrupted-snapshot') // 快照未被改写
    // 广播回调同时更新了内存实例
    item.data.isFavorite = true
    // 随后 saveDirtyResources：损坏快照 ≠ 当前序列化 → 必须判脏并保存当前完整资源数据
    await saver.saveDirtyResources([item])
    expect(saveResource).toHaveBeenCalledTimes(1)
    // 未保存的 rating=5 没有被吞掉，isFavorite 一并写出
    expect(saveResource.mock.calls[0][1]).toMatchObject({ rating: 5, isFavorite: true })
    // 成功保存后快照恢复为真实已保存数据
    expect(JSON.parse(saver.getSnapshot('r1')!)).toMatchObject({ rating: 5, isFavorite: true })
  })

  it('resourceId 不存在 → 不建快照；白名单外键（rating）→ 整体拒绝', () => {
    const { saver } = makeSaver()
    const item = { id: 'r1', type: 'game', data: { id: 'r1', rating: 1, isFavorite: false } }
    saver.initSnapshots([item])
    saver.applyPersistedPatch('nope', { isFavorite: true })
    expect(saver.getSnapshot('nope')).toBeUndefined()
    saver.applyPersistedPatch('r1', { isFavorite: true, rating: 9 } as any)
    const snap = JSON.parse(saver.getSnapshot('r1')!)
    expect(snap).toEqual({ id: 'r1', rating: 1, isFavorite: false }) // 整体拒绝，一个键都没改
    saver.applyPersistedPatch('r1', {} as any)
    expect(JSON.parse(saver.getSnapshot('r1')!)).toEqual({ id: 'r1', rating: 1, isFavorite: false })
  })

  it('补丁不读当前 item / 不调 getSaveData', () => {
    const getSaveData = vi.fn((item: any) => ({ ...item.data }))
    const saver = createScopedResourceSaver({
      getSaveData,
      saveResource: vi.fn().mockResolvedValue({ ok: true }),
      extractId: (i: any) => i.id,
      extractResourceType: () => 'game',
    })
    saver.initSnapshots([{ id: 'r1', data: { id: 'r1', isFavorite: false } }])
    getSaveData.mockClear()
    saver.applyPersistedPatch('r1', { isFavorite: true })
    expect(getSaveData).not.toHaveBeenCalled()
  })

  it('A/B 串行队列行为不回退：A 失败 B 仍执行且只有成功写更新快照', async () => {
    const saveResource = vi.fn()
      .mockResolvedValueOnce({ ok: false, message: 'A fails' })
      .mockResolvedValueOnce({ ok: true })
    const { saver } = makeSaver(saveResource)
    const item = { id: 'r1', type: 'game', data: { id: 'r1', rating: 1, isFavorite: false } }
    saver.initSnapshots([item])
    item.data.rating = 2
    await expect(saver.saveDirtyResources([item])).rejects.toBeTruthy() // A 失败
    expect(JSON.parse(saver.getSnapshot('r1')!).rating).toBe(1) // 快照未更新
    item.data.rating = 3
    await saver.saveDirtyResources([item]) // B 成功
    expect(saveResource).toHaveBeenCalledTimes(2)
    expect(JSON.parse(saver.getSnapshot('r1')!).rating).toBe(3)
  })

  it('补丁后连续 saveDirtyResources 幂等（相同数据零保存）', async () => {
    const { saver, saveResource } = makeSaver()
    const item = { id: 'r1', type: 'game', data: { id: 'r1', isFavorite: false } }
    saver.initSnapshots([item])
    saver.applyPersistedPatch('r1', { isFavorite: true })
    item.data.isFavorite = true
    await saver.saveDirtyResources([item])
    await saver.saveDirtyResources([item])
    expect(saveResource).not.toHaveBeenCalled()
  })
})

it('uses the committed guarded merge as the saver snapshot without replaying stale fields', async () => {
  const before = { id: 'r1', resourceType: 'novel', author: 'Initial', tags: ['base'] }
  const candidate = { ...before, author: 'Edited' }
  const committed = { ...candidate, tags: ['base', 'other window'] }
  const { saver, saveResource } = makeSaver(vi.fn().mockResolvedValue({ ok: true, persisted: committed }))
  const item = { id: 'r1', type: 'novel', data: before }
  saver.initSnapshots([item])

  const guard = { kind: 'resource-fields', before: { author: 'Initial' } } as const
  expect(await saver.saveGuardedEdit(item, candidate, guard)).toEqual(committed)
  expect(JSON.parse(saver.getSnapshot('r1')!)).toEqual(committed)
  item.data = committed
  await saver.saveDirtyResources([item])
  expect(saveResource).toHaveBeenCalledExactlyOnceWith('novel', candidate, guard)
})
