/**
 * T4: favoriteService desired-state 串行队列测试（Phase 12）
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))

import notify from '../utils/NotificationService.ts'
import { toggleFavorite, onFavoriteChanged, __resetFavoriteQueues } from '../services/favoriteService'

function makeResource(id: string, type = 'game', favorite: any = false) {
  return {
    id: { value: id },
    resourceType: { value: type },
    isFavorite: { value: favorite },
  }
}

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: any) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

let favoriteSet: ReturnType<typeof vi.fn>

beforeEach(() => {
  __resetFavoriteQueues()
  vi.mocked(notify.toast).mockClear()
  favoriteSet = vi.fn()
  ;(window as any).electronAPI = { favoriteSet }
})

describe('T4: favoriteService', () => {
  it('IPC 返回 ok:false → reject 携带 code，共享实例状态不变，toast 一次', async () => {
    favoriteSet.mockResolvedValue({ ok: false, code: 'DATABASE_ERROR', message: 'x' })
    const res = makeResource('r1')
    await expect(toggleFavorite(res)).rejects.toMatchObject({ code: 'DATABASE_ERROR' })
    expect(res.isFavorite.value).toBe(false)
    expect(notify.toast).toHaveBeenCalledTimes(1)
  })

  it('IPC reject → reject，状态不变', async () => {
    favoriteSet.mockRejectedValue(new Error('ipc down'))
    const res = makeResource('r1')
    await expect(toggleFavorite(res)).rejects.toBeTruthy()
    expect(res.isFavorite.value).toBe(false)
  })

  it('commit-after-success：IPC 确认前状态不变，确认后提交目标值', async () => {
    const d = deferred<any>()
    favoriteSet.mockReturnValue(d.promise)
    const res = makeResource('r1')
    const p = toggleFavorite(res)
    await Promise.resolve()
    expect(res.isFavorite.value).toBe(false) // 未提前修改
    d.resolve({ ok: true, data: { resourceType: 'games', resourceId: 'r1', isFavorite: true } })
    await expect(p).resolves.toEqual({ isFavorite: true })
    expect(res.isFavorite.value).toBe(true)
  })

  it('奇数 5 连击：目标序列 [T,F,T,F,T] 按序执行，终态 true', async () => {
    favoriteSet.mockResolvedValue({ ok: true })
    const res = makeResource('r1')
    const ps = [1, 2, 3, 4, 5].map(() => toggleFavorite(res).catch(() => null))
    await Promise.all(ps)
    expect(favoriteSet).toHaveBeenCalledTimes(5)
    const targets = favoriteSet.mock.calls.map((c: any[]) => c[0].isFavorite)
    expect(targets).toEqual([true, false, true, false, true])
    expect(res.isFavorite.value).toBe(true) // 最后一次点击意图
  })

  it('偶数 4 连击：终态回到原值 false', async () => {
    favoriteSet.mockResolvedValue({ ok: true })
    const res = makeResource('r1')
    await Promise.all([1, 2, 3, 4].map(() => toggleFavorite(res).catch(() => null)))
    expect(favoriteSet.mock.calls.map((c: any[]) => c[0].isFavorite)).toEqual([true, false, true, false])
    expect(res.isFavorite.value).toBe(false)
  })

  it('前序失败不阻断后继：A 失败 B 照常执行，终态 = B 目标', async () => {
    favoriteSet
      .mockResolvedValueOnce({ ok: false, code: 'DATABASE_BUSY' })
      .mockResolvedValueOnce({ ok: true })
    const res = makeResource('r1')
    const pa = toggleFavorite(res)
    const pb = toggleFavorite(res)
    await expect(pa).rejects.toMatchObject({ code: 'DATABASE_BUSY' })
    await expect(pb).resolves.toEqual({ isFavorite: false })
    expect(favoriteSet).toHaveBeenCalledTimes(2)
    // A 目标 true 失败未提交；B 目标 false 成功提交
    expect(res.isFavorite.value).toBe(false)
  })

  it('DATABASE_BUSY：reject、无本地误提交、后续用户意图继续执行', async () => {
    favoriteSet
      .mockResolvedValueOnce({ ok: false, code: 'DATABASE_BUSY' })
      .mockResolvedValueOnce({ ok: true })
    const res = makeResource('r1')
    await expect(toggleFavorite(res)).rejects.toMatchObject({ code: 'DATABASE_BUSY' })
    expect(res.isFavorite.value).toBe(false)
    await expect(toggleFavorite(res)).resolves.toEqual({ isFavorite: true })
    expect(res.isFavorite.value).toBe(true)
  })

  it('跨资源并发互不阻塞（各自独立链）', async () => {
    const d1 = deferred<any>()
    favoriteSet.mockImplementation((input: any) =>
      input.resourceId === 'r1' ? d1.promise : Promise.resolve({ ok: true }))
    const r1 = makeResource('r1')
    const r2 = makeResource('r2')
    const p1 = toggleFavorite(r1)
    const p2 = toggleFavorite(r2)
    await expect(p2).resolves.toEqual({ isFavorite: true }) // r2 不等 r1
    expect(r1.isFavorite.value).toBe(false)
    d1.resolve({ ok: true })
    await expect(p1).resolves.toEqual({ isFavorite: true })
  })

  it('容器（audioFolder/animation/videoFolder）→ 本地 reject UNSUPPORTED_RESOURCE_TYPE，0 次 IPC', async () => {
    for (const t of ['audioFolder', 'animation', 'videoFolder']) {
      await expect(toggleFavorite(makeResource('c1', t))).rejects.toMatchObject({ code: 'UNSUPPORTED_RESOURCE_TYPE' })
    }
    expect(favoriteSet).not.toHaveBeenCalled()
  })

  it('队列排空后再点击：首击基于权威已提交状态取反', async () => {
    favoriteSet.mockResolvedValue({ ok: true })
    const res = makeResource('r1')
    await toggleFavorite(res) // false → true
    expect(res.isFavorite.value).toBe(true)
    favoriteSet.mockClear()
    await toggleFavorite(res) // 新队列首击：true → false
    expect(favoriteSet.mock.calls[0][0].isFavorite).toBe(false)
    expect(res.isFavorite.value).toBe(false)
  })

  it('id/resourceType 缺失 → INVALID_RESOURCE；onFavoriteChanged 返回可用 disposer', async () => {
    await expect(toggleFavorite({})).rejects.toMatchObject({ code: 'INVALID_RESOURCE' })
    const disposeSpy = vi.fn()
    ;(window as any).electronAPI.onResourceFavoriteChanged = vi.fn(() => disposeSpy)
    const cb = vi.fn()
    const dispose = onFavoriteChanged(cb)
    const registered = (window as any).electronAPI.onResourceFavoriteChanged.mock.calls[0][0]
    registered({ resourceType: 'games', resourceId: 'r1', isFavorite: true })
    expect(cb).toHaveBeenCalledWith({ resourceType: 'games', resourceId: 'r1', isFavorite: true })
    registered(null) // 非法 payload 被过滤
    expect(cb).toHaveBeenCalledTimes(1)
    dispose()
    expect(disposeSpy).toHaveBeenCalledTimes(1)
  })
})
