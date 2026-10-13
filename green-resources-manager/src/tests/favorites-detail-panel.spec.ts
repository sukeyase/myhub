/**
 * T5: DetailPanel 星标入口重构测试（Phase 12）—— 挂载真实组件
 */
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'

vi.mock('../utils/NotificationService.ts', () => ({
  default: { toast: vi.fn(), native: vi.fn() },
}))

import DetailPanel from '../components/DetailPanel.vue'
import { Game } from '@resources/game.ts'
import { AudioFolder } from '@resources/audioFolder.ts'

function makeGame(id = 'g1', favorite = false) {
  const g = Game.fromJSON({
    id,
    name: `游戏-${id}`,
    description: '',
    tags: [],
    resourcePath: `D:\\games\\${id}.exe`,
    resourceType: 'game',
    addedDate: '2026-01-01T00:00:00.000Z',
    isFavorite: favorite,
  })
  return g
}

const stubs = {
  'fun-rate': { template: '<div class="stub-rate" />', props: ['modelValue'], emits: ['update:model-value'] },
  'fun-tag': { template: '<span class="stub-tag"><slot /></span>' },
}

function mountPanel(item: any, extraProps: Record<string, any> = {}) {
  return mount(DetailPanel as any, {
    props: { visible: true, item, type: 'game', ...extraProps },
    global: { stubs },
  })
}

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: any) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

describe('T5: DetailPanel 收藏入口', () => {
  it('点击星标调用 onToggleFavorite 恰一次并传入 item', async () => {
    const item = makeGame()
    const onToggleFavorite = vi.fn().mockResolvedValue({ isFavorite: true })
    const w = mountPanel(item, { onToggleFavorite })
    await w.find('.detail-favorite').trigger('click')
    expect(onToggleFavorite).toHaveBeenCalledTimes(1)
    expect(onToggleFavorite).toHaveBeenCalledWith(item)
  })

  it('保存失败（reject）→ 星标显示不变（保持 ☆）', async () => {
    const item = makeGame()
    const onToggleFavorite = vi.fn().mockRejectedValue(Object.assign(new Error('DATABASE_BUSY'), { code: 'DATABASE_BUSY' }))
    const w = mountPanel(item, { onToggleFavorite })
    expect(w.find('.detail-favorite').find('svg.app-icon').attributes('data-icon-key')).toBe('star-outline')
    await w.find('.detail-favorite').trigger('click')
    await new Promise((r) => setTimeout(r, 0))
    await w.vm.$nextTick()
    expect(w.find('.detail-favorite').find('svg.app-icon').attributes('data-icon-key')).toBe('star-outline')
    expect(item.isFavorite.value).toBe(false)
  })

  it('成功场景：服务写共享实例后星标经响应式翻转为 ⭐', async () => {
    const item = makeGame()
    const onToggleFavorite = vi.fn().mockImplementation(async (res: any) => {
      res.isFavorite.value = true // 模拟 favoriteService commit-after-success
      return { isFavorite: true }
    })
    const w = mountPanel(item, { onToggleFavorite })
    await w.find('.detail-favorite').trigger('click')
    await new Promise((r) => setTimeout(r, 0))
    await w.vm.$nextTick()
    expect(w.find('.detail-favorite').find('svg.app-icon').attributes('data-icon-key')).toBe('star-filled')
  })

  it('组件不自行写状态：onToggleFavorite resolve 但不改 item → 星标保持 ☆', async () => {
    const item = makeGame()
    const onToggleFavorite = vi.fn().mockResolvedValue({ isFavorite: true })
    const w = mountPanel(item, { onToggleFavorite })
    await w.find('.detail-favorite').trigger('click')
    await new Promise((r) => setTimeout(r, 0))
    await w.vm.$nextTick()
    expect(w.find('.detail-favorite').find('svg.app-icon').attributes('data-icon-key')).toBe('star-outline') // 无本地预计算/本地写入
    expect(item.isFavorite.value).toBe(false)
  })

  it('连点 3 次 → onToggleFavorite 调 3 次（组件不做本地 next 预计算）', async () => {
    const item = makeGame()
    const onToggleFavorite = vi.fn().mockResolvedValue({ isFavorite: true })
    const w = mountPanel(item, { onToggleFavorite })
    const btn = w.find('.detail-favorite')
    await btn.trigger('click')
    await btn.trigger('click')
    await btn.trigger('click')
    expect(onToggleFavorite).toHaveBeenCalledTimes(3)
  })

  it('容器（AudioFolder）→ 星标按钮不渲染', () => {
    const folder = AudioFolder.fromJSON({
      id: 'af1', name: '专辑', description: '', tags: [],
      resourcePath: 'D:\\music\\album', resourceType: 'audioFolder',
      addedDate: '2026-01-01T00:00:00.000Z', isFavorite: false,
    })
    const w = mountPanel(folder, { type: 'audio', onToggleFavorite: vi.fn() })
    expect(w.find('.detail-favorite').exists()).toBe(false)
  })

  it('无 onToggleFavorite prop → 兼容分支仅 emit toggle-favorite（不写状态）', async () => {
    const item = makeGame()
    const w = mountPanel(item)
    await w.find('.detail-favorite').trigger('click')
    expect(w.emitted('toggle-favorite')).toBeTruthy()
    expect(item.isFavorite.value).toBe(false)
  })

  it('组件卸载后晚到的服务结果不报错', async () => {
    const item = makeGame()
    const d = deferred<any>()
    const onToggleFavorite = vi.fn().mockReturnValue(d.promise)
    const w = mountPanel(item, { onToggleFavorite })
    await w.find('.detail-favorite').trigger('click')
    w.unmount()
    d.resolve({ isFavorite: true })
    await new Promise((r) => setTimeout(r, 0)) // 不应有未捕获异常
    expect(onToggleFavorite).toHaveBeenCalledTimes(1)
  })

  it('rating 路径回归：handleRatingChange 仍走 onUpdateResource', async () => {
    const item = makeGame()
    const onUpdateResource = vi.fn().mockResolvedValue(undefined)
    const w = mountPanel(item, { onUpdateResource, onToggleFavorite: vi.fn() })
    await (w.vm as any).handleRatingChange(4)
    expect(onUpdateResource).toHaveBeenCalledWith('g1', { rating: 4 })
  })
})
